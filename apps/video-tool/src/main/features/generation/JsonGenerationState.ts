import {
  assertArtifactInvariant,
  assertGenerationExecutionLease,
  assertRunArtifactInvariant,
  decideGenerationEventAppend,
  type GenerationArtifact,
  type GenerationExecutionLease,
  type GenerationRun,
  type GenerationSelection,
  immutableGenerationRunOutputSummary,
  immutableJsonSnapshot,
  isTerminalGenerationRun,
  projectSafeAudioContainerDiagnostic,
  type JsonObject,
  type NewGenerationRunEvent,
  type PersistedCommandClaim,
  type PersistedGenerationRunEvent,
} from '@hoodmagic/generation-core'

export type PersistedGenerationState = Readonly<{
  version: 3
  runs: readonly GenerationRun[]
  artifacts: readonly GenerationArtifact[]
  selections: readonly GenerationSelection[]
  events: readonly PersistedGenerationRunEvent[]
  claims: readonly PersistedCommandClaim[]
  leases: readonly GenerationExecutionLease[]
  providerTaskRoutingSnapshots: readonly PersistedProviderTaskRoutingSnapshot[]
}>

export type PersistedProviderTaskRoutingSnapshot = Readonly<{
  runId: string
  snapshot: JsonObject
}>

export type MutableGenerationState = {
  version: 3
  runs: GenerationRun[]
  artifacts: GenerationArtifact[]
  selections: GenerationSelection[]
  events: PersistedGenerationRunEvent[]
  claims: PersistedCommandClaim[]
  leases: GenerationExecutionLease[]
  providerTaskRoutingSnapshots: PersistedProviderTaskRoutingSnapshot[]
}

export const emptyGenerationState = (): MutableGenerationState => ({
  version: 3,
  runs: [],
  artifacts: [],
  selections: [],
  events: [],
  claims: [],
  leases: [],
  providerTaskRoutingSnapshots: [],
})

