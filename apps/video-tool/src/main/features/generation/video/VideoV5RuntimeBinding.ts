import { officialVideoCapabilityValues } from '../../../media/registry/officialVideoManifests'
import type { JsonValue } from '@hoodmagic/generation-core'
import type {
  VideoAdapterId,
  VideoModelConfig,
  VideoProviderConfig,
  VideoProviderType,
  VideoRatio,
  VideoResolution,
} from '@hoodmagic/video-core'

import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'
import {
  additionalOfficialSeedancePresets,
  standardSeedanceValues,
} from '../../../media/registry/volcengineVideoContract'
import { isRetiredVideoProtocol } from './legacy/retired/legacyVideoTaskRoutingSnapshot'
import type { VideoProviderGatewayBinding, VideoProviderGatewayContract } from './VideoProviderGateway'

export type ActiveVideoAdapterId = Extract<VideoAdapterId, 'volcengine.seedance' | 'minimax.h3' | 'bailian.wan' | 'kling.video' | 'google.video'>

export type VideoV5RuntimeBindingErrorCode =
  | 'model_protocol_retired'
  | 'video_generation_catalog_invalid'
  | 'video_generation_credential_invalid'
  | 'video_generation_runtime_binding_invalid'

export class VideoV5RuntimeBindingError extends Error {
  constructor(readonly code: VideoV5RuntimeBindingErrorCode) {
    super(code)
    this.name = 'VideoV5RuntimeBindingError'
  }
}

const fail = (code: VideoV5RuntimeBindingErrorCode): never => {
  throw new VideoV5RuntimeBindingError(code)
}

const nonBlank = (value: unknown, maximum: number): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= maximum

const booleanValue = (values: Readonly<Record<string, JsonValue>>, key: string): boolean | undefined =>
  typeof values[key] === 'boolean' ? values[key] : undefined

const optionalBooleanValue = (values: Readonly<Record<string, JsonValue>>, key: string): boolean | undefined => {
  const value = values[key]
  if (value === undefined) return undefined
  return typeof value === 'boolean' ? value : fail('video_generation_runtime_binding_invalid')
}

const stringArray = <T extends string>(
  values: Readonly<Record<string, JsonValue>>,
  key: string,
  allowed: readonly T[],
): readonly T[] | undefined => {
  const value = values[key]
  if (!Array.isArray(value) || value.length === 0 || value.some((item) => typeof item !== 'string')) return undefined
  const entries = value as string[]
  if (entries.some((item) => !allowed.includes(item as T)) || new Set(entries).size !== entries.length) return undefined
  return Object.freeze([...entries] as T[])
}

const integerValue = (
  values: Readonly<Record<string, JsonValue>>,
  key: string,
  minimum: number,
  maximum: number,
): number | undefined => {
  const value = values[key]
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum
    ? value
    : undefined
}

const providerForAdapter = (adapterId: ActiveVideoAdapterId): VideoProviderType =>
  adapterId === 'kling.video' ? 'kling' : adapterId === 'google.video' ? 'google' : adapterId === 'volcengine.seedance' ? 'volcengine' : adapterId === 'minimax.h3' ? 'minimax' : adapterId === 'bailian.wan' ? 'bailian' : fail('video_generation_runtime_binding_invalid')

const contractForAdapter = (adapterId: ActiveVideoAdapterId): VideoProviderGatewayContract =>
  adapterId === 'kling.video' ? 'kling.video.v1' : adapterId === 'google.video' ? 'google.video.v1' : adapterId === 'volcengine.seedance'
    ? 'volcengine.seedance.v1'
    : adapterId === 'minimax.h3'
      ? 'minimax.h3.v1'
      : adapterId === 'bailian.wan' ? 'bailian.wan.v1' : fail('video_generation_runtime_binding_invalid')

const preferredSupportedValue = <T extends string>(supported: readonly T[], preferred: T): T =>
  supported.includes(preferred) ? preferred : (supported[0] ?? fail('video_generation_runtime_binding_invalid'))

const preferredDuration = (durationMin: number, durationMax: number): number =>
  durationMin <= 5 && durationMax >= 5 ? 5 : durationMin

