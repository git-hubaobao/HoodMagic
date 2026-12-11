import {DEFAULT_PROVIDER_RETRY_POLICY,type ProviderHttpClient,type VideoGenerationRequest,type VideoProviderConfig} from '@hoodmagic/video-core'
import {asRecord,authHeaders,stringValue,VideoProviderError} from '../common'
import {buildMiniMaxH3RequestBody,getMiniMaxH3QueryUrl,minimaxH3RouteUrl,requestMiniMaxH3Json} from './minimaxH3VideoProvider'
import type {OfficialVideoGenerationRequest} from './officialVideoMedia'
import type {VideoProviderCallOptions} from './types'
export type MiniMaxH3ContextTask = Readonly<{
 taskId:string;status:'queued'|'running'|'succeeded'|'failed'|'cancelled';prompt?:string;
 usage?:Readonly<{totalTokens?:number;promptTokens?:number;completionTokens?:number}>;errorCode?:string
}>
const invalid=(code='minimax_context_request_invalid'):never=>{throw new VideoProviderError(code,'H3 Context requires an exact supported request and verified source media.')}
/** Main-owned media only. Context interpretation is explicit and may bill; no implicit retries. */
export const assertMiniMaxH3ContextMedia = (request:VideoGenerationRequest):void=>{
 const media=request.content.filter(item=>item.type!=='text'),facts=(request as OfficialVideoGenerationRequest).providerMedia??[]
 if(media.length!==facts.length)return invalid()
 let videoSeconds=0,audioSeconds=0
 for(const item of media){
  const kind=item.type==='image_url'?'image':item.type==='video_url'?'video':'audio'
  const url=item.type==='image_url'?item.image_url.url:item.type==='video_url'?item.video_url.url:item.audio_url.url
  const matches=facts.filter(fact=>fact.url===url&&fact.kind===kind)
  if(matches.length!==1)return invalid()
  const fact=matches[0]!
  if(!/^sha256:[a-f0-9]{64}$/u.test(fact.contentIdentity)||!Number.isSafeInteger(fact.sizeBytes)||fact.sizeBytes<=0||fact.sizeBytes>(kind==='image'?30:kind==='video'?50:15)*1024*1024)return invalid()
  if(kind!=='audio'){
   const w=fact.width??0,h=fact.height??0
   if(![w,h].every(n=>Number.isFinite(n)&&n>=256&&n<=5760)||w/h<0.4||w/h>2.5)return invalid()
  }
  if(kind==='image'&&!['image/jpeg','image/png','image/webp','image/heic','image/heif'].includes(fact.mimeType))return invalid()
  if(kind==='video'&&(!['video/mp4','video/quicktime'].includes(fact.mimeType)||!['avc1','avc3','hvc1','hev1'].includes(fact.codec??'')||!Number.isFinite(fact.framesPerSecond)||fact.framesPerSecond!<23.976||fact.framesPerSecond!>60))return invalid()
  if(kind==='audio'&&!['audio/wav','audio/mpeg'].includes(fact.mimeType))return invalid()
  if(kind!=='image'){
   if(!Number.isFinite(fact.durationSeconds)||fact.durationSeconds!<2||fact.durationSeconds!>15)return invalid()
   if(kind==='video')videoSeconds+=fact.durationSeconds!;else audioSeconds+=fact.durationSeconds!
  }
 }
 if(videoSeconds>15||audioSeconds>15)return invalid()
}
export const buildMiniMaxH3ContextRequestBody=(request:VideoGenerationRequest):Record<string,unknown>=>{
 if(request.model!=='MiniMax-H3')return invalid()
 const body=buildMiniMaxH3RequestBody({...request,resolution:'768p'})
 assertMiniMaxH3ContextMedia(request)
 const {model,content,duration,ratio,callback_url}=body
 const result={model,content,duration,ratio,...(callback_url?{callback_url}:{})}
 if(new TextEncoder().encode(JSON.stringify(result)).byteLength>64*1024*1024)return invalid()
 return result
}
export const decodeMiniMaxH3ContextTask=(value:unknown,expectedTaskId:string):MiniMaxH3ContextTask=>{
 const task=asRecord(asRecord(value).task),taskId=stringValue(task.id),status=stringValue(task.status)
 if(taskId!==expectedTaskId||task.model!=='MiniMax-H3'||task.task_type!=='h3_context_ir'||task.modality!=='text'||!['queued','running','succeeded','failed','cancelled'].includes(status??''))return invalid('minimax_context_response_invalid')
 const prompt=stringValue(asRecord(task.content).prompt)
 if(status==='succeeded'&&(!prompt?.trim()||prompt.length>40000))return invalid('minimax_context_response_invalid')
 const rawUsage=asRecord(task.usage)
 const usage=Object.fromEntries(([['total_tokens','totalTokens'],['prompt_tokens','promptTokens'],['completion_tokens','completionTokens']] as const).flatMap(([source,target])=>typeof rawUsage[source]==='number'&&Number.isSafeInteger(rawUsage[source])&&rawUsage[source]>=0?[[target,rawUsage[source]]]:[]))
 const errorCode=stringValue(asRecord(task.error).code)
 return{taskId:expectedTaskId,status:status as MiniMaxH3ContextTask['status'],...(status==='succeeded'&&prompt?{prompt}:{}),...(Object.keys(usage).length?{usage}:{}),...(errorCode?{errorCode}:{})}
}
export const createMiniMaxH3ContextProvider=(httpClient:ProviderHttpClient)=>{
 let sequence=0
 const controls=(options?:VideoProviderCallOptions)=>({timeoutMs:options?.timeoutMs??30000,maxResponseBytes:options?.maxResponseBytes??1048576,correlationId:options?.correlationId??'minimax-context-'+(++sequence),...(options?.signal?{signal:options.signal}:{})})
 return{
  async createTask(request:VideoGenerationRequest,config:Pick<VideoProviderConfig,'baseUrl'|'apiKey'>,options?:VideoProviderCallOptions):Promise<{taskId:string}>{
   const body=buildMiniMaxH3ContextRequestBody(request)
   const value=await requestMiniMaxH3Json(httpClient,{method:'POST',url:minimaxH3RouteUrl(config.baseUrl,'/v2/h3_context_ir'),headers:authHeaders(config.apiKey),body:JSON.stringify(body),expectedContent:'json',...controls(options)},'minimax_context_create_failed',DEFAULT_PROVIDER_RETRY_POLICY,false)
   const taskId=stringValue(asRecord(value).task_id)
   if(!taskId||taskId.length>256)return invalid('minimax_context_response_invalid')
   return{taskId}
  },
  async getTask(taskId:string,config:Pick<VideoProviderConfig,'baseUrl'|'apiKey'>,options?:VideoProviderCallOptions):Promise<MiniMaxH3ContextTask>{
   const value=await requestMiniMaxH3Json(httpClient,{method:'GET',url:new URL(getMiniMaxH3QueryUrl(config.baseUrl,taskId)),headers:authHeaders(config.apiKey),expectedContent:'json',...controls(options)},'minimax_context_query_failed',DEFAULT_PROVIDER_RETRY_POLICY,true)
   return decodeMiniMaxH3ContextTask(value,taskId)
  },
  // No remote cancel: DELETE can permanently delete a record if it finishes between query and delete.
 }
}
