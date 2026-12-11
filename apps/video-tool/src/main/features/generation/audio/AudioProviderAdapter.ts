import type { AudioFormat, AudioReferencePolicy } from '@hoodmagic/image-core'
import type { CanonicalUsageMetric } from '../../../../shared/usage/canonicalUsageTypes'

import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'

export const MINIMAX_SPEECH_ADAPTER_ID = 'minimax.speech' as const
export const MINIMAX_SPEECH_CAPABILITY_SCHEMA_ID = 'capability.minimax.speech.v1' as const
export const MINIMAX_SPEECH_PARAMETER_SCHEMA_ID = 'minimax_speech_v1' as const
export type AudioIntent = 'speech' | 'music' | 'video_to_sound' | 'text_to_sound'
const reviewedAudioModels = {
  'bailian.minimax-speech': { intent: 'speech', models: ['MiniMax/speech-2.8-hd', 'MiniMax/speech-2.8-turbo', 'MiniMax/speech-02-hd', 'MiniMax/speech-02-turbo'], schema: 'bailian_hosted_minimax_v1' },
  'kling.text-to-audio': { intent: 'text_to_sound', models: ['kling-text-to-audio'], schema: 'kling_text_to_audio_v1' },
  'kling.video-to-audio': { intent: 'video_to_sound', models: ['kling-video-to-audio'], schema: 'kling_video_to_audio_v1' },
  'google.tts': { intent: 'speech', models: ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts', 'gemini-3.1-flash-tts-preview', 'gemini-2.5-pro-preview-tts'], schema: 'google_tts_v1' },
  'google.lyria': { intent: 'music', models: ['lyria-3-clip-preview', 'lyria-3.5'], schema: 'google_lyria_v1' },
  'volcengine.seed-audio': { intent: 'speech', models: ['seed-audio-1.0'], schema: 'volcengine_seed_audio_v1' },
  'minimax.speech': { intent: 'speech', models: ['speech-2.8-hd', 'speech-2.8-turbo', 'speech-2.6-hd', 'speech-2.6-turbo', 'speech-02-hd', 'speech-02-turbo', 'speech-01-hd', 'speech-01-turbo'], schema: 'minimax_speech_v1' },
  'volcengine.seed-tts': { intent: 'speech', models: ['seed-tts-2.0'], schema: 'volcengine_seed_tts_v1' },
  'bailian.speech-synthesizer': {
    intent: 'speech',
    models: ['qwen-audio-3.0-tts-plus', 'qwen-audio-3.1-tts-flash', 'qwen-audio-3.0-tts-flash', 'cosyvoice-v3.5-plus', 'cosyvoice-v3.5-flash', 'cosyvoice-v3-plus', 'cosyvoice-v3-flash', 'cosyvoice-v2'],
    schema: 'bailian_speech_v1',
  },
  'bailian.qwen-audio': { intent: 'speech', models: ['qwen-audio-3.1-tts-next'], schema: 'bailian_qwen_audio_v1' },
  'bailian.fun-music': { intent: 'music', models: ['fun-music-v1', 'fun-music-preview'], schema: 'bailian_fun_music_v1' },
  'minimax.music': { intent: 'music', models: ['music-3.0', 'music-2.6', 'music-cover'], schema: 'minimax_music_v1' },
} as const
export type AudioAdapterId = keyof typeof reviewedAudioModels
export type AudioUpstreamModel = (typeof reviewedAudioModels)[AudioAdapterId]['models'][number]
export const isAudioAdapterId = (value: unknown): value is AudioAdapterId =>
  typeof value === 'string' && Object.hasOwn(reviewedAudioModels, value)
export const isActiveAudioModel = (adapter: unknown, model: unknown): boolean =>
  isAudioAdapterId(adapter) &&
  typeof model === 'string' &&
  (reviewedAudioModels[adapter].models as readonly string[]).includes(model)
export const audioIntentForAdapter = (adapter: AudioAdapterId): AudioIntent => reviewedAudioModels[adapter].intent
export const audioParameterSchemaForAdapter = (adapter: AudioAdapterId): string => reviewedAudioModels[adapter].schema
export const audioCapabilitySchemaForAdapter = (adapter: AudioAdapterId): string =>
  adapter === 'minimax.speech' ? MINIMAX_SPEECH_CAPABILITY_SCHEMA_ID :
    adapter === 'volcengine.seed-audio' ? VOLCENGINE_SEED_AUDIO_CAPABILITY_SCHEMA_ID :
      `capability.${adapter}.v1`

export const VOLCENGINE_SEED_AUDIO_ADAPTER_ID = 'volcengine.seed-audio' as const
export const VOLCENGINE_SEED_AUDIO_CONTRACT_VERSION = 1 as const
export const VOLCENGINE_SEED_AUDIO_CAPABILITY_SCHEMA_ID = 'capability.volcengine.seed-audio.v1' as const
export const VOLCENGINE_SEED_AUDIO_PARAMETER_SCHEMA_ID = 'volcengine_seed_audio_v1' as const

/**
 * Compatibility-only type for callers outside this directory that have not
 * yet switched their public Canvas projection to V5 identities. Active audio
 * execution never branches on this value.
 */
export type AudioProviderProtocol = string

export type AudioSeedAudioCapabilities = Readonly<{
  operation: 'audio_generation'
  maxInputChars: number
  maxOutputDurationSeconds: number
  maxImageReferences: number
  maxAudioReferences: number
  allowsMixedReferences: boolean
  parameterSchemaId: string
  referencePolicy: AudioReferencePolicy
}>

export type AudioAdapterModelConfig = Readonly<{
  id: string
  providerConnectionId: string
  adapterId: AudioAdapterId
  contractVersion: typeof VOLCENGINE_SEED_AUDIO_CONTRACT_VERSION
  mediaKind: 'audio'
  upstreamModel: AudioUpstreamModel
  enabled: true
  capabilities: AudioSeedAudioCapabilities
}>

export type AudioRuntimeBindingResolver = (modelConfigId: string) => Promise<MainOnlyResolvedProviderRuntimeBinding>

export type ResolvedAudioGenerationReference =
  | Readonly<{
      id: string
      mediaKind: 'audio'
      format: Extract<AudioFormat, 'mp3' | 'opus' | 'wav' | 'flac'>
      mimeType: 'audio/mpeg' | 'audio/ogg' | 'audio/wav' | 'audio/x-wav' | 'audio/flac'
      sizeBytes: number
      durationMs: number
      transport: Readonly<{ kind: 'base64'; data: string }> | Readonly<{ kind: 'url'; url: string }>
    }>
  | Readonly<{
      id: string
      mediaKind: 'video'
      mimeType: 'video/mp4' | 'video/quicktime'
      sizeBytes: number
      durationMs: number
      transport: Readonly<{ kind: 'url'; url: string }>
    }>
  | Readonly<{
      id: string
      mediaKind: 'image'
      mimeType: 'image/jpeg' | 'image/png' | 'image/webp'
      sizeBytes: number
      transport: Readonly<{ kind: 'base64'; data: string }> | Readonly<{ kind: 'url'; url: string }>
    }>

export type AudioAssociatedVideo = Readonly<{ id: string; url: string; durationMs?: number }>

/**
 * Resolves immutable Canvas reference identities into bounded, verified
 * provider-neutral transport material. The Seed Audio adapter owns its final
 * request field mapping.
 */
export type ProviderAudioReferenceResolver = (
  input: Readonly<{
    workflowId?: string
    references: readonly Readonly<Record<string, unknown>>[]
    referencePolicy?: AudioReferencePolicy
    signal: AbortSignal
    /** Non-secret V5 identity for metrics only; never a routing decision. */
    adapterId?: AudioAdapterId
  }>,
) => Promise<readonly ResolvedAudioGenerationReference[]>

export type AudioProviderExecutionInput = Readonly<{
  model: AudioAdapterModelConfig
  /** Main-only, ephemeral binding. It must never be persisted or projected. */
  binding: MainOnlyResolvedProviderRuntimeBinding
  requestId: string
  workflowId: string
  /** Main-authored run identity, never supplied by the Renderer. */
  nodeId?: string
  /** Main-authored Canvas revision for a confirmed cover operation. */
  workflowRevision?: number
  input: Readonly<Record<string, unknown>>
  signal: AbortSignal
  /** Main-only receipt boundary, awaited before output validation or saving. */
  recordUsage?: (metrics: readonly CanonicalUsageMetric[]) => Promise<void>
}>

export type NormalizedAudioProviderResult =
  | Readonly<{
      mode: 'remote_audio'
      url: string
      expiresAt?: number
      contentType?: string
      providerDurationMs?: number
      providerOriginalDurationMs?: number
      format: AudioFormat
      artifactMetadata?: Readonly<{ voice?: string; language?: string }>
      providerRequestId?: string
      subtitleAvailable: boolean
      associatedVideos?: readonly AudioAssociatedVideo[]
    }>
  | Readonly<{
      mode: 'immediate'
      audio: Uint8Array
      contentType: string
      format: AudioFormat
      artifactMetadata?: Readonly<{ voice?: string; language?: string }>
      providerRequestId?: string
      providerDurationMs?: number
      providerOriginalDurationMs?: number
      subtitleAvailable: boolean
      associatedVideos?: readonly AudioAssociatedVideo[]
    }>
  | Readonly<{
      mode: 'polling'
      pollToken: string
      providerRequestId?: string
      retryAfterMs?: number
    }>

export interface AudioProviderAdapter {
  readonly adapterId: AudioAdapterId
  readonly contractVersion: typeof VOLCENGINE_SEED_AUDIO_CONTRACT_VERSION
  execute(input: AudioProviderExecutionInput): Promise<NormalizedAudioProviderResult>
  poll?(input: AudioProviderExecutionInput, pollToken: string): Promise<NormalizedAudioProviderResult>
}

const identifier = (value: unknown, label: string): string => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u.test(value)) {
    throw new TypeError(`${label} is invalid.`)
  }
  return value
}

