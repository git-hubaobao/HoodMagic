import { describe, expect, it } from 'vitest'
import { readCanvasViewState, writeCanvasViewState } from './canvasViewState'

describe('Canvas viewport local persistence round trip', () => {
  it.each([0.25, 0.35, 0.75, 1, 1.25, 2])(
    'preserves the actual React Flow zoom %s through restart with local view facts',
    (zoom) => {
      const values = new Map<string, string>()
      const storage = {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => {
          values.set(key, value)
        },
        removeItem: (key: string) => {
          values.delete(key)
        },
      }
      const viewport = { x: 170, y: -80, zoom }
      writeCanvasViewState(
        {
          workflowId: 'canvas-geometry',
          viewport,
          selectedNodeId: 'image-2',
          panelWidths: { assets: 340, inspector: 460 },
        },
        storage,
      )
      const restored = readCanvasViewState('canvas-geometry', { x: 0, y: 0, zoom: 1 }, storage)
      expect(restored.viewport).toEqual(viewport)
      expect(restored.selectedNodeId).toBe('image-2')
      expect(restored.panelWidths).toEqual({ assets: 340, inspector: 460 })
    },
  )
  it.each([0.249, 2.001, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects zoom %s outside the actual UI range',
    (zoom) => {
      const viewport = { x: 0, y: 0, zoom }
      expect(() => writeCanvasViewState({ workflowId: 'canvas-geometry', viewport })).toThrow()
    },
  )
})
