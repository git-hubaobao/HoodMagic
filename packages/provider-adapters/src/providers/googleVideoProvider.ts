import {requireOfficialVideoMedia} from './officialVideoMedia'
import type { ProviderHttpClient, ProviderHttpResponse, VideoGenerationRequest, VideoProviderConfig, VideoTask } from '@hoodmagic/video-core'
import { asRecord, stringValue, VideoProviderError } from '../common'
import { FetchProviderHttpClient } from '../http/providerHttpClient'
import type { VideoProviderAdapter, VideoProviderCallOptions } from './types'
const MODELS = ['veo-3.1-generate-preview','veo-3.1-fast-generate-preview','veo-3.1-lite-generate-preview','veo-3.0-generate-001','veo-3.0-fast-generate-001','gemini-omni-1.1-flash'] as const
const fail = (code: string): never => { throw new VideoProviderError(code, 'Google video operation failed.') }
export const googleVideoEndpoint = (base: string, path: string): URL => {
  const url = new URL(base)
  if (url.protocol !== 'https:' || url.hostname !== 'generativelanguage.googleapis.com' || url.port || url.username || url.password || url.search || url.hash || !['','/','/v1beta','/v1beta/','/v1','/v1/'].includes(url.pathname)) return fail('google_video_endpoint_invalid')
  if (!path.startsWith('/') || path.includes('..') || path.startsWith('//')) return fail('google_video_endpoint_invalid')
  return new URL('/v1beta' + path, url.origin)
}
const inline = (url: string) => {
  const m = /^data:(image\/(?:png|jpeg|webp)|video\/mp4);base64,([A-Za-z0-9+/]+={0,2})$/u.exec(url)
  if (!m || m[2]!.length > 180 * 1024 * 1024 || m[2]!.length % 4 !== 0) return fail('google_video_inline_media_required')
  return {mimeType:m[1]!,data:m[2]!}
}
export const buildGoogleVideoBody = (request: VideoGenerationRequest): Record<string, unknown> => {
  if (!(MODELS as readonly string[]).includes(request.model)) return fail('google_video_model_unsupported')
  if (request.tools?.length || request.returnLastFrame || request.attachments?.length || request.callbackUrl) return fail('google_video_parameter_unsupported')
  const images=request.content.filter(i=>i.type==='image_url'),videos=request.content.filter(i=>i.type==='video_url'),audios=request.content.filter(i=>i.type==='audio_url')
  const prompt=request.content.filter(i=>i.type==='text').map(i=>i.text).join('\n')
  if (!prompt.trim() || audios.length || !['16:9','9:16','adaptive'].includes(request.ratio)) return fail('google_video_input_invalid')
  if (request.model === 'gemini-omni-1.1-flash') {
    if (!['text_only','first_frame','reference','edit','extend'].includes(request.mode) || !['360p','720p','1080p'].includes(request.resolution) || images.length>6 || videos.length>1 ||
        (['edit','extend'].includes(request.mode) && videos.length!==1) || (request.mode==='extend' && request.extendDirection!=='forward')) return fail('google_omni_operation_invalid')
    const content = [{type:'text',text:prompt},...images.map(i=>{const data=inline(i.image_url.url);return {type:'image',mime_type:data.mimeType,data:data.data}}),...videos.map(i=>{const data=inline(i.video_url.url);return {type:'video',mime_type:data.mimeType,data:data.data}})]
    return {model:request.model,input:content,background:true,store:true,stream:false,
      response_format:{type:'video',delivery:'uri',resolution:request.resolution,...(request.ratio!=='adaptive'?{aspect_ratio:request.ratio}:{})},
      ...(['first_frame','extend'].includes(request.mode)?{generation_config:{video_config:{task:request.mode==='extend'?'extend':'image_to_video'}}}:{})}
  }
  if(request.mode==='extend') {
    const source=requireOfficialVideoMedia(request,'video'),proof=source.generatedBy
    const generatedAt=proof?Date.parse(proof.generatedAt):NaN
    if(!proof||proof.provider!=='google'||!(MODELS as readonly string[]).filter(model=>model.startsWith('veo-')).includes(proof.model)||!Number.isFinite(generatedAt)||generatedAt>Date.now()||Date.now()-generatedAt>48*60*60*1000||
      !source.durationSeconds||source.durationSeconds>141||source.mimeType!=='video/mp4'||!source.width||!source.height||Math.min(source.width,source.height)!==720||
      Math.abs(source.width/source.height-16/9)>.01&&Math.abs(source.width/source.height-9/16)>.01) return fail('google_veo_source_invalid')
  }
  const full31 = ['veo-3.1-generate-preview','veo-3.1-fast-generate-preview'].includes(request.model), lite=request.model==='veo-3.1-lite-generate-preview'
  if (!['text_only','first_frame','first_last_frame','reference','extend'].includes(request.mode) || audios.length || videos.length>1 ||
      (['reference','extend'].includes(request.mode)&&!full31) || (request.mode==='first_last_frame'&&!full31&&!lite) ||
      ![4,6,8].includes(request.duration) || !['720p','1080p',...(full31?['4k']:[])].includes(request.resolution) ||
      ((request.resolution!=='720p'||['reference','extend'].includes(request.mode))&&request.duration!==8) ||
      (request.mode==='extend'&&(request.resolution!=='720p'||request.extendDirection!=='forward')) ||
      (request.mode==='text_only'&&(images.length||videos.length)) || (request.mode==='first_frame'&&images.length!==1) ||
      (request.mode==='first_last_frame'&&(images.length!==2||!images.some(i=>i.role==='last_frame'))) ||
      (request.mode==='reference'&&(images.length<1||images.length>3)) || (request.mode==='extend'&&videos.length!==1)) return fail('google_veo_operation_invalid')
  if(request.model.startsWith('veo-3.0-')&&(request.duration!==8||request.resolution==='1080p'&&request.ratio!=='16:9'))return fail('google_veo_operation_invalid')
  const instance:Record<string,unknown>={prompt}
  if(request.mode==='reference')instance.referenceImages=images.map(i=>({image:{inlineData:inline(i.image_url.url)},referenceType:'asset'}))
  else { const first=images.find(i=>i.role!=='last_frame'),last=images.find(i=>i.role==='last_frame'); if(first)instance.image={inlineData:inline(first.image_url.url)};if(last)instance.lastFrame={inlineData:inline(last.image_url.url)} }
  if(videos[0])instance.video={inlineData:inline(videos[0].video_url.url)}
  return {instances:[instance],parameters:{aspectRatio:request.ratio==='adaptive'?'16:9':request.ratio,...(request.mode==='extend'?{}:{durationSeconds:request.duration}),resolution:request.resolution,
    ...(request.seed!==undefined?{seed:request.seed}:{}),personGeneration:images.length?'allow_adult':'allow_all'}}
}
const decode = (response: ProviderHttpResponse): Record<string,unknown> => {
  if(response.status<200||response.status>=300)throw new VideoProviderError('google_video_http_error','Google video request failed.',{status:response.status})
  let body:Record<string,unknown>;try{body=asRecord(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(response.body)))}catch{return fail('google_video_response_invalid')}
  if(body.error && !body.name && !body.id)return fail('google_video_api_error');return body
}
export const createGoogleVideoProvider=(client:ProviderHttpClient=new FetchProviderHttpClient({maxRedirects:0})):VideoProviderAdapter=>{
  const call=async(config:VideoProviderConfig,path:string,body?:Record<string,unknown>,options?:VideoProviderCallOptions)=>decode(await client.request({
    method:body?'POST':'GET',url:googleVideoEndpoint(config.baseUrl,path),headers:{'x-goog-api-key':config.apiKey,'Content-Type':'application/json'},
    ...(body?{body:JSON.stringify(body)}:{}),expectedContent:'json',timeoutMs:options?.timeoutMs??120000,maxResponseBytes:180*1024*1024,correlationId:options?.correlationId??'google-video',...(options?.signal?{signal:options.signal}:{})}))
  const output=async(body:Record<string,unknown>,config:VideoProviderConfig,previous:VideoTask,options?:VideoProviderCallOptions):Promise<VideoTask>=>{
    const omni=previous.model==='gemini-omni-1.1-flash',id=stringValue(omni?body.id:body.name)
    if(!id||id!==previous.providerTaskId)return fail('google_video_task_mismatch')
    const failed=omni?['failed','cancelled'].includes(String(body.status)):!!body.error
    const done=omni?body.status==='completed':body.done===true
    const outputs=omni?(Array.isArray(body.steps)?body.steps.flatMap(step=>asRecord(step).type==='model_output'&&Array.isArray(asRecord(step).content)?asRecord(step).content as unknown[]:[]):[]):asRecord(asRecord(body.response).generateVideoResponse).generatedSamples
    const video=Array.isArray(outputs)?omni?asRecord(outputs.find(v=>asRecord(v).type==='video')):asRecord(asRecord(outputs[0]).video):{}
    let data=stringValue(video.data)
    const uri=stringValue(video.uri)
    if(done&&!failed&&!data&&uri){
      const remote=new URL(uri)
      if(remote.origin!=='https://generativelanguage.googleapis.com'||!/^\/(?:v1beta\/)?files\/[A-Za-z0-9_-]+:download$/u.test(remote.pathname)||remote.username||remote.password||remote.hash||
        [...remote.searchParams.keys()].some(k=>k!=='alt')||remote.searchParams.get('alt')!=='media')return fail('google_video_download_invalid')
      const response=await client.request({method:'GET',url:remote,headers:{'x-goog-api-key':config.apiKey},expectedContent:'binary',timeoutMs:120000,maxResponseBytes:128*1024*1024,correlationId:'google-video-download',...(options?.signal?{signal:options.signal}:{})})
      if(response.status!==200)return fail('google_video_download_failed')
      data=Buffer.from(response.body).toString('base64')
    }
    if(done&&!failed&&(!data||data.length>180*1024*1024||!/^[A-Za-z0-9+/]+={0,2}$/u.test(data)))return fail('google_video_output_missing')
    const now=new Date().toISOString()
    return {...previous,status:failed?'failed':done?'succeeded':'running',updatedAt:now,...(data?{videoBase64:data,videoMimeType:'video/mp4' as const}:{}),...(failed?{error:{code:'google_video_generation_failed',message:'Google video generation failed.'}}:{})}
  }
  return {type:'google',async createTask(request,config,options){
    if(request.mode==='extend'&&request.model.startsWith('veo-')&&requireOfficialVideoMedia(request,'video').generatedBy?.accountScope!==config.routingScope)return fail('google_veo_source_account_mismatch')
    const body=buildGoogleVideoBody(request),omni=request.model==='gemini-omni-1.1-flash'
    const response=await call(config,omni?'/interactions':'/models/'+encodeURIComponent(request.model)+':predictLongRunning',body,options)
    const id=stringValue(omni?response.id:response.name);if(!id)return fail('google_video_task_missing')
    const now=new Date().toISOString()
    return {id,providerTaskId:id,provider:'google',model:request.model,status:'queued',createdAt:now,updatedAt:now}
  },async getTask(id,config,previous,options){
    const omni=config.defaultModel==='gemini-omni-1.1-flash'
    if(omni?!/^[A-Za-z0-9_-]+$/u.test(id):!/^models\/[a-zA-Z0-9._-]+\/operations\/[a-zA-Z0-9_-]+$/u.test(id))return fail('google_video_task_invalid')
    const response=await call(config,omni?'/interactions/'+id:'/'+id,undefined,options),now=new Date().toISOString()
    return output(response,config,previous??{id,providerTaskId:id,provider:'google',model:config.defaultModel,status:'unknown',createdAt:now,updatedAt:now},options)
  },async cancelTask(){return fail('video_remote_cancel_unsupported')}}
}