const requiredInteger = (value: unknown, label: string, maximum: number): number => {
  if (!Number.isSafeInteger(value) || (value as number) < 0 || (value as number) > maximum) {
    throw new TypeError(`${label} is invalid.`)
  }
  return value as number
}

const requiredBoolean = (value: unknown, label: string): boolean => {
  if (typeof value !== 'boolean') throw new TypeError(`${label} is invalid.`)
  return value
}

const assertModelConfig = (model: AudioAdapterModelConfig): void => {
  if (model.mediaKind !== 'audio' || model.enabled !== true) {
    throw new TypeError('Audio adapters accept only enabled audio model configurations.')
  }
  if (
    !isActiveAudioModel(model.adapterId, model.upstreamModel) ||
    model.contractVersion !== VOLCENGINE_SEED_AUDIO_CONTRACT_VERSION
  ) {
    throw new TypeError('Audio model is not bound to the active Seed Audio contract.')
  }
  identifier(model.id, 'Audio model configuration id')
  identifier(model.providerConnectionId, 'Audio provider connection id')
  if (model.capabilities.operation !== 'audio_generation') {
    throw new TypeError('Audio model capability operation is invalid.')
  }
}

const boundedPositiveInteger = (value: unknown, label: string, maximum: number): number => {
  const integer = requiredInteger(value, label, maximum)
  if (integer < 1) throw new TypeError(`${label} is invalid.`)
  return integer
}

