export type AudioFormat = 'mp3' | 'wav' | 'aac' | 'flac' | 'opus' | 'pcm'

export type AudioReferenceMedia = 'image' | 'audio' | 'video'

export type AudioReferencePolicy = {
  acceptedMedia: AudioReferenceMedia[]
  maxByMedia: Partial<Record<AudioReferenceMedia, number>>
  maxBytesPerReference?: number
  maxAudioDurationSeconds?: number
  minAudioDurationSeconds?: number
  videoMimeTypes?: readonly string[]
  minVideoDurationSeconds?: number
  maxVideoDurationSeconds?: number
  imageMimeTypes?: string[]
  audioFormats?: AudioFormat[]
  allowsMixedMedia: boolean
}

export type AudioParameterSchemaId = 'openai_speech_v1' | 'volcengine_seed_audio_v1' | 'minimax_speech_v1'

export type AudioPromptReferenceMode = 'none' | 'ordered_audio_mentions'

export type AudioModelCapabilities = {
  operation: 'text_to_speech' | 'audio_generation'
  voices: string[]
  formats: AudioFormat[]
  supportsSpeed: boolean
  speedRange?: {
    min: number
    max: number
  }
  maxInputChars: number
  supportsStreaming: boolean
  languages?: string[]
  maxOutputDurationSeconds?: number
  referencePolicy?: AudioReferencePolicy
  parameterSchemaId?: AudioParameterSchemaId
  promptReferenceMode?: AudioPromptReferenceMode
}

export type TextModelCapabilities = {
  textToText: boolean
  tokenParameter?: 'max_tokens' | 'max_completion_tokens'
  supportsTemperature?: boolean
  supportsImageInput?: boolean
  maxInputChars?: number
}

export type ImageModelCapabilities = {
  textToImage: boolean
  referenceImage: boolean
  maskedEdit: boolean
}

export type VideoModelCapabilities = {
  supportedResolutions: Array<'480p' | '720p' | '1080p'>
  supportedRatios: Array<'adaptive' | '16:9' | '9:16' | '1:1' | '4:3' | '3:4' | '21:9'>
  durationMin: number
  durationMax: number
  supportsAudio: boolean
  supportsWebSearch: boolean
  supportsLastFrame: boolean
  allowSmartDuration?: boolean
}
