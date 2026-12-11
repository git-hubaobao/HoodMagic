import type {
  GenerationArtifact,
  GenerationRun,
  GenerationSelection,
  JsonObject,
  PersistedGenerationRunEvent,
} from '@hoodmagic/generation-core'
import {
  assertMaximumBytes,
  boundedPositiveInteger,
  eventType,
  exactRecord,
  identifier,
  isoTimestamp,
  nonNegativeSequence,
  ownedProjectionArray,
  positiveSequence,
  safeJsonObject,
  strictBoolean,
  WORKFLOW_RUNTIME_LIMITS,
  WorkflowRuntimeIpcValidationError,
} from './workflowRuntimeValidation'

export { WORKFLOW_RUNTIME_LIMITS, WorkflowRuntimeIpcValidationError } from './workflowRuntimeValidation'

export const WORKFLOW_RUNTIME_IPC_CHANNELS = {
  getSnapshot: 'video-tool:workflow-runtime:get-snapshot',
  readEvents: 'video-tool:workflow-runtime:read-events',
  subscribeEvents: 'video-tool:workflow-runtime:subscribe-events',
  unsubscribeEvents: 'video-tool:workflow-runtime:unsubscribe-events',
  eventBatch: 'video-tool:workflow-runtime:event-batch',
} as const

export type GetWorkflowRuntimeSnapshotRequest = Readonly<{
  workflowId: string
}>

export type ReadWorkflowEventsRequest = Readonly<{
  workflowId: string
  afterSequence: number
  limit: number
}>

export type SubscribeWorkflowEventsRequest = Readonly<{
  workflowId: string
  afterSequence: number
  batchLimit: number
  maxBatchBytes: number
}>

export type SubscribeWorkflowEventsResponse = Readonly<{
  workflowId: string
  subscriptionToken: string
  afterSequence: number
  batchLimit: number
  maxBatchBytes: number
}>

export type UnsubscribeWorkflowEventsRequest = Readonly<{
  subscriptionToken: string
}>

export type UnsubscribeWorkflowEventsResponse = Readonly<{
  subscriptionToken: string
  unsubscribed: true
}>

export type WorkflowRuntimeEventEnvelope = PersistedGenerationRunEvent

export type WorkflowRuntimeSnapshotDto = Readonly<{
  workflowId: string
  documentProjection: JsonObject
  runs: readonly GenerationRun[]
  artifacts: readonly GenerationArtifact[]
  selections: readonly GenerationSelection[]
  lastSequence: number
}>

export type WorkflowEventPageDto = Readonly<{
  workflowId: string
  afterSequence: number
  lastSequence: number
  events: readonly WorkflowRuntimeEventEnvelope[]
  hasMore: boolean
  resyncRequired: boolean
}>

/**
 * `fromSequence` is the exclusive cursor before this batch and `toSequence`
 * is the inclusive cursor after it. A normal batch therefore starts with
 * `fromSequence + 1`.
 */
export type WorkflowEventBatchDto = Readonly<{
  subscriptionToken: string
  workflowId: string
  fromSequence: number
  toSequence: number
  events: readonly WorkflowRuntimeEventEnvelope[]
  resyncRequired: boolean
}>

export type WorkflowRuntimeIpcApi = Readonly<{
  getWorkflowRuntimeSnapshot: (request: GetWorkflowRuntimeSnapshotRequest) => Promise<WorkflowRuntimeSnapshotDto>
  readWorkflowEvents: (request: ReadWorkflowEventsRequest) => Promise<WorkflowEventPageDto>
  subscribeWorkflowEvents: (request: SubscribeWorkflowEventsRequest) => Promise<SubscribeWorkflowEventsResponse>
  unsubscribeWorkflowEvents: (request: UnsubscribeWorkflowEventsRequest) => Promise<UnsubscribeWorkflowEventsResponse>
  onWorkflowEventBatch: (listener: (batch: WorkflowEventBatchDto) => void) => () => void
}>

export const parseGetWorkflowRuntimeSnapshotRequest = (value: unknown): GetWorkflowRuntimeSnapshotRequest => {
  const request = exactRecord(value, ['workflowId'], 'snapshot request')
  return Object.freeze({ workflowId: identifier(request.workflowId, 'workflowId') })
}

export const parseReadWorkflowEventsRequest = (value: unknown): ReadWorkflowEventsRequest => {
  const request = exactRecord(value, ['workflowId', 'afterSequence', 'limit'], 'event page request')
  return Object.freeze({
    workflowId: identifier(request.workflowId, 'workflowId'),
    afterSequence: nonNegativeSequence(request.afterSequence, 'afterSequence'),
    limit: boundedPositiveInteger(request.limit, 'limit', WORKFLOW_RUNTIME_LIMITS.pageEvents),
  })
}

