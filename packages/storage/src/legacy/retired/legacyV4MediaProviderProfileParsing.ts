// V4 parsing is isolated here for migration and read-only historical records.
import type { MediaModelConfig, MediaProviderProfile, MediaProviderProfilePublicDto } from '@hoodmagic/image-core'
import {
  deduplicateById,
  finiteNumber,
  isRecord,
  nonEmptyString,
  uniqueStrings,
} from '../../imageVideoToolDataValidation'
import { cloneAudioMediaCapabilities, sanitizeAudioMediaModel } from './legacyV4AudioMediaModelParsing'
import { sanitizeTextMediaModel } from './legacyV4TextMediaModelParsing'
import type { VideoToolData } from '../../schema/types'

const imageQualities = new Set(['auto', 'low', 'medium', 'high'])
const imageFormats = new Set(['png', 'jpeg', 'webp'])
const videoResolutions = new Set(['480p', '720p', '1080p'])
const videoRatios = new Set(['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'])
const isVideoProtocol = (
  value: unknown,
): value is 'volcengine-seedance' | 'hoodmagic-seedance' | 'hoodmagic-openai-video' =>
  value === 'volcengine-seedance' || value === 'hoodmagic-seedance' || value === 'hoodmagic-openai-video'

const sanitizeMediaModelConfig = (value: unknown, providerId: string): MediaModelConfig | undefined => {
  const record = isRecord(value) ? value : undefined
  const id = record && nonEmptyString(record.id)
  const label = record && nonEmptyString(record.label)
  const upstreamModel = record && nonEmptyString(record.upstreamModel)
  if (
    !record ||
    !id ||
    !label ||
    !upstreamModel ||
    record.providerId !== providerId ||
    typeof record.enabled !== 'boolean' ||
    !isRecord(record.capabilities)
  ) {
    return undefined
  }

  if (record.mediaKind === 'text' && record.protocol === 'openai-llm') {
    return sanitizeTextMediaModel(record, record.capabilities, {
      id,
      providerId,
      label: label.trim(),
      upstreamModel: upstreamModel.trim(),
      enabled: record.enabled,
    })
  }

  if (record.mediaKind === 'image' && record.protocol === 'openai-images') {
    const maxOutputCount = finiteNumber(record.maxOutputCount)
    const maxReferenceImages = finiteNumber(record.maxReferenceImages)
    if (
      typeof record.capabilities.textToImage !== 'boolean' ||
      typeof record.capabilities.referenceImage !== 'boolean' ||
      typeof record.capabilities.maskedEdit !== 'boolean' ||
      maxOutputCount === undefined ||
      maxReferenceImages === undefined
    ) {
      return undefined
    }
    return {
      id,
      providerId,
      mediaKind: 'image',
      label: label.trim(),
      upstreamModel: upstreamModel.trim(),
      protocol: 'openai-images',
      enabled: record.enabled,
      capabilities: {
        textToImage: record.capabilities.textToImage,
        referenceImage: record.capabilities.referenceImage,
        maskedEdit: record.capabilities.maskedEdit,
      },
      supportedSizes: uniqueStrings(record.supportedSizes),
      supportedQualities: uniqueStrings(record.supportedQualities).filter(
        (quality): quality is 'auto' | 'low' | 'medium' | 'high' => imageQualities.has(quality),
      ),
      supportedFormats: uniqueStrings(record.supportedFormats).filter((format): format is 'png' | 'jpeg' | 'webp' =>
        imageFormats.has(format),
      ),
      maxOutputCount,
      maxReferenceImages,
    }
  }

  if (record.mediaKind === 'audio') {
    return sanitizeAudioMediaModel(record, record.capabilities, {
      id,
      providerId,
      label: label.trim(),
      upstreamModel: upstreamModel.trim(),
      enabled: record.enabled,
    })
  }

  const protocol = record.protocol
  if (record.mediaKind !== 'video' || !isVideoProtocol(protocol)) {
    return undefined
  }
  const durationMin = finiteNumber(record.capabilities.durationMin)
  const durationMax = finiteNumber(record.capabilities.durationMax)
  if (
    durationMin === undefined ||
    durationMax === undefined ||
    typeof record.capabilities.supportsAudio !== 'boolean' ||
    typeof record.capabilities.supportsWebSearch !== 'boolean' ||
    typeof record.capabilities.supportsLastFrame !== 'boolean'
  ) {
    return undefined
  }
  return {
    id,
    providerId,
    mediaKind: 'video',
    label: label.trim(),
    upstreamModel: upstreamModel.trim(),
    protocol,
    enabled: record.enabled,
    capabilities: {
      supportedResolutions: uniqueStrings(record.capabilities.supportedResolutions).filter(
        (resolution): resolution is '480p' | '720p' | '1080p' => videoResolutions.has(resolution),
      ),
      supportedRatios: uniqueStrings(record.capabilities.supportedRatios).filter(
        (ratio): ratio is 'adaptive' | '16:9' | '9:16' | '1:1' | '4:3' | '3:4' | '21:9' => videoRatios.has(ratio),
      ),
      durationMin,
      durationMax,
      supportsAudio: record.capabilities.supportsAudio,
      supportsWebSearch: record.capabilities.supportsWebSearch,
      supportsLastFrame: record.capabilities.supportsLastFrame,
      ...(typeof record.capabilities.allowSmartDuration === 'boolean'
        ? { allowSmartDuration: record.capabilities.allowSmartDuration }
        : {}),
    },
  }
}

