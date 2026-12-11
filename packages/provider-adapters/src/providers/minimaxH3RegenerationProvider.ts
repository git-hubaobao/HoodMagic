import {DEFAULT_PROVIDER_RETRY_POLICY,type ProviderHttpClient,type VideoProviderConfig,type VideoTask} from '@hoodmagic/video-core'
import {asRecord,authHeaders,stringValue,toProviderContent,VideoProviderError} from '../common'
import {mapMiniMaxH3TaskResponse,validateMiniMaxH3Content,getMiniMaxH3QueryUrl,minimaxH3RouteUrl,requestMiniMaxH3Json} from './minimaxH3VideoProvider'
import {assertMiniMaxH3ContextMedia} from './minimaxH3ContextProvider'
import type {OfficialVideoGenerationRequest,OfficialVideoMedia} from './officialVideoMedia'
import type {VideoProviderCallOptions} from './types'
/** Produced only from an owned successful immutable run/task, never an IPC payload. */
export type MiniMaxH3RegenerationSource=Readonly<{localSourceId:string;providerTaskId:string;providerConnectionId:string;model:'MiniMax-H3';resolution:'768p';createdAt:string;contentIdentity:string}>
export type MiniMaxH3RegenerationInput=Readonly<{
 source:MiniMaxH3RegenerationSource;method:'source_task';watermark?:boolean
}>|Readonly<{
 source:MiniMaxH3RegenerationSource;method:'base_video';originalRequest:OfficialVideoGenerationRequest;baseVideo:OfficialVideoMedia;watermark?:boolean
}>
const fail=(code='minimax_regeneration_source_invalid'):never=>{throw new VideoProviderError(code,'Regeneration requires an owned H3 768P output and its frozen original generation inputs.')}
const validId=(id:string)=>/^[a-zA-Z0-9._:-]{1,256}$/u.test(id)
export const assertMiniMaxH3RegenerationBaseMedia=(base:Pick<OfficialVideoMedia,'sizeBytes'|'mimeType'|'width'|'height'|'framesPerSecond'|'frameCount'|'hasAudio'|'codec'>):void=>{
 if(!Number.isSafeInteger(base.sizeBytes)||base.sizeBytes<=0||!['avc1','avc3','hvc1','hev1'].includes(base.codec??'')||
 !['video/mp4','video/quicktime'].includes(base.mimeType)||base.hasAudio!==true||
 !Number.isSafeInteger(base.width)||!Number.isSafeInteger(base.height)||base.width!%32!==0||base.height!%32!==0||base.width!*base.height!<768*768||base.width!*base.height!>768*1344||
 base.framesPerSecond!==24||!Number.isSafeInteger(base.frameCount)||base.frameCount!<107||base.frameCount!>362||(base.frameCount!-107)%17!==0)return fail()
}
export const buildMiniMaxH3RegenerationBody=(input:MiniMaxH3RegenerationInput,config:Pick<VideoProviderConfig,'routingScope'>,now=Date.now()):Record<string,unknown>=>{
 const source=input.source
 if(!validId(source.localSourceId)||!validId(source.providerTaskId)||!source.providerConnectionId||source.providerConnectionId!==config.routingScope||source.model!=='MiniMax-H3'||source.resolution!=='768p'||!/^sha256:[a-f0-9]{64}$/u.test(source.contentIdentity))return fail()
 const created=Date.parse(source.createdAt)
 if(!Number.isFinite(created)||created>now)return fail()
 const common={model:'MiniMax-H3',resolution:'2K',...(input.watermark===undefined?{}:{aigc_watermark:input.watermark})}
 if(input.watermark!==undefined&&typeof input.watermark!=='boolean')return fail()
 if(input.method==='source_task'){
  if(now-created>=7*24*60*60*1000)return fail('minimax_regeneration_source_expired')
  return{...common,source_task_id:source.providerTaskId}
 }
 if(input.method!=='base_video')return fail()
 const original=input.originalRequest,base=input.baseVideo
 if(original.provider!=='minimax'||original.model!=='MiniMax-H3'||original.resolution!=='768p'||!['text_only','first_frame','last_frame','first_last_frame','reference'].includes(original.mode)||base.kind!=='video'||base.contentIdentity!==source.contentIdentity)return fail()
 assertMiniMaxH3RegenerationBaseMedia(base)
 const text=original.content.filter(item=>item.type==='text')
 if(text.length!==1||!text[0]!.text.trim()||text[0]!.text.length>40000)return fail()
 const contentKind=validateMiniMaxH3Content(original.content,'MiniMax-H3',40000)
 const frames=original.content.filter(item=>item.type==='image_url'&&item.role!=='reference_image')
 if((contentKind==='text'&&original.mode!=='text_only')||(contentKind==='reference'&&original.mode!=='reference')||
  (contentKind==='frame'&&(frames.length!==(original.mode==='first_last_frame'?2:1)||
   (original.mode==='first_frame'&&!frames.some(item=>item.type==='image_url'&&(item.role===undefined||item.role==='first_frame')))||
   (original.mode==='last_frame'&&!frames.some(item=>item.type==='image_url'&&item.role==='last_frame'))||!['first_frame','last_frame','first_last_frame'].includes(original.mode))))return fail()
 assertMiniMaxH3ContextMedia(original)
 const result={...common,content:[...toProviderContent(original.content),{type:'video_url',video_url:{url:base.url},role:'base_video'}]}
 if(new TextEncoder().encode(JSON.stringify(result)).byteLength>64*1024*1024)return fail()
 return result
}
export const assertMiniMaxH3RegenerationSourceTask=(value:unknown,source:MiniMaxH3RegenerationSource,now=Date.now()):void=>{
 const task=asRecord(asRecord(value).task),created=typeof task.created_at==='number'?task.created_at*1000:NaN
 if(task.id!==source.providerTaskId||task.model!=='MiniMax-H3'||task.status!=='succeeded'||task.task_type!=='generation'||task.modality!=='video'||task.resolution!=='768P'||!Number.isFinite(created)||created>now||now-created>=7*24*60*60*1000)return fail()
}
export const createMiniMaxH3RegenerationProvider=(httpClient:ProviderHttpClient)=>{
 let sequence=0
 const controls=(options?:VideoProviderCallOptions)=>({timeoutMs:options?.timeoutMs??30000,maxResponseBytes:options?.maxResponseBytes??1048576,correlationId:options?.correlationId??'minimax-regeneration-'+(++sequence),...(options?.signal?{signal:options.signal}:{})})
 return{
  async createTask(input:MiniMaxH3RegenerationInput,config:VideoProviderConfig,options?:VideoProviderCallOptions):Promise<VideoTask>{
   const body=buildMiniMaxH3RegenerationBody(input,config)
   if(input.method==='source_task'){
    const source=await requestMiniMaxH3Json(httpClient,{method:'GET',url:new URL(getMiniMaxH3QueryUrl(config.baseUrl,input.source.providerTaskId)),headers:authHeaders(config.apiKey),expectedContent:'json',...controls(options)},'minimax_regeneration_source_query_failed',DEFAULT_PROVIDER_RETRY_POLICY,true)
    assertMiniMaxH3RegenerationSourceTask(source,input.source)
   }
   const value=await requestMiniMaxH3Json(httpClient,{method:'POST',url:minimaxH3RouteUrl(config.baseUrl,'/v2/video_regeneration'),headers:authHeaders(config.apiKey),body:JSON.stringify(body),expectedContent:'json',...controls(options)},'minimax_regeneration_create_failed',DEFAULT_PROVIDER_RETRY_POLICY,false)
   const taskId=stringValue(asRecord(value).task_id)
   if(!taskId||!validId(taskId))return fail('minimax_regeneration_response_invalid')
   const now=new Date().toISOString()
   return{id:taskId,providerTaskId:taskId,provider:'minimax',model:'MiniMax-H3',mode:'edit',status:'queued',rawStatus:'queued',createdAt:now,updatedAt:now}
  },
  async getTask(providerTaskId:string,config:VideoProviderConfig,previousTask?:VideoTask,options?:VideoProviderCallOptions):Promise<VideoTask>{
   if(!validId(providerTaskId))return fail('minimax_regeneration_response_invalid')
   const value=await requestMiniMaxH3Json(httpClient,{method:'GET',url:new URL(getMiniMaxH3QueryUrl(config.baseUrl,providerTaskId)),headers:authHeaders(config.apiKey),expectedContent:'json',...controls(options)},'minimax_regeneration_query_failed',DEFAULT_PROVIDER_RETRY_POLICY,true)
   const task=asRecord(asRecord(value).task)
   if(task.id!==providerTaskId||task.model!=='MiniMax-H3'||task.task_type!=='regeneration'||task.modality!=='video'||(task.resolution!==undefined&&task.resolution!=='2K'))return fail('minimax_regeneration_response_invalid')
   const now=new Date().toISOString()
   return mapMiniMaxH3TaskResponse(value,{...(previousTask??{}),provider:'minimax',model:'MiniMax-H3',createdAt:previousTask?.createdAt??now,updatedAt:now})
  },
 }
}
