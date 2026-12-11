import { createPrimaryWorkflow, type CanvasCommandEnvelope } from '@hoodmagic/video-core'
import { expect, it, vi } from 'vitest'
import { invokeCanvasCommand } from './canvasCommandApi'

const command: CanvasCommandEnvelope = {
  commandId: 'lost',
  workflowId: createPrimaryWorkflow('preload').id,
  expectedGraphRevision: 0,
  operations: [{ type: 'move_nodes', positions: { 'prompt-1': { x: 1, y: 2 } } }],
}
it('treats transport interruption and corrupt replies as unknown while retaining typed Main rejections', async () => {
  await expect(
    invokeCanvasCommand(vi.fn().mockRejectedValue(new Error('internal path must not escape')), command),
  ).resolves.toEqual({ ok: false, unknown: { code: 'canvas_outcome_unknown' } })
  await expect(invokeCanvasCommand(vi.fn().mockResolvedValue(undefined), command)).resolves.toEqual({
    ok: false,
    unknown: { code: 'canvas_outcome_unknown' },
  })
  const response = {
    ok: false,
    rejected: { code: 'canvas_graph_invalid', stage: 'graph_validation', retryable: false },
  }
  await expect(invokeCanvasCommand(vi.fn().mockResolvedValue(response), command)).resolves.toEqual(response)
})
