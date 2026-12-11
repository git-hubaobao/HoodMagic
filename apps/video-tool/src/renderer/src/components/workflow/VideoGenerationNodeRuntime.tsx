import type { GenerationRun } from '@hoodmagic/generation-core'
import type { WorkflowNodeRun, WorkflowVideoNodeRun } from '@hoodmagic/video-core'
import type { VideoGenerationNodeViewDto } from '../../../../shared/video'
import {
  hasVideoGenerationV2Truth,
  isActiveVideoGenerationRun,
  isRetryableVideoGenerationRun,
} from '../../workflow/videoGenerationState'
import { isActiveVideoRun, isRetryableVideoRun, isSelectableVideoRun } from './VideoGenerationRuntimeControls'

export type VideoGenerationNodeRuntime = Readonly<{
  activeLegacyRun?: WorkflowVideoNodeRun | undefined
  activeV2Run?: GenerationRun | undefined
  hasV2Truth: boolean
  retryableLegacyRun?: WorkflowVideoNodeRun | undefined
  retryableV2Run?: GenerationRun | undefined
  selectableLegacyRuns: readonly WorkflowVideoNodeRun[]
}>

export const resolveVideoGenerationNodeRuntime = (
  runs: readonly WorkflowNodeRun[],
  videoView: VideoGenerationNodeViewDto | undefined,
): VideoGenerationNodeRuntime =>
  Object.freeze({
    activeLegacyRun: runs.find(isActiveVideoRun),
    activeV2Run: videoView?.runs.find(isActiveVideoGenerationRun),
    hasV2Truth: hasVideoGenerationV2Truth(videoView),
    retryableLegacyRun: runs.find(isRetryableVideoRun),
    retryableV2Run: videoView?.runs.find(isRetryableVideoGenerationRun),
    selectableLegacyRuns: Object.freeze(runs.filter(isSelectableVideoRun)),
  })
