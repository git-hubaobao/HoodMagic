import type { ProviderBinding } from './domainTypes'
import type { GenerationSelection, GenerationSelectionCandidate } from './selection'

export type { ProviderBinding } from './domainTypes'

export type WorkflowEdgeBinding =
  | Readonly<{
      mode: 'follow_active'
      sourceNodeId: string
      outputRole?: string
    }>
  | Readonly<{
      mode: 'pinned'
      sourceNodeId: string
      runId: string
      artifactId: string
      outputRole?: string
    }>

export const providerBindingKey = (binding: ProviderBinding): string =>
  `${binding.provider}\u0000${binding.accountScope}\u0000${binding.providerTaskId}`

export const sameProviderBinding = (left: ProviderBinding, right: ProviderBinding): boolean =>
  providerBindingKey(left) === providerBindingKey(right)

export const followActiveBinding = (sourceNodeId: string, outputRole?: string): WorkflowEdgeBinding => ({
  mode: 'follow_active',
  sourceNodeId,
  ...(outputRole ? { outputRole } : {}),
})

export const resolveWorkflowEdgeBinding = (
  workflowId: string,
  binding: WorkflowEdgeBinding,
  selection: GenerationSelection | undefined,
  candidates: readonly GenerationSelectionCandidate[],
): GenerationSelectionCandidate | undefined => {
  const identity =
    binding.mode === 'pinned'
      ? { runId: binding.runId, artifactId: binding.artifactId }
      : selection?.availability === 'available' && selection.runId && selection.artifactId
        ? { runId: selection.runId, artifactId: selection.artifactId }
        : undefined
  if (!identity) return undefined
  return candidates.find(
    (candidate) =>
      candidate.workflowId === workflowId &&
      candidate.nodeId === binding.sourceNodeId &&
      candidate.runId === identity.runId &&
      candidate.artifactId === identity.artifactId &&
      candidate.runStatus === 'succeeded' &&
      candidate.resolvable &&
      (!binding.outputRole || candidate.role === binding.outputRole),
  )
}

export type BoundInputSnapshot = Readonly<{
  sourceNodeId: string
  sourceRunId: string
  artifactId: string
  contentIdentity: string
  role: string
}>

export const compileBoundInputSnapshot = (
  workflowId: string,
  binding: WorkflowEdgeBinding,
  selection: GenerationSelection | undefined,
  candidates: readonly GenerationSelectionCandidate[],
  contentIdentityByArtifactId: Readonly<Record<string, string>>,
): BoundInputSnapshot | undefined => {
  const resolved = resolveWorkflowEdgeBinding(workflowId, binding, selection, candidates)
  if (!resolved) return undefined
  const contentIdentity = contentIdentityByArtifactId[resolved.artifactId]
  if (!contentIdentity?.trim()) return undefined
  return Object.freeze({
    sourceNodeId: binding.sourceNodeId,
    sourceRunId: resolved.runId,
    artifactId: resolved.artifactId,
    contentIdentity,
    role: resolved.role,
  })
}

export type SelectionChangeEffect = Readonly<{
  downstreamState: 'stale'
  shouldAutoRun: false
}>

export const selectionChangeEffect = (): SelectionChangeEffect => ({
  downstreamState: 'stale',
  shouldAutoRun: false,
})
