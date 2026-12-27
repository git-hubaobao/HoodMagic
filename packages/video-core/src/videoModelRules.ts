import { additionalVideoContracts, type AdditionalVideoContract } from './officialVideoModelAdditions'
import type { VideoModelConfig, VideoRatio, VideoResolution } from './shared/types/videoGeneration'

/** Reviewed model contracts. Each row is independently evidenced, never a prefix admission rule. */
const contracts = {
  ...additionalVideoContracts,
  // Official create-task PDF 1785473505, pp. 5-17; keep the literal capital Pro.
  // The two image slots are ordered input frames. `last` is output-tail support,
  // and does not admit the separate tail-image-only generation operation.
  'doubao-seedance-1-5-Pro-251215': { resolutions: ['480p', '720p', '1080p'], minimum: 4, maximum: 12, smart: true, images: 2, videos: 0, audios: 0, referenceSeconds: 15, visual: true, adaptiveFrames: false, adaptiveText: true, audio: 'toggle', search: false, last: true, seed: true, omni: false, wide: true },
  'doubao-seedance-2-0-260128': { resolutions: ['480p', '720p', '1080p', '4k'], minimum: 4, maximum: 15, smart: true, images: 9, videos: 3, audios: 3, referenceSeconds: 15, visual: true, adaptiveFrames: false, adaptiveText: true, audio: 'toggle', search: true, last: true, seed: false, omni: true, wide: true },
  'doubao-seedance-2-0-fast-260128': { resolutions: ['480p', '720p'], minimum: 4, maximum: 15, smart: true, images: 9, videos: 3, audios: 3, referenceSeconds: 15, visual: true, adaptiveFrames: false, adaptiveText: true, audio: 'toggle', search: true, last: true, seed: false, omni: true, wide: true },
  'doubao-seedance-2-0-mini-260615': { resolutions: ['480p', '720p'], minimum: 4, maximum: 15, smart: true, images: 9, videos: 3, audios: 3, referenceSeconds: 15, visual: true, adaptiveFrames: false, adaptiveText: true, audio: 'toggle', search: true, last: true, seed: false, omni: true, wide: true },
  'doubao-seedance-2-5-260628': { resolutions: ['480p', '720p', '1080p'], minimum: 4, maximum: 30, smart: true, images: 30, videos: 10, audios: 10, referenceSeconds: 30, visual: false, adaptiveFrames: true, adaptiveText: true, audio: 'toggle', search: true, last: true, seed: false, omni: true, wide: true },
  'MiniMax-H3': { resolutions: ['768p', '2k'], minimum: 4, maximum: 15, smart: false, images: 9, videos: 3, audios: 3, referenceSeconds: 15, visual: false, adaptiveFrames: true, adaptiveText: false, audio: 'provider', search: false, last: false, seed: false, omni: true, wide: true },
  'MiniMax-H3-Max': { resolutions: ['480p', '768p'], minimum: 5, maximum: 15, smart: false, images: 9, videos: 3, audios: 3, referenceSeconds: 15, visual: false, adaptiveFrames: true, adaptiveText: false, audio: 'provider', search: false, last: false, seed: false, omni: true, wide: true },
  'wan3.0-video': { resolutions: ['480p', '720p', '1080p'], minimum: 2, maximum: 30, smart: true, images: 10, videos: 5, audios: 5, referenceSeconds: 15, visual: false, adaptiveFrames: false, adaptiveText: true, audio: 'toggle', search: false, last: false, seed: true, omni: true, wide: false },
  'wan3.0-video-prime': { resolutions: ['480p', '720p', '1080p'], minimum: 2, maximum: 30, smart: true, images: 10, videos: 5, audios: 5, referenceSeconds: 15, visual: false, adaptiveFrames: false, adaptiveText: true, audio: 'toggle', search: false, last: false, seed: true, omni: true, wide: false },
} as const

export const getVideoModelOperationContract = (model: string) => contracts[model as keyof typeof contracts]

