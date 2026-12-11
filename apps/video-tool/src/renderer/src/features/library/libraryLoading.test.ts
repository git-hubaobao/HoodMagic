import { describe, expect, it, vi } from 'vitest'
import type { VideoToolApi } from '../../../../shared/video'
import type { AssetLibraryState } from '../../views/useAssetLibraryState'
import { createAssetLibraryActions } from '../../views/assetLibraryActions'
import { getCopy } from '../../i18n'
import { loadLocalAssetCatalog } from './legacyAssetCatalog'
import { libraryPreviewFailure } from './libraryPreviewStatus'
import { libraryCopy } from './libraryCopy'
import type { LibraryPreview } from '../../../../shared/workbench/libraryContracts'

const deferred = () => { let reject!: (reason: Error) => void; const promise = new Promise<never>((_, no) => { reject = no }); return { promise, reject } }
function fixture(language: 'zh' | 'en' = 'zh', selectedGroupId?: number) {
  const state = {
    assetRequestSequenceRef: { current: 0 }, groupRequestSequenceRef: { current: 0 },
    libraryKind: 'local', assetPageNumber: 1, selectedGroupId, uploadableGroups: [],
    setLoadingAssets: vi.fn(), setLoadingGroups: vi.fn(), setAssetLoadIssue: vi.fn(), setGroupLoadIssue: vi.fn(), setLoadedGroups: vi.fn(), setLoadedGroupCache: vi.fn(),
    setVisibleAssets: vi.fn(), setAssetPageNumber: vi.fn(), setAssetListMetadata: vi.fn(), setSelectedGroupId: vi.fn(), setSelectedUploadGroupId: vi.fn(),
  } as unknown as AssetLibraryState
  const api = { listAssets: vi.fn(), listAssetGroups: vi.fn() } as unknown as VideoToolApi
  const onError = vi.fn(), t = getCopy(language).assets
  const actions = createAssetLibraryActions({ api, state, groups: [], language, t, libraryCopy: t.library, onRefresh: async () => {}, onToast: vi.fn(), onError })
  return { actions, state, api, onError }
}
describe('owned asset loading and preview errors', () => {
  it('clears a selected local group from the next All assets request', async () => {
    const f = fixture('en', 7)
    vi.mocked(f.api.listAssets).mockResolvedValue({ items: [], rejectedItems: [], pageNumber: 1, pageSize: 24, totalCount: 0 })
    await f.actions.loadAssetsForGroup(7, 'local', { pageNumber: 2 })
    expect(f.api.listAssets).toHaveBeenLastCalledWith(expect.objectContaining({ groupId: 7 }))
    f.actions.selectGroup(undefined)
    expect(f.api.listAssets).toHaveBeenLastCalledWith({ libraryKind: 'local' })
    expect(f.state.setSelectedGroupId).toHaveBeenLastCalledWith(undefined)
    await vi.waitFor(() => expect(f.state.setLoadingAssets).toHaveBeenLastCalledWith(false))
  })
  it('never asks the portrait service for startup/reference catalog loading', async () => {
    const groups = vi.fn(async (_libraryKind?: string) => ({ groups: [], cache: { source: 'persistent' } }))
    const assets = vi.fn(async () => ({ items: [] }))
    await loadLocalAssetCatalog({ listAssetGroups: groups, listAssets: assets } as unknown as VideoToolApi)
    expect(groups.mock.calls.map((args) => args[0])).toEqual(['local', 'public_url'])
    expect(assets).toHaveBeenCalledWith({ libraryKind: 'all' })
  })
  it('publishes local list failure locally instead of creating a global persistent toast', async () => {
    const f = fixture()
    vi.mocked(f.api.listAssets).mockRejectedValueOnce(new Error('fixture service failure'))
    await f.actions.loadAssetsForGroup()
    expect(f.state.setAssetLoadIssue).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'local-directory', message: expect.stringContaining('本地目录') }))
    expect(f.onError).not.toHaveBeenCalled()
    expect(f.state.setLoadingAssets).toHaveBeenLastCalledWith(false)
  })
  it('retains valid items while reporting quarantined local records in the local status area', async () => {
    const f = fixture()
    const items = [{ id: 'accepted-portrait', libraryKind: 'local', name: 'Accepted' }]
    vi.mocked(f.api.listAssets).mockResolvedValueOnce({ items, rejectedItems: [{ id: 'invalid-portrait' }], pageNumber: 1, pageSize: 60, totalCount: 2 } as unknown as Awaited<ReturnType<VideoToolApi['listAssets']>>)
    await f.actions.loadAssetsForGroup()
    const update = vi.mocked(f.state.setVisibleAssets).mock.calls[0]![0]
    expect(typeof update === 'function' ? update([]) : update).toEqual(items)
    expect(f.state.setAssetLoadIssue).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'local-directory', message: expect.stringContaining('1') }))
    expect(f.onError).not.toHaveBeenCalled()
  })
  it.each(['zh', 'en'] as const)('localizes list/group error sources in %s without a global toast', async language => {
    const f = fixture(language), t = getCopy(language).assets.library
    vi.mocked(f.api.listAssets).mockRejectedValue(new Error('fixture failure'))
    for (const [kind, source] of [['local', 'local-directory'], ['public_url', 'public-directory'], ['local', 'local-directory']] as const) {
      await f.actions.loadAssetsForGroup(undefined, kind)
      expect(f.state.setAssetLoadIssue).toHaveBeenLastCalledWith(expect.objectContaining({ source, message: expect.stringContaining(t.loadIssueSources[source]) }))
    }
    expect(f.onError).not.toHaveBeenCalled()
  })
  it('drops a delayed asset failure after the page request sequence has been invalidated', async () => {
    const f = fixture(), late = deferred()
    vi.mocked(f.api.listAssets).mockReturnValueOnce(late.promise)
    const work = f.actions.loadAssetsForGroup()
    f.state.assetRequestSequenceRef.current += 1
    vi.mocked(f.state.setAssetLoadIssue).mockClear(); vi.mocked(f.state.setLoadingAssets).mockClear()
    late.reject(new Error('late failure')); await work
    expect(f.state.setAssetLoadIssue).not.toHaveBeenCalled()
    expect(f.state.setLoadingAssets).not.toHaveBeenCalled()
    expect(f.onError).not.toHaveBeenCalled()
  })
  it.each(['zh', 'en'] as const)('does not conflate preview/network errors and confirmed original absence in %s', (language) => {
    const t = libraryCopy[language], preview = { entry: { availability: 'available' }, kind: 'image' } as LibraryPreview
    expect(libraryPreviewFailure(preview, true, t)).toBe(t.previewAvailable)
    expect(libraryPreviewFailure({ ...preview, warning: 'remote-content' }, true, t)).toBe(t.remoteUnavailable)
    expect(libraryPreviewFailure({ ...preview, warning: 'unreadable-content' }, false, t)).toBe(t.originalUnreadable)
    expect(libraryPreviewFailure({ ...preview, warning: 'missing-content' }, false, t)).toBe(t.missingWarning)
  })
})
