import { createCanvasPrimaryWorkflow, type CanvasCommandEnvelope } from '@hoodmagic/video-core'
import type { UndoPluginAdoption } from '../../shared/plugins/catalog'
import type { AnimationAdoptionReceipt } from '../../shared/animation/adoption'
import type { CreativeProjectService } from '../creative/CreativeProjectService'
import { creativeFingerprint } from '../creative/CreativeStore'
import { workbenchFingerprint } from '../workbench/SqliteWorkbenchRecords'
import { directorReferenceOperationId } from '../workbench/director/DirectorReferenceService'
import { canvasCommandFingerprint } from '../workflows/canvasCommandFingerprint'
import type { WorkflowRepository } from '../workflows/workflowRepository'

const conflict = () => new Error('The adopted node or its board changed. Check the original on the board.')

/** Undo the insertion only. Keep the original, immutable output and publication
 * receipt. A later manual change must never be undone by an old dialog. */
export async function undoPluginAdoption(input: UndoPluginAdoption, projects: CreativeProjectService,
  workflows: Pick<WorkflowRepository,'getWorkflow'|'applyCanvasCommand'>) {
  const {operationId, target} = input.request
  if (target.kind !== 'canvas' || !Number.isSafeInteger(target.expectedGraphRevision) || target.expectedGraphRevision < 0 ||
      typeof operationId !== 'string' || !operationId || operationId.length > 256) throw conflict()
  const owner = await projects.canvasWorkflowOwnerId(target.workspaceItemId)
  const workflowId = createCanvasPrimaryWorkflow(owner).id
  const revision = target.expectedGraphRevision + 1
  let nodeId: string | undefined, addition: string
  if (input.pluginId === 'director') {
    const id = directorReferenceOperationId(operationId)
    const record = await projects.store.workbench({type:'getOperation',input:{id}})
    if (record?.kind !== 'director_reference' || record.state !== 'published' || record.fingerprint !== workbenchFingerprint(input.request)) throw conflict()
    const intent = record.privateData as {frozen?:{publishedNodeId?:string}}
    nodeId = intent.frozen?.publishedNodeId
    addition = `director-insert:${workbenchFingerprint(id)}`
  } else if (input.pluginId === 'animation') {
    const receipt = (await projects.replay(operationId, input.request))?.result as AnimationAdoptionReceipt | undefined
    if (receipt?.targetKind !== 'canvas' || receipt.operationId !== operationId || receipt.renderId !== input.request.renderId ||
      receipt.workspaceItemId !== target.workspaceItemId || receipt.graphRevision !== revision) throw conflict()
    nodeId = receipt.nodeId
    addition = `animation-adopt-${creativeFingerprint(operationId).slice(0, 40)}`
  } else throw conflict()
  const graph = await workflows.getWorkflow(workflowId)
  if (!nodeId || graph.id !== workflowId || graph.projectId !== owner) throw conflict()
  const command: CanvasCommandEnvelope = {workflowId, commandId:`plugin-undo-${creativeFingerprint(addition)}`,
    expectedGraphRevision:revision, operations:[{type:'remove_nodes',nodeIds:[nodeId]}]}
  const prior = graph.appliedCanvasCommands?.find(c=>c.commandId === command.commandId)
  if (prior) {
    if (prior.payloadFingerprint !== canvasCommandFingerprint(command) || prior.graphRevision !== revision + 1) throw conflict()
    return {nodeId, graphRevision:prior.graphRevision}
  }
  const proof = graph.appliedCanvasCommands?.find(c=>c.commandId === addition)
  if (graph.revision !== revision || proof?.graphRevision !== revision ||
    !proof.nodeIdentityAssignments?.some(assignment=>assignment.permanentNodeId === nodeId) ||
    !graph.nodes.some(n=>n.id === nodeId) || graph.edges.some(e=>e.sourceNodeId === nodeId || e.targetNodeId === nodeId)) throw conflict()
  const result = await workflows.applyCanvasCommand(command)
  if (result.graphRevision !== revision + 1 || result.workflow.nodes.some(n=>n.id === nodeId)) throw conflict()
  return {nodeId, graphRevision:result.graphRevision}
}
