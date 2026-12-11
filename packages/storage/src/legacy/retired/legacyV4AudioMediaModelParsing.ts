// V4 audio parser for migration and read-only historical records only.
import type {
  AudioFormat,
  AudioModelCapabilities,
  AudioReferenceMedia,
  AudioReferencePolicy,
  MediaAudioModelConfig,
} from '@hoodmagic/image-core'

type UnknownRecord = Record<string, unknown>

const isRecord = (value: unknown): value is UnknownRecord =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const finiteNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined

const uniqueNonEmptyStrings = (value: unknown): string[] => {
  if (!Array.isArray(value)) return []
  const result: string[] = []
  const seen = new Set<string>()
  for (const item of value) {
    const normalized = typeof item === 'string' ? item.trim() : ''
    if (!normalized || seen.has(normalized)) continue
    seen.add(normalized)
    result.push(normalized)
  }
  return result
}

const audioFormats = new Set<AudioFormat>(['mp3', 'wav', 'aac', 'flac', 'opus', 'pcm'])
const audioReferenceMedia = new Set<AudioReferenceMedia>(['image', 'audio'])
const imageMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp'])
const volcengineAudioFormats = new Set<AudioFormat>(['mp3', 'wav', 'opus'])
const MAX_CAPABILITY_INPUT_CHARS = 10_000_000
const MAX_REFERENCE_BYTES = 100 * 1024 * 1024
const MAX_REFERENCE_AUDIO_DURATION_SECONDS = 60 * 60
const VOLCENGINE_MAX_INPUT_CHARS = 3_000
const VOLCENGINE_MAX_OUTPUT_DURATION_SECONDS = 120
const VOLCENGINE_MAX_REFERENCE_BYTES = 10 * 1024 * 1024
const VOLCENGINE_MAX_REFERENCE_AUDIO_DURATION_SECONDS = 30

const legacyCapabilityKeys = [
  'operation',
  'voices',
  'formats',
  'supportsSpeed',
  'speedRange',
  'maxInputChars',
  'supportsStreaming',
  'languages',
] as const
const generativeCapabilityKeys = [
  'operation',
  'voices',
  'formats',
  'supportsSpeed',
  'maxInputChars',
  'supportsStreaming',
  'maxOutputDurationSeconds',
  'referencePolicy',
  'parameterSchemaId',
  'promptReferenceMode',
] as const
const referencePolicyKeys = [
  'acceptedMedia',
  'maxByMedia',
  'maxBytesPerReference',
  'maxAudioDurationSeconds',
  'imageMimeTypes',
  'audioFormats',
  'allowsMixedMedia',
] as const

type AudioModelIdentity = Pick<MediaAudioModelConfig, 'id' | 'providerId' | 'label' | 'upstreamModel' | 'enabled'>
const VOLCENGINE_SEED_AUDIO_MODEL = 'seed-audio-1.0'

const hasExactKeys = (
  value: UnknownRecord,
  allowed: readonly string[],
  required: readonly string[] = allowed,
): boolean => {
  const keys = Object.keys(value)
  return keys.every((key) => allowed.includes(key)) && required.every((key) => Object.hasOwn(value, key))
}

const normalizeAudioFormats = (value: unknown, allowEmpty = false): AudioFormat[] | undefined => {
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0)) return undefined
  const formats = uniqueNonEmptyStrings(value)
  if (formats.length !== value.length || formats.some((format) => !audioFormats.has(format as AudioFormat))) {
    return undefined
  }
  return formats as AudioFormat[]
}

