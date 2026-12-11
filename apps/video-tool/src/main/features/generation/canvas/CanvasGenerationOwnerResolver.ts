import { GenerationOwnerError, generationOwnerForExecution, generationOwnerIdentity, type GenerationOwner } from '@hoodmagic/generation-core'
import type { WorkflowDocument } from '@hoodmagic/video-core'

export type CanvasGenerationOwner = Extract<GenerationOwner, { kind: 'canvas' }>
export type CanvasGenerationOwnerResolver = (workflow: WorkflowDocument, nodeId: string) => Promise<CanvasGenerationOwner>
type WorkspaceOwnerRecord = Readonly<{ id: string; kind: string; workflowOwnerId?: string }>

/** Resolve only from current Main-owned workspace records, never from a Renderer claim or ID prefix. */
export const createCanvasGenerationOwnerResolver = (
  readWorkspaceItems: () => Promise<readonly WorkspaceOwnerRecord[]>,
): CanvasGenerationOwnerResolver => async (workflow, nodeId) => {
  generationOwnerIdentity(workflow.projectId, 'workflow projectId')
  if (workflow.nodes.filter(node => node.id === nodeId).length !== 1)
    throw new GenerationOwnerError('The Canvas generation node is unavailable or ambiguous.')
  const items = await readWorkspaceItems()
  const matches = items.filter(item => item.kind === 'canvas' && item.workflowOwnerId === workflow.projectId)
  const item = matches[0]
  if (matches.length !== 1 || !item || items.filter(candidate => candidate.id === item.id).length !== 1)
    throw new GenerationOwnerError('The Canvas workspace owner is unavailable or ambiguous.')
  return generationOwnerForExecution({
    kind: 'canvas', workspaceItemId: item.id, workflowId: workflow.id, nodeId,
  }, { workflowId: workflow.id, nodeId }) as CanvasGenerationOwner
}
