import type {GenerationOwner} from '@hoodmagic/generation-core'
export const MINIMAX_REGENERATION_CHANNEL='minimax-h3:regeneration'
export type H3RegenerationSelection=
 |Readonly<{kind:'video_task';taskId:string;conversationId:string}>
 |Readonly<{kind:'generation_artifact';runId:string;artifactId:string;owner:Extract<GenerationOwner,{kind:'canvas'}>}>
export type H3RegenerationMethod='source_task'|'base_video'
export type H3RegenerationRequest=
 |Readonly<{operation:'inspect';source:H3RegenerationSelection}>
 |Readonly<{operation:'start';source:H3RegenerationSelection;method:H3RegenerationMethod;watermark:boolean}>
 |Readonly<{operation:'refresh';receiptId:string}>
export type H3RegenerationReceiptDto=Readonly<{
 receiptId:string;method:H3RegenerationMethod;state:'submission_unknown'|'queued'|'running'|'succeeded'|'failed';
 result?:Readonly<{kind:'video_task';taskId:string;conversationId:string}>|Readonly<{kind:'generation_run';runId:string;workflowId:string;nodeId:string}>
}>
export type H3RegenerationInspectionDto=Readonly<{kind:'inspection';sourceTaskEligible:boolean;baseVideoEligible:boolean;receipts:readonly H3RegenerationReceiptDto[]}>
export type H3RegenerationApi={miniMaxRegeneration(request:H3RegenerationRequest):Promise<H3RegenerationInspectionDto|H3RegenerationReceiptDto>}
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9._:-]{1,256}$/u.test(v)
const keys=(v:Record<string,unknown>,allowed:readonly string[])=>Object.keys(v).length===allowed.length&&Object.keys(v).every(k=>allowed.includes(k))
export const parseH3RegenerationSelection=(v:unknown):H3RegenerationSelection=>{
 if(!object(v))throw new TypeError('Invalid owned source.')
 if(v.kind==='video_task'&&keys(v,['kind','taskId','conversationId'])&&id(v.taskId)&&id(v.conversationId))return structuredClone(v) as H3RegenerationSelection
 if(v.kind==='generation_artifact'&&keys(v,['kind','runId','artifactId','owner'])&&id(v.runId)&&id(v.artifactId)&&object(v.owner)&&keys(v.owner,['kind','workspaceItemId','workflowId','nodeId'])&&v.owner.kind==='canvas'&&id(v.owner.workspaceItemId)&&id(v.owner.workflowId)&&id(v.owner.nodeId))return structuredClone(v) as H3RegenerationSelection
 throw new TypeError('Invalid owned source.')
}
export const parseH3RegenerationRequest=(v:unknown):H3RegenerationRequest=>{
 if(!object(v))throw new TypeError('Invalid regeneration action.')
 if(v.operation==='refresh'&&keys(v,['operation','receiptId'])&&id(v.receiptId))return{operation:'refresh',receiptId:v.receiptId}
 if(v.operation==='inspect'&&keys(v,['operation','source']))return{operation:'inspect',source:parseH3RegenerationSelection(v.source)}
 if(v.operation==='start'&&keys(v,['operation','source','method','watermark'])&&['source_task','base_video'].includes(String(v.method))&&typeof v.watermark==='boolean')return{operation:'start',source:parseH3RegenerationSelection(v.source),method:v.method as H3RegenerationMethod,watermark:v.watermark}
 throw new TypeError('Invalid regeneration action.')
}
