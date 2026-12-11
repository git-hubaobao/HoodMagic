import type {VideoContentRole,VideoGenerationMode,VideoRatio} from '@hoodmagic/video-core'
export const MINIMAX_CONTEXT_CHANNEL='minimax-h3:context'
export type H3ContextChatSource=Readonly<{kind:'chat';conversationId:string;modelConfigId:string;prompt:string;mode:VideoGenerationMode;duration:number;ratio:VideoRatio;references:readonly Readonly<{assetId:string;role:VideoContentRole}>[]}>
export type H3ContextSource=H3ContextChatSource|Readonly<{kind:'canvas';workflowId:string;nodeId:string;expectedNodeRevision:number}>
export type H3ContextRequest=Readonly<{operation:'inspect'|'interpret';source:H3ContextSource}>|Readonly<{operation:'refresh';receiptId:string}>
export type H3ContextReceiptDto=Readonly<{receiptId:string;state:'submission_unknown'|'queued'|'running'|'succeeded'|'failed'|'cancelled';prompt?:string;usage?:Readonly<{totalTokens?:number;promptTokens?:number;completionTokens?:number}>}>
export type H3ContextInspectionDto=Readonly<{kind:'inspection';receipts:readonly H3ContextReceiptDto[]}>
export type H3ContextApi={miniMaxContext(request:H3ContextRequest):Promise<H3ContextInspectionDto|H3ContextReceiptDto>}
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9._:-]{1,256}$/u.test(v)
const keys=(v:Record<string,unknown>,allowed:readonly string[])=>Object.keys(v).length===allowed.length&&Object.keys(v).every(k=>allowed.includes(k))
export const parseH3ContextSource=(value:unknown):H3ContextSource=>{
 if(!object(value))throw new TypeError('Invalid Context source.')
 if(value.kind==='canvas'&&keys(value,['kind','workflowId','nodeId','expectedNodeRevision'])&&id(value.workflowId)&&id(value.nodeId)&&Number.isSafeInteger(value.expectedNodeRevision)&&Number(value.expectedNodeRevision)>=0)return structuredClone(value) as H3ContextSource
 if(value.kind==='chat'&&keys(value,['kind','conversationId','modelConfigId','prompt','mode','duration','ratio','references'])&&id(value.conversationId)&&id(value.modelConfigId)&&typeof value.prompt==='string'&&value.prompt.trim()&&value.prompt.length<=10000&&['text_only','first_frame','last_frame','first_last_frame','reference'].includes(String(value.mode))&&Number.isInteger(value.duration)&&Number(value.duration)>=4&&Number(value.duration)<=15&&['adaptive','21:9','16:9','4:3','1:1','3:4','9:16'].includes(String(value.ratio))&&Array.isArray(value.references)&&value.references.length<=15&&value.references.every(r=>object(r)&&keys(r,['assetId','role'])&&id(r.assetId)&&['first_frame','last_frame','reference_image','reference_video','reference_audio'].includes(String(r.role))))return structuredClone(value) as H3ContextSource
 throw new TypeError('Invalid Context source.')
}
export const parseH3ContextRequest=(value:unknown):H3ContextRequest=>{
 if(!object(value))throw new TypeError('Invalid Context action.')
 if(value.operation==='refresh'&&keys(value,['operation','receiptId'])&&id(value.receiptId))return{operation:'refresh',receiptId:value.receiptId}
 if((value.operation==='inspect'||value.operation==='interpret')&&keys(value,['operation','source']))return{operation:value.operation,source:parseH3ContextSource(value.source)}
 throw new TypeError('Invalid Context action.')
}
