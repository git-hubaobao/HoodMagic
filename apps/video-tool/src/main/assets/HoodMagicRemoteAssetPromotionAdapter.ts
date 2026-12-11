import { VideoProviderError } from '@hoodmagic/provider-adapters'
import type { AssetItem, AssetProviderConfig } from '@hoodmagic/video-core'

import {
  type RemoteAssetPromotionPort,
  type RemoteAssetPromotionTarget,
  type RemoteAssetRecord,
  RemoteAssetSubmissionUnknownError,
} from './assetPromotionTypes'

type AssetLibraryPort = Readonly<{
  createAsset(
    config: AssetProviderConfig,
    request: Readonly<{ url: string; assetType: 'Image' | 'Video' | 'Audio'; name: string; groupId: number }>,
  ): Promise<AssetItem>
  getAsset(config: AssetProviderConfig, id: string): Promise<AssetItem>
}>

export type HoodMagicRemoteAssetPromotionAdapterOptions = Readonly<{
  service: AssetLibraryPort
  provider?: string
  resolveContext(
    accountScope: string,
  ): Promise<Readonly<{ config: AssetProviderConfig; provider: string; accountScope: string }> | undefined>
}>

const deterministicRejection = (error: unknown): boolean =>
  error instanceof VideoProviderError &&
  error.status !== undefined &&
  error.status >= 400 &&
  error.status < 500 &&
  error.status !== 408 &&
  error.status !== 425 &&
  error.status !== 429

const remoteRecord = (
  item: AssetItem,
  expected: Readonly<{ id?: string; assetType: RemoteAssetRecord['assetType']; groupId: number }>,
): RemoteAssetRecord => {
  if (
    !item.id.trim() ||
    (expected.id !== undefined && item.id !== expected.id) ||
    item.assetType !== expected.assetType ||
    item.groupId !== expected.groupId ||
    item.assetUrl !== `asset://${item.id}` ||
    (item.status !== 'Processing' && item.status !== 'Active' && item.status !== 'Failed')
  ) {
    throw new Error('Remote asset identity does not match the promotion request.')
  }
  return Object.freeze({
    id: item.id,
    assetType: item.assetType,
    groupId: item.groupId,
    status: item.status,
    ...(item.status === 'Active' ? { transportLocator: item.assetUrl } : {}),
  })
}

export class HoodMagicRemoteAssetPromotionAdapter implements RemoteAssetPromotionPort {
  private readonly provider: string

  constructor(private readonly options: HoodMagicRemoteAssetPromotionAdapterOptions) {
    this.provider = options.provider ?? 'hoodmagic-assets'
  }

  async create(
    target: RemoteAssetPromotionTarget,
    input: Parameters<RemoteAssetPromotionPort['create']>[1],
  ): Promise<RemoteAssetRecord> {
    const config = await this.configFor(target)
    if (input.groupId !== target.groupId) throw new Error('Remote asset group identity does not match the target.')
    let created: AssetItem
    try {
      created = await this.options.service.createAsset(config, {
        url: input.sourceUrl,
        assetType: input.assetType,
        name: input.name,
        groupId: input.groupId,
      })
    } catch (error) {
      if (deterministicRejection(error)) throw error
      throw new RemoteAssetSubmissionUnknownError()
    }
    try {
      return remoteRecord(created, { assetType: input.assetType, groupId: target.groupId })
    } catch {
      throw new RemoteAssetSubmissionUnknownError()
    }
  }

  async get(target: RemoteAssetPromotionTarget, assetId: string): Promise<RemoteAssetRecord> {
    if (!assetId.trim()) throw new Error('Remote asset identity is required.')
    const item = await this.options.service.getAsset(await this.configFor(target), assetId)
    return remoteRecord(item, { id: assetId, assetType: item.assetType, groupId: target.groupId })
  }

  private async configFor(target: RemoteAssetPromotionTarget): Promise<AssetProviderConfig> {
    if (
      target.provider !== this.provider ||
      !target.accountScope.trim() ||
      !Number.isSafeInteger(target.groupId) ||
      target.groupId <= 0
    ) {
      throw new Error('Remote asset promotion target is unsupported.')
    }
    const context = await this.options.resolveContext(target.accountScope)
    if (
      !context ||
      context.provider !== target.provider ||
      context.accountScope !== target.accountScope ||
      !context.config.baseUrl.trim() ||
      !context.config.apiKey.trim()
    ) {
      throw new Error('Remote asset promotion target does not match its configured account.')
    }
    return context.config
  }
}
