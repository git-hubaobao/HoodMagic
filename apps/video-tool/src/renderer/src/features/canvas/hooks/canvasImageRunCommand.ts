import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { Dispatch, SetStateAction } from 'react'

import type { ImageGenerationNodeViewDto, VideoToolApi } from '../../../../../shared/video'
import { createCanvasRunCommandId } from '../../../workflow/canvasWorkflowLoader'

type ImageGenerationNode = Extract<WorkflowDocument['nodes'][number], { type: 'image_generation' }>
type ImageRunApi = Pick<VideoToolApi, 'startCanvasNodeGeneration'>

type SubmitCanvasImageRunOptions = Readonly<{
  api: ImageRunApi
  node: ImageGenerationNode
  setImageGenerationViews: Dispatch<SetStateAction<ReadonlyMap<string, ImageGenerationNodeViewDto>>>
  workflow: WorkflowDocument
}>

export const submitCanvasImageRun = async ({
  api,
  node,
  setImageGenerationViews,
  workflow,
}: SubmitCanvasImageRunOptions): Promise<void> => {
  const run = await api.startCanvasNodeGeneration({
    commandId: createCanvasRunCommandId(),
    workflowId: workflow.id,
    nodeId: node.id,
    expectedWorkflowRevision: workflow.revision,
  })
  setImageGenerationViews((current) => {
    const next = new Map(current)
    const previous = next.get(node.id)
    next.set(node.id, {
      runtimeV2Enabled: true,
      runs: [run, ...(previous?.runs.filter((candidate) => candidate.id !== run.id) ?? [])],
      artifacts: previous?.artifacts ?? [],
      ...(previous?.selection ? { selection: previous.selection } : {}),
      ...(previous?.activeArtifact ? { activeArtifact: previous.activeArtifact } : {}),
      ...(previous?.stale ? { stale: true } : {}),
    })
    return next
  })
}
