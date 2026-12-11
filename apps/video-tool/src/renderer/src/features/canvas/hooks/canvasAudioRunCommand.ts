import type { WorkflowDocument } from '@hoodmagic/video-core'

import type { VideoToolApi } from '../../../../../shared/video'
import { createCanvasRunCommandId } from '../../../workflow/canvasWorkflowLoader'

type AudioGenerationNode = Extract<WorkflowDocument['nodes'][number], { type: 'audio_generation' }>

type SubmitCanvasAudioRunOptions = Readonly<{
  api: Pick<VideoToolApi, 'startCanvasNodeGeneration'>
  node: AudioGenerationNode
  workflow: WorkflowDocument
}>

export const submitCanvasAudioRun = async ({ api, node, workflow }: SubmitCanvasAudioRunOptions): Promise<void> => {
  await api.startCanvasNodeGeneration({
    commandId: createCanvasRunCommandId(),
    workflowId: workflow.id,
    nodeId: node.id,
    expectedWorkflowRevision: workflow.revision,
  })
}
