import type {
  GenerationArtifact,
  GenerationRun,
  GenerationRunStatus,
  GenerationSelection,
  JsonObject,
} from '@hoodmagic/generation-core'
import { GENERATION_RUN_MAX_FAILED_OUTPUT_COUNT } from '@hoodmagic/generation-core'

import type {
  WorkflowEventBatchDto,
  WorkflowRuntimeEventEnvelope,
  WorkflowRuntimeSnapshotDto,
} from '../../../shared/ipc/workflowRuntime'

export type WorkflowRuntimeStatus = 'error' | 'idle' | 'loading' | 'ready' | 'resyncing'

export type WorkflowRuntimeState = Readonly<{
  workflowId: string
  status: WorkflowRuntimeStatus
  documentProjection?: JsonObject
  runIds: readonly string[]
  runsById: Readonly<Record<string, GenerationRun>>
  artifactIds: readonly string[]
  artifactsById: Readonly<Record<string, GenerationArtifact>>
  selectionIds: readonly string[]
  selectionsById: Readonly<Record<string, GenerationSelection>>
  selectionIdByNodeId: Readonly<Record<string, string>>
  lastSequence: number
  resyncCount: number
  error?: Readonly<{ code: string; message: string }>
}>

export type WorkflowRuntimeBatchResult = Readonly<{
  state: WorkflowRuntimeState
  appliedEvents: number
  resyncRequired: boolean
  reason?: 'cursor_gap' | 'main_requested' | 'projection_incomplete' | 'workflow_mismatch'
}>

type MutableProjection = {
  documentProjection: JsonObject | undefined
  runIds: string[]
  runsById: Record<string, GenerationRun>
  artifactIds: string[]
  artifactsById: Record<string, GenerationArtifact>
  selectionIds: string[]
  selectionsById: Record<string, GenerationSelection>
  selectionIdByNodeId: Record<string, string>
}

const emptyRecord = <T>(): Readonly<Record<string, T>> => Object.freeze(Object.create(null) as Record<string, T>)

const copyRecord = <T>(value: Readonly<Record<string, T>>): Record<string, T> =>
  Object.assign(Object.create(null) as Record<string, T>, value)

const recordValue = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined

const identifier = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() === value && value.length > 0 ? value : undefined

const isSafeRevision = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0

const failedOutputCount = (value: unknown): number | undefined =>
  Number.isSafeInteger(value) && (value as number) > 0 && (value as number) <= GENERATION_RUN_MAX_FAILED_OUTPUT_COUNT
    ? (value as number)
    : undefined

const insertIdentity = <T extends { id: string }>(ids: string[], byId: Record<string, T>, value: T): void => {
  if (!Object.hasOwn(byId, value.id)) ids.push(value.id)
  byId[value.id] = Object.freeze(structuredClone(value))
}

const normalizeIdentities = <T extends { id: string }>(
  values: readonly T[],
  label: string,
): Readonly<{ ids: readonly string[]; byId: Readonly<Record<string, T>> }> => {
  const ids: string[] = []
  const byId = Object.create(null) as Record<string, T>
  for (const value of values) {
    if (Object.hasOwn(byId, value.id))
      throw new Error(`Workflow runtime snapshot contains duplicate ${label} identity.`)
    insertIdentity(ids, byId, value)
  }
  return Object.freeze({ ids: Object.freeze(ids), byId: Object.freeze(byId) })
}

export const createWorkflowRuntimeState = (workflowId: string): WorkflowRuntimeState => {
  if (!identifier(workflowId)) throw new Error('Workflow runtime workflowId is required.')
  return Object.freeze({
    workflowId,
    status: 'idle',
    runIds: Object.freeze([]),
    runsById: emptyRecord<GenerationRun>(),
    artifactIds: Object.freeze([]),
    artifactsById: emptyRecord<GenerationArtifact>(),
    selectionIds: Object.freeze([]),
    selectionsById: emptyRecord<GenerationSelection>(),
    selectionIdByNodeId: emptyRecord<string>(),
    lastSequence: 0,
    resyncCount: 0,
  })
}

