import { createHash } from 'node:crypto'

import type {
  CreateImageTaskRequest,
  ImageModelConfig,
  ImageProviderProfile,
  ImageTaskRuntimeAdapterId,
  MediaProviderProfile,
} from '@hoodmagic/image-core'
import type { VideoToolData } from '@hoodmagic/storage'

import { normalizeProviderBaseUrl as normalizeMediaProviderBaseUrl } from '../media/providerBaseUrl'
import { fail } from './imageProviderService.errors'
import type { ImageConnectionTestPlan, ImageProviderServiceDependencies, RuntimeMediaImageModelConfig } from './imageProviderService.types'

const CONNECTION_TEST_PROMPT = 'HoodMagic API connection test: a plain green square.'
const UNIFIED_IMAGE_REQUEST_TIMEOUT_MS = 300_000

export type ResolvedImageProviderModel = {
  profile: ImageProviderProfile
  model: ImageModelConfig
  baseUrl: string
  sizing?: {
    defaultSize2k?: string
    defaultSize4k?: string
    sourceSizeContract?: 'gpt-image-2-arbitrary-v1' | 'google-gemini-ratio-tier-v1'
  }
}

export const imageAdapterKindForRuntimeAdapter = (
  adapterId: ImageTaskRuntimeAdapterId,
): ImageProviderProfile['adapterKind'] => {
  switch (adapterId) {
    case 'openai.images':
      return 'openai-images-compatible'
    case 'google.gemini-interactions':
      return 'google-gemini-interactions'
    case 'google.gemini-images':
      return 'google-gemini-images'
    case 'kling.image-expand':
    case 'kling.subject-completion':
    case 'kling.images':
      return 'kling-images'
    case 'bailian.images':
      return 'bailian-images'
    case 'minimax.images':
      return 'minimax-images'
    case 'volcengine.ark-images':
      return 'volcengine-ark-images'
    default: return fail('model_protocol_retired', '该服务已停用，请重新选择模型。')
  }
}

const normalizeProviderBaseUrl = (value: string): string => {
  try {
    return normalizeMediaProviderBaseUrl(value)
  } catch {
    return fail('image_provider_base_url_invalid', 'Image provider base URL is invalid.')
  }
}

const assertFinitePositiveInteger = (value: number, code: string, message: string): void => {
  if (!Number.isInteger(value) || value <= 0) {
    fail(code, message)
  }
}

const assertFiniteNonNegativeInteger = (value: number, code: string, message: string): void => {
  if (!Number.isSafeInteger(value) || value < 0) {
    fail(code, message)
  }
}

const findProviderAndModel = (data: VideoToolData, profileId: string, modelId: string): ResolvedImageProviderModel => {
  const profile = data.imageProviderProfiles.find((candidate) => candidate.id === profileId)
  if (!profile) fail('image_provider_not_found', 'Image provider was not found.')
  if (!profile.enabled) fail('image_provider_disabled', 'Image provider is disabled.')

  const model = profile.modelConfigs.find((candidate) => candidate.id === modelId)
  if (!model) fail('image_model_not_found', 'Image model was not found for this provider.')
  if (!model.enabled) fail('image_model_disabled', 'Image model is disabled.')

  assertFinitePositiveInteger(profile.timeoutMs, 'image_provider_timeout_invalid', 'Image provider timeout is invalid.')
  assertFinitePositiveInteger(
    model.maxOutputCount,
    'image_model_limits_invalid',
    'Image model output limit is invalid.',
  )
  assertFiniteNonNegativeInteger(
    model.maxReferenceImages,
    'image_model_limits_invalid',
    'Image model reference limit is invalid.',
  )
  if (typeof model.upstreamModel !== 'string' || model.upstreamModel.length === 0) {
    fail('image_model_upstream_name_invalid', 'Image model upstream name is invalid.')
  }

  return { profile, model, baseUrl: normalizeProviderBaseUrl(profile.baseUrl) }
}

