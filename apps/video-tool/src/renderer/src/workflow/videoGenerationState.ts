import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import { type PreviewLocator, resolveArtifactPreview, type WorkflowDocument } from '@hoodmagic/video-core'

import type { VideoGenerationIpcApi, VideoGenerationNodeViewDto } from '../../../shared/video'

/**
 * The shared IPC contract is the single source of truth. This renderer guard
 * only verifies that an older preload did not omit a required V2 method.
 */
export type VideoGenerationV2Api = Pick<
  VideoGenerationIpcApi,
  | 'startVideoGeneration'
  | 'retryVideoGeneration'
  | 'reconcileVideoGenerationResult'
  | 'cancelVideoGeneration'
  | 'getVideoGenerationNodeView'
  | 'pinVideoArtifact'
  | 'resumeVideoAutoSelection'
>

export type VideoGenerationV2ReadApi = Pick<VideoGenerationIpcApi, 'getVideoGenerationNodeView'>

const bridgeMethodNames = Object.freeze([
  'startVideoGeneration',
  'retryVideoGeneration',
  'reconcileVideoGenerationResult',
  'cancelVideoGeneration',
  'getVideoGenerationNodeView',
  'pinVideoArtifact',
  'resumeVideoAutoSelection',
] as const)

export const getVideoGenerationV2Api = (api: object): VideoGenerationV2Api | undefined => {
  const candidate = api as unknown as Partial<VideoGenerationV2Api>
  return bridgeMethodNames.every((method) => typeof candidate[method] === 'function')
    ? (candidate as VideoGenerationV2Api)
    : undefined
}

export const getVideoGenerationV2ReadApi = (api: object): VideoGenerationV2ReadApi | undefined => {
  const candidate = api as Partial<VideoGenerationV2ReadApi>
  return typeof candidate.getVideoGenerationNodeView === 'function'
    ? (candidate as VideoGenerationV2ReadApi)
    : undefined
}

export const hasVideoGenerationV2Truth = (view: VideoGenerationNodeViewDto | undefined): boolean =>
  Boolean(view && (view.runs.length > 0 || view.artifacts.length > 0 || view.selection))

export const isVideoV2GraphGenerationEligible = (
  workflow: WorkflowDocument,
  nodeId: string,
  view: VideoGenerationNodeViewDto | undefined,
  api: object,
): boolean =>
  workflow.nodes.some((node) => node.id === nodeId && node.type === 'video_generation') &&
  view?.runtimeV2Enabled === true &&
  getVideoGenerationV2Api(api) !== undefined

export const requireVideoSelectionRevision = (view: VideoGenerationNodeViewDto | undefined): number => {
  const revision = view?.selection?.revision
  if (!Number.isSafeInteger(revision) || revision === undefined || revision < 0) {
    throw new Error('Video generation selection is unavailable.')
  }
  return revision
}

export const resolveGenerationVideoArtifactPreview = (artifact: GenerationArtifact | undefined): PreviewLocator => {
  if (!artifact || artifact.mediaKind !== 'video') return resolveArtifactPreview({})
  if (artifact.availability !== 'available') return resolveArtifactPreview({ remoteAvailable: false })
  if (artifact.locator.kind === 'controlled_local') return resolveArtifactPreview({ localUrl: artifact.locator.url })
  if (artifact.locator.kind === 'remote_reference') {
    const expiresAt = artifact.locator.expiresAt ? Date.parse(artifact.locator.expiresAt) : undefined
    const remoteAvailable = expiresAt === undefined || (Number.isFinite(expiresAt) && expiresAt > Date.now())
    return remoteAvailable
      ? resolveArtifactPreview({ remoteAvailable: true, remoteUrl: artifact.locator.url })
      : resolveArtifactPreview({ remoteAvailable: false })
  }
  return resolveArtifactPreview({})
}

export const isActiveVideoGenerationRun = (run: GenerationRun): boolean =>
  !['cancelled', 'failed', 'interrupted', 'submission_unknown', 'succeeded'].includes(run.status)

/**
 * An unknown submission may already have reached the provider. Starting a
 * second paid video request would not be safe until the original run resolves.
 */
export const isVideoGenerationSubmissionBlocked = (run: GenerationRun): boolean =>
  isActiveVideoGenerationRun(run) || run.status === 'submission_unknown'

export const isRetryableVideoGenerationRun = (run: GenerationRun): boolean =>
  ['cancelled', 'failed', 'interrupted', 'submission_unknown'].includes(run.status)

export const isVideoProviderResultRecheckEligible = (run: GenerationRun): boolean =>
  run.mediaKind === 'video' &&
  run.status === 'failed' &&
  run.providerBinding !== undefined &&
  run.artifactIds.length === 0 &&
  run.error !== undefined &&
  [
    'video_generation_reconciliation_failed',
    'video_provider_contract_invalid',
    'video_provider_output_missing',
    'video_provider_reconcile_failed',
    'video_provider_reconcile_timeout',
  ].includes(run.error.code)