const requiredText = (value: unknown, label: string): void => {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required.`)
}

const migrateVersionOneEvents = (
  events: readonly unknown[],
  runs: readonly GenerationRun[],
): PersistedGenerationRunEvent[] => {
  const runSequences = new Map<string, number>()
  const runCorrelations = new Map(runs.map((run) => [run.id, run.commandId]))
  return events.map((value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Generation event must be an object.')
    }
    const legacy = structuredClone(value) as Record<string, unknown>
    const sequence = legacy.sequence
    if (!Number.isSafeInteger(sequence) || (sequence as number) < 1) {
      throw new Error('Legacy generation event sequence is invalid.')
    }
    requiredText(legacy.eventId, 'event.eventId')
    requiredText(legacy.workflowId, 'event.workflowId')
    requiredText(legacy.nodeId, 'event.nodeId')
    requiredText(legacy.runId, 'event.runId')
    requiredText(legacy.type, 'event.type')
    requiredText(legacy.occurredAt, 'event.occurredAt')
    const runId = legacy.runId as string
    const payload = legacy.payload
    const claimedCommandId =
      legacy.type === 'command.claimed' &&
      payload &&
      typeof payload === 'object' &&
      !Array.isArray(payload) &&
      typeof (payload as Record<string, unknown>).commandId === 'string'
        ? ((payload as Record<string, unknown>).commandId as string).trim()
        : ''
    if (claimedCommandId) runCorrelations.set(runId, claimedCommandId)
    const runSequence = (runSequences.get(runId) ?? 0) + 1
    runSequences.set(runId, runSequence)
    const { sequence: _legacySequence, ...event } = legacy
    return {
      ...(event as NewGenerationRunEvent),
      correlationId: runCorrelations.get(runId) ?? (legacy.eventId as string),
      workflowSequence: sequence as number,
      runSequence,
      persistedAt: legacy.occurredAt as string,
    }
  })
}

export const validateGenerationState = (state: MutableGenerationState): void => {
  const runIds = new Set<string>()
  for (const run of state.runs) {
    requiredText(run.id, 'run.id')
    requiredText(run.commandId, 'run.commandId')
    requiredText(run.commandFingerprint, 'run.commandFingerprint')
    requiredText(run.workflowId, 'run.workflowId')
    requiredText(run.nodeId, 'run.nodeId')
    requiredText(run.acceptedAt, 'run.acceptedAt')
    requiredText(run.updatedAt, 'run.updatedAt')
    if (runIds.has(run.id)) throw new Error(`Generation run is duplicated: ${run.id}`)
    runIds.add(run.id)
    if (!Number.isSafeInteger(run.revision) || run.revision < 0) throw new Error(`Run ${run.id} revision is invalid.`)
    if (!Number.isSafeInteger(run.submissionSequence) || run.submissionSequence < 0) {
      throw new Error(`Run ${run.id} submission sequence is invalid.`)
    }
    immutableJsonSnapshot(run.inputSnapshot)
    immutableJsonSnapshot(run.configurationSnapshot)
    if (run.outputSummary) immutableGenerationRunOutputSummary(run.outputSummary)
    if (new Set(run.artifactIds).size !== run.artifactIds.length) {
      throw new Error(`Run ${run.id} contains duplicate artifact ids.`)
    }
    if (isTerminalGenerationRun(run) && !run.completedAt) throw new Error(`Terminal run ${run.id} is incomplete.`)
    if (run.providerBinding) {
      requiredText(run.providerBinding.provider, `run ${run.id} provider`)
      requiredText(run.providerBinding.accountScope, `run ${run.id} accountScope`)
      requiredText(run.providerBinding.providerTaskId, `run ${run.id} providerTaskId`)
      requiredText(run.providerBinding.boundAt, `run ${run.id} boundAt`)
    }
  }

  const artifactIds = new Set<string>()
  for (const artifact of state.artifacts) {
    if (artifact.remoteAssetLinks !== undefined && !Array.isArray(artifact.remoteAssetLinks)) {
      throw new Error(`Generation artifact remote links are invalid: ${artifact.id}`)
    }
    assertArtifactInvariant(artifact)
    if (artifactIds.has(artifact.id)) throw new Error(`Generation artifact is duplicated: ${artifact.id}`)
    artifactIds.add(artifact.id)
    const run = state.runs.find((candidate) => candidate.id === artifact.runId)
    if (!run) throw new Error(`Artifact ${artifact.id} references an unknown run.`)
  }
  for (const run of state.runs) {
    assertRunArtifactInvariant(
      run,
      state.artifacts.filter((artifact) => artifact.runId === run.id),
    )
  }

  const selectionKeys = new Set<string>()
  for (const selection of state.selections) {
    requiredText(selection.id, 'selection.id')
    requiredText(selection.workflowId, 'selection.workflowId')
    requiredText(selection.nodeId, 'selection.nodeId')
    requiredText(selection.updatedAt, 'selection.updatedAt')
    if (!Number.isSafeInteger(selection.revision) || selection.revision < 0) {
      throw new Error(`Selection ${selection.id} revision is invalid.`)
    }
    const key = `${selection.workflowId}\u0000${selection.nodeId}`
    if (selectionKeys.has(key)) throw new Error(`Generation selection is duplicated: ${key}`)
    selectionKeys.add(key)
    if (selection.runId && !runIds.has(selection.runId)) {
      throw new Error(`Selection ${selection.id} references an unknown run.`)
    }
    if (selection.artifactId && !artifactIds.has(selection.artifactId)) {
      throw new Error(`Selection ${selection.id} references an unknown artifact.`)
    }
  }

  const observedEvents: PersistedGenerationRunEvent[] = []
  const runSequences = new Map<string, number>()
  let workflowSequence = 0
  for (const event of state.events) {
    requiredText(event.eventId, 'event.eventId')
    requiredText(event.workflowId, 'event.workflowId')
    requiredText(event.nodeId, 'event.nodeId')
    requiredText(event.runId, 'event.runId')
    requiredText(event.occurredAt, 'event.occurredAt')
    requiredText(event.persistedAt, 'event.persistedAt')
    requiredText(event.correlationId, 'event.correlationId')
    immutableJsonSnapshot(event.payload)
    const eventRun = state.runs.find((run) => run.id === event.runId)
    if (!eventRun) throw new Error(`Generation event references an unknown run: ${event.runId}.`)
    if (event.workflowId !== eventRun.workflowId || event.nodeId !== eventRun.nodeId) {
      throw new Error(`Generation event owner identity is invalid: ${event.eventId}.`)
    }
    if (event.workflowSequence !== workflowSequence + 1) {
      throw new Error('Generation workflow event sequence is not contiguous.')
    }
    const expectedRunSequence = (runSequences.get(event.runId) ?? 0) + 1
    if (event.runSequence !== expectedRunSequence) {
      throw new Error(`Generation run event sequence is not contiguous: ${event.runId}.`)
    }
    decideGenerationEventAppend(observedEvents, event)
    observedEvents.push(event)
    workflowSequence = event.workflowSequence
    runSequences.set(event.runId, event.runSequence)
  }

  const commandIds = new Set<string>()
  for (const claim of state.claims) {
    requiredText(claim.commandId, 'claim.commandId')
    requiredText(claim.fingerprint, 'claim.fingerprint')
    requiredText(claim.runId, 'claim.runId')
    requiredText(claim.claimedAt, 'claim.claimedAt')
    if (commandIds.has(claim.commandId)) throw new Error(`Generation command claim is duplicated: ${claim.commandId}`)
    if (!runIds.has(claim.runId)) throw new Error(`Command ${claim.commandId} references an unknown run.`)
    commandIds.add(claim.commandId)
  }

  const leasedRunIds = new Set<string>()
  for (const lease of state.leases) {
    assertGenerationExecutionLease(lease)
    if (leasedRunIds.has(lease.runId)) {
      throw new Error(`Generation execution lease is duplicated: ${lease.runId}`)
    }
    const run = state.runs.find((candidate) => candidate.id === lease.runId)
    if (!run || run.workflowId !== lease.workflowId) {
      throw new Error(`Generation execution lease references an unknown run: ${lease.runId}.`)
    }
    leasedRunIds.add(lease.runId)
  }

  const routingRunIds = new Set<string>()
  for (const routing of state.providerTaskRoutingSnapshots) {
    requiredText(routing.runId, 'providerTaskRoutingSnapshot.runId')
    if (routingRunIds.has(routing.runId)) {
      throw new Error(`Provider task routing snapshot is duplicated: ${routing.runId}`)
    }
    const run = state.runs.find((candidate) => candidate.id === routing.runId)
    if (!run) throw new Error(`Provider task routing snapshot references an unknown run: ${routing.runId}`)
    if (!run.providerBinding) {
      throw new Error(`Provider task routing snapshot is unbound: ${routing.runId}`)
    }
    immutableJsonSnapshot(routing.snapshot)
    routingRunIds.add(routing.runId)
  }
}

export const parseGenerationState = (value: unknown): MutableGenerationState => {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Generation state must be an object.')
  const record = value as Record<string, unknown>
  if (
    (record.version !== 1 && record.version !== 2 && record.version !== 3) ||
    !Array.isArray(record.runs) ||
    !Array.isArray(record.artifacts) ||
    !Array.isArray(record.selections) ||
    !Array.isArray(record.events) ||
    !Array.isArray(record.claims) ||
    (record.leases !== undefined && !Array.isArray(record.leases)) ||
    (record.providerTaskRoutingSnapshots !== undefined && !Array.isArray(record.providerTaskRoutingSnapshots))
  ) {
    throw new Error('Generation state schema is invalid.')
  }
    const runs = (structuredClone(record.runs) as GenerationRun[]).map((run) => ({
      ...run,
      ...(run.outputSummary ? { outputSummary: immutableGenerationRunOutputSummary(run.outputSummary) } : {}),
      ...(run.error ? { error: projectSafeAudioContainerDiagnostic(run.error) } : {}),
    }))
  const state: MutableGenerationState = {
    version: 3,
    runs,
    artifacts: structuredClone(record.artifacts) as GenerationArtifact[],
    selections: structuredClone(record.selections) as GenerationSelection[],
    events:
      record.version === 1
        ? migrateVersionOneEvents(record.events, runs)
        : (structuredClone(record.events) as PersistedGenerationRunEvent[]),
    claims: structuredClone(record.claims) as PersistedCommandClaim[],
    leases: Array.isArray(record.leases) ? (structuredClone(record.leases) as GenerationExecutionLease[]) : [],
    providerTaskRoutingSnapshots: Array.isArray(record.providerTaskRoutingSnapshots)
      ? (structuredClone(record.providerTaskRoutingSnapshots) as PersistedProviderTaskRoutingSnapshot[])
      : [],
  }
  state.artifacts = state.artifacts.map((artifact) => ({
    ...artifact,
    remoteAssetLinks: artifact.remoteAssetLinks ?? [],
  }))
  validateGenerationState(state)
  return state
}