const normalizeReferencePolicy = (value: unknown): AudioReferencePolicy | undefined => {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, referencePolicyKeys, ['acceptedMedia', 'maxByMedia', 'allowsMixedMedia'])
  ) {
    return undefined
  }
  if (!Array.isArray(value.acceptedMedia) || value.acceptedMedia.length > audioReferenceMedia.size) return undefined
  const acceptedMedia = uniqueNonEmptyStrings(value.acceptedMedia)
  if (
    acceptedMedia.length !== value.acceptedMedia.length ||
    acceptedMedia.some((media) => !audioReferenceMedia.has(media as AudioReferenceMedia))
  ) {
    return undefined
  }
  if (!isRecord(value.maxByMedia) || Object.keys(value.maxByMedia).some((media) => !acceptedMedia.includes(media))) {
    return undefined
  }
  const maxByMedia: AudioReferencePolicy['maxByMedia'] = {}
  for (const media of acceptedMedia as AudioReferenceMedia[]) {
    const count = finiteNumber(value.maxByMedia[media])
    if (count === undefined || !Number.isSafeInteger(count) || count <= 0 || count > 64) return undefined
    maxByMedia[media] = count
  }
  if (Object.keys(value.maxByMedia).length !== acceptedMedia.length || typeof value.allowsMixedMedia !== 'boolean') {
    return undefined
  }

  const maxBytesPerReference =
    value.maxBytesPerReference === undefined ? undefined : finiteNumber(value.maxBytesPerReference)
  if (
    (acceptedMedia.length > 0 && maxBytesPerReference === undefined) ||
    (maxBytesPerReference !== undefined &&
      (!Number.isSafeInteger(maxBytesPerReference) ||
        maxBytesPerReference <= 0 ||
        maxBytesPerReference > MAX_REFERENCE_BYTES))
  ) {
    return undefined
  }

  const acceptsAudio = acceptedMedia.includes('audio')
  const maxAudioDurationSeconds =
    value.maxAudioDurationSeconds === undefined ? undefined : finiteNumber(value.maxAudioDurationSeconds)
  if (
    (acceptsAudio && maxAudioDurationSeconds === undefined) ||
    (maxAudioDurationSeconds !== undefined &&
      (!Number.isFinite(maxAudioDurationSeconds) ||
        maxAudioDurationSeconds <= 0 ||
        maxAudioDurationSeconds > MAX_REFERENCE_AUDIO_DURATION_SECONDS))
  ) {
    return undefined
  }

  const acceptsImage = acceptedMedia.includes('image')
  const normalizedImageMimeTypes =
    value.imageMimeTypes === undefined ? undefined : uniqueNonEmptyStrings(value.imageMimeTypes)
  if (
    (acceptsImage && (!normalizedImageMimeTypes || normalizedImageMimeTypes.length === 0)) ||
    (normalizedImageMimeTypes !== undefined &&
      (normalizedImageMimeTypes.length !== (Array.isArray(value.imageMimeTypes) ? value.imageMimeTypes.length : 0) ||
        normalizedImageMimeTypes.some((mimeType) => !imageMimeTypes.has(mimeType))))
  ) {
    return undefined
  }

  const normalizedAudioFormats =
    value.audioFormats === undefined ? undefined : normalizeAudioFormats(value.audioFormats)
  if (
    (acceptsAudio && (!normalizedAudioFormats || normalizedAudioFormats.length === 0)) ||
    (!acceptsAudio && normalizedAudioFormats) ||
    (!acceptsImage && normalizedImageMimeTypes) ||
    (!acceptsAudio && maxAudioDurationSeconds !== undefined)
  ) {
    return undefined
  }

  return {
    acceptedMedia: acceptedMedia as AudioReferenceMedia[],
    maxByMedia,
    ...(maxBytesPerReference === undefined ? {} : { maxBytesPerReference }),
    ...(maxAudioDurationSeconds === undefined ? {} : { maxAudioDurationSeconds }),
    ...(normalizedImageMimeTypes === undefined ? {} : { imageMimeTypes: normalizedImageMimeTypes }),
    ...(normalizedAudioFormats === undefined ? {} : { audioFormats: normalizedAudioFormats }),
    allowsMixedMedia: value.allowsMixedMedia,
  }
}

const isVolcengineAudioGenerationCapability = (capabilities: AudioModelCapabilities): boolean => {
  if (
    capabilities.operation !== 'audio_generation' ||
    capabilities.parameterSchemaId !== 'volcengine_seed_audio_v1' ||
    capabilities.promptReferenceMode !== 'ordered_audio_mentions' ||
    capabilities.maxInputChars > VOLCENGINE_MAX_INPUT_CHARS ||
    capabilities.maxOutputDurationSeconds === undefined ||
    capabilities.maxOutputDurationSeconds > VOLCENGINE_MAX_OUTPUT_DURATION_SECONDS ||
    !capabilities.referencePolicy
  ) {
    return false
  }
  const policy = capabilities.referencePolicy
  return (
    policy.allowsMixedMedia === false &&
    policy.maxBytesPerReference !== undefined &&
    policy.maxBytesPerReference <= VOLCENGINE_MAX_REFERENCE_BYTES &&
    policy.maxAudioDurationSeconds !== undefined &&
    policy.maxAudioDurationSeconds <= VOLCENGINE_MAX_REFERENCE_AUDIO_DURATION_SECONDS &&
    policy.maxByMedia.image !== undefined &&
    policy.maxByMedia.image <= 1 &&
    policy.maxByMedia.audio !== undefined &&
    policy.maxByMedia.audio <= 3 &&
    policy.imageMimeTypes?.every((mimeType) => imageMimeTypes.has(mimeType)) === true &&
    policy.audioFormats?.every((format) => volcengineAudioFormats.has(format)) === true
  )
}

