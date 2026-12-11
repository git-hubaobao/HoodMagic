import type { AssetItem } from '@hoodmagic/video-core'
import { expect, it, vi } from 'vitest'
import { classifyCanvasPortraitAsset } from './canvasPortraitClassification'

it('sends only the Main-issued local asset identity and category', async () => {
  const api = { classifyWorkbenchAsset: vi.fn(async () => {}) }
  await classifyCanvasPortraitAsset(api, { id: 'saved' } as AssetItem)
  expect(api.classifyWorkbenchAsset).toHaveBeenCalledExactlyOnceWith({ assetId: 'saved', category: 'portrait' })
})
it('does not hide Main classification persistence errors', async () => {
  const api = { classifyWorkbenchAsset: vi.fn().mockRejectedValue(new Error('database unavailable')) }
  await expect(classifyCanvasPortraitAsset(api, { id: 'saved' } as AssetItem)).rejects.toThrow('database unavailable')
})
