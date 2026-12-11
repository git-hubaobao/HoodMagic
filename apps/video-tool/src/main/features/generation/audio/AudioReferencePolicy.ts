import type { AudioFormat, AudioReferencePolicy } from '@hoodmagic/image-core'

export type AudioReferenceMediaKind = 'audio' | 'image' | 'video'
export type NormalizedAudioReferencePolicy = Readonly<{
  acceptedMedia: ReadonlySet<AudioReferenceMediaKind>
  maxByMedia: Readonly<Record<AudioReferenceMediaKind, number>>
  maxBytesPerReference: number
  minVideoDurationMs: number
  maxVideoDurationMs: number
  videoMimeTypes: ReadonlySet<string>
  maxAudioDurationMs: number
  minAudioDurationMs: number
  imageMimeTypes: ReadonlySet<string>
  audioFormats: ReadonlySet<Extract<AudioFormat, 'mp3' | 'opus' | 'wav' | 'flac'>>
  allowsMixedMedia: boolean
}>

const MAX_RESOLVER_REFERENCE_BYTES = 100 * 1024 * 1024
const MAX_REFERENCE_COUNT = 16
const DEFAULT_MAX_BYTES_PER_REFERENCE = 10 * 1024 * 1024
const DEFAULT_MAX_AUDIO_DURATION_SECONDS = 30
const DEFAULT_AUDIO_FORMATS: AudioFormat[] = ['mp3', 'wav', 'opus']
const DEFAULT_IMAGE_MIME_TYPES: string[] = ['image/jpeg', 'image/png', 'image/webp']
const DEFAULT_REFERENCE_POLICY: AudioReferencePolicy = {
  acceptedMedia: ['image', 'audio'],
  maxByMedia: { image: 1, audio: 3 },
  maxBytesPerReference: DEFAULT_MAX_BYTES_PER_REFERENCE,
  maxAudioDurationSeconds: DEFAULT_MAX_AUDIO_DURATION_SECONDS,
  imageMimeTypes: DEFAULT_IMAGE_MIME_TYPES,
  audioFormats: DEFAULT_AUDIO_FORMATS,
  allowsMixedMedia: false,
}

export const MAX_AUDIO_REFERENCE_COUNT = MAX_REFERENCE_COUNT

export const normalizeAudioReferencePolicy = (
  value: AudioReferencePolicy | undefined,
  invalid: () => never,
): NormalizedAudioReferencePolicy => {
  const source = value ?? DEFAULT_REFERENCE_POLICY
  const acceptedMedia = new Set(source.acceptedMedia)
  const maxByMedia = { image: source.maxByMedia.image ?? 0, audio: source.maxByMedia.audio ?? 0, video: source.maxByMedia.video ?? 0 }
  const maxBytesPerReference = source.maxBytesPerReference ?? DEFAULT_MAX_BYTES_PER_REFERENCE
  const maxAudioDurationSeconds = source.maxAudioDurationSeconds ?? DEFAULT_MAX_AUDIO_DURATION_SECONDS
  const minAudioDurationSeconds = source.minAudioDurationSeconds ?? 0
  const configuredAudioFormats = source.audioFormats ?? DEFAULT_AUDIO_FORMATS
  const configuredImageMimeTypes = source.imageMimeTypes ?? DEFAULT_IMAGE_MIME_TYPES
  if (
    acceptedMedia.size === 0 ||
    [...acceptedMedia].some((mediaKind) => mediaKind !== 'audio' && mediaKind !== 'image' && mediaKind !== 'video') ||
    !Number.isSafeInteger(maxByMedia.video) || maxByMedia.video < 0 || maxByMedia.video > 1 ||
    !Number.isSafeInteger(maxByMedia.image) ||
    maxByMedia.image < 0 ||
    maxByMedia.image > MAX_REFERENCE_COUNT ||
    !Number.isSafeInteger(maxByMedia.audio) ||
    maxByMedia.audio < 0 ||
    maxByMedia.audio > MAX_REFERENCE_COUNT ||
    !Number.isSafeInteger(maxBytesPerReference) ||
    maxBytesPerReference < 1 ||
    maxBytesPerReference > MAX_RESOLVER_REFERENCE_BYTES ||
    !Number.isFinite(maxAudioDurationSeconds) ||
    maxAudioDurationSeconds <= 0 ||
    maxAudioDurationSeconds > 86_400 ||
    !Number.isFinite(minAudioDurationSeconds) ||
    minAudioDurationSeconds < 0 ||
    minAudioDurationSeconds > maxAudioDurationSeconds ||
    configuredAudioFormats.some((format) => format !== 'mp3' && format !== 'opus' && format !== 'wav' && format !== 'flac') ||
    configuredImageMimeTypes.some((mimeType) => !['image/jpeg', 'image/png', 'image/webp'].includes(mimeType))
  ) {
    return invalid()
  }
  return Object.freeze({
    acceptedMedia,
    maxByMedia: Object.freeze(maxByMedia),
    maxBytesPerReference,
    minVideoDurationMs: Math.round((source.minVideoDurationSeconds ?? 3) * 1000),
    maxVideoDurationMs: Math.round((source.maxVideoDurationSeconds ?? 20) * 1000),
    videoMimeTypes: new Set(source.videoMimeTypes ?? ['video/mp4', 'video/quicktime']),
    maxAudioDurationMs: Math.round(maxAudioDurationSeconds * 1_000),
    minAudioDurationMs: Math.round(minAudioDurationSeconds * 1_000),
    imageMimeTypes: new Set(configuredImageMimeTypes),
    audioFormats: new Set(configuredAudioFormats) as ReadonlySet<Extract<AudioFormat, 'mp3' | 'opus' | 'wav' | 'flac'>>,
    allowsMixedMedia: source.allowsMixedMedia,
  })
}