export const sanitizeMediaProviderProfile = (value: unknown): MediaProviderProfile | undefined => {
  const record = isRecord(value) ? value : undefined
  const id = record && nonEmptyString(record.id)
  const name = record && nonEmptyString(record.name)
  const credentialId = record && nonEmptyString(record.credentialId)
  if (!record || !id || !name || !credentialId || typeof record.baseUrl !== 'string') {
    return undefined
  }
  const seenModelIds = new Set<string>()
  const seenUpstreamModels = new Set<string>()
  const modelConfigs = Array.isArray(record.modelConfigs)
    ? record.modelConfigs
        .map((model) => sanitizeMediaModelConfig(model, id))
        .filter((model): model is MediaModelConfig => Boolean(model))
        .filter((model) => {
          if (seenModelIds.has(model.id) || seenUpstreamModels.has(model.upstreamModel)) {
            return false
          }
          seenModelIds.add(model.id)
          seenUpstreamModels.add(model.upstreamModel)
          return true
        })
    : []
  return { id, name, baseUrl: record.baseUrl, credentialId, enabled: true, modelConfigs }
}

export const sanitizeMediaProviderProfiles = (value: unknown): MediaProviderProfile[] => {
  const profiles = deduplicateById(
    Array.isArray(value)
      ? value.map(sanitizeMediaProviderProfile).filter((item): item is MediaProviderProfile => Boolean(item))
      : [],
  )
  const modelIds = new Set<string>()
  return profiles.map((profile) => ({
    ...profile,
    modelConfigs: profile.modelConfigs.filter((model) => {
      if (modelIds.has(model.id)) {
        return false
      }
      modelIds.add(model.id)
      return true
    }),
  }))
}

export const toSafeMediaProviderProfiles = (
  data: Pick<VideoToolData, 'mediaProviderProfiles'>,
  credentialStatuses: Readonly<Record<string, boolean>>,
): MediaProviderProfilePublicDto[] =>
  data.mediaProviderProfiles.map((profile) => ({
    id: profile.id,
    name: profile.name,
    baseUrl: profile.baseUrl,
    enabled: true,
    modelConfigs: profile.modelConfigs.map((model) => ({
      ...model,
      capabilities: model.mediaKind === 'audio' ? cloneAudioMediaCapabilities(model) : { ...model.capabilities },
      ...(model.mediaKind === 'image'
        ? {
            supportedSizes: [...model.supportedSizes],
            supportedQualities: [...model.supportedQualities],
            supportedFormats: [...model.supportedFormats],
          }
        : {}),
    })) as MediaModelConfig[],
    hasApiKey: credentialStatuses[profile.credentialId] === true,
  }))
