import type { AssetItem } from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import type { TextLibraryItemSummary } from '../../../../../shared/video'
import { useCanvasSurfaceAssetList } from './useCanvasSurfaceAssetList'
import type { LibrarySelectionItem } from '../../library/librarySelectionCatalog'

const asset: AssetItem = {
  id: 'asset-1',
  name: 'Reference',
  url: 'hoodmagic-image://asset/reference',
  assetUrl: 'hoodmagic-image://asset/reference',
  assetType: 'Image',
  status: 'Active',
}

const text: TextLibraryItemSummary = {
  id: 'text-1',
  title: 'Brief',
  format: 'text/markdown',
  contentHash: 'hash',
  characterCount: 12,
  byteCount: 12,
  excerpt: 'Launch copy',
  createdAt: '2026-08-06T00:00:00.000Z',
  updatedAt: '2026-08-06T01:00:00.000Z',
}

const read = (
  filter: 'All' | 'Image' | 'Video' | 'Audio' | 'Text',
  bindingMediaType?: 'Image' | 'audio_prompt_material',
  libraryItems: readonly LibrarySelectionItem[] = [],
  assetSearch = '',
) => {
  let result: ReturnType<typeof useCanvasSurfaceAssetList> | undefined
  const Harness = () => {
    result = useCanvasSurfaceAssetList({
      assetBindingTarget:
        bindingMediaType === 'audio_prompt_material'
          ? { kind: 'audio_prompt_material', nodeId: 'audio-target', serializedPromptWithPlaceholder: 'Audio prompt' }
          : bindingMediaType
            ? { mediaType: bindingMediaType, nodeId: 'image-1' }
            : undefined,
      assetFilter: filter,
      assetSearch,
      libraryItems,
      assets: [
        asset,
        { ...asset, id: 'audio-1', assetType: 'Audio', name: 'Audio reference' },
        { ...asset, id: 'video-1', assetType: 'Video', name: 'Video reference' },
      ],
      textLibraryItems: [text],
    })
    return null
  }
  renderToStaticMarkup(createElement(Harness))
  if (!result) throw new Error('asset list hook did not render')
  return result
}

describe('Canvas text-library drawer view model', () => {
  it('includes local library originals once, preserving legacy text dragging and excluding text during binding', () => {
    const original: LibrarySelectionItem = {
      entry: { id: 'entry', title: 'Script.md', contentKind: 'text', source: { kind: 'managed_file', fileId: 'original' },
        revision: 3, availability: 'available', createdAt: text.createdAt, updatedAt: text.updatedAt },
      placement: { id: 'placement', entryId: 'entry', scope: { kind: 'local' }, folderId: 'folder', revision: 1 },
    }
    const items: LibrarySelectionItem[] = [
      original,
      { entry: { ...original.entry, id: 'legacy', source: { kind: 'text_item', textItemId: text.id } },
        placement: { ...original.placement, id: 'duplicate', entryId: 'legacy' } },
      { entry: original.entry, placement: { ...original.placement, id: 'cloud', scope: { kind: 'cloud', connectionId: 'remote' } } },
      { entry: original.entry, placement: { ...original.placement, id: 'trash', deletedAt: text.updatedAt } },
    ]
    expect(read('All', undefined, items).libraryCounts).toEqual({ All: 5, Image: 1, Video: 1, Audio: 1, Text: 2 })
    expect(read('Text', undefined, items).visibleLibraryItems).toEqual([{ kind: 'text', text }, { kind: 'library', item: original }])
    expect(read('All', undefined, items, ' SCRIPT ').visibleLibraryItems).toEqual([{ kind: 'library', item: original }])
    expect(read('All', 'Image', items).visibleLibraryItems).toEqual([{ kind: 'asset', asset }])
  })

  it('shows local and cloud placements once while preserving existing stable asset drag identities', () => {
    const makeItem = (id: string, cloud: boolean): LibrarySelectionItem => ({
      entry: { id: 'registered-original', title: 'Registered original', contentKind: 'image', source: { kind: 'legacy_asset', assetId: asset.id }, revision: 4, availability: cloud ? 'remote' : 'available', createdAt: text.createdAt, updatedAt: text.updatedAt },
      placement: { id, entryId: 'registered-original', scope: cloud ? { kind: 'cloud', connectionId: 'registered-cloud' } : { kind: 'local' }, folderId: null, revision: 2 },
    })
    const libraryItems = [makeItem('local-placement', false), makeItem('cloud-placement', true)]
    let result!: ReturnType<typeof useCanvasSurfaceAssetList>
    const Harness = () => { result = useCanvasSurfaceAssetList({ assetBindingTarget: undefined, assetFilter: 'All', assetSearch: '', assets: [asset], textLibraryItems: [], libraryItems }); return null }
    renderToStaticMarkup(createElement(Harness))
    expect(result.libraryCounts).toEqual({ All: 2, Image: 2, Video: 0, Audio: 0, Text: 0 })
    expect(result.visibleLibraryItems).toEqual(libraryItems.map(item => ({ kind: 'library', item, cachedAsset: asset })))
  })
  it('keeps Text separate while combining it only in the renderer All view', () => {
    const all = read('All')
    expect(all.libraryCounts).toEqual({ All: 4, Image: 1, Video: 1, Audio: 1, Text: 1 })
    expect(all.visibleLibraryItems.map((item) => item.kind)).toEqual(['asset', 'asset', 'asset', 'text'])
    expect(read('Text').visibleLibraryItems).toEqual([{ kind: 'text', text }])
    expect(read('Image').visibleLibraryItems).toEqual([{ kind: 'asset', asset }])
  })

  it('hides text entries during media binding without changing the media filter model', () => {
    const bound = read('Image', 'Image')
    expect(bound.visibleLibraryItems).toEqual([{ kind: 'asset', asset }])
  })

  it('projects audio-only entries for a prompt reference even when a stale All filter is selected', () => {
    const projected = read('All', 'audio_prompt_material')
    expect(projected.visibleLibraryItems).toEqual([
      { kind: 'asset', asset: expect.objectContaining({ id: 'audio-1', assetType: 'Audio' }) },
    ])
    expect(read('Audio', 'audio_prompt_material').visibleLibraryItems).toHaveLength(1)
  })
})
