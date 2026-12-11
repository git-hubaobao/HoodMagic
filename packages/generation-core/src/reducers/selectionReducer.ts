import { GenerationDomainError, generationInvariant } from '../errors'
import type { GenerationSelection, GenerationSelectionCandidate } from '../selection'

export type GenerationSelectionCommand =
  | Readonly<{ type: 'successful_outputs_observed'; candidates: readonly GenerationSelectionCandidate[]; at: string }>
  | Readonly<{ type: 'pin_output'; candidate: GenerationSelectionCandidate; at: string }>
  | Readonly<{ type: 'artifact_missing'; artifactId: string; at: string }>
  | Readonly<{ type: 'clear_output'; at: string }>
  | Readonly<{ type: 'resume_auto'; at: string }>

const candidateBelongsToSelection = (
  selection: GenerationSelection,
  candidate: GenerationSelectionCandidate,
): boolean => candidate.workflowId === selection.workflowId && candidate.nodeId === selection.nodeId

const compareRunOrder = (left: GenerationSelectionCandidate, right: GenerationSelectionCandidate): number => {
  if (left.submissionSequence !== right.submissionSequence) return left.submissionSequence - right.submissionSequence
  const timeDifference = Date.parse(left.acceptedAt) - Date.parse(right.acceptedAt)
  if (Number.isFinite(timeDifference) && timeDifference !== 0) return timeDifference
  return left.runId.localeCompare(right.runId)
}

const compareOutputOrder = (left: GenerationSelectionCandidate, right: GenerationSelectionCandidate): number => {
  if (left.isPrimary !== right.isPrimary) return left.isPrimary ? -1 : 1
  if (left.outputIndex !== right.outputIndex) return left.outputIndex - right.outputIndex
  return left.artifactId.localeCompare(right.artifactId)
}

export const chooseLatestSuccessfulOutput = (
  selection: GenerationSelection,
  candidates: readonly GenerationSelectionCandidate[],
): GenerationSelectionCandidate | undefined => {
  const eligible = candidates.filter(
    (candidate) =>
      candidateBelongsToSelection(selection, candidate) && candidate.runStatus === 'succeeded' && candidate.resolvable,
  )
  if (eligible.length === 0) return undefined
  const latestRun = [...eligible].sort(compareRunOrder).at(-1)
  if (!latestRun) return undefined
  return eligible.filter((candidate) => candidate.runId === latestRun.runId).sort(compareOutputOrder)[0]
}

const isNewerThanSelection = (candidate: GenerationSelectionCandidate, selection: GenerationSelection): boolean => {
  if (candidate.runId === selection.runId) return false
  if (selection.submissionSequence !== undefined) return candidate.submissionSequence > selection.submissionSequence
  if (selection.acceptedAt) {
    const difference = Date.parse(candidate.acceptedAt) - Date.parse(selection.acceptedAt)
    if (Number.isFinite(difference) && difference !== 0) return difference > 0
  }
  return true
}

const selectCandidate = (
  selection: GenerationSelection,
  candidate: GenerationSelectionCandidate,
  policy: GenerationSelection['policy'],
  at: string,
): GenerationSelection =>
  Object.freeze({
    ...selection,
    policy,
    availability: 'available',
    runId: candidate.runId,
    artifactId: candidate.artifactId,
    submissionSequence: candidate.submissionSequence,
    acceptedAt: candidate.acceptedAt,
    revision: selection.revision + 1,
    hasNewerVersion: false,
    updatedAt: at,
  })

export const reduceGenerationSelection = (
  selection: GenerationSelection,
  expectedRevision: number,
  command: GenerationSelectionCommand,
): GenerationSelection => {
  if (selection.revision !== expectedRevision) {
    throw new GenerationDomainError('revision_conflict', 'Generation selection revision does not match.', {
      expectedRevision,
      actualRevision: selection.revision,
    })
  }
  generationInvariant(command.at.trim().length > 0, 'selection_invariant', 'Selection transition time is required.')

  if (command.type === 'successful_outputs_observed') {
    if (selection.availability === 'missing') return selection
    const candidate = chooseLatestSuccessfulOutput(selection, command.candidates)
    if (!candidate) return selection
    if (selection.policy === 'pinned') {
      if (!isNewerThanSelection(candidate, selection) || selection.hasNewerVersion) return selection
      return Object.freeze({
        ...selection,
        hasNewerVersion: true,
        revision: selection.revision + 1,
        updatedAt: command.at,
      })
    }
    if (!isNewerThanSelection(candidate, selection) && selection.availability === 'available') return selection
    return selectCandidate(selection, candidate, 'auto_latest_success', command.at)
  }

  if (command.type === 'pin_output') {
    if (!candidateBelongsToSelection(selection, command.candidate)) {
      throw new GenerationDomainError('selection_invariant', 'Pinned output belongs to another workflow or node.')
    }
    if (command.candidate.runStatus !== 'succeeded' || !command.candidate.resolvable) {
      throw new GenerationDomainError('selection_invariant', 'Only a resolvable succeeded output can be pinned.')
    }
    if (
      selection.policy === 'pinned' &&
      selection.availability === 'available' &&
      selection.runId === command.candidate.runId &&
      selection.artifactId === command.candidate.artifactId
    ) {
      return selection
    }
    return selectCandidate(selection, command.candidate, 'pinned', command.at)
  }

  if (command.type === 'artifact_missing') {
    if (selection.artifactId !== command.artifactId || selection.availability === 'missing') return selection
    return Object.freeze({
      ...selection,
      availability: 'missing',
      hasNewerVersion: false,
      revision: selection.revision + 1,
      updatedAt: command.at,
    })
  }

  const clearSelection = (): GenerationSelection => {
    if (selection.policy === 'auto_latest_success' && selection.availability === 'none' && !selection.hasNewerVersion) {
      return selection
    }
    const {
      acceptedAt: _acceptedAt,
      artifactId: _artifactId,
      runId: _runId,
      submissionSequence: _sequence,
      ...rest
    } = selection
    return Object.freeze({
      ...rest,
      policy: 'auto_latest_success',
      availability: 'none',
      hasNewerVersion: false,
      revision: selection.revision + 1,
      updatedAt: command.at,
    })
  }

  if (command.type === 'clear_output') return clearSelection()
  if (command.type === 'resume_auto') return clearSelection()
  throw new GenerationDomainError('selection_invariant', 'Generation selection command is invalid.')
}
