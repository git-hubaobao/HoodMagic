import type { GenerationArtifact } from '../artifact'

export type GenerationMaterializationState = 'completed' | 'failed' | 'files_committed' | 'pending'

export type GenerationMaterializationJournalEntry = Readonly<{
  operationId: string
  workflowId: string
  runId: string
  nodeId: string
  operation: string
  state: GenerationMaterializationState
  artifacts: readonly GenerationArtifact[]
  attempts: number
  lastErrorCode?: string
  createdAt: string
  updatedAt: string
}>

export type StartGenerationMaterializationInput = Readonly<{
  operationId: string
  workflowId: string
  runId: string
  nodeId: string
  operation: string
  occurredAt: string
}>

export type TransitionGenerationMaterializationInput = Readonly<{
  operationId: string
  expectedState: GenerationMaterializationState
  state: GenerationMaterializationState
  occurredAt: string
  artifacts?: readonly GenerationArtifact[]
  lastErrorCode?: string
}>

/** Durable write-ahead boundary for filesystem materialization followed by repository commit. */
export interface GenerationMaterializationJournal {
  recordMaterializationStart(input: StartGenerationMaterializationInput): Promise<GenerationMaterializationJournalEntry>
  transitionMaterialization(
    input: TransitionGenerationMaterializationInput,
  ): Promise<GenerationMaterializationJournalEntry>
  listIncompleteMaterializations(limit?: number): Promise<readonly GenerationMaterializationJournalEntry[]>
}