export const normalizeAudioExecutionCapabilities = (
  adapterId: AudioAdapterId,
  values: Readonly<Record<string, unknown>>,
): AudioSeedAudioCapabilities => {
  const knownKeys = new Set([
    'operation',
    'maxInputChars',
    'maxOutputDurationSeconds',
    'maxImageReferences',
    'maxAudioReferences',
    'maxVideoReferences',
    'allowsMixedReferences',
  ])
  if (Object.keys(values).some((key) => !knownKeys.has(key)))
    throw new TypeError('Audio capabilities contain an unknown field.')
  if (values.operation !== 'audio_generation') throw new TypeError('Audio capability operation is invalid.')
  const speech = ['bailian.minimax-speech', 'minimax.speech', 'volcengine.seed-tts', 'bailian.speech-synthesizer'].includes(adapterId)
  const maxImages = adapterId === VOLCENGINE_SEED_AUDIO_ADAPTER_ID || adapterId === 'google.lyria' ? 1 : 0
  const maxAudios = adapterId === VOLCENGINE_SEED_AUDIO_ADAPTER_ID || adapterId === 'bailian.qwen-audio' ? 3 :
    adapterId === 'minimax.music' ? 1 : 0
  const maxImageReferences = requiredInteger(values.maxImageReferences, 'Audio max image references', maxImages)
  const maxVideoReferences = requiredInteger(values.maxVideoReferences ?? 0, 'Audio max video references', adapterId === 'kling.video-to-audio' ? 1 : 0)
  const maxAudioReferences = requiredInteger(values.maxAudioReferences, 'Audio max audio references', maxAudios)
  const allowsMixedReferences = requiredBoolean(values.allowsMixedReferences, 'Seed Audio mixed references capability')
  if (allowsMixedReferences) {
    throw new TypeError('Seed Audio mixed references capability is invalid.')
  }
  if (adapterId === 'minimax.music' && maxAudioReferences > 0 &&
      values.maxImageReferences !== 0) {
    throw new TypeError('MiniMax cover references must be audio only.')
  }
  const referencePolicy: AudioReferencePolicy = {
    acceptedMedia: [
      ...(maxImageReferences > 0 ? ['image' as const] : []),
      ...(maxAudioReferences > 0 ? ['audio' as const] : []),
      ...(maxVideoReferences > 0 ? ['video' as const] : []),
    ],
    maxByMedia: { image: maxImageReferences, audio: maxAudioReferences, ...(maxVideoReferences ? { video: maxVideoReferences } : {}) },
    ...(maxVideoReferences ? { minVideoDurationSeconds: 3, maxVideoDurationSeconds: 20, videoMimeTypes: ['video/mp4', 'video/quicktime'] } : {}),
    maxBytesPerReference: maxVideoReferences ? 100 * 1024 * 1024 : adapterId === 'minimax.music' ? 50 * 1024 * 1024 : 10 * 1024 * 1024,
    maxAudioDurationSeconds: adapterId === 'minimax.music' ? 360 : 30,
    ...(adapterId === 'minimax.music' ? { minAudioDurationSeconds: 6 } : {}),
    imageMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
    audioFormats: adapterId === 'minimax.music' ? ['mp3', 'wav', 'flac'] : ['mp3', 'wav', 'opus'],
    allowsMixedMedia: allowsMixedReferences,
  }
  return Object.freeze({
    operation: 'audio_generation',
    maxInputChars: boundedPositiveInteger(values.maxInputChars, 'Audio input limit', speech || audioIntentForAdapter(adapterId) === 'music' ? 9_999 : 3_000),
    maxOutputDurationSeconds: boundedPositiveInteger(
      values.maxOutputDurationSeconds,
      'Seed Audio output duration',
      speech ? 1_800 : audioIntentForAdapter(adapterId) === 'music' ? 600 : 120,
    ),
    maxImageReferences,
    maxAudioReferences,
    allowsMixedReferences,
    parameterSchemaId: audioParameterSchemaForAdapter(adapterId),
    referencePolicy,
  })
}

