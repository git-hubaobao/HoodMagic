import type {
  LegacyMediaAudioModelConfig,
  LegacyMediaImageModelConfig,
  LegacyMediaModelConfig,
  LegacyMediaModelProtocol,
  LegacyMediaProviderProfile,
  LegacyMediaProviderProfilePublicDto,
  LegacyMediaTextModelConfig,
  LegacyMediaVideoModelConfig,
} from './legacy/retired/mediaModelProtocol'
import type {
  AudioModelCapabilities,
  ImageModelCapabilities,
  TextModelCapabilities,
  VideoModelCapabilities,
} from './mediaModelCapabilities'

export type {
  LegacyMediaAudioModelConfig,
  LegacyMediaImageModelConfig,
  LegacyMediaModelConfig,
  LegacyMediaModelProtocol,
  LegacyMediaModelSnapshot,
  LegacyMediaProviderProfile,
  LegacyMediaProviderProfilePublicDto,
  LegacyMediaTextModelConfig,
  LegacyMediaVideoModelConfig,
  RetainedLegacyMediaModelProtocol,
} from './legacy/retired/mediaModelProtocol'
export type {
  AudioFormat,
  AudioModelCapabilities,
  AudioParameterSchemaId,
  AudioPromptReferenceMode,
  AudioReferenceMedia,
  AudioReferencePolicy,
  ImageModelCapabilities,
  TextModelCapabilities,
  VideoModelCapabilities,
} from './mediaModelCapabilities'

export type MediaKind = 'text' | 'image' | 'video' | 'audio'

/**
 * The only Adapter IDs that an active catalog may bind to. Historical
 * protocol strings belong to `legacy/retired`, never to a new configuration.
 */
export type MediaAdapterId =
  | 'openai.chat-completions'
  | 'openai.images'
  | 'google.gemini-images'
  | 'google.gemini-interactions'
  | 'minimax.chat-completions'
  | 'minimax.images'
  | 'minimax.h3'
  | 'volcengine.ark-chat-completions'
  | 'volcengine.ark-images'
  | 'volcengine.seedance'
  | 'hoodmagic.seedance'
  | 'volcengine.seed-audio'

export const ACTIVE_MEDIA_ADAPTER_IDS = Object.freeze([
  'openai.chat-completions',
  'openai.images',
  'google.gemini-images',
  'google.gemini-interactions',
  'minimax.chat-completions',
  'minimax.images',
  'minimax.h3',
  'volcengine.ark-chat-completions',
  'volcengine.ark-images',
  'volcengine.seedance',
  'hoodmagic.seedance',
  'volcengine.seed-audio',
] as const satisfies readonly MediaAdapterId[])

export type MediaAdapterContractVersion = 1

/**
 * Main resolves the connection, endpoint, and credentials from this stable
 * binding. It must not be replaced by a renderer-supplied protocol string.
 */
export type MediaAdapterRuntimeBinding<TAdapterId extends MediaAdapterId = MediaAdapterId> = Readonly<{
  providerConnectionId: string
  adapterId: TAdapterId
  contractVersion: MediaAdapterContractVersion
}>

/**
 * @deprecated V4 compatibility alias for history parsing only. New active
 * configuration must use `MediaAdapterId` and `MediaAdapterRuntimeBinding`.
 */
export type MediaModelProtocol = LegacyMediaModelProtocol

export type ActiveMediaImageModelConfig = MediaAdapterRuntimeBinding<
  'openai.images' | 'google.gemini-images'
  | 'google.gemini-interactions' | 'minimax.images' | 'volcengine.ark-images'
> & {
  id: string
  mediaKind: 'image'
  label: string
  upstreamModel: string
  enabled: boolean
  capabilities: ImageModelCapabilities
  supportedSizes: string[]
  supportedQualities: Array<'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'>
  supportedFormats: Array<'png' | 'jpeg' | 'webp'>
  maxOutputCount: number
  maxReferenceImages: number
}

export type ActiveMediaVideoModelConfig = MediaAdapterRuntimeBinding<
  'volcengine.seedance' | 'hoodmagic.seedance' | 'minimax.h3'
