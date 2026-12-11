import { textGenerationInputLimits } from './shared/types/workflowTextGeneration'

/** Safe Main-owned projection. No credentials, transport URL, or local paths. */
export type WorkflowTextInputPolicy = Readonly<{
  version: 1
  revision: 'text-input-policy-2026-10-15'
  source: 'reviewed-model' | 'catalog-declaration' | 'basic-compatible'
  accountValidation: 'unverified'
  accountRestriction?: 'existing-active-users-only'
  regionRestriction?: 'beijing' | 'singapore'
  parameters?: import('./textGenerationParameters').TextGenerationParameterContract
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

/**
 * Legacy image capability is sufficient for this client's explicit local
 * visual-frame path. It does not grant native video or audio understanding.
 */
export const resolveWorkflowTextInputPolicy = (
  capability: Readonly<{ supportsImageInput?: boolean; inputPolicy?: WorkflowTextInputPolicy }> | undefined,
): WorkflowTextInputPolicy =>
  capability?.inputPolicy ?? {
    version: 1,
    revision: 'text-input-policy-2026-10-15',
    source: 'catalog-declaration',
    accountValidation: 'unverified',
    acceptedMediaKinds: capability?.supportsImageInput === true ? ['image', 'video'] : [],
    markdown: { mode: 'text-context', maxReferences: 4, maxBytes: 1_000_000, maxCharacters: 1_000_000 },
    image: {
      mode: capability?.supportsImageInput === true ? 'native' : 'blocked',
      maxReferences: capability?.supportsImageInput === true ? 16 : 0,
      maxBytes: 20 * 1024 * 1024,
      transport: 'inline-data-url',
      representation: 'image_url',
    },
    video: {
      mode: capability?.supportsImageInput === true ? 'frame-analysis' : 'blocked',
      maxReferences: capability?.supportsImageInput === true ? 4 : 0,
      maxBytes: textGenerationInputLimits.maxVideoBytes,
      maxSampledFrames: 8,
      maxSampledDurationSeconds: 120,
      timestamped: true,
      includesAudio: false,
    },
    audio: {
      mode: 'transcription-required',
      reasonCode: 'text_audio_transcription_required',
      configurationTarget: 'providers',
    },
    videoAudio: {
      mode: 'transcription-required',
      reasonCode: 'text_video_audio_transcription_required',
      configurationTarget: 'providers',
    },
    mixedInputs: {
      textWithImages: capability?.supportsImageInput === true,
      textWithVideoFrames: capability?.supportsImageInput === true,
      maxTotalReferences: 16,
    },
  }
