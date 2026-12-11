import { bailianTextOutputLimit } from './bailianTextMediaContract'
import { nativeTextMediaContract } from './nativeTextMediaContract'
import type { OpenAiLlmCapabilities, OpenAiLlmProtocol, OpenAiLlmTokenParameter } from './openAiLlm'
import { textGenerationInputLimits } from '@hoodmagic/video-core'
import type { TextInputPolicyPublicDto } from '../../shared/textInputPolicy'

/**
 * Exact identities reviewed against the individual OpenAI model pages and
 * Ark's visual-understanding model table on 2026-10-15. Native video/audio
 * codecs are not implied by either the name or this image evidence.
 */
export const REVIEWED_GPT_TEXT_MODELS = Object.freeze([
  'gpt-6-astra',
  'gpt-6-luna',
  'gpt-6-sol',
  'gpt-6.1-sol',
] as const)

const reviewedVisionModels = new Set<string>([
  ...REVIEWED_GPT_TEXT_MODELS,
  'gpt-5.5',
  'doubao-seed-2-1-pro-260628',
  'doubao-seed-2-1-turbo-260628',
])

/**
 * One policy for upload/library/graph admission. Main must independently
 * resolve the source bytes and enforce these bounds before dispatching.
 * A configured transcription path can later materialize text; it cannot
 * grant native audio to this model or silently select a paid provider.
 */
export const resolveTextInputPolicy = (
  upstreamModel: string,
  capabilities: Readonly<{ textToText?: unknown; supportsImageInput?: unknown; supportsTemperature?: boolean; maxOutputTokens?: unknown; connectionMaxOutputTokens?: unknown }>,
  options: Readonly<{ protocol?: OpenAiLlmProtocol; adapterId?: string; basicCompatible?: boolean; connectionMaxOutputTokens?: unknown }> = {},
): TextInputPolicyPublicDto => {
  // Runtime-resolved OpenAiLlmCapabilities omit the catalog's textToText flag.
  const native = options.basicCompatible ? { video: false, audio: false, maxBytes: 0, maxReferences: 0 } : nativeTextMediaContract(options.adapterId, upstreamModel)
  const visual = capabilities.textToText !== false && capabilities.supportsImageInput === true
  // Ark's inline-image documentation is stricter than our generic client bound.
  const miniMaxAlternate = options.adapterId === 'minimax.responses' || options.adapterId === 'minimax.anthropic'
  const parameterAdapters = new Set(['google.gemini-text', 'minimax.responses', 'minimax.anthropic', 'minimax.chat-completions', 'openai.chat-completions', 'bailian.chat-completions', 'bailian.responses', 'bailian.anthropic', 'bailian.dashscope', 'deepseek.chat-completions', 'volcengine.ark-chat-completions'])
  const conservative = options.basicCompatible || options.adapterId !== undefined && !parameterAdapters.has(options.adapterId) || options.adapterId === 'openai.chat-completions' && !reviewedVisionModels.has(upstreamModel)
  const reasoning = REVIEWED_GPT_TEXT_MODELS.includes(upstreamModel as typeof REVIEWED_GPT_TEXT_MODELS[number])
  const boundedLimit = (value: unknown) => Number.isSafeInteger(value) && (value as number) > 0 ? value as number : Infinity
  const modelLimit = Math.min(boundedLimit(capabilities.maxOutputTokens), options.adapterId?.startsWith('bailian.') && !conservative ? bailianTextOutputLimit(upstreamModel) : Infinity)
  const connectionLimit = boundedLimit(options.connectionMaxOutputTokens ?? capabilities.connectionMaxOutputTokens)
  const maxOutputTokens = Math.min(32768, conservative ? 4096 : Infinity, modelLimit, connectionLimit)
  const maxImageBytes = options.adapterId === 'google.gemini-text' ? 12 * 1024 * 1024 : options.adapterId?.startsWith('bailian.') ? 7 * 1024 * 1024 : miniMaxAlternate ? 10 * 1024 * 1024 : options.adapterId === 'volcengine.ark-chat-completions'
    ? 10 * 1024 * 1024 - 1
    : 20 * 1024 * 1024
  return Object.freeze({
    version: 1,
    revision: 'text-input-policy-2026-10-15',
    source: options.basicCompatible ? 'basic-compatible' : reviewedVisionModels.has(upstreamModel)
      ? 'reviewed-model' : 'catalog-declaration',
    accountValidation: 'unverified',
    ...(!options.basicCompatible && options.adapterId === 'google.gemini-text' && ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-pro'].includes(upstreamModel)
      ? { accountRestriction: 'existing-active-users-only' as const } : {}),
    parameters: { maxOutputTokens, defaultMaxTokens: Math.min(maxOutputTokens, reasoning ? 32768 : 4096),
      defaultTemperature: 0.7, supportsTemperature: capabilities.supportsTemperature ?? false,
      includesReasoningTokens: reasoning, limitSource: conservative ? 'conservative' as const : connectionLimit === maxOutputTokens ? 'connection' as const : modelLimit === maxOutputTokens ? 'model' as const : 'application' as const,
      ...(options.adapterId?.startsWith('bailian.') ? { temperatureMaxExclusive: 2 } : {}) },
    ...(!options.basicCompatible && (options.adapterId === 'bailian.chat-completions' || options.adapterId === 'bailian.dashscope') && upstreamModel === 'qwen-plus-character-ja'
      ? { regionRestriction: 'singapore' as const } : {}),
    ...(!options.basicCompatible && options.adapterId === 'bailian.dashscope' && ['qwen-audio-turbo', 'qwen-audio-turbo-latest'].includes(upstreamModel)
      ? { regionRestriction: 'beijing' as const } : {}),
    acceptedMediaKinds: Object.freeze([...(visual ? ['image' as const] : []), ...(visual || native.video ? ['video' as const] : []), ...(native.audio ? ['audio' as const] : [])]),
    markdown: Object.freeze({
      mode: 'text-context',
      maxReferences: textGenerationInputLimits.maxMarkdownAttachments,
      maxBytes: textGenerationInputLimits.maxMarkdownBytes,
      maxCharacters: textGenerationInputLimits.maxMarkdownCharacters,
    }),
    image: Object.freeze({
      mode: visual ? 'native' : 'blocked',
      maxReferences: visual ? (miniMaxAlternate ? 8 : textGenerationInputLimits.maxAttachments) : 0,
      maxBytes: maxImageBytes,
      transport: 'inline-data-url',
      representation: options.protocol === 'responses' ? 'input_image' : 'image_url',
      ...(visual ? {} : { reasonCode: 'text_image_input_not_supported' as const }),
    }),
    video: Object.freeze({
      nativeSupported: native.video,
      nativeMaxBytes: native.maxBytes,
      mode: visual ? 'frame-analysis' : 'blocked',
      maxReferences: visual || native.video ? Math.min(native.video ? native.maxReferences : 4,
        (textGenerationInputLimits as Readonly<{ maxVideoReferences?: number }>).maxVideoReferences ?? 4) : 0,
      maxBytes: Math.min(200 * 1024 * 1024, textGenerationInputLimits.maxVideoBytes),
      maxSampledFrames: Math.min(8, textGenerationInputLimits.maxVideoFrames),
      maxSampledDurationSeconds: Math.min(120, textGenerationInputLimits.maxVideoSampleSeconds),
      timestamped: true,
      includesAudio: false,
      ...(visual ? {} : { reasonCode: 'text_video_requires_image_input' as const }),
    }),
    audio: Object.freeze({
      mode: native.audio ? 'native' : 'transcription-required',
      maxBytes: native.maxBytes,
      maxReferences: native.maxReferences,
      reasonCode: 'text_audio_transcription_required',
      configurationTarget: 'providers',
    }),
    videoAudio: Object.freeze({
      mode: 'transcription-required',
      reasonCode: 'text_video_audio_transcription_required',
      configurationTarget: 'providers',
    }),
    mixedInputs: Object.freeze({
      textWithImages: visual,
      textWithVideoFrames: visual,
      maxTotalReferences: textGenerationInputLimits.maxAttachments,
    }),
  })
}