> & {
  id: string
  mediaKind: 'video'
  label: string
  upstreamModel: string
  enabled: boolean
  capabilities: VideoModelCapabilities
}

export type ActiveMediaTextModelConfig = MediaAdapterRuntimeBinding<
  'openai.chat-completions' | 'minimax.chat-completions' | 'volcengine.ark-chat-completions'
> & {
  id: string
  mediaKind: 'text'
  label: string
  upstreamModel: string
  enabled: boolean
  capabilities: TextModelCapabilities
}

export type ActiveMediaAudioModelConfig = MediaAdapterRuntimeBinding<'volcengine.seed-audio'> & {
  id: string
  mediaKind: 'audio'
  label: string
  upstreamModel: string
  enabled: boolean
  capabilities: AudioModelCapabilities
}

export type ActiveMediaModelConfig =
  | ActiveMediaTextModelConfig
  | ActiveMediaImageModelConfig
  | ActiveMediaVideoModelConfig
  | ActiveMediaAudioModelConfig

/**
 * @deprecated V4 catalog shape for explicit legacy parsing and staged
 * migration only. It cannot be used as a V5 runtime binding.
 */
export type MediaTextModelConfig = LegacyMediaTextModelConfig
/** @deprecated See `MediaTextModelConfig`. */
export type MediaImageModelConfig = LegacyMediaImageModelConfig
/** @deprecated See `MediaTextModelConfig`. */
export type MediaVideoModelConfig = LegacyMediaVideoModelConfig
/** @deprecated See `MediaTextModelConfig`. */
export type MediaAudioModelConfig = LegacyMediaAudioModelConfig
/** @deprecated See `MediaTextModelConfig`. */
export type MediaModelConfig = LegacyMediaModelConfig

/**
 * An active user account profile. Service endpoints and credentials are
 * deliberately owned by individual connections, not by this profile.
 */
export type ActiveMediaProviderProfile = {
  id: string
  providerDefinitionId: string
  name: string
  enabled: boolean
}

/**
 * Main-only connection record. Its endpoint configuration and credential
 * binding must never cross an IPC or Renderer boundary.
 */
export type MediaProviderConnection = {
  id: string
  providerProfileId: string
  slotId: string
  endpointSchemaId: string
  endpointConfig: Readonly<Record<string, string | number | boolean>>
  credentialSchemaId: string
  credentialBindingId: string
  enabled: boolean
}

export type ActiveMediaProviderProfilePublicDto = ActiveMediaProviderProfile

/** @deprecated V4 profile shape for migration and history parsing only. */
export type MediaProviderProfile = LegacyMediaProviderProfile
/** @deprecated V4 public profile shape for migration and history parsing only. */
export type MediaProviderProfilePublicDto = LegacyMediaProviderProfilePublicDto

export type MediaProviderConnectionPublicDto = {
  id: string
  providerProfileId: string
  slotId: string
  enabled: boolean
  endpoint: {
    status: 'configured' | 'not_configured'
  }
  credential: {
    complete: boolean
  }
}

export type MediaCatalogDefaults = {
  defaultTextModelId?: string
  defaultImageModelId?: string
  defaultVideoModelId?: string
  defaultAudioModelId?: string
}

/**
 * Legacy image-only projection retained until callers move to MediaModelConfig.
 */
export type ImageModelConfig = {
  id: string
  label: string
  upstreamModel: string
  enabled: boolean
  capabilities: ImageModelCapabilities
  supportedSizes: string[]
  supportedQualities: Array<'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'>
  supportedFormats: Array<'png' | 'jpeg' | 'webp'>
  maxOutputCount: number
  maxReferenceImages: number
}

export type ImageProviderAdapterKind =
  | 'openai-images-compatible'
  | 'minimax-images'
  | 'bailian-images'
  | 'kling-images'
  | 'moyu-images'
  | 'moyu-seedream-images'
  | 'moyu-async-images'
  | 'volcengine-ark-images'
  | 'google-gemini-images'
  | 'google-gemini-interactions'

