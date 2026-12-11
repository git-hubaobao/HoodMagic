import { VideoProviderError } from '@hoodmagic/provider-adapters'
import type { AssetItem } from '@hoodmagic/video-core'
import { describe, expect, test, vi } from 'vitest'

import { RemoteAssetSubmissionUnknownError } from './assetPromotionTypes'
import { HoodMagicRemoteAssetPromotionAdapter } from './HoodMagicRemoteAssetPromotionAdapter'

const target = {
  provider: 'hoodmagic-assets',
  accountScope: 'credential-1',
  groupId: 7,
} as const

const item = (assetType: AssetItem['assetType'], overrides: Partial<AssetItem> = {}): AssetItem => ({
  id: `asset-${assetType.toLowerCase()}`,
  name: `${assetType} result`,
  assetUrl: `asset://asset-${assetType.toLowerCase()}`,
  assetType,
  status: 'Processing',
  groupId: target.groupId,
  libraryKind: 'virtual_human',
  sourceType: 'remote',
  ...overrides,
})

const adapter = (service: { createAsset: ReturnType<typeof vi.fn>; getAsset: ReturnType<typeof vi.fn> }) =>
  new HoodMagicRemoteAssetPromotionAdapter({
    service,
    resolveContext: vi.fn(async (accountScope) =>
      accountScope === target.accountScope
        ? {
            config: { baseUrl: 'https://api.example.com', apiKey: 'secret' },
            provider: target.provider,
            accountScope: target.accountScope,
          }
        : undefined,
    ),
  })

describe('HoodMagicRemoteAssetPromotionAdapter', () => {
  test.each(['Image', 'Video', 'Audio'] as const)('creates an exact %s asset identity', async (assetType) => {
    const created = item(assetType)
    const service = {
      createAsset: vi.fn(async () => created),
      getAsset: vi.fn(),
    }
    const port = adapter(service)

    await expect(
      port.create(target, {
        sourceUrl: `https://cdn.example.com/${assetType.toLowerCase()}`,
        assetType,
        name: `${assetType} result`,
        groupId: target.groupId,
      }),
    ).resolves.toEqual({
      id: created.id,
      assetType,
      groupId: target.groupId,
      status: 'Processing',
    })
  })

  test('maps transport and malformed-success create results to unknown outcome', async () => {
    const service = {
      createAsset: vi
        .fn()
        .mockRejectedValueOnce(new TypeError('socket closed'))
        .mockResolvedValueOnce(item('Image', { groupId: 8 })),
      getAsset: vi.fn(),
    }
    const port = adapter(service)
    const input = {
      sourceUrl: 'https://cdn.example.com/image.png',
      assetType: 'Image' as const,
      name: 'image',
      groupId: target.groupId,
    }

    await expect(port.create(target, input)).rejects.toBeInstanceOf(RemoteAssetSubmissionUnknownError)
    await expect(port.create(target, input)).rejects.toBeInstanceOf(RemoteAssetSubmissionUnknownError)
  })

  test('preserves a deterministic 422 rejection because no remote identity was created', async () => {
    const rejection = new VideoProviderError('asset_create_failed', 'invalid group', { status: 422 })
    const port = adapter({
      createAsset: vi.fn(async () => {
        throw rejection
      }),
      getAsset: vi.fn(),
    })

    await expect(
      port.create(target, {
        sourceUrl: 'https://cdn.example.com/image.png',
        assetType: 'Image',
        name: 'image',
        groupId: target.groupId,
      }),
    ).rejects.toBe(rejection)
  })

  test('rejects provider, account, group, and fetched asset identity mismatches', async () => {
    const service = {
      createAsset: vi.fn(async () => item('Video')),
      getAsset: vi.fn(async () => item('Video', { id: 'other', assetUrl: 'asset://other' })),
    }
    const port = adapter(service)
    const input = {
      sourceUrl: 'https://cdn.example.com/video.mp4',
      assetType: 'Video' as const,
      name: 'video',
      groupId: target.groupId,
    }

    await expect(port.create({ ...target, provider: 'unverified-provider' }, input)).rejects.toThrow(/unsupported/u)
    await expect(port.create({ ...target, accountScope: 'credential-2' }, input)).rejects.toThrow(/does not match/u)
    await expect(port.create(target, { ...input, groupId: 8 })).rejects.toThrow(/group identity/u)
    await expect(port.get(target, 'asset-video')).rejects.toThrow(/identity/u)
    expect(service.createAsset).not.toHaveBeenCalled()
  })

  test('returns asset transport only after an exact Active response', async () => {
    const active = item('Audio', { status: 'Active' })
    const port = adapter({
      createAsset: vi.fn(),
      getAsset: vi.fn(async () => active),
    })
    await expect(port.get(target, active.id)).resolves.toEqual({
      id: active.id,
      assetType: 'Audio',
      groupId: target.groupId,
      status: 'Active',
      transportLocator: active.assetUrl,
    })
  })
})
