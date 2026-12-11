import { describe, expect, it, vi } from 'vitest'
import { ARK_ASSET_DRAFT_CHANNEL, type ArkAssetDraftRequest } from '../shared/ipc/arkAssetDrafts'
import { createArkAssetDraftApi } from './arkAssetDraftApi'
describe('Ark local draft preload bridge', () => {
  it('uses exactly one dedicated local-note channel for explicit operations', async () => {
    const snapshot = { models: [], drafts: [], selectedDraftId: null }
    const invoke = vi.fn(async () => snapshot)
    const api = createArkAssetDraftApi({ invoke })
    expect(Object.keys(api)).toEqual(['arkAssetDraftOperation'])
    expect(invoke).not.toHaveBeenCalled()
    for (const request of [
      { operation: 'availableModels' },
      { operation: 'list', modelConfigId: 'model' },
      { operation: 'addLocal', modelConfigId: 'model', label: 'note', assetUri: 'asset://id', mediaKind: 'image' },
      { operation: 'selectLocal', modelConfigId: 'model', draftId: null },
      { operation: 'removeLocal', modelConfigId: 'model', draftId: 'draft' },
    ] as ArkAssetDraftRequest[]) {
      expect(await api.arkAssetDraftOperation(request)).toBe(snapshot)
      expect(invoke).toHaveBeenLastCalledWith(ARK_ASSET_DRAFT_CHANNEL, request)
    }
  })
})
