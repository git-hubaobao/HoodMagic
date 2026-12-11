import type { ObjectStorageConfig } from '@hoodmagic/video-core'
import { describe, expect, test, vi } from 'vitest'

import type { ObjectStoragePromotionTarget } from '../../assets/assetPromotionTypes'
import { ObjectStoragePromotionAdapter } from './ObjectStoragePromotionAdapter'

const target: ObjectStoragePromotionTarget = {
  vendor: 'aliyun-oss',
  accountScope: 'credential-1',
  region: 'oss-cn-beijing',
  endpoint: 'oss-cn-beijing.aliyuncs.com',
  bucket: 'hoodmagic',
  keyPrefix: 'generated',
  publicDomain: 'https://cdn.example.com',
}

const config = (overrides: Partial<ObjectStorageConfig> = {}): ObjectStorageConfig => ({
  enabled: true,
  vendor: 'aliyun-oss',
  authMode: 'sts',
  credentialRefreshBeforeExpireSeconds: 300,
  region: target.region,
  endpoint: target.endpoint,
  bucket: target.bucket,
  keyPrefix: target.keyPrefix,
  publicDomain: target.publicDomain,
  generatePublicUrl: true,
  autoCreateSeedanceAsset: false,
  autoPollAssetActive: false,
  ...overrides,
})

describe('ObjectStoragePromotionAdapter', () => {
  test.each(['aliyun-oss', 'volcengine-tos', 'tencent-cos'] as const)(
    'maps exact %s target identity to head, upload, delete, and public URL operations',
    async (vendor) => {
      const originalTarget = target
      const selectedTarget = { ...originalTarget, vendor }
      const service = {
        headObject: vi.fn(async () => ({ exists: true, size: 12, contentHash: 'a'.repeat(64) })),
        uploadFile: vi.fn(async () => ({
          vendor,
          bucket: target.bucket,
          key: 'generated/object.png',
          url: 'https://cdn.example.com/generated/object.png',
          publicUrl: 'https://cdn.example.com/generated/object.png',
          size: 12,
          mimeType: 'image/png',
        })),
        deleteObject: vi.fn(async () => undefined),
      }
      const adapter = new ObjectStoragePromotionAdapter({
        service,
        resolveConfig: vi.fn(async (accountScope) =>
          accountScope === target.accountScope ? config({ vendor }) : undefined,
        ),
      })

      await expect(adapter.headObject(selectedTarget, 'generated/object.png')).resolves.toEqual({
        exists: true,
        sizeBytes: 12,
        contentHash: 'a'.repeat(64),
      })
      await expect(
        adapter.uploadFile(selectedTarget, {
          filePath: 'C:\\managed\\object.png',
          fileName: 'object.png',
          mimeType: 'image/png',
          sizeBytes: 12,
          objectKey: 'generated/object.png',
          contentHash: 'a'.repeat(64),
        }),
      ).resolves.toEqual({ objectKey: 'generated/object.png', sizeBytes: 12, mimeType: 'image/png' })
      await adapter.deleteObject(selectedTarget, 'generated/object.png')
      expect(adapter.publicUrl(selectedTarget, 'generated/object.png')).toBe(
        'https://cdn.example.com/generated/object.png',
      )
      expect(service.uploadFile).toHaveBeenCalledWith(
        expect.objectContaining({ objectKey: 'generated/object.png', contentHash: 'a'.repeat(64) }),
        expect.objectContaining({ vendor, bucket: target.bucket }),
      )
    },
  )

  test('accepts a derived Aliyun public domain when publicDomain is blank', async () => {
    const derivedTarget = {
      ...target,
      publicDomain: 'https://hoodmagic.oss-cn-beijing.aliyuncs.com',
    }
    const service = {
      headObject: vi.fn(async () => ({ exists: false })),
      uploadFile: vi.fn(),
      deleteObject: vi.fn(),
    }
    const adapter = new ObjectStoragePromotionAdapter({
      service,
      resolveConfig: vi.fn(async (accountScope) =>
        accountScope === derivedTarget.accountScope
          ? config({ endpoint: 'oss-cn-beijing.aliyuncs.com', publicDomain: undefined })
          : undefined,
      ),
    })

    await expect(adapter.headObject(derivedTarget, 'generated/object.png')).resolves.toEqual({ exists: false })
    expect(adapter.publicUrl(derivedTarget, 'generated/object.png')).toBe(
      'https://hoodmagic.oss-cn-beijing.aliyuncs.com/generated/object.png',
    )
  })

  test.each([
    ['unknown vendor', { ...target, vendor: 'volcengine-tos' }],
    ['wrong bucket', { ...target, bucket: 'other-bucket' }],
    ['wrong endpoint', { ...target, endpoint: 'other.aliyuncs.com' }],
    ['wrong account', { ...target, accountScope: 'credential-2' }],
  ])('rejects %s instead of guessing a storage configuration', async (_label, wrongTarget) => {
    const service = {
      headObject: vi.fn(),
      uploadFile: vi.fn(),
      deleteObject: vi.fn(),
    }
    const adapter = new ObjectStoragePromotionAdapter({
      service,
      resolveConfig: vi.fn(async (accountScope) => (accountScope === target.accountScope ? config() : undefined)),
    })

    await expect(adapter.headObject(wrongTarget, 'generated/object.png')).rejects.toThrow(/unsupported|does not match/u)
    expect(service.headObject).not.toHaveBeenCalled()
  })

  test('rejects an upload response that points at another object', async () => {
    const service = {
      headObject: vi.fn(),
      uploadFile: vi.fn(async () => ({
        vendor: 'aliyun-oss' as const,
        bucket: target.bucket,
        key: 'generated/different.png',
        url: 'https://cdn.example.com/generated/different.png',
        publicUrl: 'https://cdn.example.com/generated/different.png',
        size: 12,
        mimeType: 'image/png',
      })),
      deleteObject: vi.fn(),
    }
    const adapter = new ObjectStoragePromotionAdapter({
      service,
      resolveConfig: vi.fn(async () => config()),
    })
    await expect(
      adapter.uploadFile(target, {
        filePath: 'C:\\managed\\object.png',
        fileName: 'object.png',
        mimeType: 'image/png',
        sizeBytes: 12,
        objectKey: 'generated/object.png',
        contentHash: 'a'.repeat(64),
      }),
    ).rejects.toThrow(/identity/u)
  })
})
