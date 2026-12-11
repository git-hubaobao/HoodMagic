import type { ProviderBinding } from '../domainTypes'
import type { GenerationRunTransition } from '../reducers/runReducer'
import type { GenerationRun } from '../run'

export type NodeRunCursor = Readonly<{
  submissionSequence: number
  runId: string
}>

export type NodeRunPage = Readonly<{
  items: readonly GenerationRun[]
  nextCursor?: NodeRunCursor
}>

export interface RunRepository {
  getRun(runId: string): Promise<GenerationRun | undefined>
  insertRun(run: GenerationRun): Promise<void>
  transitionRun(runId: string, expectedRevision: number, transition: GenerationRunTransition): Promise<GenerationRun>
  listNodeRuns(workflowId: string, nodeId: string, cursor?: NodeRunCursor): Promise<NodeRunPage>
  findByProviderBinding(binding: ProviderBinding): Promise<GenerationRun | undefined>
}