export const applyWorkflowRuntimeSnapshot = (
  current: WorkflowRuntimeState,
  snapshot: WorkflowRuntimeSnapshotDto,
  status: Extract<WorkflowRuntimeStatus, 'loading' | 'ready' | 'resyncing'> = 'ready',
): WorkflowRuntimeState => {
  if (snapshot.workflowId !== current.workflowId)
    throw new Error('Workflow runtime snapshot belongs to another workflow.')
  const runs = normalizeIdentities(snapshot.runs, 'run')
  const artifacts = normalizeIdentities(snapshot.artifacts, 'artifact')
  const selections = normalizeIdentities(snapshot.selections, 'selection')
  const selectionIdByNodeId = Object.create(null) as Record<string, string>
  for (const selection of snapshot.selections) {
    if (Object.hasOwn(selectionIdByNodeId, selection.nodeId)) {
      throw new Error('Workflow runtime snapshot contains duplicate node selection.')
    }
    selectionIdByNodeId[selection.nodeId] = selection.id
  }
  return Object.freeze({
    workflowId: current.workflowId,
    status,
    documentProjection: snapshot.documentProjection,
    runIds: runs.ids,
    runsById: runs.byId,
    artifactIds: artifacts.ids,
    artifactsById: artifacts.byId,
    selectionIds: selections.ids,
    selectionsById: selections.byId,
    selectionIdByNodeId: Object.freeze(selectionIdByNodeId),
    lastSequence: snapshot.lastSequence,
    resyncCount: current.resyncCount + (current.status === 'resyncing' ? 1 : 0),
  })
}

export const markWorkflowRuntimeStatus = (
  current: WorkflowRuntimeState,
  status: Exclude<WorkflowRuntimeStatus, 'error'>,
): WorkflowRuntimeState => {
  const { error: _error, ...state } = current
  return Object.freeze({ ...state, status })
}

export const markWorkflowRuntimeError = (
  current: WorkflowRuntimeState,
  code: string,
  message: string,
): WorkflowRuntimeState =>
  Object.freeze({
    ...current,
    status: 'error',
    error: Object.freeze({ code, message }),
  })

const projectionFromPayload = <T>(
  event: WorkflowRuntimeEventEnvelope,
  field: 'artifact' | 'documentProjection' | 'run' | 'selection',
  ownership: (candidate: Record<string, unknown>) => boolean,
): T | undefined => {
  const candidate = recordValue(event.payload[field])
  return candidate && ownership(candidate) ? (candidate as T) : undefined
}

const runProjection = (event: WorkflowRuntimeEventEnvelope): GenerationRun | undefined =>
  projectionFromPayload(event, 'run', (candidate) => {
    return (
      identifier(candidate.id) === event.runId &&
      identifier(candidate.workflowId) === event.workflowId &&
      identifier(candidate.nodeId) === event.nodeId &&
      isSafeRevision(candidate.revision)
    )
  })

const artifactProjection = (event: WorkflowRuntimeEventEnvelope): GenerationArtifact | undefined =>
  projectionFromPayload(event, 'artifact', (candidate) => {
    return (
      identifier(candidate.id) !== undefined &&
      identifier(candidate.runId) === event.runId &&
      identifier(candidate.workflowId) === event.workflowId &&
      identifier(candidate.nodeId) === event.nodeId
    )
  })

const selectionProjection = (event: WorkflowRuntimeEventEnvelope): GenerationSelection | undefined =>
  projectionFromPayload(event, 'selection', (candidate) => {
    return (
      identifier(candidate.id) !== undefined &&
      identifier(candidate.workflowId) === event.workflowId &&
      identifier(candidate.nodeId) === event.nodeId &&
      isSafeRevision(candidate.revision)
    )
  })

const documentProjection = (event: WorkflowRuntimeEventEnvelope): JsonObject | undefined =>
  projectionFromPayload(event, 'documentProjection', (candidate) => identifier(candidate.id) === event.workflowId)

