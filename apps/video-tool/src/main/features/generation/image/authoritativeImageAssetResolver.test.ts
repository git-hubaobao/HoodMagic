import type { AssetItem } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import { createAuthoritativeImageAssetResolver } from './authoritativeImageAssetResolver'

const contentHash = 'a'.repeat(64)
const contentIdentity = `sha256:${contentHash}`

const remoteAsset = (overrides: Partial<AssetItem> = {}): AssetItem => ({
  id: 'asset-remote-image',
  name: 'Uploaded image',
  assetUrl: 'https://canvas-assets.example.test/uploads/asset-remote-image.png',
  // This is deliberately not used: Main must resolve the stable AssetItem
  // object address, never a secondary/signed provider response field.
  url: 'https://attacker.example.test/renderer-claim.png?signature=secret',
  assetType: 'Image',
  status: 'Active',
  sourceType: 'remote',
  libraryKind: 'public_url',
  mimeType: 'image/png',
  sizeBytes: 42,
  contentHash,
  objectStorageVendor: 'aliyun-oss',
  objectStorageBucket: 'canvas-assets',
  objectStorageKey: 'uploads/asset-remote-image.png',
  ...overrides,
})

describe('createAuthoritativeImageAssetResolver', () => {
  it('does not fetch retired provider resources when the local cache has no original', async () => {
    const asset = remoteAsset()
    const getRemoteAsset = vi.fn(async () => asset)
    const resolver = createAuthoritativeImageAssetResolver({
      readData: vi.fn(async () => ({ assetCache: { items: [] } }) as never),
      lookupOwnedArtifact: vi.fn(),
      resolveAssetConfig: vi.fn(async () => ({ baseUrl: 'https://assets.example.test', apiKey: 'credential' })),
      getRemoteAsset,
      isLocalAsset: vi.fn(() => false),
    })

    await expect(resolver(asset.id)).resolves.toBeUndefined()
    expect(getRemoteAsset).not.toHaveBeenCalled()
  })

  it('uses an exact verified public asset cache entry without requiring the optional HoodMagic asset provider', async () => {
    const asset = remoteAsset()
    const getRemoteAsset = vi.fn()
    const resolveAssetConfig = vi.fn(async () => {
      throw new Error('HoodMagic asset provider is not configured.')
    })
    const resolver = createAuthoritativeImageAssetResolver({
      readData: vi.fn(async () => ({ assetCache: { items: [asset] } }) as never),
      lookupOwnedArtifact: vi.fn(),
      resolveAssetConfig,
      getRemoteAsset,
      isLocalAsset: vi.fn(() => false),
    })

    await expect(resolver(asset.id)).resolves.toMatchObject({
      id: asset.id,
      contentIdentity,
      contentHash,
      remoteUrl: asset.assetUrl,
    })
    expect(resolveAssetConfig).not.toHaveBeenCalled()
    expect(getRemoteAsset).not.toHaveBeenCalled()
  })

  it.each([
    [
      'a missing hash',
      () => {
        const asset = remoteAsset()
        Reflect.deleteProperty(asset, 'contentHash')
        return asset
      },
    ],
    ['a non-public library kind', () => remoteAsset({ libraryKind: 'virtual_human' })],
    [
      'a signed remote locator',
      () => remoteAsset({ assetUrl: 'https://canvas-assets.example.test/input.png?signature=not-durable' }),
    ],
    ['an unsupported image MIME type', () => remoteAsset({ mimeType: 'image/gif' })],
  ])('rejects $name before presenting a remote transport to image staging', async (_name, createAsset) => {
    const resolver = createAuthoritativeImageAssetResolver({
      readData: vi.fn(async () => ({ assetCache: { items: [createAsset()] } }) as never),
      lookupOwnedArtifact: vi.fn(),
      resolveAssetConfig: vi.fn(async () => ({ baseUrl: 'https://assets.example.test', apiKey: 'credential' })),
      getRemoteAsset: vi.fn(async () => createAsset()),
      isLocalAsset: vi.fn(() => false),
    })

    await expect(resolver('asset-remote-image')).resolves.toBeUndefined()
  })
})