const readProviderAndModel = async (
  readData: ImageProviderServiceDependencies['readData'],
  profileId: string,
  modelId: string,
): Promise<ResolvedImageProviderModel> => {
  let data: VideoToolData
  try {
    data = await readData()
  } catch {
    return fail('image_provider_data_unavailable', 'Image provider configuration is unavailable.')
  }
  return findProviderAndModel(data, profileId, modelId)
}

export const adaptUnifiedProviderAndModel = (
  resolved: {
    provider: MediaProviderProfile
    model: RuntimeMediaImageModelConfig
    adapterId?: ImageTaskRuntimeAdapterId
    sizing?: {
      defaultSize2k?: string
      defaultSize4k?: string
      sourceSizeContract?: 'gpt-image-2-arbitrary-v1' | 'google-gemini-ratio-tier-v1'
    }
  },
  profileId: string,
  modelId: string,
): ResolvedImageProviderModel => {
  const selectedByModelConfigId = profileId.length === 0 || profileId === modelId
  if (
    (!selectedByModelConfigId && resolved.provider.id !== profileId) ||
    resolved.model.id !== modelId ||
    resolved.model.providerId !== resolved.provider.id ||
    !resolved.provider.enabled ||
    !resolved.model.enabled
  ) {
    return fail('image_model_provider_mismatch', 'Image model does not belong to the selected provider.')
  }
  if (resolved.model.protocol !== 'openai-images' || resolved.model.mediaKind !== 'image') {
    return fail('image_model_protocol_invalid', 'Image model protocol is invalid.')
  }
  const model: ImageModelConfig = {
    id: resolved.model.id,
    label: resolved.model.label,
    upstreamModel: resolved.model.upstreamModel,
    enabled: resolved.model.enabled,
    capabilities: { ...resolved.model.capabilities },
    supportedSizes: [...resolved.model.supportedSizes],
    supportedQualities: [...resolved.model.supportedQualities],
    supportedFormats: [...resolved.model.supportedFormats],
    maxOutputCount: resolved.model.maxOutputCount,
    maxReferenceImages: resolved.model.maxReferenceImages,
  }
  const profile: ImageProviderProfile = {
    id: resolved.provider.id,
    name: resolved.provider.name,
    adapterKind: imageAdapterKindForRuntimeAdapter(resolved.adapterId ?? 'openai.images'),
    baseUrl: resolved.provider.baseUrl,
    credentialId: resolved.provider.credentialId,
    defaultModelConfigId: model.id,
    modelConfigs: [model],
    timeoutMs: UNIFIED_IMAGE_REQUEST_TIMEOUT_MS,
    concurrency: 1,
    sendOutputFormat: true,
    sendResponseFormat: false,
    enabled: resolved.provider.enabled,
  }
  return {
    profile,
    model,
    baseUrl: normalizeProviderBaseUrl(profile.baseUrl),
    ...(resolved.sizing ? { sizing: resolved.sizing } : {}),
  }
}

const resolveUnifiedProviderAndModel = async (
  resolver: NonNullable<ImageProviderServiceDependencies['resolveMediaModel']>,
  profileId: string,
  modelId: string,
): Promise<ResolvedImageProviderModel> => {
  let resolved: {
    provider: MediaProviderProfile
    model: RuntimeMediaImageModelConfig
    adapterId?: ImageTaskRuntimeAdapterId
    sizing?: {
      defaultSize2k?: string
      defaultSize4k?: string
      sourceSizeContract?: 'gpt-image-2-arbitrary-v1' | 'google-gemini-ratio-tier-v1'
    }
  }
  try {
    resolved = await resolver(modelId, 'image')
  } catch {
    return fail('image_provider_data_unavailable', 'Image provider configuration is unavailable.')
  }
  return adaptUnifiedProviderAndModel(resolved, profileId, modelId)
}

