import type {ProviderHttpClient,VideoProviderConfig,VideoTaskStatus} from '@hoodmagic/video-core'
import {asRecord,stringValue,authHeaders,VideoProviderError} from '../common'
import type {VideoProviderAdapter,VideoProviderCallOptions} from './types'
import {isMiniMaxOfficialHost} from '@hoodmagic/video-core'
import type {OfficialVideoGenerationRequest} from './officialVideoMedia'
export const MINIMAX_CLASSIC_VIDEO_MODELS=['MiniMax-Hailuo-2.3','MiniMax-Hailuo-2.3-Fast','MiniMax-Hailuo-02','T2V-01','T2V-01-Director','I2V-01','I2V-01-live','I2V-01-Director','S2V-01'] as const
const fail=(code:string):never=>{throw new VideoProviderError(code,'MiniMax video request is outside the reviewed contract.')}
const modes:Record<string,readonly string[]>={
 'MiniMax-Hailuo-2.3':['text_only','first_frame'],'MiniMax-Hailuo-2.3-Fast':['first_frame'],'MiniMax-Hailuo-02':['text_only','first_frame','first_last_frame','last_frame'],
 'T2V-01':['text_only'],'T2V-01-Director':['text_only'],'I2V-01':['first_frame'],'I2V-01-live':['first_frame'],'I2V-01-Director':['first_frame'],'S2V-01':['reference'],
}
export const buildMiniMaxClassicVideoBody=(request:OfficialVideoGenerationRequest):Record<string,unknown>=>{
 if(!modes[request.model]?.includes(request.mode))return fail('minimax_classic_operation_unsupported')
 const images=request.content.filter(i=>i.type==='image_url'),prompt=request.content.filter(i=>i.type==='text').map(i=>i.text).join('\n'),hailuo=request.model.startsWith('MiniMax-Hailuo-')
 if(request.content.some(i=>i.type==='audio_url'||i.type==='video_url')||prompt.length>2000||request.tools?.length||request.returnLastFrame||request.seed!==undefined||request.generateAudio||request.attachments?.length)return fail('minimax_classic_input_invalid')
 const resolutions=hailuo?['768p','1080p',...(request.model==='MiniMax-Hailuo-02'&&request.mode==='first_frame'?['512p']:[])]:['720p']
 if(![6,...(hailuo&&['512p','768p'].includes(request.resolution)?[10]:[])].includes(request.duration)||!resolutions.includes(request.resolution)||request.minimax||request.kling||request.bailian||request.avatar||request.lipSync||request.motionControl||request.providerResources?.length||request.outputFormat==='mov'||request.primarySource||request.annotationDocument||request.annotationPrompt)return fail('minimax_classic_parameters_invalid')
 if((request.mode==='text_only'&&(!prompt.trim()||images.length))||(request.mode==='first_frame'&&images.length!==1)||(request.mode==='last_frame'&&(images.length!==1||images[0]!.role!=='last_frame'))||(request.mode==='first_last_frame'&&(images.length!==2||!images.some(i=>i.role==='last_frame')||!images.some(i=>i.role==='first_frame')))||(request.mode==='reference'&&images.length!==1))return fail('minimax_classic_input_invalid')
 for(const image of images){
  const url=new URL(image.image_url.url);if(!['https:','data:'].includes(url.protocol)||url.username||url.password)return fail('minimax_classic_media_invalid')
  const matches=request.providerMedia?.filter(f=>f.kind==='image'&&f.url===image.image_url.url)??[],f=matches[0]
  if(matches.length!==1||!f||!/^sha256:[a-f0-9]{64}$/u.test(f.contentIdentity)||!Number.isSafeInteger(f.sizeBytes)||f.sizeBytes<=0||f.sizeBytes>=20*1024*1024||!['image/jpeg','image/png','image/webp'].includes(f.mimeType)||!f.width||!f.height||Math.min(f.width,f.height)<=300||f.width/f.height<0.4||f.width/f.height>2.5)return fail('minimax_classic_media_invalid')
 }
 if(request.mode==='first_frame'&&images[0]?.role!==undefined&&images[0]?.role!=='first_frame')return fail('minimax_classic_input_invalid')
 if(request.mode==='reference'&&images[0]?.role!=='reference_image')return fail('minimax_classic_input_invalid')
 const first=images.find(i=>i.role!=='last_frame'),last=images.find(i=>i.role==='last_frame')
 return {model:request.model,...(prompt?{prompt}:{}),prompt_optimizer:false,...(request.watermark!==undefined?{aigc_watermark:request.watermark}:{}),
 ...(request.model==='S2V-01'?{subject_reference:[{type:'character',image:[images[0]!.image_url.url]}]}:{duration:request.duration,resolution:request.resolution.toUpperCase(),...(first?{first_frame_image:first.image_url.url}:{}),...(last?{last_frame_image:last.image_url.url}:{})})}
}
export const createMiniMaxClassicVideoProvider=(client:ProviderHttpClient):VideoProviderAdapter=>{
 const call=async(config:VideoProviderConfig,path:string,body?:Record<string,unknown>,options?:VideoProviderCallOptions)=>{
  const base=new URL(config.baseUrl)
  if(base.protocol!=='https:'||!isMiniMaxOfficialHost(base.hostname)||base.port||base.username||base.password||base.search||base.hash||!['/','/v1','/v1/'].includes(base.pathname))return fail('minimax_classic_endpoint_invalid')
  const response=await client.request({method:body?'POST':'GET',url:new URL(path,base.origin),headers:authHeaders(config.apiKey),...(body?{body:JSON.stringify(body)}:{}),expectedContent:'json',timeoutMs:options?.timeoutMs??30000,maxResponseBytes:1024*1024,correlationId:'minimax-classic-video',...(options?.signal?{signal:options.signal}:{})})
  if(response.status<200||response.status>=300)throw new VideoProviderError('minimax_classic_http_error','MiniMax request failed.',{status:response.status})
  let data:Record<string,unknown>;try{data=asRecord(JSON.parse(new TextDecoder().decode(response.body)))}catch{return fail('minimax_classic_response_invalid')}
  if(asRecord(data.base_resp).status_code!==0)return fail('minimax_classic_api_error');return data
 }
 return {type:'minimax',async createTask(request,config,options){
  const data=await call(config,'/v1/video_generation',buildMiniMaxClassicVideoBody(request),options),id=stringValue(data.task_id)
  if(!id)return fail('minimax_classic_task_missing')
  const now=new Date().toISOString();return{id,providerTaskId:id,provider:'minimax',model:request.model,mode:request.mode,status:'queued',createdAt:now,updatedAt:now}
 },async getTask(id,config,previous,options){
  if(!/^[A-Za-z0-9_-]+$/u.test(id))return fail('minimax_classic_task_invalid')
  const data=await call(config,'/v1/query/video_generation?task_id='+encodeURIComponent(id),undefined,options)
  if(data.task_id!==id)return fail('minimax_classic_task_mismatch')
  const status=({Preparing:'queued',Queueing:'queued',Processing:'running',Success:'succeeded',Fail:'failed'} as Record<string,VideoTaskStatus>)[String(data.status)]??'unknown'
  let videoUrl:string|undefined
  if(status==='succeeded'){
   const fileId=typeof data.file_id==='string'?data.file_id:typeof data.file_id==='number'&&Number.isSafeInteger(data.file_id)?String(data.file_id):undefined
   if(!fileId||!/^\d+$/u.test(fileId))return fail('minimax_classic_file_invalid')
   const file=asRecord((await call(config,'/v1/files/retrieve?file_id='+fileId,undefined,options)).file)
   videoUrl=stringValue(file.download_url)
   if(!videoUrl||new URL(videoUrl).protocol!=='https:')return fail('minimax_classic_output_invalid')
  }
  const now=new Date().toISOString();return{...previous,id:previous?.id??id,providerTaskId:id,provider:'minimax',model:config.defaultModel,status,createdAt:previous?.createdAt??now,updatedAt:now,...(videoUrl?{videoUrl}:{}),...(status==='failed'?{error:{code:'minimax_classic_failed',message:'MiniMax video generation failed.'}}:{})}
 },async cancelTask(){return fail('video_remote_cancel_unsupported')}}
}
