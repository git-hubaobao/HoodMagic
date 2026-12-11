import { describe, expect, it } from 'vitest'

import { getAssetGroupLibraryKind, getAssetLibraryKind, isVideoGenerationAsset, type AssetItem } from './assets'

const asset = (overrides: Partial<AssetItem> = {}): AssetItem => ({
  id: 'asset-1',
  name: 'Reference',
  assetUrl: 'asset://asset-1',
  assetType: 'Image',
  status: 'Active',
  ...overrides,
})

describe('asset library architecture', () => {
  it('keeps managed groups separate and treats legacy groups as virtual-human groups', () => {
    expect(getAssetGroupLibraryKind({ libraryKind: 'local' })).toBe('local')
    expect(getAssetGroupLibraryKind({ libraryKind: 'public_url' })).toBe('public_url')
    expect(getAssetGroupLibraryKind({})).toBe('virtual_human')
  })

  it('migrates legacy remote and local-file entries into the correct libraries', () => {
    expect(getAssetLibraryKind(asset())).toBe('virtual_human')
    expect(getAssetLibraryKind(asset({ sourceType: 'local_file' }))).toBe('local')
  })

  it('honors an explicit public URL or virtual human library marker', () => {
    expect(getAssetLibraryKind(asset({ libraryKind: 'public_url' }))).toBe('public_url')
    expect(
      getAssetLibraryKind(
        asset({
          sourceType: 'local_file',
          libraryKind: 'virtual_human',
        }),
      ),
    ).toBe('virtual_human')
  })

  it('keeps local-only bytes out of video generation while admitting active public and reviewed assets', () => {
    expect(isVideoGenerationAsset(asset({ libraryKind: 'local' }))).toBe(false)
    expect(isVideoGenerationAsset(asset({ libraryKind: 'public_url' }))).toBe(true)
    expect(isVideoGenerationAsset(asset({ libraryKind: 'virtual_human' }))).toBe(true)
    expect(
      isVideoGenerationAsset(
        asset({
          libraryKind: 'virtual_human',
          status: 'Processing',
        }),
      ),
    ).toBe(false)
  })
})
