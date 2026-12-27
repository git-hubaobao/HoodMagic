import type { StoryboardPlanRequest, StoryboardShotPlanRequest } from '../../shared/creative/storyboardPlan'
import type { CanvasWorkerScope } from '../../shared/creative/canvasWorker'
import { prepareStoryboardBatch, prepareStoryboardExpansion, verifyStoryboardPublication, type StoryboardShotPlanPorts } from '../plugins/StoryboardShotPlan'
import type { CreativeToolScope } from '../../shared/creative/tools'
import { creativeFingerprint } from './CreativeStore'
import { KnownToolRejectionError } from './CreativeToolRejection'
import type { RuntimeToolDefinition, RuntimeToolInvocation } from './runtime/contracts'

export type ShotDelegation = Extract<StoryboardPlanRequest, { action: 'delegate' }>
export type FrozenShotBatch = CanvasWorkerScope & {
  command: StoryboardShotPlanRequest; hash: string; expiresAt: number
}
export const shotWorkerTool: RuntimeToolDefinition = {
  name: 'canvas_bind_shots', access: 'write',
  description: 'Bind exactly the three approved storyboard rows and references to new local video nodes. Does not submit generation.',
  parameters: { type: 'object', properties: { workflowId: {type:'string'}, expectedGraphRevision: {type:'integer', minimum:0} },
    required:['workflowId','expectedGraphRevision'], additionalProperties:false },
}
const invalid = () => new KnownToolRejectionError('canvas_shots_expired', 'The selected storyboard, inputs or board changed. Select the shots again.')
const id = {type:'string',minLength:1,maxLength:256}
const revision = {type:'integer',minimum:0}
export const canvasStoryboardTool: RuntimeToolDefinition = {
  name:'canvas_storyboard_expand', access:'write',
  description:'Canvas production only. Expand 1–64 saved storyboard rows into editable joined video nodes in shot order, without generation. Use the existing storyboard_source node and current board and book revisions. Optional referenceNodeIds refer to verified local images or rehearsal clips on the same graph. Re-read the resulting graph and dispatch generation only for requested nodes.',
  parameters:{type:'object',additionalProperties:false,properties:{
    boardId:id,workflowId:id,sourceNodeId:id,bookId:id,modelConfigId:id,expectedGraphRevision:revision,expectedBookRevision:revision,
    shots:{type:'array',minItems:1,maxItems:64,items:{type:'object',additionalProperties:false,required:['rowId'],
      properties:{rowId:id,referenceNodeIds:{type:'array',maxItems:40,items:id}}}},
  },required:['boardId','workflowId','sourceNodeId','bookId','modelConfigId','expectedGraphRevision','expectedBookRevision','shots']},
}

export async function expandStoryboardInvocation(invocation:RuntimeToolInvocation,scope:CreativeToolScope,ports:StoryboardShotPlanPorts) {
  const args = invocation.args as Omit<StoryboardShotPlanRequest,'operationId'> & {workflowId:string}
  if (invocation.toolName!==canvasStoryboardTool.name || !scope.workItemId || scope.projectId!==ports.projectId ||
      !args || typeof args!=='object' || 'operationId' in args || 'attachSource' in args) throw invalid()
  const { workflowId, ...input } = args
  const command = {...input,operationId:scope.operationId}
  const batch = await prepareStoryboardExpansion(command,ports).catch(()=>{throw invalid()})
  if (workflowId!==batch.workflowId || shotSources(command).length>64) throw invalid()
  return {...invocation,toolName:'canvas_apply',args:batch}
}
export function shotSources(command: StoryboardShotPlanRequest) {
  return [...new Set([...(command.attachSource ? [] : [command.sourceNodeId]), ...command.shots.flatMap(s => s.referenceNodeIds ?? [])])]
}
export function parentMessage(input: ShotDelegation) {
  const counts = input.command.shots.map(s => s.referenceNodeIds?.length ?? 0).join(' / ')
  return input.language === 'zh'
    ? `用我选的三行分镜和参考（各镜 ${counts} 份）制作三镜短片。先列出计划、第二镜预演、两秒片头和剪辑的待确认项。仅委派画板助手建立这组三镜节点，等待我另行批准生成。目标画板：${input.boardId}`
    : `Plan a three-shot short with my selected rows and references (${counts} per shot). List confirmations for the second shot rehearsal, two-second title and edit. Delegate only the three node bindings to the Canvas agent. Wait for separate generation approval. Target board: ${input.boardId}`
}
export async function freezeShots(input: ShotDelegation, ports: StoryboardShotPlanPorts) {
  const {command, projectId, sessionId, boardId, selectionRevision} = input
  if (input.type !== 'storyboardPlan' || input.action !== 'delegate' ||
      Object.keys(input).some(k=>!['type','action','language','boardId','projectId','sessionId','selectionRevision','command'].includes(k)) || projectId !== ports.projectId || command?.boardId !== boardId ||
      !Number.isSafeInteger(selectionRevision) || !['zh','en'].includes(input.language)) throw invalid()
  const batch = await prepareStoryboardBatch(command, ports)
  if (shotSources(command).length > 64) throw invalid()
  return {projectId, sessionId, boardId, selectionRevision, command: structuredClone(command),
    hash: creativeFingerprint(batch), expiresAt: Date.now() + 30 * 60_000}
}
/** The small worker tool never receives run IDs, pins, file paths or a raw workflow.
 * Only Main can lower it into the existing reviewed, journalled canvas_apply path. */
