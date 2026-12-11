import { immutableJsonSnapshot, type JsonObject } from '@hoodmagic/generation-core'
import type { VideoGenerationRequest, VideoModelConfig, VideoProviderType } from '@hoodmagic/video-core'
import { decodeOfficialPortraitSnapshot } from './OfficialPortraitSnapshot'

import {
  VIDEO_GATEWAY_CONTRACTS,
  type VideoProviderGatewayBinding,
  type VideoProviderGatewayContract,
} from './VideoProviderGateway'

const MAX_IDENTIFIER_LENGTH = 512
const MAX_MODEL_CONFIG_ID_LENGTH = 256
const MAX_UPSTREAM_MODEL_LENGTH = 512
const videoResolutions = ['360p', '480p', '512p', '540p', '720p', '768p', '1080p', '2k', '4k'] as const
const videoRatios = ['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'] as const

export const VIDEO_PROVIDER_TASK_ROUTING_SNAPSHOT_VERSION = 2 as const

export type VideoProviderTaskCapabilitySnapshot = Readonly<{
  supportedResolutions: readonly (typeof videoResolutions)[number][]
  supportedRatios: readonly (typeof videoRatios)[number][]
  durationMin: number
  durationMax: number
  supportsAudio: boolean
  supportsWebSearch: boolean
  supportsLastFrame: boolean
  allowSmartDuration: boolean
}>

/** A V5-only, URL-free durable route for an accepted active provider task. */
export type VideoProviderTaskRoutingSnapshot = Readonly<{
  version: typeof VIDEO_PROVIDER_TASK_ROUTING_SNAPSHOT_VERSION
  provider: VideoProviderType
  providerProfileId: string
  providerConnectionId: string
  adapterId: 'volcengine.seedance' | 'hoodmagic.seedance' | 'minimax.h3' | 'bailian.wan' | 'kling.video' | 'google.video' | 'moyu.video'
  contractVersion: 1
  contract: VideoProviderGatewayContract
  modelConfigId: string
  upstreamModel: string
  capabilities: VideoProviderTaskCapabilitySnapshot
  officialAssetReferences?: VideoGenerationRequest['officialAssetReferences']
}>

export type VideoProviderTaskRoutingSnapshotEncodingInput = Readonly<{
  binding: VideoProviderGatewayBinding
  request: Pick<VideoGenerationRequest, 'model' | 'modelConfigId' | 'provider' | 'officialAssetReferences'>
}>

export type VideoProviderTaskRoutingSnapshotErrorCode = 'video_provider_task_routing_snapshot_invalid'

export class VideoProviderTaskRoutingSnapshotError extends Error {
  constructor(
    readonly code: VideoProviderTaskRoutingSnapshotErrorCode = 'video_provider_task_routing_snapshot_invalid',
  ) {
    super(code)
    this.name = 'VideoProviderTaskRoutingSnapshotError'
  }
}

