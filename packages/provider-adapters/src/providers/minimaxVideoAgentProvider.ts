import { miniMaxVideoAgentTemplatesForEndpoint, parseVideoOperationParameters, type ProviderHttpClient } from '@hoodmagic/video-core'
import { asRecord, authHeaders, stringValue, VideoProviderError } from '../common'
import { createMiniMaxClassicVideoProvider } from './minimaxClassicVideoProvider'
import { requireOfficialVideoMedia, type OfficialVideoGenerationRequest } from './officialVideoMedia'
import type { VideoProviderAdapter } from './types'
const fail=():never=>{throw new VideoProviderError('minimax_video_agent_input_invalid','Choose a documented template and its exact regional inputs.')}
export const buildMiniMaxVideoAgentBody=(request:OfficialVideoGenerationRequest,endpoint:string):Record<string,unknown>=>{
  const template=miniMaxVideoAgentTemplatesForEndpoint(endpoint).find(item=>item.id===request.minimax?.videoAgent?.templateId)
  if(request.model!=='minimax-video-agent'||!template||!parseVideoOperationParameters(request as unknown as Record<string,unknown>)||
    request.minimax?.promptExpansionMode!==undefined||request.kling||request.bailian||request.avatar||request.lipSync||request.motionControl||request.providerResources?.length||
    request.tools?.length||request.returnLastFrame||request.seed!==undefined||request.generateAudio||request.attachments?.length||request.primarySource||request.annotationDocument||request.annotationPrompt||request.editRange||request.extendDirection||request.draft||request.outputFormat==='mov'||request.watermark===true) return fail()
  const images=request.content.filter(item=>item.type==='image_url'),texts=request.content.filter(item=>item.type==='text')
  if(request.content.some(item=>item.type==='audio_url'||item.type==='video_url')||images.length!==(template.requiresImage?1:0)||request.mode!==(template.requiresImage?'first_frame':'text_only')||texts.length>1)return fail()
  const prompt=texts[0]?.text??request.prompt
  if(template.requiresText&&(!prompt.trim()||prompt.length>10000))return fail()
  if(template.requiresImage){
    const fact=requireOfficialVideoMedia(request,'image'),image=images[0]!
    let url:URL;try{url=new URL(image.image_url.url)}catch{return fail()}
    if(url.protocol!=='https:'||url.username||url.password||url.hash||image.role!=='first_frame'||!/^sha256:[a-f0-9]{64}$/u.test(fact.contentIdentity)||!fact.mimeType.startsWith('image/'))return fail()
  }
  return {template_id:template.id,...(template.requiresImage?{media_inputs:[{value:images[0]!.image_url.url}]}:{}),...(template.requiresText?{text_inputs:[{value:prompt}]}:{})}
}
/** Deprecated but still documented template endpoint. Known task query/file retrieval is the V1 contract. */
export const createMiniMaxVideoAgentProvider=(client:ProviderHttpClient):VideoProviderAdapter=>{
  const classic=createMiniMaxClassicVideoProvider(client)
  return {type:'minimax',async createTask(request,config,options){
    const body=buildMiniMaxVideoAgentBody(request,config.baseUrl),base=new URL(config.baseUrl)
    const response=await client.request({method:'POST',url:new URL('/v1/video_template_generation',base.origin),headers:authHeaders(config.apiKey),body:JSON.stringify(body),expectedContent:'json',timeoutMs:options?.timeoutMs??30000,maxResponseBytes:1048576,correlationId:'minimax-video-agent',...(options?.signal?{signal:options.signal}:{})})
    if(response.status<200||response.status>=300)throw new VideoProviderError('minimax_video_agent_http_error','MiniMax template request failed.',{status:response.status})
    let data:Record<string,unknown>;try{data=asRecord(JSON.parse(new TextDecoder().decode(response.body)))}catch{throw new VideoProviderError('minimax_video_agent_response_invalid','MiniMax returned an invalid template response.')}
    if(asRecord(data.base_resp).status_code!==0)throw new VideoProviderError('minimax_video_agent_api_error','MiniMax rejected the template request.')
    const id=stringValue(data.task_id);if(!id)throw new VideoProviderError('minimax_video_agent_task_missing','MiniMax did not return a known task ID.')
    const now=new Date().toISOString();return{id,providerTaskId:id,provider:'minimax',model:request.model,mode:request.mode,status:'queued',createdAt:now,updatedAt:now}
  },getTask:classic.getTask,cancelTask:classic.cancelTask}
}