export const audioAdapterModelFromRuntimeBinding = (
  binding: MainOnlyResolvedProviderRuntimeBinding,
): AudioAdapterModelConfig => {
  if (
    binding.mediaKind !== 'audio' ||
    !isActiveAudioModel(binding.adapterId, binding.upstreamModel) ||
    binding.contractVersion !== VOLCENGINE_SEED_AUDIO_CONTRACT_VERSION ||
    binding.capabilitySchemaId !== audioCapabilitySchemaForAdapter(binding.adapterId as AudioAdapterId)
  ) {
    throw new TypeError('Audio runtime binding is not the active Seed Audio contract.')
  }
  return Object.freeze({
    id: identifier(binding.modelConfigId, 'Audio model configuration id'),
    providerConnectionId: identifier(binding.providerConnectionId, 'Audio provider connection id'),
    adapterId: binding.adapterId as AudioAdapterId,
    contractVersion: VOLCENGINE_SEED_AUDIO_CONTRACT_VERSION,
    mediaKind: 'audio',
    upstreamModel: binding.upstreamModel as AudioUpstreamModel,
    enabled: true,
    capabilities: normalizeAudioExecutionCapabilities(binding.adapterId as AudioAdapterId, binding.capabilityValues),
  })
}

const adapterKey = (adapterId: string, contractVersion: number): string => `${adapterId}@${contractVersion}`

