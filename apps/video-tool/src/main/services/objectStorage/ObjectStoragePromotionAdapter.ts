import type { ObjectStorageConfig } from '@hoodmagic/video-core'

import type { ObjectStoragePromotionPort, ObjectStoragePromotionTarget } from '../../assets/assetPromotionTypes'
import { buildPublicUrl, resolvePublicDomain } from './objectStoragePolicies'
import type { ObjectStorageService } from './objectStorageService'

export type ObjectStoragePromotionAdapterOptions = Readonly<{
  service: Pick<ObjectStorageService, 'deleteObject' | 'headObject' | 'uploadFile'>
  resolveConfig(accountScope: string): Promise<ObjectStorageConfig | undefined>
}>

const normalizedEndpoint = (value: string | undefined): string => value?.trim().replace(/\/+$/u, '') ?? ''

const normalizedDomain = (value: string | undefined): string => value?.trim().replace(/\/+$/u, '') ?? ''

const normalizedPrefix = (value: string | undefined): string => value?.trim().replace(/^\/+|\/+$/gu, '') ?? ''

const exactTargetConfig = (target: ObjectStoragePromotionTarget, config: ObjectStorageConfig): boolean => {
  if (
    !config.enabled ||
    target.vendor !== config.vendor ||
    config.region.trim() !== target.region.trim() ||
    normalizedEndpoint(config.endpoint) !== normalizedEndpoint(target.endpoint) ||
    config.bucket.trim() !== target.bucket.trim() ||
    normalizedPrefix(config.keyPrefix) !== normalizedPrefix(target.keyPrefix) ||
    !normalizedDomain(target.publicDomain).startsWith('https://')
  ) {
    return false
  }

  try {
    return normalizedDomain(resolvePublicDomain(config)) === normalizedDomain(target.publicDomain)
  } catch {
    return false
  }
}

export class ObjectStoragePromotionAdapter implements ObjectStoragePromotionPort {
  constructor(private readonly options: ObjectStoragePromotionAdapterOptions) {}

  async headObject(target: ObjectStoragePromotionTarget, objectKey: string) {
    const config = await this.configFor(target)
    const result = await this.options.service.headObject(objectKey, config)
    return Object.freeze({
      exists: result.exists,
      ...(result.size === undefined ? {} : { sizeBytes: result.size }),
      ...(result.contentHash === undefined ? {} : { contentHash: result.contentHash }),
    })
  }

  async uploadFile(
    target: ObjectStoragePromotionTarget,
    input: Parameters<ObjectStoragePromotionPort['uploadFile']>[1],
  ) {
    const config = await this.configFor(target)
    const result = await this.options.service.uploadFile(
      {
        filePath: input.filePath,
        fileName: input.fileName,
        mimeType: input.mimeType,
        size: input.sizeBytes,
        objectKey: input.objectKey,
        contentHash: input.contentHash,
      },
      config,
    )
    if (
      result.vendor !== target.vendor ||
      result.bucket !== target.bucket ||
      result.key !== input.objectKey ||
      result.size !== input.sizeBytes ||
      result.mimeType !== input.mimeType
    ) {
      throw new Error('Object storage upload identity does not match the promotion target.')
    }
    return Object.freeze({ objectKey: result.key, sizeBytes: result.size, mimeType: result.mimeType })
  }

  async deleteObject(target: ObjectStoragePromotionTarget, objectKey: string): Promise<void> {
    await this.options.service.deleteObject(objectKey, await this.configFor(target))
  }

  publicUrl(target: ObjectStoragePromotionTarget, objectKey: string): string {
    if (
      !['aliyun-oss', 'volcengine-tos', 'tencent-cos'].includes(target.vendor) ||
      !normalizedDomain(target.publicDomain).startsWith('https://')
    ) {
      throw new Error('Object storage promotion target is unsupported.')
    }
    const config: ObjectStorageConfig = {
      enabled: true,
      vendor: target.vendor as ObjectStorageConfig['vendor'],
      authMode: 'sts',
      credentialRefreshBeforeExpireSeconds: 60,
      region: target.region,
      endpoint: target.endpoint,
      bucket: target.bucket,
      keyPrefix: target.keyPrefix,
      publicDomain: target.publicDomain,
      generatePublicUrl: true,
      autoCreateSeedanceAsset: false,
      autoPollAssetActive: false,
    }
    return buildPublicUrl(config, objectKey)
  }

  private async configFor(target: ObjectStoragePromotionTarget): Promise<ObjectStorageConfig> {
    if (!target.accountScope.trim()) throw new Error('Object storage account scope is required.')
    const config = await this.options.resolveConfig(target.accountScope)
    if (!config || !exactTargetConfig(target, config)) {
      throw new Error('Object storage promotion target does not match its configured account.')
    }
    return config
  }
}