const eventStatus = (event: WorkflowRuntimeEventEnvelope): GenerationRunStatus | undefined => {
  if (event.type === 'run.accepted') return 'accepted'
  if (event.type === 'run.preparing') return 'preparing'
  if (event.type === 'run.submitting') return 'submitting'
  if (event.type === 'run.succeeded') return 'succeeded'
  if (event.type === 'run.failed') return 'failed'
  if (event.type === 'run.canceled' || event.type === 'run.cancelled') return 'cancelled'
  if (event.type === 'run.interrupted') return 'interrupted'
  const status = event.type === 'run.status_changed' ? event.payload.status : undefined
  const allowed: readonly GenerationRunStatus[] = [
    'accepted',
    'preparing',
    'prepared',
    'submitting',
    'submission_unknown',
    'queued',
    'running',
    'finalizing',
    'succeeded',
    'failed',
    'cancelled',
    'interrupted',
  ]
  return typeof status === 'string' && allowed.includes(status as GenerationRunStatus)
    ? (status as GenerationRunStatus)
    : undefined
}

const patchKnownRun = (
  event: WorkflowRuntimeEventEnvelope,
  current: GenerationRun | undefined,
): GenerationRun | undefined => {
  if (!current || current.workflowId !== event.workflowId || current.nodeId !== event.nodeId) return undefined
  if (event.revision < current.revision) return current
  const status = eventStatus(event)
  const artifactId = event.type === 'artifact.materialized' ? identifier(event.payload.artifactId) : undefined
  const provider =
    event.type === 'provider.bound'
      ? {
          provider: identifier(event.payload.provider),
          accountScope: identifier(event.payload.accountScope),
          providerTaskId: identifier(event.payload.providerTaskId),
        }
      : undefined
  const terminal = status === 'succeeded' || status === 'failed' || status === 'cancelled' || status === 'interrupted'
  const cancellationReason =
    status === 'cancelled' &&
    (event.payload.reason === 'shutdown' || event.payload.reason === 'superseded' || event.payload.reason === 'user')
      ? event.payload.reason
      : undefined
  const interruptionReason = status === 'interrupted' ? identifier(event.payload.reason) : undefined
  const partialOutputCount =
    event.type === 'run.status_changed' || event.type === 'run.succeeded'
      ? failedOutputCount(event.payload.failedOutputCount)
      : undefined
  return Object.freeze({
    ...current,
    ...(status ? { status } : {}),
    revision: Math.max(current.revision, event.revision),
    updatedAt: event.occurredAt,
    ...(terminal ? { completedAt: event.occurredAt } : {}),
    ...(artifactId && !current.artifactIds.includes(artifactId)
      ? { artifactIds: Object.freeze([...current.artifactIds, artifactId]) }
      : {}),
    ...(provider?.provider && provider.accountScope && provider.providerTaskId
      ? {
          providerBinding: Object.freeze({
            provider: provider.provider,
            accountScope: provider.accountScope,
            providerTaskId: provider.providerTaskId,
            boundAt: event.occurredAt,
          }),
        }
      : {}),
    ...(cancellationReason ? { cancellationReason } : {}),
    ...(interruptionReason ? { interruptionReason } : {}),
    ...(partialOutputCount ? { outputSummary: Object.freeze({ failedOutputCount: partialOutputCount }) } : {}),
  })
}

const cloneProjection = (state: WorkflowRuntimeState): MutableProjection => ({
  documentProjection: state.documentProjection,
  runIds: [...state.runIds],
  runsById: copyRecord(state.runsById),
  artifactIds: [...state.artifactIds],
  artifactsById: copyRecord(state.artifactsById),
  selectionIds: [...state.selectionIds],
  selectionsById: copyRecord(state.selectionsById),
  selectionIdByNodeId: copyRecord(state.selectionIdByNodeId),
})