const assertMiniMaxH3Bounds = (
  binding: MainOnlyResolvedProviderRuntimeBinding,
  adapterId: ActiveVideoAdapterId,
  model: VideoModelConfig,
): void => {
  if (adapterId !== 'minimax.h3') return
  if (officialVideoCapabilityValues(binding.upstreamModel)) return
  const max = binding.upstreamModel === 'MiniMax-H3-Max'
  if (
    (!max && binding.upstreamModel !== 'MiniMax-H3') ||
    (binding.endpointSchemaId !== 'endpoint.minimax-h3.v1' && binding.providerDefinitionId !== 'third-party-compatible') ||
    model.supportedResolutions?.length !== 2 ||
    !model.supportedResolutions.includes('768p') ||
    !model.supportedResolutions.includes(max ? '480p' : '2k') ||
    model.supportedRatios?.length !== 7 ||
    !['adaptive', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16'].every((ratio) =>
      model.supportedRatios?.includes(ratio as VideoRatio),
    ) ||
    model.durationMin !== (max ? 5 : 4) ||
    model.durationMax !== 15 ||
    model.allowSmartDuration ||
    model.supportsAudio ||
    model.supportsWebSearch ||
    model.supportsReturnLastFrame ||
    !model.supportsOmniReference ||
    !model.supportsFirstFrame ||
    !model.supportsFirstLastFrame
  ) {
    fail('video_generation_runtime_binding_invalid')
  }
}

const assertOfficialVolcengineBounds = (
  binding: MainOnlyResolvedProviderRuntimeBinding,
  model: VideoModelConfig,
): void => {
  if (binding.adapterId !== 'volcengine.seedance') return
  const official = officialVideoCapabilityValues(binding.upstreamModel) ?? (
    binding.upstreamModel === 'doubao-seedance-2-0-260128'
      ? standardSeedanceValues()
      : additionalOfficialSeedancePresets().find((preset) => preset.upstreamModel === binding.upstreamModel)
          ?.capabilityValues)
  const resolutions = official?.supportedResolutions
  if (
    !official ||
    !Array.isArray(resolutions) ||
    model.supportedResolutions?.some((value) => !resolutions.includes(value)) ||
    model.durationMin < Number(official.durationMin) ||
    model.durationMax > Number(official.durationMax) ||
    (model.supportsOmniReference && !official.supportsOmniReference) ||
    (model.supportsWebSearch && !official.supportsWebSearch) ||
    (model.supportsSeed && !official.supportsSeed) ||
    (model.supportsCameraFixed && !official.supportsCameraFixed)
  )
    fail('video_generation_runtime_binding_invalid')
}

const assertBailianWanBounds = (binding: MainOnlyResolvedProviderRuntimeBinding, model: VideoModelConfig): void => {
  if (binding.adapterId !== 'bailian.wan') return
  if (officialVideoCapabilityValues(binding.upstreamModel)) return
  if (!['wan3.0-video', 'wan3.0-video-prime'].includes(binding.upstreamModel) ||
      (binding.endpointSchemaId !== 'endpoint.bailian-wan.v1' && binding.providerDefinitionId !== 'third-party-compatible') ||
      model.supportedResolutions?.some(value => !['480p', '720p', '1080p'].includes(value)) ||
      model.supportedRatios?.some(value => !['adaptive', '16:9', '4:3', '1:1', '3:4', '9:16'].includes(value)) ||
      model.durationMin < 2 || model.durationMax > 30 || model.supportsWebSearch ||
      model.supportsReturnLastFrame || model.supportsCameraFixed) fail('video_generation_runtime_binding_invalid')
}