export const parseSubscribeWorkflowEventsRequest = (value: unknown): SubscribeWorkflowEventsRequest => {
  const request = exactRecord(
    value,
    ['workflowId', 'afterSequence', 'batchLimit', 'maxBatchBytes'],
    'event subscription request',
  )
  const maxBatchBytes = positiveSequence(request.maxBatchBytes, 'maxBatchBytes')
  if (
    maxBatchBytes < WORKFLOW_RUNTIME_LIMITS.batchBytesMinimum ||
    maxBatchBytes > WORKFLOW_RUNTIME_LIMITS.batchBytesMaximum
  ) {
    throw new WorkflowRuntimeIpcValidationError(
      `maxBatchBytes must be between ${WORKFLOW_RUNTIME_LIMITS.batchBytesMinimum} and ${WORKFLOW_RUNTIME_LIMITS.batchBytesMaximum}.`,
    )
  }
  return Object.freeze({
    workflowId: identifier(request.workflowId, 'workflowId'),
    afterSequence: nonNegativeSequence(request.afterSequence, 'afterSequence'),
    batchLimit: boundedPositiveInteger(request.batchLimit, 'batchLimit', WORKFLOW_RUNTIME_LIMITS.batchEvents),
    maxBatchBytes,
  })
}

export const parseUnsubscribeWorkflowEventsRequest = (value: unknown): UnsubscribeWorkflowEventsRequest => {
  const request = exactRecord(value, ['subscriptionToken'], 'event unsubscribe request')
  return Object.freeze({ subscriptionToken: identifier(request.subscriptionToken, 'subscriptionToken') })
}

export const parseSubscribeWorkflowEventsResponse = (value: unknown): SubscribeWorkflowEventsResponse => {
  const response = exactRecord(
    value,
    ['workflowId', 'subscriptionToken', 'afterSequence', 'batchLimit', 'maxBatchBytes'],
    'event subscription response',
  )
  const request = parseSubscribeWorkflowEventsRequest({
    workflowId: response.workflowId,
    afterSequence: response.afterSequence,
    batchLimit: response.batchLimit,
    maxBatchBytes: response.maxBatchBytes,
  })
  return Object.freeze({
    ...request,
    subscriptionToken: identifier(response.subscriptionToken, 'subscriptionToken'),
  })
}

export const parseUnsubscribeWorkflowEventsResponse = (value: unknown): UnsubscribeWorkflowEventsResponse => {
  const response = exactRecord(value, ['subscriptionToken', 'unsubscribed'], 'event unsubscribe response')
  if (response.unsubscribed !== true) {
    throw new WorkflowRuntimeIpcValidationError('unsubscribed must be true.')
  }
  return Object.freeze({
    subscriptionToken: identifier(response.subscriptionToken, 'subscriptionToken'),
    unsubscribed: true,
  })
}

export const parseWorkflowRuntimeEventEnvelope = (
  value: unknown,
  expected: Readonly<{ workflowId?: string }> = {},
): WorkflowRuntimeEventEnvelope => {
  const record = exactRecord(
    value,
    [
      'eventId',
      'workflowId',
      'nodeId',
      'runId',
      'type',
      'revision',
      'occurredAt',
      'correlationId',
      'payload',
      'workflowSequence',
      'runSequence',
      'persistedAt',
    ],
    'event',
  )
  assertMaximumBytes(record, WORKFLOW_RUNTIME_LIMITS.eventBytes, 'event')
  const workflowId = identifier(record.workflowId, 'event.workflowId')
  if (expected.workflowId !== undefined && workflowId !== expected.workflowId) {
    throw new WorkflowRuntimeIpcValidationError('event belongs to another workflow.')
  }
  return Object.freeze({
    eventId: identifier(record.eventId, 'event.eventId'),
    workflowId,
    nodeId: identifier(record.nodeId, 'event.nodeId'),
    runId: identifier(record.runId, 'event.runId'),
    type: eventType(record.type),
    revision: nonNegativeSequence(record.revision, 'event.revision'),
    occurredAt: isoTimestamp(record.occurredAt, 'event.occurredAt'),
    correlationId: identifier(record.correlationId, 'event.correlationId'),
    payload: safeJsonObject(record.payload, 'event.payload'),
    workflowSequence: positiveSequence(record.workflowSequence, 'event.workflowSequence'),
    runSequence: positiveSequence(record.runSequence, 'event.runSequence'),
    persistedAt: isoTimestamp(record.persistedAt, 'event.persistedAt'),
  })
}

