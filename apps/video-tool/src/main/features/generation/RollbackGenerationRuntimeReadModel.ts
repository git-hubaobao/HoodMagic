import type { GenerationArtifact, GenerationRun, GenerationSelection } from '@hoodmagic/generation-core'

import type { AtomicGenerationRuntimeProjection, GenerationRuntimeReadModel } from './GenerationRuntimeReadModel'

const mergeById = <T extends Readonly<{ id: string }>>(legacy: readonly T[], sqlite: readonly T[]): readonly T[] =>
  Object.freeze([...new Map([...legacy, ...sqlite].map((value) => [value.id, value])).values()])

const mergeSelections = (
  legacy: readonly GenerationSelection[],
  sqlite: readonly GenerationSelection[],
): readonly GenerationSelection[] =>
  Object.freeze([
    ...new Map(
      [...legacy, ...sqlite].map((selection) => [`${selection.workflowId}\u0000${selection.nodeId}`, selection]),
    ).values(),
  ])

export class RollbackGenerationRuntimeReadModel implements GenerationRuntimeReadModel {
  constructor(
    private readonly legacyBackup: GenerationRuntimeReadModel,
    private readonly sqliteProjection: GenerationRuntimeReadModel,
  ) {}

  async readAtomicProjection(workflowId: string): Promise<AtomicGenerationRuntimeProjection> {
    const [legacy, sqlite] = await Promise.all([
      this.legacyBackup.readAtomicProjection(workflowId),
      this.sqliteProjection.readAtomicProjection(workflowId),
    ])
    return Object.freeze({
      runs: mergeById<GenerationRun>(legacy.runs, sqlite.runs),
      artifacts: mergeById<GenerationArtifact>(legacy.artifacts, sqlite.artifacts),
      selections: mergeSelections(legacy.selections, sqlite.selections),
      watermark: Math.max(legacy.watermark, sqlite.watermark),
    })
  }

  readAtomicEventSlice(
    workflowId: string,
    afterSequence: number,
    limit: number,
  ): ReturnType<GenerationRuntimeReadModel['readAtomicEventSlice']> {
    return this.sqliteProjection.readAtomicEventSlice(workflowId, afterSequence, limit)
  }
}