const endpointBaseUrl = (binding: MainOnlyResolvedProviderRuntimeBinding, adapterId: ActiveVideoAdapterId): string => {
  const resolvedEndpoint = binding.transport?.endpoint
  if (resolvedEndpoint !== undefined) {
    try {
      const endpoint = new URL(resolvedEndpoint)
      if (
        endpoint.protocol !== 'https:' ||
        !endpoint.hostname ||
        endpoint.username ||
        endpoint.password ||
        endpoint.search ||
        endpoint.hash
      ) {
        return fail('video_generation_runtime_binding_invalid')
      }
      return endpoint.toString()
    } catch {
      return fail('video_generation_runtime_binding_invalid')
    }
  }
  if (binding.providerDefinitionId === 'third-party-compatible') {
    const value = binding.endpointConfig.baseUrl
    if (!nonBlank(value, 2048)) return fail('video_generation_runtime_binding_invalid')
    try {
      const endpoint = new URL(value)
      if (endpoint.protocol !== 'https:' || !endpoint.hostname || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) return fail('video_generation_runtime_binding_invalid')
      return value
    } catch { return fail('video_generation_runtime_binding_invalid') }
  }
  if (adapterId === 'volcengine.seedance') {
    if (binding.endpointSchemaId !== 'endpoint.volcengine-ark.v1' || binding.endpointConfig.region !== 'cn-beijing') {
      return fail('video_generation_runtime_binding_invalid')
    }
    return 'https://ark.cn-beijing.volces.com'
  }
  const expectedEndpointSchemaId =
    adapterId === 'kling.video' ? 'endpoint.kling.v1' : adapterId === 'google.video' ? 'endpoint.google-gemini.v1' : adapterId === 'minimax.h3' ? 'endpoint.minimax-h3.v1' : adapterId === 'bailian.wan' ? 'endpoint.bailian-wan.v1' : fail('video_generation_runtime_binding_invalid')
  if (binding.endpointSchemaId !== expectedEndpointSchemaId) {
    return fail('video_generation_runtime_binding_invalid')
  }
  const value = binding.endpointConfig.baseUrl
  if (!nonBlank(value, 2_048)) return fail('video_generation_runtime_binding_invalid')
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.search || url.hash) {
      return fail('video_generation_runtime_binding_invalid')
    }
    return url.toString()
  } catch {
    return fail('video_generation_runtime_binding_invalid')
  }
}

const activeAdapterId = (value: unknown): ActiveVideoAdapterId => {
  if (value === 'volcengine.seedance' || value === 'minimax.h3' || value === 'bailian.wan' || value === 'kling.video' || value === 'google.video') return value
  if (value === 'moyu.video' || value === 'hoodmagic.seedance' || isRetiredVideoProtocol(value)) return fail('model_protocol_retired')
  return fail('video_generation_runtime_binding_invalid')
}

const videoModelFor = (
  binding: MainOnlyResolvedProviderRuntimeBinding,
  provider: VideoProviderType,
): VideoModelConfig => {
  const resolutions = stringArray(binding.capabilityValues, 'supportedResolutions', [
    '360p',
    '480p',
    '512p',
    '540p',
    '720p',
    '768p',
    '1080p',
    '2k',
    '4k',
  ] as const)
  const ratios = stringArray(binding.capabilityValues, 'supportedRatios', [
    'adaptive',
    '16:9',
    '9:16',
    '1:1',
    '4:3',
    '3:4',
    '21:9',
  ] as const)
  const durationMin = integerValue(binding.capabilityValues, 'durationMin', 1, 300)
  const durationMax = integerValue(binding.capabilityValues, 'durationMax', 1, 300)
  const supportsAudio = booleanValue(binding.capabilityValues, 'supportsAudio')
  const supportsWebSearch = booleanValue(binding.capabilityValues, 'supportsWebSearch')
  const supportsReturnLastFrame = booleanValue(binding.capabilityValues, 'supportsLastFrame')
  const rawAllowSmartDuration = binding.capabilityValues.allowSmartDuration
  const allowSmartDuration =
    rawAllowSmartDuration === undefined ? false : booleanValue(binding.capabilityValues, 'allowSmartDuration')
  // These fields predate the Fast expansion but are optional in persisted V1
  // capability records. Missing values must remain executable and fail closed
  // for the corresponding mode rather than invalidating the entire binding.
  const supportsOmniReference = optionalBooleanValue(binding.capabilityValues, 'supportsOmniReference') ?? false
  const supportsFirstFrame = optionalBooleanValue(binding.capabilityValues, 'supportsFirstFrame') ?? false
  const supportsFirstLastFrame = optionalBooleanValue(binding.capabilityValues, 'supportsFirstLastFrame') ?? false
  if (
    !resolutions ||
    !ratios ||
    durationMin === undefined ||
    durationMax === undefined ||
    durationMax < durationMin ||
    supportsAudio === undefined ||
    supportsWebSearch === undefined ||
    supportsReturnLastFrame === undefined ||
    allowSmartDuration === undefined
  ) {
    return fail('video_generation_runtime_binding_invalid')
  }
  return Object.freeze({
    id: binding.upstreamModel,
    provider,
    supportedResolutions: [...resolutions] as VideoResolution[],
    supportedRatios: [...ratios] as VideoRatio[],
    supports1080p: resolutions.includes('1080p'),
    supportsAudio,
    supportsSeed: optionalBooleanValue(binding.capabilityValues, 'supportsSeed') ?? false,
    supportsWatermark: optionalBooleanValue(binding.capabilityValues, 'supportsWatermark') ?? false,
    supportsCameraFixed: optionalBooleanValue(binding.capabilityValues, 'supportsCameraFixed') ?? false,
    supportsWebSearch,
    supportsReturnLastFrame,
    supportsOmniReference,
    supportsFirstFrame,
    supportsFirstLastFrame,
    supportsTextToVideo: optionalBooleanValue(binding.capabilityValues, 'supportsTextToVideo') ?? true,
    supportsAvatar: optionalBooleanValue(binding.capabilityValues, 'supportsAvatar') ?? false,
    supportsLipSync: optionalBooleanValue(binding.capabilityValues, 'supportsLipSync') ?? false,
    supportsMotionControl: optionalBooleanValue(binding.capabilityValues, 'supportsMotionControl') ?? false,
    supportsEdit: optionalBooleanValue(binding.capabilityValues, 'supportsEdit') ?? false,
    supportsExtend: optionalBooleanValue(binding.capabilityValues, 'supportsExtend') ?? false,
    durationMin,
    durationMax,
    allowSmartDuration,
  })
}

