import type {
  ImageArtifact,
  ImageArtifactPublicDto,
  ImageModelConfig,
  ImageProviderProfilePublicDto,
  ImageTask,
  MediaCatalogDefaults,
  MediaModelConfig,
  MediaProviderProfilePublicDto,
  StagedImageReferencePublicDto,
} from '@hoodmagic/image-core'
import { toImageArtifactPublicDto } from '@hoodmagic/image-core'
import { sanitizeImageTask } from '@hoodmagic/storage'
import type {
  ImageConnectionTestPlanPublicDto,
  ImageConnectionTestResultPublicDto,
  ImageCredentialStatusPublicDto,
} from '../../shared/video'
import { projectMediaModel } from '../media/projectMediaModel'
import { toControlledImageArtifactUrl } from './registerImageArtifactProtocol'

export const projectModel = (model: ImageModelConfig): ImageModelConfig => ({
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
})

export const projectProfile = (value: ImageProviderProfilePublicDto): ImageProviderProfilePublicDto => ({
  id: value.id,
  name: value.name,
  adapterKind: value.adapterKind,
  baseUrl: value.baseUrl,
  defaultModelConfigId: value.defaultModelConfigId,
  modelConfigs: value.modelConfigs.map(projectModel),
  timeoutMs: value.timeoutMs,
  concurrency: value.concurrency,
  sendOutputFormat: value.sendOutputFormat,
  sendResponseFormat: value.sendResponseFormat,
  ...(value.responseFormat !== undefined ? { responseFormat: value.responseFormat } : {}),
  enabled: value.enabled,
  hasApiKey: value.hasApiKey,
})

export const projectCredentialStatus = (value: ImageCredentialStatusPublicDto): ImageCredentialStatusPublicDto => ({
  profileId: value.profileId,
  hasApiKey: value.hasApiKey,
})

export const projectMediaProvider = (value: MediaProviderProfilePublicDto): MediaProviderProfilePublicDto => ({
  id: value.id,
  name: value.name,
  baseUrl: value.baseUrl,
  enabled: value.enabled,
  hasApiKey: value.hasApiKey,
  modelConfigs: value.modelConfigs.map(projectMediaModel),
})

export const projectLegacyMediaProvider = (
  value: MediaProviderProfilePublicDto,
  defaultModelConfigId = '',
): ImageProviderProfilePublicDto => ({
  id: value.id,
  name: value.name,
  adapterKind: 'openai-images-compatible',
  baseUrl: value.baseUrl,
  defaultModelConfigId: value.modelConfigs.some(
    (model) => model.mediaKind === 'image' && model.id === defaultModelConfigId,
  )
    ? defaultModelConfigId
    : '',
  modelConfigs: value.modelConfigs
    .filter((model): model is Extract<MediaModelConfig, { mediaKind: 'image' }> => model.mediaKind === 'image')
    .map((model) => ({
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
  timeoutMs: 60_000,
  concurrency: 1,
  sendOutputFormat: true,
  sendResponseFormat: false,
  enabled: value.enabled,
  hasApiKey: value.hasApiKey,
})

export const projectMediaCredentialStatus = (value: {
  providerId: string
  hasApiKey: boolean
}): { providerId: string; hasApiKey: boolean } => ({
  providerId: value.providerId,
  hasApiKey: value.hasApiKey,
})

export const projectMediaCatalogDefaults = (value: MediaCatalogDefaults): MediaCatalogDefaults => ({
  ...(value.defaultTextModelId !== undefined ? { defaultTextModelId: value.defaultTextModelId } : {}),
  ...(value.defaultImageModelId !== undefined ? { defaultImageModelId: value.defaultImageModelId } : {}),
  ...(value.defaultVideoModelId !== undefined ? { defaultVideoModelId: value.defaultVideoModelId } : {}),
  ...(value.defaultAudioModelId !== undefined ? { defaultAudioModelId: value.defaultAudioModelId } : {}),
})

export const projectConnectionPlan = (value: ImageConnectionTestPlanPublicDto): ImageConnectionTestPlanPublicDto => ({
  confirmationToken: value.confirmationToken,
  providerProfileId: value.providerProfileId,
  modelConfigId: value.modelConfigId,
  expiresAt: value.expiresAt,
  mayIncurCharge: true,
  request: {
    prompt: value.request.prompt,
    size: value.request.size,
    quality: value.request.quality,
    outputFormat: value.request.outputFormat,
    count: 1,
  },
})

export const projectConnectionResult = (
  value: ImageConnectionTestResultPublicDto,
): ImageConnectionTestResultPublicDto => ({
  providerProfileId: value.providerProfileId,
  modelConfigId: value.modelConfigId,
  succeeded: true,
  mayIncurCharge: true,
})

export const projectStagedReference = (value: StagedImageReferencePublicDto): StagedImageReferencePublicDto => ({
  source: 'staged_file',
  referenceId: value.referenceId,
  name: value.name,
  mimeType: value.mimeType,
  size: value.size,
  width: value.width,
  height: value.height,
  expiresAt: value.expiresAt,
  ...(value.previewUrl === `hoodmagic-image://staged-reference/${value.referenceId}` ? { previewUrl: value.previewUrl } : {}),
})

export const projectTask = (value: ImageTask): ImageTask => {
  const safe = sanitizeImageTask(value)
  if (!safe) throw new Error('Image operation failed.')
  return safe
}

export const publicArtifacts = (artifacts: readonly ImageArtifact[]): ImageArtifactPublicDto[] =>
  artifacts
    .slice()
    .sort((left, right) => left.outputIndex - right.outputIndex || left.id.localeCompare(right.id))
    .map((artifact) => toImageArtifactPublicDto(artifact, toControlledImageArtifactUrl(artifact.id)))