const applyEvent = (projection: MutableProjection, event: WorkflowRuntimeEventEnvelope): boolean => {
  const projectedRun = runProjection(event)
  const currentRun = projection.runsById[event.runId]
  const acceptedProjection =
    projectedRun && (!currentRun || projectedRun.revision >= currentRun.revision) ? projectedRun : undefined
  const patchedRun = acceptedProjection ?? patchKnownRun(event, currentRun)
  if (acceptedProjection) insertIdentity(projection.runIds, projection.runsById, acceptedProjection)
  else if (patchedRun) projection.runsById[event.runId] = patchedRun

  const artifact = artifactProjection(event)
  if (artifact) insertIdentity(projection.artifactIds, projection.artifactsById, artifact)
  const selection = selectionProjection(event)
  if (selection) {
    insertIdentity(projection.selectionIds, projection.selectionsById, selection)
    projection.selectionIdByNodeId[selection.nodeId] = selection.id
  }
  const document = documentProjection(event)
  if (document) projection.documentProjection = document

  if (!patchedRun && event.type !== 'command.claimed') return false
  if (
    event.type === 'artifact.created' ||
    event.type === 'artifact.materialized' ||
    event.type.startsWith('asset.promotion_')
  ) {
    return artifact !== undefined
  }
  if (event.type === 'selection.changed' || event.type === 'selection.updated') return selection !== undefined
  if (event.type === 'node.stale_changed') return document !== undefined
  if (event.type === 'run.failed') return acceptedProjection !== undefined
  return true
}

const finalizeProjection = (
  current: WorkflowRuntimeState,
  projection: MutableProjection,
  lastSequence: number,
): WorkflowRuntimeState =>
  Object.freeze({
    ...current,
    ...(projection.documentProjection ? { documentProjection: projection.documentProjection } : {}),
    runIds: Object.freeze(projection.runIds),
    runsById: Object.freeze(projection.runsById),
    artifactIds: Object.freeze(projection.artifactIds),
    artifactsById: Object.freeze(projection.artifactsById),
    selectionIds: Object.freeze(projection.selectionIds),
    selectionsById: Object.freeze(projection.selectionsById),
    selectionIdByNodeId: Object.freeze(projection.selectionIdByNodeId),
    lastSequence,
  })

export const applyWorkflowRuntimeBatch = (
  current: WorkflowRuntimeState,
  batch: WorkflowEventBatchDto,
): WorkflowRuntimeBatchResult => {
  if (batch.workflowId !== current.workflowId) {
    return { state: current, appliedEvents: 0, resyncRequired: true, reason: 'workflow_mismatch' }
  }
  if (batch.resyncRequired) {
    return { state: current, appliedEvents: 0, resyncRequired: true, reason: 'main_requested' }
  }
  if (batch.toSequence <= current.lastSequence) {
    return { state: current, appliedEvents: 0, resyncRequired: false }
  }
  const events = batch.events.filter((event) => event.workflowSequence > current.lastSequence)
  if (batch.fromSequence > current.lastSequence || events[0]?.workflowSequence !== current.lastSequence + 1) {
    return { state: current, appliedEvents: 0, resyncRequired: true, reason: 'cursor_gap' }
  }
  const projection = cloneProjection(current)
  let complete = true
  let sequence = current.lastSequence
  for (const event of events) {
    if (event.workflowId !== current.workflowId || event.workflowSequence !== sequence + 1) {
      return { state: current, appliedEvents: 0, resyncRequired: true, reason: 'cursor_gap' }
    }
    complete = applyEvent(projection, event) && complete
    sequence = event.workflowSequence
  }
  const state = finalizeProjection(current, projection, sequence)
  return {
    state,
    appliedEvents: events.length,
    resyncRequired: !complete,
    ...(!complete ? { reason: 'projection_incomplete' as const } : {}),
  }
}

export const selectWorkflowRuntimeRun = (state: WorkflowRuntimeState, runId: string): GenerationRun | undefined =>
  state.runsById[runId]

export const selectWorkflowRuntimeArtifact = (
  state: WorkflowRuntimeState,
  artifactId: string,
): GenerationArtifact | undefined => state.artifactsById[artifactId]

export const selectWorkflowRuntimeSelection = (
  state: WorkflowRuntimeState,
  nodeId: string,
): GenerationSelection | undefined => {
  const selectionId = state.selectionIdByNodeId[nodeId]
  return selectionId ? state.selectionsById[selectionId] : undefined
}

export const selectWorkflowRuntimeNodeRuns = (state: WorkflowRuntimeState, nodeId: string): readonly GenerationRun[] =>
  Object.freeze(
    state.runIds.map((runId) => state.runsById[runId]).filter((run): run is GenerationRun => run?.nodeId === nodeId),
  )
