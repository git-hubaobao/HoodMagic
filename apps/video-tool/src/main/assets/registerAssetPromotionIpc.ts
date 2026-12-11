import type { AssetLibraryKind } from '@hoodmagic/video-core'

import {
  ASSET_PROMOTION_IPC_CHANNEL,
  ASSET_PROMOTION_SOURCE_IPC_CHANNEL,
  type GenerationArtifactPromotionSource,
  type PromotableArtifactMediaKind,
  type PromoteGenerationArtifactRequest,
  type PromoteGenerationArtifactResult,
  type ResolveGenerationArtifactPromotionSourceRequest,
} from '../../shared/assetPromotion'

export type AssetPromotionIpcRegistrar = Readonly<{
  handle(channel: string, handler: (event: unknown, request: unknown) => Promise<unknown>): void
}>

export type AssetPromotionIpcDependencies = Readonly<{
  promote(request: PromoteGenerationArtifactRequest): Promise<PromoteGenerationArtifactResult>
  resolveSource(request: ResolveGenerationArtifactPromotionSourceRequest): Promise<GenerationArtifactPromotionSource>
}>

const mediaKinds = new Set<PromotableArtifactMediaKind>(['audio', 'image', 'video'])
const libraryKinds = new Set<AssetLibraryKind>(['local', 'public_url', 'virtual_human'])
const allowedKeys = new Set([
  'workflowId',
  'runId',
  'nodeId',
  'artifactId',
  'mediaKind',
  'contentIdentity',
  'targetLibrary',
  'groupId',
  'name',
])

const requiredText = (record: Record<string, unknown>, key: string, maxLength: number): string => {
  const value = record[key]
  if (
    typeof value !== 'string' ||
    value !== value.trim() ||
    value.length === 0 ||
    value.length > maxLength ||
    /[\0\r\n]/u.test(value)
  ) {
    throw new TypeError(`asset_promotion_${key}_invalid`)
  }
  return value
}

export const decodePromoteGenerationArtifactRequest = (value: unknown): PromoteGenerationArtifactRequest => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('asset_promotion_request_invalid')
  }
  const record = value as Record<string, unknown>
  if (Object.keys(record).some((key) => !allowedKeys.has(key))) {
    throw new TypeError('asset_promotion_request_invalid')
  }
  const mediaKind = record.mediaKind
  const targetLibrary = record.targetLibrary
  if (typeof mediaKind !== 'string' || !mediaKinds.has(mediaKind as PromotableArtifactMediaKind)) {
    throw new TypeError('asset_promotion_mediaKind_invalid')
  }
  if (typeof targetLibrary !== 'string' || !libraryKinds.has(targetLibrary as AssetLibraryKind)) {
    throw new TypeError('asset_promotion_targetLibrary_invalid')
  }
  const groupId = record.groupId
  if (groupId !== undefined && (!Number.isSafeInteger(groupId) || (groupId as number) === 0)) {
    throw new TypeError('asset_promotion_groupId_invalid')
  }
  if (targetLibrary === 'virtual_human' && (typeof groupId !== 'number' || groupId <= 0)) {
    throw new TypeError('asset_promotion_groupId_invalid')
  }
  if (targetLibrary === 'public_url' && groupId !== undefined) {
    throw new TypeError('asset_promotion_groupId_invalid')
  }
  return Object.freeze({
    workflowId: requiredText(record, 'workflowId', 256),
    runId: requiredText(record, 'runId', 256),
    nodeId: requiredText(record, 'nodeId', 256),
    artifactId: requiredText(record, 'artifactId', 256),
    mediaKind: mediaKind as PromotableArtifactMediaKind,
    contentIdentity: requiredText(record, 'contentIdentity', 1_024),
    targetLibrary: targetLibrary as AssetLibraryKind,
    ...(groupId === undefined ? {} : { groupId: groupId as number }),
    name: requiredText(record, 'name', 255),
  })
}

export const decodeResolveGenerationArtifactPromotionSourceRequest = (
  value: unknown,
): ResolveGenerationArtifactPromotionSourceRequest => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('asset_promotion_source_request_invalid')
  }
  const record = value as Record<string, unknown>
  if (
    Object.keys(record).some(
      (key) => key !== 'workflowId' && key !== 'runId' && key !== 'nodeId' && key !== 'mediaKind',
    )
  ) {
    throw new TypeError('asset_promotion_source_request_invalid')
  }
  const mediaKind = record.mediaKind
  if (typeof mediaKind !== 'string' || !mediaKinds.has(mediaKind as PromotableArtifactMediaKind)) {
    throw new TypeError('asset_promotion_mediaKind_invalid')
  }
  return Object.freeze({
    workflowId: requiredText(record, 'workflowId', 256),
    runId: requiredText(record, 'runId', 256),
    nodeId: requiredText(record, 'nodeId', 256),
    mediaKind: mediaKind as PromotableArtifactMediaKind,
  })
}

export const registerAssetPromotionIpc = (
  registrar: AssetPromotionIpcRegistrar,
  dependencies: AssetPromotionIpcDependencies,
): void => {
  registrar.handle(ASSET_PROMOTION_SOURCE_IPC_CHANNEL, async (_event, request) => {
    try {
      return await dependencies.resolveSource(decodeResolveGenerationArtifactPromotionSourceRequest(request))
    } catch {
      throw new Error('asset_promotion_source_unavailable')
    }
  })
  registrar.handle(ASSET_PROMOTION_IPC_CHANNEL, async (_event, request) => {
    try {
      return await dependencies.promote(decodePromoteGenerationArtifactRequest(request))
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      if (/^asset_promotion_[a-zA-Z0-9_]{1,96}$/u.test(message)) throw new Error(message)
      throw new Error('asset_promotion_failed')
    }
  })
}
