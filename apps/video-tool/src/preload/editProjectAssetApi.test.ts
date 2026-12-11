import { describe, expect, it, vi } from 'vitest'
import { EDIT_PROJECT_ASSET_IPC } from '../shared/ipc/editProjectAssets'
import { createEditProjectAssetApi } from './editProjectAssetApi'

const mutation = { editProjectId: 'project', expectedRevision: 4, operationId: 'operation' }
const fixture = () => {
  const file = new File(['disk media'], 'asset.png')
  const path = 'C:\\容器\\asset.png'
  const invoke = vi.fn<Parameters<typeof createEditProjectAssetApi>[0]['invoke']>().mockResolvedValue(undefined)
  const getPathForFile = vi.fn((value: File) => { if (value !== file) throw new TypeError('disk File required'); return path })
  return { api: createEditProjectAssetApi({ invoke }, { getPathForFile }), invoke, getPathForFile, file, path }
}

describe('edit project asset preload', () => {
  it('opens picker without leaking forged paths and resolves a drop from an actual File', async () => {
    const f = fixture()
    await f.api.importEditProjectAssets({ ...mutation, ...{ files: ['C:\\private.png'] } })
    expect(f.invoke).toHaveBeenLastCalledWith(EDIT_PROJECT_ASSET_IPC.import, mutation)
    await f.api.importEditProjectAssets(mutation, [f.file])
    expect(f.getPathForFile).toHaveBeenCalledExactlyOnceWith(f.file)
    expect(f.invoke).toHaveBeenLastCalledWith(EDIT_PROJECT_ASSET_IPC.import, { ...mutation, files: [f.path] })
    await expect(f.api.importEditProjectAssets(mutation, ['C:\\private.png' as unknown as File])).rejects.toThrow('disk File required')
    f.getPathForFile.mockReturnValueOnce('')
    await expect(f.api.importEditProjectAssets(mutation, [f.file])).rejects.toThrow('disk_file_required')
    expect(f.invoke).toHaveBeenCalledTimes(2)
  })

  it('whitelists typed requests for source preview, reference, remove, and relink', async () => {
    const f = fixture(), target = { ...mutation, assetId: 'asset' }
    await f.api.getEditProjectAssetPreview(target)
    expect(f.invoke).toHaveBeenLastCalledWith(EDIT_PROJECT_ASSET_IPC.preview, { editProjectId: 'project', expectedRevision: 4, assetId: 'asset' })
    await f.api.referenceEditProjectAsset(target)
    expect(f.invoke).toHaveBeenLastCalledWith(EDIT_PROJECT_ASSET_IPC.reference, target)
    await f.api.removeEditProjectAsset(target)
    expect(f.invoke).toHaveBeenLastCalledWith(EDIT_PROJECT_ASSET_IPC.remove, target)
    await f.api.relinkEditProjectAsset(target, f.file)
    expect(f.invoke).toHaveBeenLastCalledWith(EDIT_PROJECT_ASSET_IPC.relink, { ...target, file: f.path })
    await f.api.relinkEditProjectAsset({ ...target, ...{ file: 'C:\\private.png' } })
    expect(f.invoke).toHaveBeenLastCalledWith(EDIT_PROJECT_ASSET_IPC.relink, target)
  })
})