const parseEventArray = (
  value: unknown,
  workflowId: string,
  maximumEvents: number,
  label: string,
): readonly WorkflowRuntimeEventEnvelope[] => {
  if (!Array.isArray(value)) throw new WorkflowRuntimeIpcValidationError(`${label} must be an array.`)
  if (value.length > maximumEvents) {
    throw new WorkflowRuntimeIpcValidationError(`${label} must not contain more than ${maximumEvents} events.`)
  }
  return Object.freeze(value.map((event) => parseWorkflowRuntimeEventEnvelope(event, { workflowId })))
}

const assertContinuousEvents = (
  events: readonly WorkflowRuntimeEventEnvelope[],
  afterSequence: number,
  label: string,
): number => {
  let expectedWorkflowSequence = afterSequence + 1
  const lastRunSequence = new Map<string, number>()
  for (const event of events) {
    if (event.workflowSequence !== expectedWorkflowSequence) {
      throw new WorkflowRuntimeIpcValidationError(`${label} contains a workflow sequence gap or out-of-order event.`)
    }
    expectedWorkflowSequence += 1
    const previousRunSequence = lastRunSequence.get(event.runId)
    if (previousRunSequence !== undefined && event.runSequence !== previousRunSequence + 1) {
      throw new WorkflowRuntimeIpcValidationError(`${label} contains a run sequence gap or out-of-order event.`)
    }
    lastRunSequence.set(event.runId, event.runSequence)
  }
  return events.at(-1)?.workflowSequence ?? afterSequence
}

export const parseWorkflowRuntimeSnapshot = (
  value: unknown,
  expected: Readonly<{ workflowId?: string }> = {},
): WorkflowRuntimeSnapshotDto => {
  const record = exactRecord(
    value,
    ['workflowId', 'documentProjection', 'runs', 'artifacts', 'selections', 'lastSequence'],
    'runtime snapshot',
  )
  assertMaximumBytes(record, WORKFLOW_RUNTIME_LIMITS.snapshotBytes, 'runtime snapshot')
  const workflowId = identifier(record.workflowId, 'workflowId')
  if (expected.workflowId !== undefined && workflowId !== expected.workflowId) {
    throw new WorkflowRuntimeIpcValidationError('runtime snapshot belongs to another workflow.')
  }
  const documentProjection = safeJsonObject(record.documentProjection, 'runtime snapshot documentProjection')
  if (identifier(documentProjection.id, 'runtime snapshot documentProjection.id') !== workflowId) {
    throw new WorkflowRuntimeIpcValidationError('runtime snapshot document projection belongs to another workflow.')
  }
  const runs = ownedProjectionArray(record.runs, 'runtime snapshot runs', workflowId, ['id', 'workflowId', 'nodeId'])
  const runById = new Map(runs.map((run) => [run.id as string, run]))
  const artifacts = ownedProjectionArray(record.artifacts, 'runtime snapshot artifacts', workflowId, [
    'id',
    'runId',
    'workflowId',
    'nodeId',
  ])
  const artifactIds = new Set<string>()
  for (const artifact of artifacts) {
    const run = runById.get(artifact.runId as string)
    if (!run || run.nodeId !== artifact.nodeId) {
      throw new WorkflowRuntimeIpcValidationError('runtime snapshot artifact owner identity is invalid.')
    }
    artifactIds.add(artifact.id as string)
  }
  const selections = ownedProjectionArray(record.selections, 'runtime snapshot selections', workflowId, [
    'id',
    'workflowId',
    'nodeId',
  ])
  for (const selection of selections) {
    if (selection.runId !== undefined && !runById.has(identifier(selection.runId, 'selection.runId'))) {
      throw new WorkflowRuntimeIpcValidationError('runtime snapshot selection run identity is invalid.')
    }
    if (
      selection.artifactId !== undefined &&
      !artifactIds.has(identifier(selection.artifactId, 'selection.artifactId'))
    ) {
      throw new WorkflowRuntimeIpcValidationError('runtime snapshot selection artifact identity is invalid.')
    }
  }
  return Object.freeze({
    workflowId,
    documentProjection,
    runs: runs as unknown as readonly GenerationRun[],
    artifacts: artifacts as unknown as readonly GenerationArtifact[],
    selections: selections as unknown as readonly GenerationSelection[],
    lastSequence: nonNegativeSequence(record.lastSequence, 'lastSequence'),
  })
}

