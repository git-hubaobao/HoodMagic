export type WorkflowSelectionPolicy = 'auto_latest_success' | 'pinned'

export type WorkflowSelectableRunStatus =
  | 'preparing'
  | 'submitting'
  | 'queued'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'expired'
  | 'interrupted'
  | 'unknown'

export type WorkflowOutputCandidate = Readonly<{
  runId: string
  artifactId: string
  status: WorkflowSelectableRunStatus
  acceptedAt: string
  submissionSequence?: number
  outputIndex: number
  role?: string
  /** Main-authored content identity for exact binding checks. */
  contentIdentity?: string
  isPrimary?: boolean
  resolvable: boolean
}>

export type WorkflowOutputSelection = Readonly<{
  policy: WorkflowSelectionPolicy
  runId?: string
  artifactId?: string
  acceptedAt?: string
  submissionSequence?: number
  /** Selection identity is carried forward when the store has it. */
  contentIdentity?: string
  availability: 'none' | 'available' | 'missing'
  hasNewerVersion: boolean
}>

export type WorkflowEdgeBinding =
  | Readonly<{ mode: 'asset'; sourceNodeId: string; assetId: string; outputRole?: string }>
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
      contentIdentity?: string
      outputRole?: string
    }>

export const createAutoWorkflowSelection = (): WorkflowOutputSelection => ({
  policy: 'auto_latest_success',
  availability: 'none',
  hasNewerVersion: false,
})

const compareSubmissionOrder = (left: WorkflowOutputCandidate, right: WorkflowOutputCandidate): number => {
  if (left.submissionSequence !== undefined && right.submissionSequence !== undefined) {
    return left.submissionSequence - right.submissionSequence
  }
  const timestampDelta = Date.parse(left.acceptedAt) - Date.parse(right.acceptedAt)
  if (Number.isFinite(timestampDelta) && timestampDelta !== 0) return timestampDelta
  return left.runId.localeCompare(right.runId)
}

export const choosePrimaryWorkflowOutput = (
  candidates: readonly WorkflowOutputCandidate[],
): WorkflowOutputCandidate | undefined => {
  const selectable = candidates.filter((candidate) => candidate.status === 'succeeded' && candidate.resolvable)
  const latest = selectable.reduce<WorkflowOutputCandidate | undefined>(
    (current, candidate) => (!current || compareSubmissionOrder(candidate, current) > 0 ? candidate : current),
    undefined,
  )
  if (!latest) return undefined
  return selectable
    .filter((candidate) => candidate.runId === latest.runId)
    .sort((left, right) => {
      if (left.isPrimary !== right.isPrimary) return left.isPrimary ? -1 : 1
      if (left.outputIndex !== right.outputIndex) return left.outputIndex - right.outputIndex
      return left.artifactId.localeCompare(right.artifactId)
    })[0]
}

const compareCandidateToSelection = (
  candidate: WorkflowOutputCandidate,
  selection: WorkflowOutputSelection,
): number => {
  if (candidate.submissionSequence !== undefined && selection.submissionSequence !== undefined) {
    return candidate.submissionSequence - selection.submissionSequence
  }
  const timestampDelta = Date.parse(candidate.acceptedAt) - Date.parse(selection.acceptedAt ?? '')
  if (Number.isFinite(timestampDelta) && timestampDelta !== 0) return timestampDelta
  return candidate.runId.localeCompare(selection.runId ?? '')
}

export const applySuccessfulWorkflowOutputs = (
  current: WorkflowOutputSelection,
  candidates: readonly WorkflowOutputCandidate[],
): WorkflowOutputSelection => {
  const next = choosePrimaryWorkflowOutput(candidates)
  if (!next) return current

  if (current.policy === 'pinned') {
    const isNewer = current.runId !== next.runId && compareCandidateToSelection(next, current) > 0
    return isNewer ? { ...current, hasNewerVersion: true } : current
  }

  if (current.runId && current.acceptedAt && compareCandidateToSelection(next, current) <= 0) {
    return current
  }

  return {
    policy: 'auto_latest_success',
    runId: next.runId,
    artifactId: next.artifactId,
    acceptedAt: next.acceptedAt,
    ...(next.submissionSequence === undefined ? {} : { submissionSequence: next.submissionSequence }),
    ...(next.contentIdentity === undefined ? {} : { contentIdentity: next.contentIdentity }),
    availability: 'available',
    hasNewerVersion: false,
  }
}

export const pinWorkflowOutput = (candidate: WorkflowOutputCandidate): WorkflowOutputSelection | undefined => {
  if (candidate.status !== 'succeeded' || !candidate.resolvable) return undefined
  return {
    policy: 'pinned',
    runId: candidate.runId,
    artifactId: candidate.artifactId,
    acceptedAt: candidate.acceptedAt,
    ...(candidate.submissionSequence === undefined ? {} : { submissionSequence: candidate.submissionSequence }),
    ...(candidate.contentIdentity === undefined ? {} : { contentIdentity: candidate.contentIdentity }),
    availability: 'available',
    hasNewerVersion: false,
  }
}

export const markWorkflowSelectionMissing = (
  selection: WorkflowOutputSelection,
  artifactId: string,
): WorkflowOutputSelection =>
  selection.artifactId === artifactId ? { ...selection, availability: 'missing', hasNewerVersion: false } : selection

export const resolveWorkflowEdgeBinding = (
  binding: WorkflowEdgeBinding,
  activeSelection: WorkflowOutputSelection | undefined,
  candidates: readonly WorkflowOutputCandidate[],
): WorkflowOutputCandidate | undefined => {
  const identity =
    binding.mode === 'pinned'
      ? { runId: binding.runId, artifactId: binding.artifactId, contentIdentity: binding.contentIdentity }
      : activeSelection?.availability === 'available' && activeSelection.runId && activeSelection.artifactId
        ? {
            runId: activeSelection.runId,
            artifactId: activeSelection.artifactId,
            contentIdentity: activeSelection.contentIdentity,
          }
        : undefined
  if (!identity) return undefined
  return candidates.find(
    (candidate) =>
      candidate.runId === identity.runId &&
      candidate.artifactId === identity.artifactId &&
      candidate.status === 'succeeded' &&
      candidate.resolvable &&
      (!binding.outputRole || candidate.role === binding.outputRole),
  )
}

export const migrateWorkflowEdgeBinding = (sourceNodeId: string): WorkflowEdgeBinding => ({
  mode: 'follow_active',
  sourceNodeId,
})
