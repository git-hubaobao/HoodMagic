import { expect, it } from 'vitest'
import { rejectCanvasCommand } from './canvasCommandOutcome'

it('preserves safe reference location without exposing cause text or paths', () => {
  const cause = Object.assign(new Error('private path and prompt'), { code: 'canvas_reference_invalid', stage: 'reference_validation', nodeId: 'target', edgeId: 'edge', field: 'edges.edge.binding', committed: false })
  try { rejectCanvasCommand('canvas_frame_dependency_invalid', 'frame_validation', cause) }
  catch (error) {
    expect(error).toMatchObject({ rejection: { code: 'canvas_reference_invalid', stage: 'reference_validation', nodeId: 'target', edgeId: 'edge', field: 'edges.edge.binding', committed: false, retryable: false } })
    expect(JSON.stringify(error)).not.toContain('private path')
  }
})