/**
 * Converts a V5 Main-only model binding to the provider adapter's in-memory
 * request shape. The resulting value is never persisted or exposed to IPC.
 */
export const resolveVideoV5GatewayBinding = (
  binding: MainOnlyResolvedProviderRuntimeBinding,
): VideoProviderGatewayBinding => {
  if (binding.mediaKind !== 'video' || binding.contractVersion !== 1) {
    return fail('video_generation_runtime_binding_invalid')
  }
  const adapterId = activeAdapterId(binding.adapterId)
  if (
    !nonBlank(binding.modelConfigId, 256) ||
    !nonBlank(binding.providerProfileId, 256) ||
    !nonBlank(binding.providerConnectionId, 256) ||
    !nonBlank(binding.upstreamModel, 512)
  ) {
    return fail('video_generation_runtime_binding_invalid')
  }
  const apiKey = binding.credentials.apiKey
  if (!nonBlank(apiKey, 16_384)) return fail('video_generation_credential_invalid')
  const provider = providerForAdapter(adapterId)
  const model = videoModelFor(binding, provider)
  assertOfficialVolcengineBounds(binding, model)
  assertMiniMaxH3Bounds(binding, adapterId, model)
  assertBailianWanBounds(binding, model)
  const config: VideoProviderConfig = Object.freeze({
    provider,
    routingScope: binding.providerConnectionId,
    ...(binding.providerDefinitionId === 'third-party-compatible' ? { transportContract: 'third-party-video-v1' as const } : {}),
    baseUrl: endpointBaseUrl(binding, adapterId),
    apiKey,
    defaultModel: binding.upstreamModel,
    defaultResolution: preferredSupportedValue(
      model.supportedResolutions ?? [],
      adapterId === 'minimax.h3' ? '768p' : '720p',
    ),
    defaultRatio: preferredSupportedValue(
      model.supportedRatios ?? [],
      adapterId === 'minimax.h3' ? '16:9' : 'adaptive',
    ),
    defaultDuration: preferredDuration(model.durationMin, model.durationMax),
    generateAudio: false,
    enableWebSearch: false,
    models: [model],
  })
  return Object.freeze({
    provider,
    accountScope: binding.providerConnectionId,
    providerProfileId: binding.providerProfileId,
    modelConfigId: binding.modelConfigId,
    adapterId,
    contractVersion: 1,
    contract: binding.providerDefinitionId === 'third-party-compatible' ? `third-party.${provider}.v1` : contractForAdapter(adapterId),
    config,
  })
}
