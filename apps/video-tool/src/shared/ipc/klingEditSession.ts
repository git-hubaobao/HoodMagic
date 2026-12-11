import type { VideoPrimarySourceIdentity } from '@hoodmagic/video-core'
export const KLING_EDIT_SESSION_CHANNEL = 'kling:edit-session'
export type KlingEditSessionSource =
  | Readonly<{kind:'chat';conversationId:string;modelConfigId:string;video:VideoPrimarySourceIdentity}>
  | Readonly<{kind:'canvas';workflowId:string;nodeId:string;expectedNodeRevision:number}>
export type KlingEditPoint = Readonly<{x:number;y:number}>
export type KlingEditSessionRequest = Readonly<{source:KlingEditSessionSource}> & (
  | Readonly<{operation:'inspect'|'initialize'}>
  | Readonly<{operation:'add'|'delete';receiptId:string;actionId:string;expectedRevision:number;frameIndex:number;points:readonly KlingEditPoint[]}>
  | Readonly<{operation:'clear'|'preview';receiptId:string;actionId:string;expectedRevision:number}>
)
export type KlingEditSessionDto = Readonly<{
  receiptId:string;state:'ready'|'initialization_unknown'|'operation_unknown'|'expired';expiresAt:string;selectionRevision:number;
  fps?:number;totalFrames?:number;sourcePreview?:string;selectionPreview?:string;previewRevision?:number;
  selections:readonly Readonly<{frameIndex:number;points:readonly KlingEditPoint[]}>[]
}>
export type KlingEditSessionResult = Readonly<{kind:'inspection';receipt?:KlingEditSessionDto}> | KlingEditSessionDto
export type KlingEditSessionApi = {klingEditSession(request:KlingEditSessionRequest):Promise<KlingEditSessionResult>}
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9._:-]{1,256}$/u.test(v)
const keys=(v:Record<string,unknown>,expected:readonly string[])=>Object.keys(v).length===expected.length&&Object.keys(v).every(k=>expected.includes(k))
export const parseKlingEditSessionSource=(v:unknown):KlingEditSessionSource=>{
  if(!object(v))throw new TypeError('Invalid edit source.')
  if(v.kind==='canvas'&&keys(v,['kind','workflowId','nodeId','expectedNodeRevision'])&&id(v.workflowId)&&id(v.nodeId)&&Number.isSafeInteger(v.expectedNodeRevision)&&Number(v.expectedNodeRevision)>=0)return structuredClone(v) as KlingEditSessionSource
  if(v.kind==='chat'&&keys(v,['kind','conversationId','modelConfigId','video'])&&id(v.conversationId)&&id(v.modelConfigId)&&object(v.video)){
    const source=v.video
    if((source.kind==='asset'&&keys(source,['kind','assetId'])&&id(source.assetId))||
       (source.kind==='video_task'&&keys(source,['kind','taskId'])&&id(source.taskId))||
       (source.kind==='generation_artifact'&&keys(source,['kind','runId','artifactId'])&&id(source.runId)&&id(source.artifactId)))return structuredClone(v) as KlingEditSessionSource
  }
  throw new TypeError('Invalid edit source.')
}
export const parseKlingEditSessionRequest=(v:unknown):KlingEditSessionRequest=>{
  if(!object(v))throw new TypeError('Invalid edit action.')
  const source=parseKlingEditSessionSource(v.source)
  if(['inspect','initialize'].includes(String(v.operation))&&keys(v,['operation','source']))return{operation:v.operation as 'inspect'|'initialize',source}
  const common=['operation','source','receiptId','actionId','expectedRevision']
  if(!id(v.receiptId)||!id(v.actionId)||!Number.isSafeInteger(v.expectedRevision)||Number(v.expectedRevision)<0)throw new TypeError('Invalid edit action.')
  if(['clear','preview'].includes(String(v.operation))&&keys(v,common))return structuredClone(v) as KlingEditSessionRequest
  if(['add','delete'].includes(String(v.operation))&&keys(v,[...common,'frameIndex','points'])&&Number.isSafeInteger(v.frameIndex)&&Number(v.frameIndex)>=0&&Array.isArray(v.points)&&v.points.length>=1&&v.points.length<=10&&v.points.every(p=>object(p)&&keys(p,['x','y'])&&typeof p.x==='number'&&Number.isFinite(p.x)&&p.x>=0&&p.x<=1&&typeof p.y==='number'&&Number.isFinite(p.y)&&p.y>=0&&p.y<=1))return structuredClone(v) as KlingEditSessionRequest
  throw new TypeError('Invalid edit action.')
}
