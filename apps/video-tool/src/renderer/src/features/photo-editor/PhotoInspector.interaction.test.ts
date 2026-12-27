import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps the native photo inspector aligned with layer IDs and tool parameters', async () => {
  const { result } = await runElectronRendererAudit<{ edits: unknown[]; restored: number }>({
    label: 'photo-inspector', width: 900, height: 780, timeoutMs: 35_000,
    module: 'import "/src/renderer/src/features/photo-editor/PhotoInspector.browser.tsx";',
  })
  expect(result.restored).toBe(1)
  expect(result.edits).toEqual([
    { type: 'reorderLayer', layer: 1, target: 2, position: 'below' },
    { type: 'duplicateLayer', layer: 1 },
    { type: 'deleteLayer', layer: 1 },
    { type: 'textStyle', layer: 1, size: 34,fontFamily:'Courier New' },
    { type: 'crop', x: 200, y: 20, width: 200, height: 140 },
    { type: 'shape', kind: 'star', x: 100, y: 75, width: 100, height: 150, color: '#202020' },
    { type: 'text', text: '可编辑',fontFamily:'Microsoft YaHei', x: 50, y: 80, size: 20, color: '#202020' },
    { type: 'brightnessContrast', brightness: -12, contrast: 0 },
    { type: 'flip', axis: 'vertical' },
    { type: 'newLayer', layer: 1 },
  ])
}, 45_000)
