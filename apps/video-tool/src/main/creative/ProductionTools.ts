import type { createCanvasPluginAgent } from '../canvasPlugins/CanvasPluginAgent'
import { canvasStoryboardTool } from './CanvasShotDelegation'
import { z } from 'zod'
import type { CreativeObjectRef, CreativeToolReceipt, CreativeToolScope } from '../../shared/creative/tools'
import type { NativeToolbox } from '../plugins/NativeToolbox'
import type { PhotoEditorService } from '../photo-editor/PhotoEditorService'
import { canvasProductionTool, type CanvasProductionService, type CanvasProductionJob } from '../workflows/CanvasProductionPlan'
import type { createEditingAgent } from './tools/NativeEditingAgent'
import { nativeReceiptSchema, versionNativeDescriptor } from './tools/NativeToolProjection'
import { creativeFingerprint } from './CreativeStore'
import { KnownToolRejectionError } from './CreativeToolRejection'
import type { CreativeProjectService } from './CreativeProjectService'
import type { RuntimeToolDefinition } from './runtime/contracts'

export type ProductionPorts = { independentTools?:boolean; pluginAgent?:ReturnType<typeof createCanvasPluginAgent>; prepareProductionMedia?(job:CanvasProductionJob):Promise<CanvasProductionJob>;  toolbox?:NativeToolbox; editingAgent?:ReturnType<typeof createEditingAgent>; publishPhoto?:PhotoEditorService['publishForAgent'] }
const id=z.string().min(1).max(256)
const revision=z.int().nonnegative()
const plugin=z.strictObject({pluginId:z.enum(['storyboard','director','editing','photocraft','animation']),title:z.string().min(1).max(100),boardId:id,expectedGraphRevision:revision})
const photo=z.strictObject({photoId:id,expectedRevision:revision})
const review=z.strictObject({editProjectId:id,expectedRevision:revision,previewId:z.string().regex(/^[a-f0-9]{64}$/)})
const def=(name:string,description:string,schema:z.ZodType):RuntimeToolDefinition=>({name,description,access:'write',parameters:z.toJSONSchema(schema,{target:'draft-7'})})
const creation=def('canvas_plugin_create','Create and attach an editable native tool node on a saved board. Re-read the graph before planning.',plugin)
const publication=def('photocraft_publish','Publish the current saved PhotoEditor image to the local library. Return the verified managed original.',photo)
const approval=def('editing_review','Review the exact published preview and request human approval for this timeline version.',review)
const cache=new WeakMap<ProductionPorts,ReturnType<typeof build>>()
function build(d:ProductionPorts){
  return [...(d.pluginAgent?.definitions??[]),...(d.toolbox?[canvasProductionTool,creation,canvasStoryboardTool]:[]),...(d.publishPhoto?[publication]:[]),...(d.editingAgent?[...d.editingAgent.definitions,approval]:[])].map(t=>versionNativeDescriptor({name:t.name,description:t.description,inputSchema:t.parameters,outputSchema:nativeReceiptSchema,access:t.access??'write',mayCharge:false,mayUpload:false,cancellable:false,idempotency:t.access==='read'?'read':'operation_receipt',capability:t.name},'ProductionTools.'+t.name))
}
export function productionDescriptors(d:ProductionPorts){
  if (!cache.has(d)) cache.set(d,build(d))
  return cache.get(d)!
}
function reject(message:string):never{throw new KnownToolRejectionError('production_tool_invalid',message)}
export async function approvedPreview(projects:CreativeProjectService,scope:CreativeToolScope,args:Record<string,unknown>,job?:CanvasProductionJob) {
  const parsed=review.safeParse(args)
  if (!parsed.success) return false
  const proof=job?.inputs.find(i=>i.port==='approval'&&i.previewId===args.previewId)
  if(!proof?.workId || job?.workId!==scope.workItemId || job?.action!=='deliver') return false
  const record=await projects.get('operation',proof.operationId)
  const r=record?.value.receipt as CreativeToolReceipt|undefined
  const result=r?.result as Record<string,unknown>|undefined
  return record?.projectId===scope.projectId && record.value.phase==='completed' && r?.tool==='editing_review' && r.phase==='completed' && r.workItemId===proof.workId && r.sessionId===scope.sessionId && result?.approved===true && result.editProjectId===args.editProjectId && result.revision===args.expectedRevision && result.previewId===args.previewId
}
export async function productionTargets(tool:string,args:Record<string,unknown>):Promise<CreativeObjectRef[]> {
  if(tool==='canvas_plugin_create')return [{kind:'task',id:plugin.parse(args).boardId}]
  if(tool==='canvas_production_plan'||tool.startsWith('plugin_agent_'))return [{kind:'workflow',id:id.parse(args.workflowId)}]
  if(tool==='photocraft_publish')return [{kind:'photocraft',id:photo.parse(args).photoId}]
  if(tool==='editing_create')return []
  return [{kind:'edit_project',id:id.parse(args.editProjectId)}]
}
export async function executeProductionTool(d:ProductionPorts, service:CanvasProductionService|undefined, tool:string,args:Record<string,unknown>,scope:CreativeToolScope,signal:AbortSignal,authorize:()=>Promise<void>,manualApproved:boolean,job?:CanvasProductionJob):Promise<Pick<CreativeToolReceipt,'result'|'artifacts'|'phase'>> {
  signal.throwIfAborted()
  if(tool.startsWith('plugin_agent_')){
    if(!d.pluginAgent||!job||job.role!=='plugin'||job.target.kind!=='canvas_node')return reject('Only an assigned plugin node can use this tool.')
    return {phase:'completed',...await d.pluginAgent.execute(tool,args,scope,job,manualApproved,authorize)}
  }
  if(tool==='canvas_production_plan'&&scope.workItemId&&service){
    const plan=await service.execute({...scope,workItemId:scope.workItemId},args)
    return {phase:'accepted',artifacts:[],result:{executionId:plan.operationId,state:plan.state,targets:plan.targets}}
  }
  if(tool==='canvas_plugin_create'&&d.toolbox){
    const p=plugin.parse(args)
    const doc=await d.toolbox.execute({type:'canvasPlugin',action:'create',...p,operationId:creativeFingerprint(scope)},scope.projectId)
    if(!('id' in doc)||!('nodeId' in doc)||!doc.nodeId||doc.boardId!==p.boardId)throw new Error('canvas_plugin_binding_missing')
    const kind=p.pluginId==='director'?'director_scene':p.pluginId==='editing'?'edit_project':p.pluginId
    return {phase:'completed',result:{id:doc.id,nodeId:doc.nodeId,boardId:doc.boardId,revision:doc.revision,pluginId:p.pluginId},artifacts:[{kind,id:doc.id,revision:doc.revision}]}
  }
  if(tool==='photocraft_publish'&&d.publishPhoto){
    const a=photo.parse(args)
    const result=await d.publishPhoto({id:a.photoId,expectedRevision:a.expectedRevision,operationId:creativeFingerprint(scope)},authorize,scope.projectId)
    return {phase:'completed',result,artifacts:[{kind:'photocraft',id:result.id,revision:result.revision},{kind:'library_entry',id:result.entryId,parentId:result.placementId,revision:result.entryRevision}]}
  }
  if(!d.editingAgent||!tool.startsWith('editing_'))return reject('Editing is unavailable in this project.')
  if(tool==='editing_review'){
    const a=review.parse(args)
    const {result}=await d.editingAgent.execute('editing_status',{editProjectId:a.editProjectId,previewId:a.previewId},scope,signal)
    const p=result as {state:string;phase:string;revision:number;previewId:string;report?:{decoded:boolean}}
    if(!manualApproved||p.state!=='published'||p.phase!=='preview'||p.revision!==a.expectedRevision||p.previewId!==a.previewId||!p.report?.decoded)return reject('Refresh the preview and approve this exact version.')
    return {phase:'completed',result:{editProjectId:a.editProjectId,revision:p.revision,previewId:a.previewId,approved:true},artifacts:[{kind:'edit_project',id:a.editProjectId,revision:p.revision}]}
  }
  return {phase:'completed',...await d.editingAgent.execute(tool,args,scope,signal,{manualApproved})}
}