export class AudioProviderAdapterRegistry {
  private readonly adapters = new Map<string, AudioProviderAdapter>()
  private readonly catalogModels = new Map<string, AudioAdapterModelConfig>()

  constructor(adapters: readonly AudioProviderAdapter[] = [], catalogModels: readonly AudioAdapterModelConfig[] = []) {
    for (const adapter of adapters) this.register(adapter)
    for (const model of catalogModels) this.registerCatalogModel(model)
  }

  register(adapter: AudioProviderAdapter): void {
    if (!adapter || typeof adapter !== 'object') throw new TypeError('Audio provider adapter is required.')
    const key = adapterKey(adapter.adapterId, adapter.contractVersion)
    if (
      !Object.hasOwn(reviewedAudioModels, adapter.adapterId) ||
      adapter.contractVersion !== VOLCENGINE_SEED_AUDIO_CONTRACT_VERSION
    ) {
      throw new TypeError('Audio adapter is not an active Seed Audio contract.')
    }
    if (this.adapters.has(key)) throw new TypeError(`An audio provider adapter is already registered for ${key}.`)
    this.adapters.set(key, adapter)
  }

  registerCatalogModel(model: AudioAdapterModelConfig): void {
    assertModelConfig(model)
    if (!this.adapters.has(adapterKey(model.adapterId, model.contractVersion))) {
      throw new TypeError('No active Seed Audio adapter is registered.')
    }
    const existing = this.catalogModels.get(model.id)
    if (existing) {
      if (
        existing.providerConnectionId !== model.providerConnectionId ||
        existing.adapterId !== model.adapterId ||
        existing.contractVersion !== model.contractVersion ||
        existing.upstreamModel !== model.upstreamModel ||
        JSON.stringify(existing.capabilities) !== JSON.stringify(model.capabilities)
      ) {
        throw new TypeError('The audio catalog model identity conflicts with its registered V5 binding.')
      }
      return
    }
    this.catalogModels.set(model.id, model)
  }

  resolve(model: AudioAdapterModelConfig): AudioProviderAdapter {
    assertModelConfig(model)
    const registeredModel = this.catalogModels.get(model.id)
    if (!registeredModel) throw new TypeError('The selected audio catalog model identity is not registered.')
    if (
      registeredModel.providerConnectionId !== model.providerConnectionId ||
      registeredModel.adapterId !== model.adapterId ||
      registeredModel.contractVersion !== model.contractVersion ||
      registeredModel.upstreamModel !== model.upstreamModel
    ) {
      throw new TypeError('The selected audio model does not match its registered V5 binding.')
    }
    const adapter = this.adapters.get(adapterKey(model.adapterId, model.contractVersion))
    if (!adapter) throw new TypeError('No active Seed Audio adapter is registered.')
    return adapter
  }

  async poll(input: AudioProviderExecutionInput, pollToken: string): Promise<NormalizedAudioProviderResult> {
    const adapter = this.resolve(input.model)
    if (!adapter.poll) throw new TypeError('This audio adapter does not support task polling.')
    return adapter.poll(input, pollToken)
  }

  async execute(input: AudioProviderExecutionInput): Promise<NormalizedAudioProviderResult> {
    if (!input || typeof input !== 'object') throw new TypeError('Audio provider execution input is required.')
    if (
      !input.requestId.trim() ||
      input.requestId.length > 256 ||
      !input.workflowId.trim() ||
      input.workflowId.length > 256
    ) {
      throw new TypeError('Audio provider execution identity is invalid.')
    }
    if (
      input.binding.modelConfigId !== input.model.id ||
      input.binding.providerConnectionId !== input.model.providerConnectionId ||
      input.binding.adapterId !== input.model.adapterId ||
      input.binding.contractVersion !== input.model.contractVersion
    ) {
      throw new TypeError('Main-only audio runtime binding does not match the prepared model.')
    }
    return this.resolve(input.model).execute(input)
  }
}
