import type { MediaKind, SubmittedBy } from './domainTypes'
import { generationOwnerForExecution, type GenerationOwner } from './owner'
import { GenerationDomainError, generationInvariant } from './errors'
import { canonicalJson, immutableJsonSnapshot, type JsonObject } from './json'

export type StartGenerationCommand = Readonly<{
  type: 'start_generation'
  commandId: string
  workflowId: string
  nodeId: string
  mediaKind: MediaKind
  /** Authored and authorized in Main, committed atomically with the accepted run. */
  owner?: GenerationOwner
  inputSnapshot: JsonObject
  configurationSnapshot: JsonObject
  graphSnapshot?: JsonObject
  retryMode?: RetryGenerationCommand['mode']
  retrySourceRunId?: string
  submittedBy: SubmittedBy
  expectedNodeRevision: number
}>

export type CancelGenerationCommand = Readonly<{
  type: 'cancel_generation'
  commandId: string
  runId: string
  reason: 'shutdown' | 'superseded' | 'user'
}>

export type PinGenerationArtifactCommand = Readonly<{
  type: 'pin_generation_artifact'
  commandId: string
  workflowId: string
  nodeId: string
  runId: string
  artifactId: string
  expectedSelectionRevision: number
}>

export type ResumeAutoGenerationSelectionCommand = Readonly<{
  type: 'resume_auto_generation_selection'
  commandId: string
  workflowId: string
  nodeId: string
  expectedSelectionRevision: number
}>

/**
 * Explicitly removes a currently selected Main-adopted uploaded asset. This
 * deliberately cannot be expressed as resume_auto because that command may
 * immediately select another historical output.
 */
export type ClearGenerationSelectionCommand = Readonly<{
  type: 'clear_generation_selection'
  reason?: 'text_document_edit'
  commandId: string
  workflowId: string
  nodeId: string
  expectedSelectionRevision: number
  expectedRunId: string
  expectedArtifactId: string
}>

export type RetryGenerationCommand =
  | Readonly<{
      type: 'retry_generation'
      commandId: string
      sourceRunId: string
      mode: 'same_snapshot'
    }>
  | Readonly<{
      type: 'retry_generation'
      commandId: string
      sourceRunId: string
      mode: 'current_node_configuration'
      inputSnapshot: JsonObject
      configurationSnapshot: JsonObject
      expectedNodeRevision: number
    }>

export type ReconcileGenerationResultCommand = Readonly<{
  type: 'reconcile_generation_result'
  commandId: string
  sourceRunId: string
}>

export type GenerationCommand =
  | StartGenerationCommand
  | CancelGenerationCommand
  | RetryGenerationCommand
  | ReconcileGenerationResultCommand
  | PinGenerationArtifactCommand
  | ResumeAutoGenerationSelectionCommand
  | ClearGenerationSelectionCommand

const nonBlank = (value: string, field: string): void => {
  generationInvariant(value.trim().length > 0, 'invalid_snapshot', `${field} must be non-empty.`, { field })
}

export const validateGenerationCommand = (command: GenerationCommand): void => {
  nonBlank(command.commandId, 'commandId')
  if (command.type === 'start_generation') {
    nonBlank(command.workflowId, 'workflowId')
    nonBlank(command.nodeId, 'nodeId')
    generationInvariant(
      Number.isSafeInteger(command.expectedNodeRevision) && command.expectedNodeRevision >= 0,
      'revision_conflict',
      'expectedNodeRevision must be a non-negative safe integer.',
    )
    immutableJsonSnapshot(command.inputSnapshot)
    immutableJsonSnapshot(command.configurationSnapshot)
    if (command.graphSnapshot) immutableJsonSnapshot(command.graphSnapshot)
    if (command.owner !== undefined) generationOwnerForExecution(command.owner, command)
    const hasRetryMode = command.retryMode !== undefined
    const hasRetrySource = command.retrySourceRunId !== undefined
    generationInvariant(
      hasRetryMode === hasRetrySource &&
        (command.submittedBy === 'retry' || command.submittedBy === 'recovery' || !hasRetryMode),
      'command_conflict',
      'Retry provenance must be complete and owned by a retry submission.',
    )
    if (command.retrySourceRunId) nonBlank(command.retrySourceRunId, 'retrySourceRunId')
    return
  }
  if (command.type === 'cancel_generation') {
    nonBlank(command.runId, 'runId')
    return
  }
  if (command.type === 'pin_generation_artifact') {
    nonBlank(command.workflowId, 'workflowId')
    nonBlank(command.nodeId, 'nodeId')
    nonBlank(command.runId, 'runId')
    nonBlank(command.artifactId, 'artifactId')
    generationInvariant(
      Number.isSafeInteger(command.expectedSelectionRevision) && command.expectedSelectionRevision >= 0,
      'revision_conflict',
      'expectedSelectionRevision must be a non-negative safe integer.',
    )
    return
  }
  if (command.type === 'resume_auto_generation_selection') {
    nonBlank(command.workflowId, 'workflowId')
    nonBlank(command.nodeId, 'nodeId')
    generationInvariant(
      Number.isSafeInteger(command.expectedSelectionRevision) && command.expectedSelectionRevision >= 0,
      'revision_conflict',
      'expectedSelectionRevision must be a non-negative safe integer.',
    )
    return
  }
  if (command.type === 'clear_generation_selection') {
    generationInvariant(
      command.reason === undefined || command.reason === 'text_document_edit',
      'selection_invariant',
      'Unsupported selection clear reason.',
    )
    nonBlank(command.workflowId, 'workflowId')
    nonBlank(command.nodeId, 'nodeId')
    nonBlank(command.expectedRunId, 'expectedRunId')
    nonBlank(command.expectedArtifactId, 'expectedArtifactId')
    generationInvariant(
      Number.isSafeInteger(command.expectedSelectionRevision) && command.expectedSelectionRevision >= 0,
      'revision_conflict',
      'expectedSelectionRevision must be a non-negative safe integer.',
    )
    return
  }
  if (command.type === 'reconcile_generation_result') {
    nonBlank(command.sourceRunId, 'sourceRunId')
    return
  }
  nonBlank(command.sourceRunId, 'sourceRunId')
  if (command.mode === 'current_node_configuration') {
    generationInvariant(
      Number.isSafeInteger(command.expectedNodeRevision) && command.expectedNodeRevision >= 0,
      'revision_conflict',
      'A current-configuration retry requires a non-negative expectedNodeRevision.',
    )
    immutableJsonSnapshot(command.inputSnapshot)
    immutableJsonSnapshot(command.configurationSnapshot)
  }
}

