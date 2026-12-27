import { createCanvasPrimaryWorkflow, type WorkflowEditSequenceNode } from '@hoodmagic/video-core'
import { creativeFingerprint } from '../creative/CreativeStore'
import type { EditProjectService } from '../editProjects/EditProjectService'
import type { WorkflowRepository } from '../workflows/workflowRepository'
import type { PluginRequest } from '../../shared/plugins/catalog'

export type AttachRequest = Extract<PluginRequest,{action:'attach'}>
type Repository = Pick<WorkflowRepository,'getWorkflow'|'applyCanvasCommand'>
const conflict = () => new Error('The original edit or board has changed. Refresh before attaching.')

/** The empty node is only a recovery shell. The timeline is never cloned into it.
 * A retry must find the allocation in the real graph journal before it can adopt. */
export async function attachEdit(r: AttachRequest, owner: string, edits: EditProjectService, workflows: Repository) {
  const workflowId = createCanvasPrimaryWorkflow(owner).id
  const graph = await workflows.getWorkflow(workflowId)
  if (graph.id !== workflowId || graph.projectId !== owner) throw conflict()
  const project = await edits.get(r.id)
  const commandId = `toolbox-edit-${r.operationId}`
  const draft = `edit-${creativeFingerprint([r.id,r.expectedRevision,r.boardId,r.expectedGraphRevision])}`
  const prior = graph.appliedCanvasCommands?.find(c => c.commandId === commandId)
  let nodeId = prior?.nodeIdentityAssignments?.find(n => n.draftNodeId === draft)?.permanentNodeId
  if (project.canvas) {
    const node = graph.nodes.find(n => n.id === nodeId)
    if (!nodeId || node?.type !== 'edit_sequence' || node.data.editProjectId !== project.id || project.canvas.workflowId !== workflowId || project.canvas.nodeId !== nodeId) throw conflict()
    return { nodeId, workflowId, graphRevision:graph.revision }
  }
  if (project.revision !== r.expectedRevision || (prior && !nodeId)) throw conflict()
  let revision = prior?.graphRevision
  if (!prior) {
    if (graph.revision !== r.expectedGraphRevision) throw conflict()
    const position = { x:80, y:80 }
    while (graph.nodes.some(n => Math.abs(n.position.x-position.x)<510 && Math.abs(n.position.y-position.y)<480)) position.y+=500
    const node: WorkflowEditSequenceNode = {id:draft,type:'edit_sequence',position,data:{name:project.name,
      sequence:{id:draft,revision:0,tracks:[{id:`${draft}-video`,kind:'video',clips:[]}]}}}
    const saved = await workflows.applyCanvasCommand({workflowId,commandId,expectedGraphRevision:graph.revision,operations:[{type:'add_nodes',nodes:[node]}]})
    nodeId = saved.nodeIdentityAssignments.find(n => n.draftNodeId === draft)?.permanentNodeId
    revision = saved.graphRevision
  }
  if (!nodeId || revision === undefined) throw conflict()
  const linked = await edits.attachToCanvas({workflowId,nodeId,expectedGraphRevision:revision,editProjectId:r.id,expectedRevision:r.expectedRevision})
  const current = await workflows.getWorkflow(workflowId)
  const node = current.nodes.find(n => n.id === nodeId)
  if (linked.canvas?.nodeId !== nodeId || linked.canvas.workflowId !== workflowId || node?.type !== 'edit_sequence' || node.data.editProjectId !== r.id) throw conflict()
  return {nodeId,workflowId,graphRevision:current.revision}
}
