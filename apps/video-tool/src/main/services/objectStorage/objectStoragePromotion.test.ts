import type { ObjectStorageConfig } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import {
  buildGeneratedImageObjectKey,
  createObjectStorageDestinationKey,
  createPromotionTargetKey,
} from '../../workflows/imageArtifactReferenceResolver'

const config = (overrides: Partial<ObjectStorageConfig> = {}): ObjectStorageConfig => ({
  enabled: true,
  vendor: 'aliyun-oss',
  authMode: 'long_term_key',
  credentialRefreshBeforeExpireSeconds: 300,
  region: 'oss-cn-beijing',
  endpoint: 'oss-cn-beijing.aliyuncs.com',
  bucket: 'bucket',
  keyPrefix: ' /hood\\magic// ',
  publicDomain: 'https://cdn.example.com/',
  generatePublicUrl: true,
  autoCreateSeedanceAsset: true,
  autoPollAssetActive: true,
  seedanceAssetGroupId: 7,
  ...overrides,
})

describe('generated image object-storage promotion identity', () => {
  it('builds deterministic exact keys for supported image MIME types', () => {
    const hash = 'a'.repeat(64)
    expect(buildGeneratedImageObjectKey(undefined, hash, 'image/png')).toBe(`generated-images/sha256/aa/${hash}.png`)
    expect(buildGeneratedImageObjectKey(' /hood\\magic// ', hash, 'image/jpeg')).toBe(
      `hood/magic/generated-images/sha256/aa/${hash}.jpg`,
    )
    expect(buildGeneratedImageObjectKey('/', hash, 'image/webp')).toBe(`generated-images/sha256/aa/${hash}.webp`)
  })

  it('keeps destination identity stable across secret rotation and separates group identity', () => {
    const a = config({ accessKeyId: 'one', accessKeySecret: 'secret-one' })
    const b = config({ accessKeyId: 'two', accessKeySecret: 'secret-two' })
    expect(createObjectStorageDestinationKey(a)).toBe(createObjectStorageDestinationKey(b))
    expect(createPromotionTargetKey({ targetKind: 'public_url', objectStorageConfig: a })).toBe(
      createPromotionTargetKey({ targetKind: 'public_url', objectStorageConfig: b }),
    )
    expect(
      createPromotionTargetKey({
        targetKind: 'public_url',
        objectStorageConfig: config({ publicDomain: undefined }),
      }),
    ).toBe(
      createPromotionTargetKey({
        targetKind: 'public_url',
        objectStorageConfig: config({ publicDomain: 'https://bucket.oss-cn-beijing.aliyuncs.com/' }),
      }),
    )
    expect(
      createPromotionTargetKey({
        targetKind: 'seedance_asset',
        objectStorageConfig: a,
        hoodmagicBaseUrl: 'https://api.example.com',
        seedanceAssetGroupId: 7,
      }),
    ).not.toBe(
      createPromotionTargetKey({
        targetKind: 'seedance_asset',
        objectStorageConfig: a,
        hoodmagicBaseUrl: 'https://api.example.com',
        seedanceAssetGroupId: 8,
      }),
    )
  })
})
