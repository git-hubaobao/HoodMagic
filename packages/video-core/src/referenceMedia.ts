import { getWorkflowVideoInputRules, type VideoModelInputRules } from './videoModelRules'
import type { AssetType } from './shared/types/assets'

const imageCapabilities = Object.freeze({ maxCount: 9 } as const)
const videoCapabilities = Object.freeze({
  maxCount: 3,
  minDurationSeconds: 2,
  maxDurationSeconds: 15,
  maxTotalDurationSeconds: 15,
} as const)
const audioCapabilities = Object.freeze({
  maxCount: 3,
  minDurationSeconds: 2,
  maxDurationSeconds: 15,
  maxTotalDurationSeconds: 15,
} as const)

export const SEEDANCE_2_REFERENCE_CAPABILITIES = Object.freeze({
  Image: imageCapabilities,
  Video: videoCapabilities,
  Audio: audioCapabilities,
  audioRequiresVisualReference: true,
} as const)

export const getReferenceMediaLimit = (mediaType: AssetType, model: string | VideoModelInputRules = ''): number => {
  const limits = typeof model === 'string' ? getWorkflowVideoInputRules(model) : model
  return mediaType === 'Image' ? limits.imageMax : mediaType === 'Video' ? limits.videoMax : limits.audioMax
}
