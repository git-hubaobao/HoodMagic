import type { GenerationArtifact } from './artifact'
import type { GenerationRunStatus } from './domainTypes'
import { generationInvariant } from './errors'
import type { Clock } from './ports/Clock'
import type { IdGenerator } from './ports/IdGenerator'
import type { GenerationRun } from './run'

export type GenerationSelectionPolicy = 'auto_latest_success' | 'pinned'
export type GenerationSelectionAvailability = 'available' | 'missing' | 'none'

export type GenerationSelection = Readonly<{
  id: string
  workflowId: string
  nodeId: string
  policy: GenerationSelectionPolicy
  availability: GenerationSelectionAvailability
  revision: number
  hasNewerVersion: boolean
  runId?: string
  artifactId?: string
  submissionSequence?: number
  acceptedAt?: string
  updatedAt: string
}>

export type GenerationSelectionCandidate = Readonly<{
  workflowId: string
  nodeId: string
  runId: string
  artifactId: string
  runStatus: GenerationRunStatus
  submissionSequence: number
  acceptedAt: string
  outputIndex: number
  role: string
  isPrimary: boolean
  resolvable: boolean
}>

export const createGenerationSelection = (
  workflowId: string,
  nodeId: string,
  dependencies: Readonly<{ clock: Clock; ids: IdGenerator }>,
): GenerationSelection => {
  generationInvariant(workflowId.trim().length > 0, 'selection_invariant', 'Selection workflowId is required.')
  generationInvariant(nodeId.trim().length > 0, 'selection_invariant', 'Selection nodeId is required.')
  const id = dependencies.ids.nextId('selection')
  const updatedAt = dependencies.clock.now()
  generationInvariant(id.trim().length > 0, 'selection_invariant', 'Selection id is required.')
  generationInvariant(updatedAt.trim().length > 0, 'selection_invariant', 'Selection timestamp is required.')
  return Object.freeze({
    id,
    workflowId,
    nodeId,
    policy: 'auto_latest_success',
    availability: 'none',
    revision: 0,
    hasNewerVersion: false,
    updatedAt,
  })
}

export const selectionCandidateFrom = (
  run: GenerationRun,
  artifact: GenerationArtifact,
): GenerationSelectionCandidate => ({
  workflowId: run.workflowId,
  nodeId: run.nodeId,
  runId: run.id,
  artifactId: artifact.id,
  runStatus: run.status,
  submissionSequence: run.submissionSequence,
  acceptedAt: run.acceptedAt,
  outputIndex: artifact.outputIndex,
  role: artifact.role,
  isPrimary: artifact.isPrimary,
  resolvable: artifact.availability === 'available',
})
