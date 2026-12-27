import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('maps captured native gestures to single layer commands in a real renderer', async () => {
  const { result } = await runElectronRendererAudit<{ edits: unknown[]; crop: unknown; text: number[]; errors: string[] }>({
    label: 'photo-canvas', width: 800, height: 640, timeoutMs: 35_000,
    module: 'import "/src/renderer/src/features/photo-editor/PhotoCanvas.browser.tsx";',
  })
  expect(result.crop).toEqual({ x: 25, y: 35, width: 175, height: 165 })
  expect(result.text).toEqual([70, 75])
  expect(result.edits).toHaveLength(3)
  expect(result.edits[0]).toMatchObject({ type: 'stroke', layer: 2, points: [[30, 40], [120, 85]], erase: false })
  expect(result.edits[1]).toMatchObject({ type: 'stroke', layer: 2, points: [[20, 20]], erase: true })
  expect(result.edits[2]).toEqual({ type: 'moveLayer', layer: 2, dx: 30, dy: -25 })
  expect(result.errors).toEqual(['Select a visible pixel layer or create a new layer.'])
}, 45_000)