export const getReviewedVideoModelCapabilities = (model: string) => {
  const contract = getVideoModelOperationContract(model)
  if (!contract) return undefined
  const supportedRatios: VideoRatio[] = model === 'emoji-v1' ? ['1:1'] : model === 'emo-v1' ? ['1:1','3:4'] : model.startsWith('veo-') || model === 'gemini-omni-1.1-flash' ? ['adaptive','16:9','9:16'] : model.startsWith('kling-') ? ['adaptive','16:9','9:16','1:1'] : ['adaptive', '16:9', '4:3', '1:1', '3:4', '9:16']
  if (contract.wide) {
    if (model === 'MiniMax-H3' || model === 'MiniMax-H3-Max') supportedRatios.splice(1, 0, '21:9')
    else supportedRatios.push('21:9')
  }
  const added = additionalVideoContracts[model]
  const has = (mode: string) => added ? (added.modes as readonly string[]).includes(mode) : undefined
  return {
    supportsEdit: getVideoOperationAvailability(model, 'edit') === 'ready', supportsExtend: getVideoOperationAvailability(model, 'extend') === 'ready',
    ...(added ? { supportsTextToVideo:has('text_only')!, supportsAvatar:has('avatar')!, supportsLipSync:has('lip_sync')!, supportsMotionControl:has('motion_control')!, supportsEdit:has('edit')!, supportsExtend:has('extend')! } : {}),
    supportedResolutions: [...contract.resolutions] as VideoResolution[], supportedRatios,
    durationMin: contract.minimum, durationMax: contract.maximum, allowSmartDuration: contract.smart,
    supportsAudio: contract.audio === 'toggle', supportsWebSearch: contract.search,
    supportsLastFrame: contract.last, supportsOmniReference: contract.omni,
    supportsFirstFrame: has('first_frame') ?? true, supportsFirstLastFrame: has('first_last_frame') ?? true, supportsWatermark: !['minimax-video-agent','kling-multi-elements','videoretalk','video-style-transform','emoji-v1','emo-v1','liveportrait','animate-anyone-gen2'].includes(model) && !model.startsWith('veo-') && model !== 'gemini-omni-1.1-flash',
    supportsSeed: contract.seed, supportsCameraFixed: model === 'doubao-seedance-1-5-Pro-251215',
  }
}

export const getReviewedVideoModelConfig = (model: string): VideoModelConfig | undefined => {
  const values = getReviewedVideoModelCapabilities(model)
  if (!values) return undefined
  return { ...values, id: model, provider: 'both', supports1080p: values.supportedResolutions.includes('1080p'), supportsReturnLastFrame: values.supportsLastFrame }
}

/** Unknown legacy graphs retain conservative bounds; runtime admission remains Main-owned. */
export const getVideoModelInputRules = (model: string) => {
  // Object spread otherwise infers only the literal Seedance/H3 limits, omitting the Wan contracts.
  const contract: Pick<AdditionalVideoContract, 'images' | 'videos' | 'audios' | 'visual' | 'adaptiveFrames' | 'adaptiveText' | 'referenceSeconds'> | undefined = getVideoModelOperationContract(model)
  return {
    lipSyncImageMax: model === 'videoretalk' ? 1 : 0,
    promptRequired: !['minimax-video-agent','video-style-transform','emoji-v1','emo-v1','liveportrait','animate-anyone-gen2'].includes(model),
    imageMax: contract?.images ?? 9, videoMax: contract?.videos ?? 3, audioMax: contract?.audios ?? 3,
    audioRequiresVisualReference: contract?.visual ?? true,
    frameRatioAdaptive: contract?.adaptiveFrames ?? false, textRatioAdaptive: contract?.adaptiveText ?? true,
    referenceDurationMax: contract?.referenceSeconds ?? 15,
    ...(['wan3.0-video', 'wan3.0-video-prime'].includes(model) ? { inputOutputBudgetSeconds: 30 } : {}),
    editDurationFollowsSource: ['doubao-seedance-2-5-260628','wan2.7-videoedit','video-style-transform'].includes(model),
    operationRatioFollowsSource: { edit: ['kling-multi-elements','doubao-seedance-2-5-260628','video-style-transform'].includes(model), extend: getVideoOperationAvailability(model, 'extend') === 'ready' && !['kling-video-o1','doubao-seedance-2-0-260128','doubao-seedance-2-0-fast-260128','doubao-seedance-2-0-mini-260615'].includes(model) },
    operationDurationPolicy: { edit: getVideoOperationDurationPolicy(model, 'edit'), extend: getVideoOperationDurationPolicy(model, 'extend') },
    supportsDocumentAttachments: model === 'wan3.0-video' || model === 'wan3.0-video-prime',
    supportsWebAttachments: model === 'wan3.0-video' || model === 'wan3.0-video-prime',
  }
}
/** Set only by Main for a reviewed product binding; never infer from display labels. */
export type VideoModelInputRules = ReturnType<typeof getVideoModelInputRules> & { readonly promptOnly?: boolean }

