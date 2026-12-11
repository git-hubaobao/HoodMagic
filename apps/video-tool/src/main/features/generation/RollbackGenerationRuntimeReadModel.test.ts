import { describe, expect, it } from 'vitest'

import type { GenerationRuntimeReadModel } from './GenerationRuntimeReadModel'
import { RollbackGenerationRuntimeReadModel } from './RollbackGenerationRuntimeReadModel'

const model = (
  projection: Awaited<ReturnType<GenerationRuntimeReadModel['readAtomicProjection']>>,
): GenerationRuntimeReadModel => ({
  readAtomicProjection: async () => projection,
  readAtomicEventSlice: async () => ({ events: [], watermark: projection.watermark }),
})

describe('RollbackGenerationRuntimeReadModel', () => {
  it('keeps the immutable legacy backup visible while preferring SQLite V2 projections', async () => {
    const legacyRun = { id: 'run-legacy', workflowId: 'workflow-1' }
    const sqliteRun = { id: 'run-sqlite', workflowId: 'workflow-1' }
    const replacedRun = { id: 'run-legacy', workflowId: 'workflow-1', revision: 2 }
    const readModel = new RollbackGenerationRuntimeReadModel(
      model({
        runs: [legacyRun] as never,
        artifacts: [],
        selections: [],
        watermark: 4,
      }),
      model({
        runs: [replacedRun, sqliteRun] as never,
        artifacts: [],
        selections: [],
        watermark: 8,
      }),
    )

    await expect(readModel.readAtomicProjection('workflow-1')).resolves.toMatchObject({
      runs: [replacedRun, sqliteRun],
      watermark: 8,
    })
  })
})