export const sanitizeAudioMediaModel = (
  record: UnknownRecord,
  capabilities: UnknownRecord,
  identity: AudioModelIdentity,
): MediaAudioModelConfig | undefined => {
  if (
    record.mediaKind !== 'audio' ||
    (record.protocol !== 'openai-speech' &&
      record.protocol !== 'hoodmagic-speech' &&
      record.protocol !== 'volcengine-audio-generation')
  ) {
    return undefined
  }

  if (record.protocol === 'volcengine-audio-generation') {
    if (identity.upstreamModel !== VOLCENGINE_SEED_AUDIO_MODEL) return undefined
    if (
      !hasExactKeys(capabilities, generativeCapabilityKeys, [
        'operation',
        'maxInputChars',
        'maxOutputDurationSeconds',
        'referencePolicy',
        'parameterSchemaId',
        'promptReferenceMode',
      ])
    ) {
      return undefined
    }
    const maxInputChars = finiteNumber(capabilities.maxInputChars)
    const maxOutputDurationSeconds = finiteNumber(capabilities.maxOutputDurationSeconds)
    const referencePolicy = normalizeReferencePolicy(capabilities.referencePolicy)
    if (
      maxInputChars === undefined ||
      !Number.isSafeInteger(maxInputChars) ||
      maxInputChars <= 0 ||
      maxInputChars > MAX_CAPABILITY_INPUT_CHARS ||
      maxOutputDurationSeconds === undefined ||
      maxOutputDurationSeconds <= 0 ||
      typeof capabilities.parameterSchemaId !== 'string' ||
      typeof capabilities.promptReferenceMode !== 'string' ||
      (capabilities.voices !== undefined &&
        (!Array.isArray(capabilities.voices) || capabilities.voices.length !== 0)) ||
      (capabilities.formats !== undefined &&
        (!Array.isArray(capabilities.formats) || capabilities.formats.length !== 0)) ||
      (capabilities.supportsSpeed !== undefined && capabilities.supportsSpeed !== false) ||
      (capabilities.supportsStreaming !== undefined && capabilities.supportsStreaming !== false) ||
      !referencePolicy
    ) {
      return undefined
    }
    const normalized: AudioModelCapabilities = {
      operation: 'audio_generation',
      voices: [],
      formats: [],
      supportsSpeed: false,
      maxInputChars,
      supportsStreaming: false,
      maxOutputDurationSeconds,
      referencePolicy,
      parameterSchemaId:
        capabilities.parameterSchemaId === 'volcengine_seed_audio_v1' ? 'volcengine_seed_audio_v1' : 'openai_speech_v1',
      promptReferenceMode:
        capabilities.promptReferenceMode === 'ordered_audio_mentions' ? 'ordered_audio_mentions' : 'none',
    }
    if (!isVolcengineAudioGenerationCapability(normalized)) return undefined
    return {
      ...identity,
      mediaKind: 'audio',
      protocol: 'volcengine-audio-generation',
      capabilities: normalized,
    }
  }

  if (
    !hasExactKeys(capabilities, legacyCapabilityKeys, [
      'operation',
      'voices',
      'formats',
      'supportsSpeed',
      'maxInputChars',
      'supportsStreaming',
    ])
  ) {
    return undefined
  }
  const voices = uniqueNonEmptyStrings(capabilities.voices)
  const formats = normalizeAudioFormats(capabilities.formats)
  const maxInputChars = finiteNumber(capabilities.maxInputChars)
  const speedRange = isRecord(capabilities.speedRange)
    ? {
        min: finiteNumber(capabilities.speedRange.min),
        max: finiteNumber(capabilities.speedRange.max),
      }
    : undefined
  if (
    capabilities.operation !== 'text_to_speech' ||
    voices.length === 0 ||
    !formats ||
    typeof capabilities.supportsSpeed !== 'boolean' ||
    typeof capabilities.supportsStreaming !== 'boolean' ||
    maxInputChars === undefined ||
    !Number.isSafeInteger(maxInputChars) ||
    maxInputChars <= 0 ||
    (speedRange !== undefined &&
      (speedRange.min === undefined ||
        speedRange.max === undefined ||
        speedRange.min <= 0 ||
        speedRange.max < speedRange.min))
  ) {
    return undefined
  }
  const languages = uniqueNonEmptyStrings(capabilities.languages)
  return {
    ...identity,
    mediaKind: 'audio',
    protocol: record.protocol,
    capabilities: {
      operation: 'text_to_speech',
      voices,
      formats,
      supportsSpeed: capabilities.supportsSpeed,
      ...(speedRange?.min !== undefined && speedRange.max !== undefined
        ? { speedRange: { min: speedRange.min, max: speedRange.max } }
        : {}),
      maxInputChars,
      supportsStreaming: capabilities.supportsStreaming,
      ...(languages.length > 0 ? { languages } : {}),
    },
  }
}

export const cloneAudioMediaCapabilities = (model: MediaAudioModelConfig): MediaAudioModelConfig['capabilities'] => ({
  ...model.capabilities,
  voices: [...model.capabilities.voices],
  formats: [...model.capabilities.formats],
  ...(model.capabilities.speedRange === undefined ? {} : { speedRange: { ...model.capabilities.speedRange } }),
  ...(model.capabilities.languages === undefined ? {} : { languages: [...model.capabilities.languages] }),
  ...(model.capabilities.referencePolicy === undefined
    ? {}
    : {
        referencePolicy: {
          ...model.capabilities.referencePolicy,
          acceptedMedia: [...model.capabilities.referencePolicy.acceptedMedia],
          maxByMedia: { ...model.capabilities.referencePolicy.maxByMedia },
          ...(model.capabilities.referencePolicy.imageMimeTypes === undefined
            ? {}
            : { imageMimeTypes: [...model.capabilities.referencePolicy.imageMimeTypes] }),
          ...(model.capabilities.referencePolicy.audioFormats === undefined
            ? {}
            : { audioFormats: [...model.capabilities.referencePolicy.audioFormats] }),
        },
      }),
})
