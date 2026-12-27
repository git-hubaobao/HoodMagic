import type { AssetItem } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { projectCanvasMediaWindowReferenceAssets } from './CanvasMediaAssetProjection'

function localAsset(assetType: AssetItem['assetType'], id = 'imported-reference'): AssetItem {
  return {
    id,
    name: `${assetType} reference`,
    assetType,
    status: 'Active',
    libraryKind: 'local',
    assetUrl: 'https://private-storage.invalid/signed?credential=secret',
    url: 'file:///C:/private/reference',
    localFilePath: 'C:/private/reference',
    contentHash: 'main-only-secret-hash',
    objectStorageKey: 'main-only-secret-key',
    rawStatus: 'raw-secret-provider-response',
    width: 160,
    height: 288,
    videoInputMediaFacts: {
      mimeType: 'video/mp4',
      sizeBytes: 1234,
      width: 160,
      height: 288,
      durationSeconds: 3,
    },
  }
}

describe('media-window owned local reference import', () => {
  it('keeps existing local, cloud and Volcano reference choices without exposing their transport addresses', () => {
    const legacyVolcano: AssetItem = { ...localAsset('Audio', 'legacy-volcano'), sourceType: 'remote' }
    delete legacyVolcano.libraryKind
    const items = projectCanvasMediaWindowReferenceAssets([
      localAsset('Image', 'local-reference'),
      { ...localAsset('Video', 'cloud-reference'), libraryKind: 'public_url', sourceType: 'remote' },
      { ...localAsset('Image', 'volcano-reference'), libraryKind: 'virtual_human', sourceType: 'remote' },
      legacyVolcano,
      { ...localAsset('Image', 'processing-reference'), status: 'Processing' },
    ])
    expect(items.map(({ id, assetType, libraryKind, assetUrl }) => ({ id, assetType, libraryKind, assetUrl }))).toEqual(
      [
        {
          id: 'local-reference',
          assetType: 'Image',
          libraryKind: 'local',
          assetUrl: 'hoodmagic-image://artifact/local-reference',
        },
        { id: 'cloud-reference', assetType: 'Video', libraryKind: 'public_url', assetUrl: 'asset://cloud-reference' },
        {
          id: 'volcano-reference',
          assetType: 'Image',
          libraryKind: 'virtual_human',
          assetUrl: 'asset://volcano-reference',
        },
        { id: 'legacy-volcano', assetType: 'Audio', libraryKind: 'virtual_human', assetUrl: 'asset://legacy-volcano' },
      ],
    )
    expect(items.map((item) => item.name)).toEqual([
      'Image reference',
      'Video reference',
      'Image reference',
      'Audio reference',
    ])
    expect(JSON.stringify(items)).not.toMatch(
      /secret|private|credential|localFilePath|contentHash|objectStorage|https:/u,
    )
  })

})
