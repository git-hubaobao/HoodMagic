import type {
  GenerationArtifact,
  GenerationRun,
  GenerationSelection,
  PersistedGenerationRunEvent,
} from '@hoodmagic/generation-core'

export type AtomicGenerationRuntimeProjection = Readonly<{
  runs: readonly GenerationRun[]
  artifacts: readonly GenerationArtifact[]
  selections: readonly GenerationSelection[]
  watermark: number
}>

export type AtomicGenerationRuntimeEventSlice = Readonly<{
  events: readonly PersistedGenerationRunEvent[]
  watermark: number
}>

export interface GenerationRuntimeReadModel {
  readAtomicProjection(workflowId: string): Promise<AtomicGenerationRuntimeProjection>
  readAtomicEventSlice(
    workflowId: string,
    afterSequence: number,
    limit: number,
  ): Promise<AtomicGenerationRuntimeEventSlice>
}