export type ImageProviderProfile = {
  id: string
  name: string
  adapterKind: ImageProviderAdapterKind
  baseUrl: string
  credentialId: string
  defaultModelConfigId: string
  modelConfigs: ImageModelConfig[]
  timeoutMs: number
  concurrency: number
  sendOutputFormat: boolean
  sendResponseFormat: boolean
  responseFormat?: 'url' | 'b64_json'
  enabled: boolean
}

export type ImageProviderProfilePublicDto = Omit<ImageProviderProfile, 'credentialId'> & {
  hasApiKey: boolean
}

export type ImageArtifactPromotion = {
  contentHash: string
  targetKey: string
  targetKind: 'public_url' | 'seedance_asset'
  status: 'pending' | 'uploading' | 'processing' | 'ready' | 'failed'
  objectKey?: string
  publicUrl?: string
  seedanceAssetId?: string
  error?: string
  userMessage?: string
  cleanupRequired?: boolean
  updatedAt: string
}

export type ImageArtifact = {
  layer?: import('./imageLayerMetadata').ImageLayerMetadata
  id: string
  taskId: string
  outputId: string
  outputIndex: number
  filePath: string
  fileUrl: string
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp'
  width?: number
  height?: number
  sizeBytes: number
  source: 'provider_url' | 'provider_base64'
  contentHash: string
  contentIdentity: string
  revisedPrompt?: string
  promotions: ImageArtifactPromotion[]
  createdAt: string
}

export type ImageArtifactPublicPromotion = Readonly<{
  targetKind: ImageArtifactPromotion['targetKind']
  status: ImageArtifactPromotion['status']
  updatedAt: string
  userMessage?: string
}>

export type ImageArtifactPublicDto = Readonly<{
  layer?: import('./imageLayerMetadata').ImageLayerMetadata
  id: string
  taskId: string
  outputId: string
  outputIndex: number
  fileUrl: string
  mimeType: ImageArtifact['mimeType']
  width?: number
  height?: number
  sizeBytes: number
  source: ImageArtifact['source']
  /** Legacy renderer fixture/history compatibility; Main projections omit these fields. */
  contentHash?: string
  contentIdentity?: string
  revisedPrompt?: string
  readonly promotions: readonly ImageArtifactPublicPromotion[]
  createdAt: string
}>

export const upsertImageArtifactPromotion = (
  promotions: readonly ImageArtifactPromotion[],
  promotion: ImageArtifactPromotion,
): ImageArtifactPromotion[] => {
  const existingIndex = promotions.findIndex(
    (candidate) =>
      candidate.contentHash === promotion.contentHash &&
      candidate.targetKind === promotion.targetKind &&
      candidate.targetKey === promotion.targetKey,
  )
  const nextPromotion = { ...promotion }

  if (existingIndex < 0) {
    return [...promotions, nextPromotion]
  }

  return promotions.map((candidate, index) => (index === existingIndex ? nextPromotion : { ...candidate }))
}

export const toImageArtifactPublicDto = (artifact: ImageArtifact, controlledUrl: string): ImageArtifactPublicDto => {
  const expectedUrl = `hoodmagic-image://artifact/${encodeURIComponent(artifact.id)}`
  if (controlledUrl !== expectedUrl) {
    throw new TypeError('Controlled image artifact URL does not match the artifact identity.')
  }

  return {
    id: artifact.id,
    taskId: artifact.taskId,
    outputId: artifact.outputId,
    outputIndex: artifact.outputIndex,
    fileUrl: controlledUrl,
    mimeType: artifact.mimeType,
    ...(artifact.width !== undefined ? { width: artifact.width } : {}),
    ...(artifact.height !== undefined ? { height: artifact.height } : {}),
    sizeBytes: artifact.sizeBytes,
    source: artifact.source,
    ...(artifact.layer ? { layer: artifact.layer } : {}),
    ...(artifact.revisedPrompt !== undefined ? { revisedPrompt: artifact.revisedPrompt } : {}),
    promotions: artifact.promotions.map((promotion) => ({
      targetKind: promotion.targetKind,
      status: promotion.status,
      updatedAt: promotion.updatedAt,
      ...(promotion.userMessage !== undefined ? { userMessage: promotion.userMessage } : {}),
    })),
    createdAt: artifact.createdAt,
  }
}