export const resolveProviderAndModel = async (
  dependencies: Pick<ImageProviderServiceDependencies, 'readData' | 'resolveMediaModel'>,
  profileId: string,
  modelId: string,
): Promise<ResolvedImageProviderModel> =>
  dependencies.resolveMediaModel
    ? resolveUnifiedProviderAndModel(dependencies.resolveMediaModel, profileId, modelId)
    : readProviderAndModel(dependencies.readData, profileId, modelId)

export const stableConfigurationFingerprint = (
  profile: ImageProviderProfile,
  model: ImageModelConfig,
  baseUrl: string,
  credentialScope?: string,
): string => {
  const canonicalConfiguration = {
    ...(credentialScope ? { credentialScope } : {}),
    adapterKind: profile.adapterKind,
    baseUrl,
    profileId: profile.id,
    credentialId: profile.credentialId,
    modelConfigId: model.id,
    upstreamModel: model.upstreamModel,
    timeoutMs: profile.timeoutMs,
    sendOutputFormat: profile.sendOutputFormat,
    sendResponseFormat: profile.sendResponseFormat,
    responseFormat: profile.responseFormat ?? null,
    capabilities: {
      maskedEdit: model.capabilities.maskedEdit,
      referenceImage: model.capabilities.referenceImage,
      textToImage: model.capabilities.textToImage,
    },
    supportedSizes: [...model.supportedSizes].sort(),
    supportedQualities: [...model.supportedQualities].sort(),
    supportedFormats: [...model.supportedFormats].sort(),
    maxOutputCount: model.maxOutputCount,
    maxReferenceImages: model.maxReferenceImages,
  }

  return `sha256:${createHash('sha256').update(JSON.stringify(canonicalConfiguration)).digest('hex')}`
}

const selectSmallestSize = (sizes: readonly string[]): string => {
  if (sizes.length === 0) {
    return fail('image_size_unsupported', 'The image model has no supported size.')
  }

  const ranked = sizes.map((size, index) => {
    const match = /^(\d+)x(\d+)$/.exec(size)
    const width = match?.[1] ? Number(match[1]) : Number.POSITIVE_INFINITY
    const height = match?.[2] ? Number(match[2]) : Number.POSITIVE_INFINITY
    return { size, index, area: width * height, width, height }
  })
  ranked.sort(
    (left, right) =>
      left.area - right.area || left.width - right.width || left.height - right.height || left.index - right.index,
  )
  return ranked[0]?.size ?? fail('image_size_unsupported', 'The image model has no supported size.')
}

const selectConnectionTestQuality = (
  qualities: readonly CreateImageTaskRequest['quality'][],
): CreateImageTaskRequest['quality'] => {
  if (qualities.includes('low')) return 'low'
  if (qualities.includes('auto')) return 'auto'
  if (qualities[0]) return qualities[0]
  return fail('image_quality_unsupported', 'The image model has no supported quality.')
}

const selectConnectionTestFormat = (
  formats: readonly CreateImageTaskRequest['outputFormat'][],
): CreateImageTaskRequest['outputFormat'] => {
  if (formats.includes('png')) return 'png'
  if (formats[0]) return formats[0]
  return fail('image_output_format_unsupported', 'The image model has no supported output format.')
}

export const createConnectionTestPlan = (
  profileId: string,
  modelId: string,
  model: ImageModelConfig,
): ImageConnectionTestPlan => {
  if (!model.capabilities.textToImage) {
    return fail('image_text_to_image_unsupported', 'This model does not support a generation connection test.')
  }
  return {
    providerProfileId: profileId,
    modelConfigId: modelId,
    billable: true,
    prompt: CONNECTION_TEST_PROMPT,
    size: selectSmallestSize(model.supportedSizes),
    quality: selectConnectionTestQuality(model.supportedQualities),
    outputFormat: selectConnectionTestFormat(model.supportedFormats),
    count: 1,
  }
}
