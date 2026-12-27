import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import type { PluginDocument } from '../../shared/plugins/catalog'
import type { WorkflowRepository } from '../workflows/workflowRepository'
import type { AttachRequest } from './AttachEdit'

/** Bind only native identity and the observed revision. Never put source code,
 * locators or an executable snapshot into a graph. */
export async function attachSource(request: AttachRequest, doc: PluginDocument, owner: string,
  workflows: Pick<WorkflowRepository,'getWorkflow'|'applyCanvasCommand'>) {
  const workflowId = createCanvasPrimaryWorkflow(owner).id
  const graph = await workflows.getWorkflow(workflowId)
  if (doc.id !== request.id || doc.pluginId !== request.pluginId || !['director','animation','photocraft'].includes(doc.pluginId) ||
      doc.revision !== request.expectedRevision || graph.id !== workflowId || graph.projectId !== owner) throw new Error('The source document or board changed.')
  const draft = `source-${request.operationId}`
  const type = doc.pluginId === 'director' ? 'director_stage' : doc.pluginId === 'photocraft' ? 'photocraft_source' : 'animation_source'
  const saved = await workflows.applyCanvasCommand({commandId:`toolbox-source-${request.operationId}`,workflowId,
    expectedGraphRevision:request.expectedGraphRevision,operations:[{type:'add_nodes',nodes:[{id:draft,type,
      position:{x:640+(request.expectedGraphRevision%3)*420,y:80+Math.floor(request.expectedGraphRevision/3)*360},
      data:{documentId:doc.id,label:doc.title,sourceRevision:doc.revision}}]}]})
  const nodeId = saved.nodeIdentityAssignments.find(n=>n.draftNodeId===draft)?.permanentNodeId
  const node = saved.workflow.nodes.find(n=>n.id===nodeId)
  if (!nodeId || !node || node.type !== type || node.data.documentId !== doc.id) throw new Error('The original node is no longer present.')
  return {nodeId,workflowId,graphRevision:saved.graphRevision,workspaceItemId:request.boardId}
}