/** Graphs persist display labels. Only Main's resolved model can impose protocol limits. */
export const getWorkflowVideoInputRules = (model: string) =>
  !model || getVideoModelOperationContract(model)
    ? getVideoModelInputRules(model)
    : { imageMax: 50, videoMax: 50, audioMax: 50, audioRequiresVisualReference: false, lipSyncImageMax: 0, promptRequired: true }

/** Application readiness is distinct from a model's native capability. */
export const getVideoOperationAvailability = (model: string, mode: string): 'ready' | 'unsupported' | 'unintegrated' => {
  const added = additionalVideoContracts[model]
  if (added) return (added.modes as readonly string[]).includes(mode) ? 'ready' : 'unsupported'
  const contract = getVideoModelOperationContract(model)
  if (!contract) return 'unintegrated'
  if (mode === 'last_frame') return model === 'MiniMax-H3' || model === 'MiniMax-H3-Max' ? 'ready' : 'unsupported'
  if (mode === 'edit' || mode === 'extend') {
    if (['doubao-seedance-2-5-260628', 'wan3.0-video', 'wan3.0-video-prime'].includes(model)) return 'ready'
    if (['doubao-seedance-2-0-260128', 'doubao-seedance-2-0-fast-260128', 'doubao-seedance-2-0-mini-260615'].includes(model)) return 'ready'
    return 'unsupported'
  }
  if (mode === 'reference' && !contract.omni) return 'unsupported'
  return ['text_only', 'first_frame', 'first_last_frame', 'reference'].includes(mode) ? 'ready' : 'unsupported'
}
export const getVideoOutputFormats = (model: string): readonly ('mp4' | 'mov')[] => model === 'doubao-seedance-2-5-260628' ? ['mp4', 'mov'] : ['mp4']

/** These services consume a measured source duration, not a user-selected automatic duration. */
export const getVideoSourceDurationSentinel = (model: string, operation: string): 'audio' | 'video' | undefined => {
  if (model === 'kling-avatar' && operation === 'avatar') return 'audio'
  if (model === 'kling-lip-sync' && operation === 'lip_sync') return 'video'
  return undefined
}

export const getVideoOperationDurationPolicy = (model: string, operation: string, inputVideoSeconds = 0) => {
  const contract = getVideoModelOperationContract(model)
  const followsSource = model === 'doubao-seedance-2-5-260628' && operation === 'edit'
  return resolveVideoDurationPolicyForInput({ min: contract?.minimum ?? 4, max: contract?.maximum ?? 15, supportsAuto: contract?.smart ?? false, followsSource, ...(followsSource ? { fixedValue: -1 as const } : {}), ...(['wan3.0-video', 'wan3.0-video-prime'].includes(model) ? { inputOutputBudgetSeconds: 30 } : {}) }, inputVideoSeconds)
}

/** Shared by Main facts validation and the safe public capability projection in either composer. */
export const resolveVideoDurationPolicyForInput = <T extends { min: number; max: number; inputOutputBudgetSeconds?: number }>(policy: T, inputVideoSeconds = 0): T => {
  const budget = policy.inputOutputBudgetSeconds
  return { ...policy, max: budget !== undefined && inputVideoSeconds > 0 ? Math.min(policy.max, Math.floor(budget - inputVideoSeconds)) : policy.max }
}
