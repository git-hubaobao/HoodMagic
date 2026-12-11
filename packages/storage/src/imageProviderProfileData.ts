import type { ImageModelConfig, ImageProviderProfile, ImageProviderProfilePublicDto } from '@hoodmagic/image-core'
import {
  deduplicateById,
  finiteNumber,
  isRecord,
  nonEmptyString,
  stringValue,
  uniqueStrings,
} from './imageVideoToolDataValidation'
import type { VideoToolData } from './schema/types'

const sanitizeImageModelConfig = (value: unknown): ImageModelConfig | undefined => {
  const record = isRecord(value) ? value : undefined
  const capabilities = record && isRecord(record.capabilities) ? record.capabilities : undefined
  const id = record && nonEmptyString(record.id)
  const label = record && nonEmptyString(record.label)
  const upstreamModel = record && nonEmptyString(record.upstreamModel)
  const maxOutputCount = record && finiteNumber(record.maxOutputCount)
  const maxReferenceImages = record && finiteNumber(record.maxReferenceImages)

  if (
    !record ||
    !capabilities ||
    !id ||
    !label ||
    !upstreamModel ||
    typeof record.enabled !== 'boolean' ||
    typeof capabilities.textToImage !== 'boolean' ||
    typeof capabilities.referenceImage !== 'boolean' ||
    typeof capabilities.maskedEdit !== 'boolean' ||
    maxOutputCount === undefined ||
    maxReferenceImages === undefined
  ) {
    return undefined
  }

  return {
    id,
    label,
    upstreamModel,
    enabled: record.enabled,
    capabilities: {
      textToImage: capabilities.textToImage,
      referenceImage: capabilities.referenceImage,
      maskedEdit: capabilities.maskedEdit,
    },
    supportedSizes: uniqueStrings(record.supportedSizes),
    supportedQualities: uniqueStrings(record.supportedQualities).filter(
      (quality): quality is ImageModelConfig['supportedQualities'][number] =>
        quality === 'auto' || quality === 'low' || quality === 'medium' || quality === 'high' || quality === 'xhigh' || quality === 'max',
    ),
    supportedFormats: uniqueStrings(record.supportedFormats).filter(
      (format): format is ImageModelConfig['supportedFormats'][number] =>
        format === 'png' || format === 'jpeg' || format === 'webp',
    ),
    maxOutputCount,
    maxReferenceImages,
  }
}

export const sanitizeImageProviderProfile = (value: unknown): ImageProviderProfile | undefined => {
  const record = isRecord(value) ? value : undefined
  const id = record && nonEmptyString(record.id)
  const name = record && nonEmptyString(record.name)
  const baseUrl = record && stringValue(record.baseUrl)
  const credentialId = record && nonEmptyString(record.credentialId)
  const defaultModelConfigId = record && stringValue(record.defaultModelConfigId)
  const timeoutMs = record && finiteNumber(record.timeoutMs)
  const concurrency = record && finiteNumber(record.concurrency)

  if (
    !record ||
    !id ||
    !name ||
    record.adapterKind !== 'openai-images-compatible' ||
    baseUrl === undefined ||
    !credentialId ||
    defaultModelConfigId === undefined ||
    timeoutMs === undefined ||
    concurrency === undefined ||
    typeof record.sendOutputFormat !== 'boolean' ||
    typeof record.sendResponseFormat !== 'boolean' ||
    typeof record.enabled !== 'boolean'
  ) {
    return undefined
  }

  const modelConfigs = Array.isArray(record.modelConfigs)
    ? record.modelConfigs.map(sanitizeImageModelConfig).filter((model): model is ImageModelConfig => Boolean(model))
    : []
  const seenModelIds = new Set<string>()

  return {
    id,
    name,
    adapterKind: 'openai-images-compatible',
    baseUrl,
    credentialId,
    defaultModelConfigId,
    modelConfigs: modelConfigs.filter((model) => {
      if (seenModelIds.has(model.id)) {
        return false
      }
      seenModelIds.add(model.id)
      return true
    }),
    timeoutMs,
    concurrency,
    sendOutputFormat: record.sendOutputFormat,
    sendResponseFormat: record.sendResponseFormat,
    ...(record.responseFormat === 'url' || record.responseFormat === 'b64_json'
      ? { responseFormat: record.responseFormat }
      : {}),
    enabled: record.enabled,
  }
}

export const sanitizeImageProviderProfiles = (value: unknown): ImageProviderProfile[] =>
  deduplicateById(
    Array.isArray(value)
      ? value.map(sanitizeImageProviderProfile).filter((item): item is ImageProviderProfile => Boolean(item))
      : [],
  )

export type SafeImageProviderProfile = ImageProviderProfilePublicDto

export const toSafeImageProviderProfiles = (
  data: Pick<VideoToolData, 'imageProviderProfiles'>,
  credentialStatuses: Readonly<Record<string, boolean>>,
): SafeImageProviderProfile[] =>
  data.imageProviderProfiles.map((profile) => ({
    id: profile.id,
    name: profile.name,
    adapterKind: profile.adapterKind,
    baseUrl: profile.baseUrl,
    defaultModelConfigId: profile.defaultModelConfigId,
    modelConfigs: profile.modelConfigs.map((model) => ({
      id: model.id,
      label: model.label,
      upstreamModel: model.upstreamModel,
      enabled: model.enabled,
      capabilities: {
        textToImage: model.capabilities.textToImage,
        referenceImage: model.capabilities.referenceImage,
        maskedEdit: model.capabilities.maskedEdit,
      },
      supportedSizes: [...model.supportedSizes],
      supportedQualities: [...model.supportedQualities],
      supportedFormats: [...model.supportedFormats],
      maxOutputCount: model.maxOutputCount,
      maxReferenceImages: model.maxReferenceImages,
    })),
    timeoutMs: profile.timeoutMs,
    concurrency: profile.concurrency,
    sendOutputFormat: profile.sendOutputFormat,
    sendResponseFormat: profile.sendResponseFormat,
    ...(profile.responseFormat !== undefined ? { responseFormat: profile.responseFormat } : {}),
    enabled: profile.enabled,
    hasApiKey: credentialStatuses[profile.credentialId] === true,
  }))

export const toSafeVideoToolSettings = (
  data: Pick<VideoToolData, 'imageProviderProfiles'>,
  credentialStatuses: Readonly<Record<string, boolean>>,
): { imageProviderProfiles: SafeImageProviderProfile[] } => ({
  imageProviderProfiles: toSafeImageProviderProfiles(data, credentialStatuses),
})