export const parseWorkflowEventPage = (
  value: unknown,
  expected: Readonly<{ workflowId?: string; afterSequence?: number }> = {},
): WorkflowEventPageDto => {
  const record = exactRecord(
    value,
    ['workflowId', 'afterSequence', 'lastSequence', 'events', 'hasMore', 'resyncRequired'],
    'event page',
  )
  assertMaximumBytes(record, WORKFLOW_RUNTIME_LIMITS.pageBytes, 'event page')
  const workflowId = identifier(record.workflowId, 'workflowId')
  const afterSequence = nonNegativeSequence(record.afterSequence, 'afterSequence')
  if (expected.workflowId !== undefined && workflowId !== expected.workflowId) {
    throw new WorkflowRuntimeIpcValidationError('event page belongs to another workflow.')
  }
  if (expected.afterSequence !== undefined && afterSequence !== expected.afterSequence) {
    throw new WorkflowRuntimeIpcValidationError('event page does not continue the requested cursor.')
  }
  const events = parseEventArray(record.events, workflowId, WORKFLOW_RUNTIME_LIMITS.pageEvents, 'event page events')
  const lastSequence = nonNegativeSequence(record.lastSequence, 'lastSequence')
  const hasMore = strictBoolean(record.hasMore, 'hasMore')
  const resyncRequired = strictBoolean(record.resyncRequired, 'resyncRequired')
  if (resyncRequired) {
    if (events.length > 0 || lastSequence !== afterSequence || hasMore) {
      throw new WorkflowRuntimeIpcValidationError('a resync event page must be empty and must not advance its cursor.')
    }
  } else {
    const actualLastSequence = assertContinuousEvents(events, afterSequence, 'event page')
    if (lastSequence !== actualLastSequence) {
      throw new WorkflowRuntimeIpcValidationError('event page lastSequence does not match its events.')
    }
    if (hasMore && events.length === 0) {
      throw new WorkflowRuntimeIpcValidationError('an empty event page cannot declare hasMore.')
    }
  }
  return Object.freeze({ workflowId, afterSequence, lastSequence, events, hasMore, resyncRequired })
}

export const parseWorkflowEventBatch = (
  value: unknown,
  expected: Readonly<{
    workflowId?: string
    subscriptionToken?: string
    afterSequence?: number
    maximumBytes?: number
    maximumEvents?: number
  }> = {},
): WorkflowEventBatchDto => {
  const record = exactRecord(
    value,
    ['subscriptionToken', 'workflowId', 'fromSequence', 'toSequence', 'events', 'resyncRequired'],
    'event batch',
  )
  const maximumBytes = Math.min(
    expected.maximumBytes ?? WORKFLOW_RUNTIME_LIMITS.batchBytesMaximum,
    WORKFLOW_RUNTIME_LIMITS.batchBytesMaximum,
  )
  if (!Number.isSafeInteger(maximumBytes) || maximumBytes < WORKFLOW_RUNTIME_LIMITS.batchBytesMinimum) {
    throw new WorkflowRuntimeIpcValidationError('event batch maximumBytes is invalid.')
  }
  assertMaximumBytes(record, maximumBytes, 'event batch')
  const subscriptionToken = identifier(record.subscriptionToken, 'subscriptionToken')
  const workflowId = identifier(record.workflowId, 'workflowId')
  const fromSequence = nonNegativeSequence(record.fromSequence, 'fromSequence')
  const toSequence = nonNegativeSequence(record.toSequence, 'toSequence')
  if (expected.subscriptionToken !== undefined && subscriptionToken !== expected.subscriptionToken) {
    throw new WorkflowRuntimeIpcValidationError('event batch has an unknown subscription token.')
  }
  if (expected.workflowId !== undefined && workflowId !== expected.workflowId) {
    throw new WorkflowRuntimeIpcValidationError('event batch belongs to another workflow.')
  }
  if (expected.afterSequence !== undefined && fromSequence !== expected.afterSequence) {
    throw new WorkflowRuntimeIpcValidationError('event batch does not continue the subscription cursor.')
  }
  const maximumEvents =
    expected.maximumEvents === undefined
      ? WORKFLOW_RUNTIME_LIMITS.batchEvents
      : boundedPositiveInteger(expected.maximumEvents, 'maximumEvents', WORKFLOW_RUNTIME_LIMITS.batchEvents)
  const events = parseEventArray(record.events, workflowId, maximumEvents, 'event batch events')
  const resyncRequired = strictBoolean(record.resyncRequired, 'resyncRequired')
  if (resyncRequired) {
    if (events.length > 0 || toSequence !== fromSequence) {
      throw new WorkflowRuntimeIpcValidationError('a resync event batch must be empty and must not advance its cursor.')
    }
  } else {
    if (events.length === 0) {
      throw new WorkflowRuntimeIpcValidationError('a normal event batch must contain at least one event.')
    }
    const actualToSequence = assertContinuousEvents(events, fromSequence, 'event batch')
    if (toSequence !== actualToSequence) {
      throw new WorkflowRuntimeIpcValidationError('event batch toSequence does not match its events.')
    }
  }
  return Object.freeze({
    subscriptionToken,
    workflowId,
    fromSequence,
    toSequence,
    events,
    resyncRequired,
  })
}
