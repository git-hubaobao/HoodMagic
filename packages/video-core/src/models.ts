import type { VideoModelConfig, VideoProviderType, VideoTokenEstimatePolicy } from './shared/types/videoGeneration'

const SEEDANCE_2_0_480_720_OUTPUT_SIZES = {
  '480p:16:9': { width: 864, height: 496 },
  '480p:4:3': { width: 752, height: 560 },
  '480p:1:1': { width: 640, height: 640 },
  '480p:3:4': { width: 560, height: 752 },
  '480p:9:16': { width: 496, height: 864 },
  '480p:21:9': { width: 992, height: 432 },
  '720p:16:9': { width: 1280, height: 720 },
  '720p:4:3': { width: 1112, height: 834 },
  '720p:1:1': { width: 960, height: 960 },
  '720p:3:4': { width: 834, height: 1112 },
  '720p:9:16': { width: 720, height: 1280 },
  '720p:21:9': { width: 1470, height: 630 },
} as const

export const VOLCENGINE_SEEDANCE_2_0_TOKEN_ESTIMATE_POLICY = {
  formulaVersion: 'volcengine-video-token-v1',
  denominator: 1024,
  supportedOutputSizes: {
    ...SEEDANCE_2_0_480_720_OUTPUT_SIZES,
    '1080p:16:9': { width: 1920, height: 1080 },
    '1080p:4:3': { width: 1664, height: 1248 },
    '1080p:1:1': { width: 1440, height: 1440 },
    '1080p:3:4': { width: 1248, height: 1664 },
    '1080p:9:16': { width: 1080, height: 1920 },
    '1080p:21:9': { width: 2206, height: 946 },
  },
  defaultFramesPerSecond: 24,
  minimumFloorRequiredWhenInputVideo: true,
  minimumFloors: [],
} satisfies VideoTokenEstimatePolicy

export const VOLCENGINE_SEEDANCE_2_0_FAST_TOKEN_ESTIMATE_POLICY = {
  formulaVersion: 'volcengine-video-token-v1',
  denominator: 1024,
  supportedOutputSizes: { ...SEEDANCE_2_0_480_720_OUTPUT_SIZES },
  defaultFramesPerSecond: 24,
  minimumFloorRequiredWhenInputVideo: true,
  minimumFloors: [],
} satisfies VideoTokenEstimatePolicy

export const builtInVideoModels: VideoModelConfig[] = [
  {
    id: 'doubao-seedance-2-0-260128',
    label: 'Doubao Seedance 2.0',
    provider: 'both',
    supports1080p: true,
    supportsWebSearch: true,
    supportsReturnLastFrame: true,
    durationMin: 4,
    durationMax: 15,
    allowSmartDuration: true,
    tokenEstimatePolicy: VOLCENGINE_SEEDANCE_2_0_TOKEN_ESTIMATE_POLICY,
  },
  {
    id: 'doubao-seedance-2-0-fast-260128',
    label: 'Doubao Seedance 2.0 Fast',
    provider: 'both',
    supports1080p: false,
    supportsWebSearch: true,
    supportsReturnLastFrame: true,
    durationMin: 4,
    durationMax: 15,
    allowSmartDuration: true,
    tokenEstimatePolicy: VOLCENGINE_SEEDANCE_2_0_FAST_TOKEN_ESTIMATE_POLICY,
  },
]

export const getVideoModelsForProvider = (
  models: readonly VideoModelConfig[] = builtInVideoModels,
  provider?: VideoProviderType,
): VideoModelConfig[] => {
  if (!provider) {
    return [...models]
  }

  return models.filter((model) => model.provider === 'both' || model.provider === provider)
}

export const resolveVideoModelConfig = (
  modelId: string,
  models: readonly VideoModelConfig[] = builtInVideoModels,
): VideoModelConfig => {
  return (
    models.find((model) => model.id === modelId) ?? {
      id: modelId,
      label: modelId,
      provider: 'both',
      supports1080p: !modelId.includes('fast'),
      supportsWebSearch: /seedance-2-0/i.test(modelId),
      supportsReturnLastFrame: /seedance-2-0/i.test(modelId),
      durationMin: /seedance-2-0/i.test(modelId) ? 4 : 2,
      durationMax: /seedance-2-0/i.test(modelId) ? 15 : 12,
      allowSmartDuration: /seedance-2-0/i.test(modelId),
    }
  )
}