const commandFingerprintObject = (command: GenerationCommand): JsonObject => {
  if (command.type === 'start_generation') {
    return immutableJsonSnapshot({
      type: command.type,
      workflowId: command.workflowId,
      nodeId: command.nodeId,
      mediaKind: command.mediaKind,
      ...(command.owner === undefined ? {} : { owner: generationOwnerForExecution(command.owner, command) }),
      inputSnapshot: command.inputSnapshot,
      configurationSnapshot: command.configurationSnapshot,
      ...(command.retryMode ? { retryMode: command.retryMode, retrySourceRunId: command.retrySourceRunId } : {}),
      submittedBy: command.submittedBy,
      expectedNodeRevision: command.expectedNodeRevision,
    })
  }
  if (command.type === 'cancel_generation') {
    return immutableJsonSnapshot({ type: command.type, runId: command.runId, reason: command.reason })
  }
  if (command.type === 'pin_generation_artifact') {
    return immutableJsonSnapshot({
      type: command.type,
      workflowId: command.workflowId,
      nodeId: command.nodeId,
      runId: command.runId,
      artifactId: command.artifactId,
      expectedSelectionRevision: command.expectedSelectionRevision,
    })
  }
  if (command.type === 'resume_auto_generation_selection') {
    return immutableJsonSnapshot({
      type: command.type,
      workflowId: command.workflowId,
      nodeId: command.nodeId,
      expectedSelectionRevision: command.expectedSelectionRevision,
    })
  }
  if (command.type === 'clear_generation_selection') {
    return immutableJsonSnapshot({
      type: command.type,
      workflowId: command.workflowId,
      nodeId: command.nodeId,
      expectedSelectionRevision: command.expectedSelectionRevision,
      expectedRunId: command.expectedRunId,
      expectedArtifactId: command.expectedArtifactId,
      ...(command.reason ? { reason: command.reason } : {}),
    })
  }
  if (command.type === 'reconcile_generation_result') {
    return immutableJsonSnapshot({ type: command.type, sourceRunId: command.sourceRunId })
  }
  return immutableJsonSnapshot(
    command.mode === 'same_snapshot'
      ? { type: command.type, sourceRunId: command.sourceRunId, mode: command.mode }
      : {
          type: command.type,
          sourceRunId: command.sourceRunId,
          mode: command.mode,
          inputSnapshot: command.inputSnapshot,
          configurationSnapshot: command.configurationSnapshot,
          expectedNodeRevision: command.expectedNodeRevision,
        },
  )
}

export const generationCommandFingerprint = (command: GenerationCommand): string => {
  validateGenerationCommand(command)
  return canonicalJson(commandFingerprintObject(command))
}

export type PersistedCommandClaim = Readonly<{
  commandId: string
  fingerprint: string
  runId: string
  claimedAt: string
}>

export type CommandClaimDecision =
  | Readonly<{ kind: 'claim' }>
  | Readonly<{ kind: 'replay'; runId: string }>
  | Readonly<{ kind: 'conflict'; error: GenerationDomainError }>

export const decideCommandClaim = (
  existing: PersistedCommandClaim | undefined,
  commandId: string,
  fingerprint: string,
): CommandClaimDecision => {
  if (!existing) return { kind: 'claim' }
  if (existing.commandId === commandId && existing.fingerprint === fingerprint) {
    return { kind: 'replay', runId: existing.runId }
  }
  return {
    kind: 'conflict',
    error: new GenerationDomainError(
      'command_conflict',
      `Command ${commandId} was already claimed with a different fingerprint.`,
      { commandId },
    ),
  }
}
