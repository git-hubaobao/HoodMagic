import type { VideoRatio, VideoResolution, WorkflowVideoGenerationNode } from '@hoodmagic/video-core'

export type MediaVideoModelUiCapabilities = Readonly<{
  supportedResolutions: readonly VideoResolution[]
  supportedRatios: readonly VideoRatio[]
  durationMin: number
  durationMax: number
  allowSmartDuration: boolean
  supportsAudio: boolean
  supportsWebSearch: boolean
  supportsLastFrame: boolean
  supportsOmniReference: boolean
  supportsFirstFrame: boolean
  supportsFirstLastFrame: boolean
}>

type WorkflowVideoModelIdentity = Readonly<{
  id: string
  model: string
  provider?: WorkflowVideoGenerationNode['data']['provider']
}>

type WorkflowProviderModelData = Readonly<{
  modelConfigId?: string
  model?: string
  providerId?: string
}>

type WorkflowProviderModelIdentity = Readonly<{
  id: string
  model?: string
  providerId?: string
}>

const declaredModelConfigIdMatch = (
  data: Readonly<{ modelConfigId?: string }>,
  candidateId: string,
): boolean | undefined => {
  if (!Object.hasOwn(data, 'modelConfigId')) return undefined
  const modelConfigId = data.modelConfigId?.trim()
  return Boolean(modelConfigId) && candidateId === modelConfigId
}

export const matchesWorkflowProviderModelIdentity = (
  data: WorkflowProviderModelData,
  candidate: WorkflowProviderModelIdentity,
): boolean =>
  declaredModelConfigIdMatch(data, candidate.id) ??
  (candidate.model === data.model && candidate.providerId === data.providerId)

export const matchesWorkflowVideoModelIdentity = (
  data: Pick<WorkflowVideoGenerationNode['data'], 'modelConfigId' | 'model' | 'provider'>,
  candidate: WorkflowVideoModelIdentity,
): boolean =>
  declaredModelConfigIdMatch(data, candidate.id) ??
  (candidate.model === data.model && candidate.provider === data.provider)

export type VideoNodeParameters = Readonly<{
  resolution: VideoResolution
  ratio: VideoRatio
  duration: number
  generateAudio: boolean
  enableWebSearch: boolean
  returnLastFrame?: boolean
}>

type VideoNodeParameterCapabilities = Pick<
  MediaVideoModelUiCapabilities,
  | 'supportedResolutions'
  | 'supportedRatios'
  | 'durationMin'
  | 'durationMax'
  | 'allowSmartDuration'
  | 'supportsAudio'
  | 'supportsWebSearch'
> &
  Readonly<{ supportsLastFrame?: boolean }>

const finiteIntegerBounds = (
  capabilities: Pick<VideoNodeParameterCapabilities, 'durationMin' | 'durationMax'>,
): Readonly<{ minimum: number; maximum: number }> => {
  const minimum = Number.isFinite(capabilities.durationMin) ? Math.ceil(capabilities.durationMin) : 1
  const candidateMaximum = Number.isFinite(capabilities.durationMax) ? Math.floor(capabilities.durationMax) : minimum
  return { minimum, maximum: Math.max(minimum, candidateMaximum) }
}

/**
 * Keeps node parameters valid when a model changes or before a run is submitted.
 * Unsupported booleans are disabled and unsupported enum values fall back to the
 * first catalog-advertised value. Empty catalog lists retain the current value so
 * the caller can surface the catalog configuration error without inventing support.
 */
export const normalizeVideoNodeParameters = (
  capabilities: VideoNodeParameterCapabilities,
  current: VideoNodeParameters,
): VideoNodeParameters => {
  const { minimum, maximum } = finiteIntegerBounds(capabilities)
  const duration =
    current.duration === -1 && capabilities.allowSmartDuration
      ? -1
      : Math.min(maximum, Math.max(minimum, Number.isFinite(current.duration) ? Math.round(current.duration) : minimum))

  return {
    resolution: capabilities.supportedResolutions.includes(current.resolution)
      ? current.resolution
      : (capabilities.supportedResolutions[0] ?? current.resolution),
    ratio: capabilities.supportedRatios.includes(current.ratio)
      ? current.ratio
      : (capabilities.supportedRatios[0] ?? current.ratio),
    duration,
    generateAudio: capabilities.supportsAudio && current.generateAudio,
    enableWebSearch: capabilities.supportsWebSearch && current.enableWebSearch,
    returnLastFrame: capabilities.supportsLastFrame === true && current.returnLastFrame === true,
  }
}
