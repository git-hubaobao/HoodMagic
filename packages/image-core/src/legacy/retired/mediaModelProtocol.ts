import type {
  AudioModelCapabilities,
  ImageModelCapabilities,
  TextModelCapabilities,
  VideoModelCapabilities,
} from '../../mediaModelCapabilities'

/**
 * V4 protocol strings are read only. They exist solely for migration and
 * history parsing, never for active catalog creation or runtime dispatch.
 */
export type RetainedLegacyMediaModelProtocol =
  | 'openai-llm'
  | 'openai-images'
  | 'volcengine-seedance'
  | 'hoodmagic-seedance'
  | 'volcengine-audio-generation'

export type RetiredMediaModelProtocol = 'hoodmagic-openai-video' | 'openai-speech' | 'hoodmagic-speech'

export type LegacyMediaModelProtocol = RetainedLegacyMediaModelProtocol | RetiredMediaModelProtocol

export const RETIRED_MEDIA_MODEL_PROTOCOL_REASON_CODE = 'model_protocol_retired' as const

export const RETIRED_MEDIA_MODEL_PROTOCOLS = Object.freeze([
  'hoodmagic-openai-video',
  'openai-speech',
  'hoodmagic-speech',
] as const satisfies readonly RetiredMediaModelProtocol[])

export const isRetiredMediaModelProtocol = (value: unknown): value is RetiredMediaModelProtocol =>
  typeof value === 'string' && (RETIRED_MEDIA_MODEL_PROTOCOLS as readonly string[]).includes(value)

/**
 * Bounded discriminator used by parsers before reading a full V4 model
 * payload. It cannot produce an executable Adapter binding.
 */
export type LegacyMediaModelSnapshot = Readonly<{
  id: string
  providerId: string
  mediaKind: 'text' | 'image' | 'video' | 'audio'
  protocol: LegacyMediaModelProtocol
  label: string
  upstreamModel: string
  enabled: boolean
}>

type LegacyMediaModelBase = LegacyMediaModelSnapshot

export type LegacyMediaTextModelConfig = LegacyMediaModelBase & {
  mediaKind: 'text'
  protocol: 'openai-llm'
  capabilities: TextModelCapabilities
}

export type LegacyMediaImageModelConfig = LegacyMediaModelBase & {
  mediaKind: 'image'
  protocol: 'openai-images'
  capabilities: ImageModelCapabilities
  supportedSizes: string[]
  supportedQualities: Array<'auto' | 'low' | 'medium' | 'high'>
  supportedFormats: Array<'png' | 'jpeg' | 'webp'>
  maxOutputCount: number
  maxReferenceImages: number
}

export type LegacyMediaVideoModelConfig = LegacyMediaModelBase & {
  mediaKind: 'video'
  protocol: 'volcengine-seedance' | 'hoodmagic-seedance' | 'hoodmagic-openai-video'
  capabilities: VideoModelCapabilities
}

export type LegacyMediaAudioModelConfig = LegacyMediaModelBase & {
  mediaKind: 'audio'
  protocol: 'openai-speech' | 'hoodmagic-speech' | 'volcengine-audio-generation'
  capabilities: AudioModelCapabilities
}

export type LegacyMediaModelConfig =
  | LegacyMediaTextModelConfig
  | LegacyMediaImageModelConfig
  | LegacyMediaVideoModelConfig
  | LegacyMediaAudioModelConfig

/**
 * Read-only V4 profile shape. `credentialId` remains available only to the
 * Main-process migration coordinator while it fans out replacement bindings.
 */
export type LegacyMediaProviderProfile = Readonly<{
  id: string
  name: string
  baseUrl: string
  credentialId: string
  enabled: boolean
  modelConfigs: readonly LegacyMediaModelConfig[]
}>

export type LegacyMediaProviderProfilePublicDto = Omit<LegacyMediaProviderProfile, 'credentialId'> & {
  hasApiKey: boolean
}
