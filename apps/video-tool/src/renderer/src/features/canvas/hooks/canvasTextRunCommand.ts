import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { Dispatch, SetStateAction } from 'react'

import type { TextGenerationNodeViewDto, VideoToolApi } from '../../../../../shared/video'
import { createCanvasRunCommandId } from '../../../workflow/canvasWorkflowLoader'

type TextGenerationNode = Extract<WorkflowDocument['nodes'][number], { type: 'text_generation' }>
type TextRunApi = Pick<VideoToolApi, 'startCanvasNodeGeneration'>

type SubmitCanvasTextRunOptions = Readonly<{
  api: TextRunApi
  node: TextGenerationNode
  setTextGenerationViews: Dispatch<SetStateAction<ReadonlyMap<string, TextGenerationNodeViewDto>>>
  workflow: WorkflowDocument
  isCurrent?: () => boolean
}>

export const submitCanvasTextRun = async ({
  api,
  node,
  setTextGenerationViews,
  workflow,
  isCurrent,
}: SubmitCanvasTextRunOptions): Promise<void> => {
  const run = await api.startCanvasNodeGeneration({
    commandId: createCanvasRunCommandId(),
    workflowId: workflow.id,
    nodeId: node.id,
    expectedWorkflowRevision: workflow.revision,
  })
  if (isCurrent?.() === false) return
  if (run.workflowId !== workflow.id || run.nodeId !== node.id || run.mediaKind !== 'text') {
    throw new Error('Text run reply does not belong to the requested Canvas node.')
  }
  setTextGenerationViews((current) => {
    if (isCurrent?.() === false) return current
    const next = new Map(current)
    const previous = next.get(node.id)
    // An event may deliver the completed run before the start acknowledgement.
    // Never prepend a stale accepted copy or replace that newer result.
    if (previous?.runs.some((candidate) => candidate.id === run.id)) return current
    next.set(node.id, {
      runtimeV2Enabled: true,
      runs: [run, ...(previous?.runs ?? [])],
      artifacts: previous?.artifacts ?? [],
      ...(previous?.selection ? { selection: previous.selection } : {}),
      ...(previous?.activeText ? { activeText: previous.activeText } : {}),
    })
    return next
  })
}
