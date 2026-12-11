import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import { canvasGenerationDeletionImpact, shouldConfirmCanvasGenerationDeletion } from './canvasDestructiveActionPolicy'

const workflow = (): WorkflowDocument => createPrimaryWorkflow('destructive-policy', '2026-07-29T00:00:00.000Z')

describe('canvas destructive action policy', () => {
  it('ignores edges, asset nodes, and generation nodes without submitted runs', () => {
    const document = workflow()
    expect(canvasGenerationDeletionImpact(document, new Set(), [])).toBeUndefined()
    expect(canvasGenerationDeletionImpact(document, new Set(['prompt-1']), [])).toBeUndefined()

    const impact = canvasGenerationDeletionImpact(document, new Set(['video-1']), [])
    expect(impact).toEqual({
      activeRunCount: 0,
      generationNodeCount: 1,
      historicalRunCount: 0,
      nodeIds: ['video-1'],
    })
    expect(impact && shouldConfirmCanvasGenerationDeletion(impact)).toBe(false)
  })

  it('requires confirmation without treating undo as task cancellation', () => {
    const document = workflow()
    const impact = canvasGenerationDeletionImpact(document, new Set(['video-1']), [
      { nodeId: 'video-1', status: 'running' },
      { nodeId: 'video-1', status: 'succeeded' },
      { nodeId: 'prompt-1', status: 'running' },
    ])

    expect(impact).toEqual({
      activeRunCount: 1,
      generationNodeCount: 1,
      historicalRunCount: 2,
      nodeIds: ['video-1'],
    })
    expect(impact && shouldConfirmCanvasGenerationDeletion(impact)).toBe(true)
  })

  it.each(['cancelled', 'expired', 'failed', 'interrupted', 'succeeded'])(
    'treats %s as terminal but still preserves paid history',
    (status) => {
      const impact = canvasGenerationDeletionImpact(workflow(), new Set(['video-1']), [{ nodeId: 'video-1', status }])

      expect(impact?.activeRunCount).toBe(0)
      expect(impact?.historicalRunCount).toBe(1)
      expect(impact && shouldConfirmCanvasGenerationDeletion(impact)).toBe(true)
    },
  )
})
