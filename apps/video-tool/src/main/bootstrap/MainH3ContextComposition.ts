import {ipcMain} from 'electron'
import {createHash,randomUUID} from 'node:crypto'
import {canonicalJson,createAcceptedGenerationRun,type JsonValue} from '@hoodmagic/generation-core'
import type {VideoContentItem} from '@hoodmagic/video-core'
import type {OfficialVideoGenerationRequest,OfficialVideoMedia} from '@hoodmagic/provider-adapters'
import type {MainCoreRuntime} from './MainCoreRuntime'
import type {MainWorkflowRuntime} from './MainWorkflowRuntime'
import type {WorkflowRuntimeSenderTrustPolicy} from '../workflows/WorkflowRuntimeSenderTrust'
import {createOfficialVideoHttpClient} from './OfficialVideoTaskService'
import {MiniMaxH3ContextService,type H3ContextCapture} from '../features/generation/video/MiniMaxH3ContextService'
import {resolveVideoV5GatewayBinding} from '../features/generation/video/VideoV5RuntimeBinding'
import type {CanonicalVideoGenerationReference} from '../features/generation/video/VideoGenerationReferences'
import {MINIMAX_CONTEXT_CHANNEL,parseH3ContextRequest,type H3ContextSource} from '../../shared/ipc/miniMaxContext'
const digest=(value:unknown)=>createHash('sha256').update(canonicalJson(value as JsonValue)).digest('hex')
export const createMainH3ContextComposition=(core:MainCoreRuntime,workflows:MainWorkflowRuntime)=>{
 const binding=async(id:string,surface:'chat'|'canvas'='canvas')=>{
  const runtime=await core.getMediaConfigurationV5Service().resolveRuntimeBinding(id,'video')
  core.getProviderGenerationAdapterRegistry().assertRuntimeBinding(runtime,surface)
  if(runtime.providerDefinitionId!=='minimax'||runtime.adapterId!=='minimax.h3'||runtime.upstreamModel!=='MiniMax-H3')throw Error('Only official H3 supports Context interpretation.')
  return resolveVideoV5GatewayBinding(runtime)
 }
 const capture=async(source:H3ContextSource):Promise<H3ContextCapture>=>{
  const preparation=core.getVideoAuxiliaryPreparation()
  if(source.kind==='canvas'){
   const command=await workflows.getGenerationRuntimeHost().captureMainAuthoredVideoCommand({...source,commandId:'h3-context:'+randomUUID()})
   const modelConfigId=command.configurationSnapshot.modelConfigId
   if(typeof modelConfigId!=='string')throw Error('Missing original model.')
   const resolved=await binding(modelConfigId)
   if(command.configurationSnapshot.modelId!=='MiniMax-H3')throw Error('The captured model changed.')
   const fingerprint=digest({owner:command.owner??null,workflowId:command.workflowId,nodeId:command.nodeId,input:command.inputSnapshot,configuration:command.configurationSnapshot})
   const run=createAcceptedGenerationRun(command,0,{clock:{now:()=>new Date().toISOString()},ids:{nextId:()=>randomUUID()}})
   return{binding:resolved,fingerprint,prepare:async()=>(await preparation.prepareRun(run)).request}
  }
  const data=await core.readVideoToolData()
  if(!data.workspaceItems.some(item=>item.kind==='chat'&&item.id===source.conversationId))throw Error('Original conversation is unavailable.')
  const resolved=await binding(source.modelConfigId,'chat')
  const references:CanonicalVideoGenerationReference[]=source.references.map((ref,order)=>{
   const asset=data.assetCache.items.find(a=>a.id===ref.assetId)
   if(!asset||asset.status!=='Active'||!asset.contentHash||!/^[a-f0-9]{64}$/u.test(asset.contentHash))throw Error('Verified reference bytes are required.')
   const mediaKind=asset.assetType==='Image'?'image':asset.assetType==='Video'?'video':asset.assetType==='Audio'?'audio':undefined
   if(!mediaKind||(mediaKind==='image'?!['first_frame','last_frame','reference_image'].includes(ref.role):ref.role!==(mediaKind==='video'?'reference_video':'reference_audio')))throw Error('Reference role does not match actual media.')
   return{kind:'asset',origin:'uploaded_asset',assetId:asset.id,contentIdentity:'sha256:'+asset.contentHash,contentHash:asset.contentHash,mediaKind,role:ref.role,order}
  })
  const snapshot=structuredClone(source),fingerprint=digest({source:snapshot,references})
  return{binding:resolved,fingerprint,prepare:async()=>{
   const content:VideoContentItem[]=[{type:'text',text:snapshot.prompt}],providerMedia:OfficialVideoMedia[]=[]
   for(const ref of references){
    const item=await preparation.resolveReference({workflowId:snapshot.conversationId,providerId:resolved.providerProfileId!,modelConfigId:snapshot.modelConfigId,reference:ref})
    if(!item||item.availability!=='available'||!item.url||!item.mediaFacts||item.contentIdentity!==ref.contentIdentity)throw Error('The captured reference changed.')
    if(ref.mediaKind==='image'){
     if(ref.role!=='first_frame'&&ref.role!=='last_frame'&&ref.role!=='reference_image')throw Error('Invalid image role.')
     content.push({type:'image_url',image_url:{url:item.url},role:ref.role})
    }else if(ref.mediaKind==='video')content.push({type:'video_url',video_url:{url:item.url},role:'reference_video'})
    else content.push({type:'audio_url',audio_url:{url:item.url},role:'reference_audio'})
    providerMedia.push({kind:ref.mediaKind,url:item.url,contentIdentity:item.contentIdentity,...item.mediaFacts})
   }
   const request:OfficialVideoGenerationRequest={provider:'minimax',model:'MiniMax-H3',modelConfigId:snapshot.modelConfigId,mode:snapshot.mode,prompt:snapshot.prompt,content,providerMedia,duration:snapshot.duration,ratio:['first_frame','last_frame','first_last_frame'].includes(snapshot.mode)?'adaptive':snapshot.ratio,resolution:'768p',generateAudio:false}
   return request
  }}
 }
 return new MiniMaxH3ContextService({dataDirectory:core.getVideoToolDataDir(),httpClient:createOfficialVideoHttpClient(core.getProviderHttpFetch()),capture,resolveBinding:(id,source)=>binding(id,source.kind)})
}
export const registerMainH3Context=(core:MainCoreRuntime,isTrustedRenderer:WorkflowRuntimeSenderTrustPolicy,workflows:MainWorkflowRuntime)=>{
 const service=createMainH3ContextComposition(core,workflows)
 ipcMain.handle(MINIMAX_CONTEXT_CHANNEL,async(event,value:unknown)=>{
  if(!isTrustedRenderer(event as never))throw Error('Untrusted renderer.')
  try{return await service.operate(parseH3ContextRequest(value))}
  catch{throw Error('上下文理解未完成，请检查原素材和原账号。结果不明时不要重复提交。 / Context interpretation is unavailable. Check the original media and account; never resubmit an unknown outcome.')}
 })
 return{dispose:()=>ipcMain.removeHandler(MINIMAX_CONTEXT_CHANNEL)}
}
