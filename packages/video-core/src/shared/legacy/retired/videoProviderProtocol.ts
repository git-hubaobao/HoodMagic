import type {
  VideoContentItem,
  VideoGenerationMode,
  VideoProviderType,
  VideoRatio,
  VideoResolution,
  VideoTool,
} from '../../types/videoGenerationPrimitives'

/**
 * V4 video route protocols are an input to historical parsing only. This
 * module has no create, execute, retry, or connection-test capability.
 */
export type RetainedLegacyVideoProviderProtocol = 'volcengine-seedance' | 'hoodmagic-seedance'

export type RetiredVideoProviderProtocol = 'hoodmagic-openai-video'

export type LegacyVideoProviderProtocol = RetainedLegacyVideoProviderProtocol | RetiredVideoProviderProtocol

export const RETIRED_VIDEO_PROVIDER_PROTOCOL_REASON_CODE = 'model_protocol_retired' as const

export const RETIRED_VIDEO_PROVIDER_PROTOCOLS = Object.freeze([
  'hoodmagic-openai-video',
] as const satisfies readonly RetiredVideoProviderProtocol[])

export const isRetiredVideoProviderProtocol = (value: unknown): value is RetiredVideoProviderProtocol =>
  typeof value === 'string' && (RETIRED_VIDEO_PROVIDER_PROTOCOLS as readonly string[]).includes(value)

/**
 * Historical task routing persisted the source endpoint and protocol. It is
 * intentionally not assignable to the active V5 routing binding.
 */
export type LegacyVideoTaskRoutingSnapshot = Readonly<{
  providerProfileId: string
  providerBaseUrl: string
  protocol: LegacyVideoProviderProtocol
  upstreamModel: string
  legacyProvider: VideoProviderType
}>

export type LegacyVideoGenerationRequest = Readonly<{
  provider: VideoProviderType
  modelConfigId?: string
  conversationId?: string
  model: string
  prompt: string
  mode: VideoGenerationMode
  content: VideoContentItem[]
  resolution: VideoResolution
  ratio: VideoRatio
  duration: number
  generateAudio: boolean
  seed?: number
  watermark?: boolean
  returnLastFrame?: boolean
  tools?: VideoTool[]
  callbackUrl?: string
}>

/**
 * Top-level V4 snapshot fields retained for deserialization of local task
 * history. Callers must classify `protocol` before offering any retry UI.
 */
export type LegacyVideoTaskSnapshot = Readonly<{
  providerProfileId?: string
  providerBaseUrl?: string
  protocol?: LegacyVideoProviderProtocol
  upstreamModel?: string
  modelConfigId?: string
}>