const invalid = (): never => {
  throw new VideoProviderTaskRoutingSnapshotError()
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

const hasExactKeys = (value: Record<string, unknown>, keys: readonly string[]): boolean => {
  const actual = Object.keys(value)
  return (
    Reflect.ownKeys(value).length === actual.length &&
    actual.length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  )
}

const nonBlank = (value: unknown, maximumLength: number): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= maximumLength &&
  value.trim() === value &&
  !value.includes('\u0000')

const isClosedContract = (value: unknown): value is VideoProviderGatewayContract =>
  typeof value === 'string' && VIDEO_GATEWAY_CONTRACTS.includes(value as (typeof VIDEO_GATEWAY_CONTRACTS)[number])

const isActiveAdapter = (value: unknown): value is VideoProviderTaskRoutingSnapshot['adapterId'] =>
  value === 'volcengine.seedance' || value === 'hoodmagic.seedance' || value === 'minimax.h3' || value === 'bailian.wan' || value === 'kling.video' || value === 'google.video' || value === 'moyu.video'

const adapterMatchesContract = (
  adapterId: VideoProviderTaskRoutingSnapshot['adapterId'],
  contract: VideoProviderGatewayContract,
  provider: VideoProviderType,
): boolean =>
  (adapterId === 'volcengine.seedance' && ['volcengine.seedance.v1', 'third-party.volcengine.v1'].includes(contract) && provider === 'volcengine') ||
  (adapterId === 'hoodmagic.seedance' && contract === 'hoodmagic.seedance.v1' && provider === 'hoodmagic') ||
  (adapterId === 'minimax.h3' && ['minimax.h3.v1', 'third-party.minimax.v1'].includes(contract) && provider === 'minimax') ||
  (adapterId === 'bailian.wan' && ['bailian.wan.v1', 'third-party.bailian.v1'].includes(contract) && provider === 'bailian') ||
  (adapterId === 'kling.video' && contract === 'kling.video.v1' && provider === 'kling') ||
  (adapterId === 'google.video' && contract === 'google.video.v1' && provider === 'google') ||
  (adapterId === 'moyu.video' && contract === 'moyu.video.v1' && provider === 'moyu')

const enumArray = <T extends string>(value: unknown, allowed: readonly T[]): readonly T[] | undefined => {
  if (!Array.isArray(value) || value.length === 0 || value.length > allowed.length) return undefined
  if (value.some((entry) => typeof entry !== 'string' || !allowed.includes(entry as T))) return undefined
  return new Set(value).size === value.length ? Object.freeze([...value] as T[]) : undefined
}

const capabilityProjection = (value: unknown): VideoProviderTaskCapabilitySnapshot | undefined => {
  if (
    !isPlainRecord(value) ||
    !hasExactKeys(value, [
      'supportedResolutions',
      'supportedRatios',
      'durationMin',
      'durationMax',
      'supportsAudio',
      'supportsWebSearch',
      'supportsLastFrame',
      'allowSmartDuration',
    ])
  ) {
    return undefined
  }
  const supportedResolutions = enumArray(value.supportedResolutions, videoResolutions)
  const supportedRatios = enumArray(value.supportedRatios, videoRatios)
  if (
    !supportedResolutions ||
    !supportedRatios ||
    !Number.isSafeInteger(value.durationMin) ||
    !Number.isSafeInteger(value.durationMax) ||
    (value.durationMin as number) < 1 ||
    (value.durationMax as number) < (value.durationMin as number) ||
    (value.durationMax as number) > 300 ||
    typeof value.supportsAudio !== 'boolean' ||
    typeof value.supportsWebSearch !== 'boolean' ||
    typeof value.supportsLastFrame !== 'boolean' ||
    typeof value.allowSmartDuration !== 'boolean'
  ) {
    return undefined
  }
  return Object.freeze({
    supportedResolutions,
    supportedRatios,
    durationMin: value.durationMin as number,
    durationMax: value.durationMax as number,
    supportsAudio: value.supportsAudio,
    supportsWebSearch: value.supportsWebSearch,
    supportsLastFrame: value.supportsLastFrame,
    allowSmartDuration: value.allowSmartDuration,
  })
}

const projectionForModel = (model: VideoModelConfig): VideoProviderTaskCapabilitySnapshot | undefined =>
  capabilityProjection({
    supportedResolutions: model.supportedResolutions,
    supportedRatios: model.supportedRatios,
    durationMin: model.durationMin,
    durationMax: model.durationMax,
    supportsAudio: model.supportsAudio,
    supportsWebSearch: model.supportsWebSearch,
    supportsLastFrame: model.supportsReturnLastFrame,
    allowSmartDuration: model.allowSmartDuration,
  })

export const decodeVideoProviderTaskRoutingSnapshot = (value: unknown): VideoProviderTaskRoutingSnapshot => {
  if (
    !isPlainRecord(value) ||
    !hasExactKeys(value, [
      'version',
      'provider',
      'providerProfileId',
      'providerConnectionId',
      'adapterId',
      'contractVersion',
      'contract',
      'modelConfigId',
      'upstreamModel',
      'capabilities',
      ...(value.officialAssetReferences === undefined ? [] : ['officialAssetReferences']),
    ]) ||
    value.version !== VIDEO_PROVIDER_TASK_ROUTING_SNAPSHOT_VERSION ||
    (value.provider !== 'hoodmagic' && value.provider !== 'volcengine' && value.provider !== 'minimax' && value.provider !== 'bailian' && value.provider !== 'kling' && value.provider !== 'google' && value.provider !== 'moyu') ||
    !nonBlank(value.providerProfileId, MAX_IDENTIFIER_LENGTH) ||
    !nonBlank(value.providerConnectionId, MAX_IDENTIFIER_LENGTH) ||
    !isActiveAdapter(value.adapterId) ||
    value.contractVersion !== 1 ||
    !isClosedContract(value.contract) ||
    !adapterMatchesContract(value.adapterId, value.contract, value.provider) ||
    !nonBlank(value.modelConfigId, MAX_MODEL_CONFIG_ID_LENGTH) ||
    !nonBlank(value.upstreamModel, MAX_UPSTREAM_MODEL_LENGTH)
  ) {
    return invalid()
  }
  const capabilities = capabilityProjection(value.capabilities)
  if (!capabilities) return invalid()
  let officialAssetReferences: VideoGenerationRequest['officialAssetReferences']
  if (value.officialAssetReferences !== undefined) {
    if (value.provider !== 'volcengine' || value.adapterId !== 'volcengine.seedance') return invalid()
    try { officialAssetReferences = decodeOfficialPortraitSnapshot(value.officialAssetReferences, value.providerConnectionId) } catch { return invalid() }
  }
  return Object.freeze({
    version: VIDEO_PROVIDER_TASK_ROUTING_SNAPSHOT_VERSION,
    provider: value.provider,
    providerProfileId: value.providerProfileId,
    providerConnectionId: value.providerConnectionId,
    adapterId: value.adapterId,
    contractVersion: 1,
    contract: value.contract,
    modelConfigId: value.modelConfigId,
    upstreamModel: value.upstreamModel,
    capabilities,
    ...(officialAssetReferences ? { officialAssetReferences } : {}),
  })
}

export const encodeVideoProviderTaskRoutingSnapshot = (
  input: VideoProviderTaskRoutingSnapshotEncodingInput,
): JsonObject => {
  const { binding, request } = input
  if (
    request.provider !== binding.provider ||
    !nonBlank(binding.providerProfileId, MAX_IDENTIFIER_LENGTH) ||
    !nonBlank(binding.accountScope, MAX_IDENTIFIER_LENGTH) ||
    !nonBlank(binding.modelConfigId, MAX_MODEL_CONFIG_ID_LENGTH) ||
    request.modelConfigId !== binding.modelConfigId ||
    !isActiveAdapter(binding.adapterId) ||
    binding.contractVersion !== 1 ||
    !isClosedContract(binding.contract) ||
    !adapterMatchesContract(binding.adapterId, binding.contract, binding.provider) ||
    !nonBlank(request.model, MAX_UPSTREAM_MODEL_LENGTH) ||
    binding.config.provider !== binding.provider ||
    binding.config.defaultModel !== request.model
  ) {
    return invalid()
  }
  const matchingModels = binding.config.models.filter(
    (model) => model.id === request.model && (model.provider === binding.provider || model.provider === 'both'),
  )
  const capabilities =
    matchingModels.length === 1 ? projectionForModel(matchingModels[0] as VideoModelConfig) : undefined
  if (!capabilities) return invalid()
  return immutableJsonSnapshot(
    decodeVideoProviderTaskRoutingSnapshot({
      version: VIDEO_PROVIDER_TASK_ROUTING_SNAPSHOT_VERSION,
      provider: binding.provider,
      providerProfileId: binding.providerProfileId,
      providerConnectionId: binding.accountScope,
      adapterId: binding.adapterId,
      contractVersion: 1,
      contract: binding.contract,
      modelConfigId: binding.modelConfigId,
      upstreamModel: request.model,
      capabilities,
      ...(request.officialAssetReferences?.length ? { officialAssetReferences: request.officialAssetReferences } : {}),
    }),
  )
}
