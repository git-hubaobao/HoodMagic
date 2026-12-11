/**
 * Safe Main-owned input policy. No endpoint, credentials, filesystem paths or
 * connection identities cross this boundary. Limits describe the client
 * processing envelope, not an assertion about an upstream account's quota.
 */
export type TextInputPolicyPublicDto = Readonly<{
  version: 1
  revision: 'text-input-policy-2026-10-15'
  source: 'reviewed-model' | 'catalog-declaration' | 'basic-compatible'
  /** Client adaptation never proves availability on the selected account. */
  accountValidation: 'unverified'
  accountRestriction?: 'existing-active-users-only'
  regionRestriction?: 'beijing' | 'singapore'
  parameters?: import('@hoodmagic/video-core').TextGenerationParameterContract
  acceptedMediaKinds: readonly ('image' | 'video' | 'audio')[]
  markdown: Readonly<{ mode: 'text-context'; maxReferences: number; maxBytes: number; maxCharacters: number }>
  image: Readonly<{
    mode: 'native' | 'blocked'
    maxReferences: number
    maxBytes: number
    transport: 'inline-data-url'
    representation: 'image_url' | 'input_image'
    reasonCode?: 'text_image_input_not_supported'
  }>
  video: Readonly<{
    mode: 'frame-analysis' | 'blocked'
    nativeSupported?: boolean
    nativeMaxBytes?: number
    maxReferences: number
    maxBytes: number
    maxSampledFrames: number
    maxSampledDurationSeconds: number
    timestamped: true
    includesAudio: false
    reasonCode?: 'text_video_requires_image_input'
  }>
  audio: Readonly<{
    mode: 'transcription-required' | 'native'
    maxBytes?: number
    maxReferences?: number
    reasonCode: 'text_audio_transcription_required'
    configurationTarget: 'providers'
  }>
  videoAudio: Readonly<{
    mode: 'transcription-required'
    reasonCode: 'text_video_audio_transcription_required'
    configurationTarget: 'providers'
  }>
  mixedInputs: Readonly<{ textWithImages: boolean; textWithVideoFrames: boolean; maxTotalReferences: number }>
}>

/** Explicit allowlist keeps additional Main-only facts out of the settings IPC. */
export const projectTextInputPolicyForIpc = (policy: TextInputPolicyPublicDto): TextInputPolicyPublicDto => ({
  version: 1,
  revision: 'text-input-policy-2026-10-15',
  source: policy.source,
  accountValidation: 'unverified',
  ...(['beijing', 'singapore'].includes(policy.regionRestriction ?? '') ? { regionRestriction: policy.regionRestriction! } : {}),
  ...(policy.accountRestriction === 'existing-active-users-only' ? { accountRestriction: policy.accountRestriction } : {}),
  ...(policy.parameters ? { parameters: { maxOutputTokens: policy.parameters.maxOutputTokens,
    ...(policy.parameters.defaultMaxTokens === undefined ? {} : { defaultMaxTokens: policy.parameters.defaultMaxTokens }),
    ...(policy.parameters.defaultTemperature === undefined ? {} : { defaultTemperature: policy.parameters.defaultTemperature }),
    ...(policy.parameters.supportsTemperature === undefined ? {} : { supportsTemperature: policy.parameters.supportsTemperature }),
    ...(policy.parameters.includesReasoningTokens === undefined ? {} : { includesReasoningTokens: policy.parameters.includesReasoningTokens }),
    ...(policy.parameters.limitSource === undefined ? {} : { limitSource: policy.parameters.limitSource }),
    ...(policy.parameters.temperatureMaxExclusive === undefined ? {} : { temperatureMaxExclusive: policy.parameters.temperatureMaxExclusive }) } } : {}),
  acceptedMediaKinds: policy.acceptedMediaKinds.filter(kind => ['image', 'video', 'audio'].includes(kind)),
  markdown: {
    mode: 'text-context', maxReferences: policy.markdown.maxReferences, maxBytes: policy.markdown.maxBytes,
    maxCharacters: policy.markdown.maxCharacters,
  },
  image: {
    mode: policy.image.mode, maxReferences: policy.image.maxReferences, maxBytes: policy.image.maxBytes,
    transport: 'inline-data-url', representation: policy.image.representation,
    ...(policy.image.mode === 'blocked' ? { reasonCode: 'text_image_input_not_supported' as const } : {}),
  },
  video: {
    nativeSupported: policy.video.nativeSupported === true,
    ...(policy.video.nativeMaxBytes === undefined ? {} : { nativeMaxBytes: policy.video.nativeMaxBytes }),
    mode: policy.video.mode, maxReferences: policy.video.maxReferences, maxBytes: policy.video.maxBytes,
    maxSampledFrames: policy.video.maxSampledFrames, maxSampledDurationSeconds: policy.video.maxSampledDurationSeconds,
    timestamped: true, includesAudio: false,
    ...(policy.video.mode === 'blocked' ? { reasonCode: 'text_video_requires_image_input' as const } : {}),
  },
  audio: {
    mode: policy.audio.mode,
    ...(policy.audio.maxBytes === undefined ? {} : { maxBytes: policy.audio.maxBytes }),
    ...(policy.audio.maxReferences === undefined ? {} : { maxReferences: policy.audio.maxReferences }),
    reasonCode: 'text_audio_transcription_required', configurationTarget: 'providers',
  },
  videoAudio: {
    mode: 'transcription-required', reasonCode: 'text_video_audio_transcription_required', configurationTarget: 'providers',
  },
  mixedInputs: {
    textWithImages: policy.mixedInputs.textWithImages, textWithVideoFrames: policy.mixedInputs.textWithVideoFrames,
    maxTotalReferences: policy.mixedInputs.maxTotalReferences,
  },
})