export async function buildShotInvocation(invocation: RuntimeToolInvocation, shots: FrozenShotBatch, ports: StoryboardShotPlanPorts) {
  const args = invocation.args as Record<string,unknown>
  if (invocation.toolName !== shotWorkerTool.name || shots.projectId !== ports.projectId || !(shots.expiresAt > Date.now()) ||
      !args || Object.keys(args).length !== 2 || args.expectedGraphRevision !== shots.command.expectedGraphRevision) throw invalid()
  const batch = await prepareStoryboardBatch(shots.command, ports)
  if (args.workflowId !== batch.workflowId || creativeFingerprint(batch) !== shots.hash) throw invalid()
  return {...invocation, toolName:'canvas_apply', args:batch}
}

/** Verify the deliverable as three editable bindings, not three generated videos.
 * Unrelated prompts and media elsewhere on the board never count for this task. */
export function verifiedShotDraft(shots: FrozenShotBatch, workflow: import('@hoodmagic/video-core').WorkflowDocument,
  result: import('@hoodmagic/video-core').CanvasCommandResult, document: import('../../shared/workbench/storyboardContracts').StoryboardDocument) {
  const c = shots.command
  if (!verifyStoryboardPublication(c,shots.projectId,shots.hash,workflow,result)) return false
  const proof = workflow.appliedCanvasCommands?.find(item => item.commandId === result.commandId)
  const sourceId=c.attachSource ? proof?.nodeIdentityAssignments?.find(item=>item.draftNodeId===c.sourceNodeId)?.permanentNodeId : c.sourceNodeId
  if (!proof || !sourceId || proof.graphRevision !== c.expectedGraphRevision + 1 || result.graphRevision !== proof.graphRevision ||
      document.book.deletedAt || document.book.bookId !== c.bookId || document.book.revision !== c.expectedBookRevision ||
      c.shots.length !== 3 || proof.changedNodeIds.length !== (c.attachSource ? 4 : 3) || proof.changedEdgeIds.length !== 3 + c.shots.reduce((n,s)=>n+(s.referenceNodeIds?.length ?? 0),0) ||
      !workflow.nodes.some(n => n.id === sourceId && n.type === 'storyboard_source' && n.data.bookId === c.bookId)) return false
  return c.shots.every(({rowId,referenceNodeIds=[]})=>{
    const edge = workflow.edges.find(e => proof.changedEdgeIds.includes(e.id) && e.sourceNodeId === sourceId &&
      e.binding?.mode === 'storyboard_row' && e.binding.bookId === c.bookId && e.binding.rowId === rowId)
    if (!edge || !proof.changedNodeIds.includes(edge.targetNodeId) ||
        !document.rows.some(r=>r.rowId===rowId && !r.deletedAt && r.bookId===c.bookId)) return false
    const node = workflow.nodes.find(n => n.id === edge.targetNodeId)
    const prompt = document.cells.some(cell => cell.rowId===rowId && cell.bookId===c.bookId && cell.value.kind==='text' && cell.value.text.trim() &&
      document.columns.some(column => column.bookId===c.bookId && column.columnId===cell.columnId && !column.deletedAt && column.binding.kind==='prompt'))
    return (prompt || !!referenceNodeIds.length) && node?.type==='video_generation' && node.data.modelConfigId===c.modelConfigId &&
      node.data.generationMode==='reference' && node.data.storyboardInput?.source?.rowId===rowId && node.data.storyboardInput.source.bookId===c.bookId &&
      referenceNodeIds.every(id=>workflow.edges.some(e=>proof.changedEdgeIds.includes(e.id) && e.sourceNodeId===id && e.targetNodeId===node.id))
  })
}
