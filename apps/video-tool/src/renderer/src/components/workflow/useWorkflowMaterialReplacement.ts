import { canReplaceWorkflowNodeMaterial } from '@hoodmagic/video-core'
import { useOptionalAudioWorkflowNodeActions } from './AudioWorkflowNodes'
import { useWorkflowNodeActions } from './workflowNodeActions'

/** Observe durable results as well as graph data; V2 outputs do not mutate the graph. */
export const useWorkflowMaterialReplacement = (nodeId: string): boolean => {
  const actions = useWorkflowNodeActions(nodeId)
  const audio = useOptionalAudioWorkflowNodeActions(nodeId)
  const node = actions.workflow.nodes.find(candidate => candidate.id === nodeId)
  const view = node?.type === 'audio_generation' ? audio?.views.get(nodeId)
    : node?.type === 'image_generation' ? actions.imageGenerationViews?.get(nodeId)
    : actions.videoGenerationViews?.get(nodeId)
  return canReplaceWorkflowNodeMaterial(node, {
    runs: [...(actions.runsByNodeId.get(nodeId) ?? []), ...(view?.runs ?? [])],
    artifacts: view?.artifacts,
  })
}