export type TextModelCapabilityInput = Readonly<{
  textToText: boolean
  protocol?: OpenAiLlmProtocol
  tokenParameter?: OpenAiLlmTokenParameter
  supportsTemperature?: boolean
  supportsImageInput?: boolean
  maxInputChars?: number
  maxOutputTokens?: number
}>

export type ResolvedTextModelCapabilities = OpenAiLlmCapabilities &
  Readonly<{
    source: 'catalog' | 'legacy_inference'
  }>

export type TextConnectionDefaults = Readonly<{
  textProtocol?: unknown
  chatTokenParameter?: unknown
  textOutputTokenLimit?: unknown
}>

export const resolveTextConnectionDefaults = (value: TextConnectionDefaults = {}) => {
  const protocol = value.textProtocol ?? 'chat-completions'
  const chatTokenParameter = value.chatTokenParameter ?? 'max_completion_tokens'
  const connectionMaxOutputTokens = value.textOutputTokenLimit === undefined || value.textOutputTokenLimit === '' ? undefined : typeof value.textOutputTokenLimit === 'string' && /^\d{1,7}$/u.test(value.textOutputTokenLimit) ? Number(value.textOutputTokenLimit) : value.textOutputTokenLimit
  if (
    (protocol !== 'chat-completions' && protocol !== 'responses') ||
    (chatTokenParameter !== 'max_tokens' && chatTokenParameter !== 'max_completion_tokens') ||
    connectionMaxOutputTokens !== undefined && (!Number.isSafeInteger(connectionMaxOutputTokens) || (connectionMaxOutputTokens as number) < 1 || (connectionMaxOutputTokens as number) > 1_000_000)
  ) {
    throw Object.assign(new Error('The text connection protocol settings are invalid.'), {
      code: 'text_protocol_unsupported',
    })
  }
  return { protocol, chatTokenParameter, ...(connectionMaxOutputTokens === undefined ? {} : { connectionMaxOutputTokens: connectionMaxOutputTokens as number }) } as const
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const normalizeTextModelCapabilityInput = (value: unknown): TextModelCapabilityInput | undefined => {
  if (!isRecord(value)) return undefined
  const allowed = new Set([
    'textToText',
    'protocol',
    'tokenParameter',
    'supportsTemperature',
    'supportsImageInput',
    'maxInputChars',
    'maxOutputTokens',
  ])
  if (Object.keys(value).some((key) => !allowed.has(key)) || value.textToText !== true) return undefined
  const protocol = value.protocol ?? 'chat-completions'
  if (protocol !== 'chat-completions' && protocol !== 'responses') return undefined
  const tokenParameter =
    value.tokenParameter ?? (protocol === 'responses' ? 'max_output_tokens' : 'max_completion_tokens')
  const supportsTemperature = value.supportsTemperature ?? false
  const supportsImageInput = value.supportsImageInput ?? false
  const maxInputChars = value.maxInputChars
  if (
    (tokenParameter !== 'max_tokens' &&
      tokenParameter !== 'max_completion_tokens' &&
      tokenParameter !== 'max_output_tokens') ||
    (protocol === 'responses' && tokenParameter !== 'max_output_tokens') ||
    (protocol === 'chat-completions' && tokenParameter === 'max_output_tokens') ||
    typeof supportsTemperature !== 'boolean' ||
    typeof supportsImageInput !== 'boolean' ||
    (maxInputChars !== undefined &&
      (!Number.isSafeInteger(maxInputChars) || (maxInputChars as number) < 1 || (maxInputChars as number) > 1_000_000)) ||
    value.maxOutputTokens !== undefined && (!Number.isSafeInteger(value.maxOutputTokens) || (value.maxOutputTokens as number) < 1 || (value.maxOutputTokens as number) > 1_000_000)
  )
    return undefined
  return {
    textToText: true,
    ...(value.protocol === undefined ? {} : { protocol }),
    tokenParameter,
    supportsTemperature,
    ...(supportsImageInput ? { supportsImageInput: true } : {}),
    ...(maxInputChars === undefined ? {} : { maxInputChars: maxInputChars as number }),
    ...(value.maxOutputTokens === undefined ? {} : { maxOutputTokens: value.maxOutputTokens as number }),
  }
}

export const resolveTextModelCapabilities = (
  upstreamModel: string,
  capabilities: TextModelCapabilityInput,
  connection: TextConnectionDefaults = {},
  options: Readonly<{ inheritChatTokenParameter?: boolean }> = {},
): ResolvedTextModelCapabilities => {
  const defaults = resolveTextConnectionDefaults(connection)
  const protocol = capabilities.protocol ?? defaults.protocol
  const tokenParameter =
    protocol === 'responses'
      ? 'max_output_tokens'
      : capabilities.protocol === undefined && options.inheritChatTokenParameter
        ? defaults.chatTokenParameter
        : capabilities.tokenParameter === 'max_output_tokens'
          ? defaults.chatTokenParameter
          : (capabilities.tokenParameter ?? defaults.chatTokenParameter)
  if (capabilities.tokenParameter && capabilities.supportsTemperature !== undefined) {
    return {
      ...(protocol === 'chat-completions' ? {} : { protocol }),
      tokenParameter,
      supportsTemperature: capabilities.supportsTemperature,
      supportsImageInput: capabilities.supportsImageInput === true,
      ...(capabilities.maxInputChars === undefined ? {} : { maxInputChars: capabilities.maxInputChars }),
      source: 'catalog',
      ...(capabilities.maxOutputTokens === undefined ? {} : { maxOutputTokens: capabilities.maxOutputTokens }),
      ...(defaults.connectionMaxOutputTokens === undefined ? {} : { connectionMaxOutputTokens: defaults.connectionMaxOutputTokens }),
    }
  }

  void upstreamModel
  return {
    ...(protocol === 'chat-completions' ? {} : { protocol }),
    tokenParameter,
    supportsTemperature: false,
    supportsImageInput: false,
    ...(capabilities.maxInputChars === undefined ? {} : { maxInputChars: capabilities.maxInputChars }),
    source: 'legacy_inference',
    ...(capabilities.maxOutputTokens === undefined ? {} : { maxOutputTokens: capabilities.maxOutputTokens }),
    ...(defaults.connectionMaxOutputTokens === undefined ? {} : { connectionMaxOutputTokens: defaults.connectionMaxOutputTokens }),
  }
}
