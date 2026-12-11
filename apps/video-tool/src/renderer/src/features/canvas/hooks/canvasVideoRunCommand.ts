import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { Dispatch, SetStateAction } from 'react'

import type { VideoGenerationNodeViewDto, VideoToolApi } from '../../../../../shared/video'
import { createCanvasRunCommandId } from '../../../workflow/canvasWorkflowLoader'
import { isVideoGenerationSubmissionBlocked } from '../../../workflow/videoGenerationState'

type VideoGenerationNode = Extract<WorkflowDocument['nodes'][number], { type: 'video_generation' }>
type VideoRunApi = Pick<VideoToolApi, 'startCanvasNodeGeneration'>

type SubmitCanvasVideoRunOptions = Readonly<{
  api: VideoRunApi
  node: VideoGenerationNode
  videoGenerationViews: ReadonlyMap<string, VideoGenerationNodeViewDto>
  setVideoGenerationViews: Dispatch<SetStateAction<ReadonlyMap<string, VideoGenerationNodeViewDto>>>
  workflow: WorkflowDocument
}>

export const submitCanvasVideoRun = async ({
  api,
  node,
  videoGenerationViews,
  setVideoGenerationViews,
  workflow,
}: SubmitCanvasVideoRunOptions): Promise<void> => {
  const view = videoGenerationViews.get(node.id)
  if (view?.runs.some(isVideoGenerationSubmissionBlocked)) {
    throw new Error('Video generation is already in progress.')
  }
  const run = await api.startCanvasNodeGeneration({
    commandId: createCanvasRunCommandId(),
    workflowId: workflow.id,
    nodeId: node.id,
    expectedWorkflowRevision: workflow.revision,
  })
  setVideoGenerationViews((current) => {
    const next = new Map(current)
    const previous = next.get(node.id)
    next.set(node.id, {
      runtimeV2Enabled: true,
      runs: [run, ...(previous?.runs.filter((candidate) => candidate.id !== run.id) ?? [])],
      artifacts: previous?.artifacts ?? [],
      ...(previous?.selection ? { selection: previous.selection } : {}),
      ...(previous?.activeArtifact ? { activeArtifact: previous.activeArtifact } : {}),
    })
    return next
  })
}
