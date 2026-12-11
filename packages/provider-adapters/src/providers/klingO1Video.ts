import type {VideoGenerationRequest} from '@hoodmagic/video-core'
import {VideoProviderError} from '../common'
import {requireOfficialVideoMedia,type OfficialVideoGenerationRequest} from './officialVideoMedia'
import {klingVideoElements,type KlingResolvedVideoElement} from './klingVideoElements'
const fail=(code:string):never=>{throw new VideoProviderError(code,'Kling O1 input is invalid.')}
const url=(value:string):string=>{try{const parsed=new URL(value);if(parsed.protocol==='https:'&&!parsed.username&&!parsed.password)return value}catch{}return fail('kling_media_invalid')}
const renderPrompt=(prompt:string,request:VideoGenerationRequest,images:number,videos:number):string=>{
 let output=prompt
 for(const [index,element] of (request.kling?.elements??[]).entries()){
  output=output.split('<<<'+element.alias+'>>>').join('<<<element_'+(index+1)+'>>>').split('@'+element.alias).join('<<<element_'+(index+1)+'>>>')
 }
 output=output.replace(/@视频(\d+)/gu,(_,n:string)=>'<<<video_'+n+'>>>').replace(/@图片(\d+)/gu,(_,n:string)=>'<<<image_'+n+'>>>')
 for(const match of output.matchAll(/<<<(image|video|element)_(\d+)>>>/gu)){
  const maximum=match[1]==='image'?images:match[1]==='video'?videos:request.kling?.elements?.length??0
  if(Number(match[2])<1||Number(match[2])>maximum)return fail('kling_reference_limit')
 }
 return output
}
/** O1 legacy contract: multi-image elements only, no frame/element mixing or 3.0 audio/multishot inheritance. */
export const buildKlingO1Body=(request:VideoGenerationRequest,resolvedElements?:readonly KlingResolvedVideoElement[]):Record<string,unknown>=>{
 const elements=klingVideoElements(request,resolvedElements)
 const images=request.content.filter(i=>i.type==='image_url'),videos=request.content.filter(i=>i.type==='video_url'),audios=request.content.filter(i=>i.type==='audio_url')
 const prompt=renderPrompt(request.content.filter(i=>i.type==='text').map(i=>i.text).join('\n'),request,images.length,videos.length)
 if(request.model!=='kling-video-o1'||!['text_only','first_frame','first_last_frame','reference','edit','extend'].includes(request.mode)||!prompt.trim()||prompt.length>2500||audios.length||request.generateAudio||request.seed!==undefined||request.tools?.length||request.attachments?.length||request.returnLastFrame||request.avatar||request.lipSync||request.motionControl||request.kling?.audio!==undefined||request.kling?.multiShot!==undefined||request.kling?.editSession||request.minimax||request.bailian||request.providerResources?.length)return fail('kling_operation_unsupported')
 if(!['720p','1080p'].includes(request.resolution)||request.mode!=='edit'&&(!Number.isInteger(request.duration)||request.duration<3||request.duration>10))return fail('kling_duration_invalid')
 if(request.mode==='text_only'&&(images.length||videos.length||elements.length)||request.mode==='first_frame'&&(images.length!==1||videos.length||elements.length)||request.mode==='first_last_frame'&&(images.length!==2||videos.length||elements.length||!images.some(i=>i.role==='first_frame')||!images.some(i=>i.role==='last_frame'))||['edit','extend'].includes(request.mode)&&videos.length!==1||request.mode==='reference'&&!images.length&&!videos.length&&!elements.length||videos.length>1||images.length+elements.length>(videos.length?4:7))return fail('kling_reference_limit')
 for(const item of images){const fact=(request as OfficialVideoGenerationRequest).providerMedia?.find(f=>f.kind==='image'&&f.url===item.image_url.url);if(!fact||!['image/png','image/jpeg'].includes(fact.mimeType)||fact.sizeBytes>10*1024*1024||!fact.width||!fact.height||Math.min(fact.width,fact.height)<300||fact.width/fact.height<.4||fact.width/fact.height>2.5)return fail('kling_image_invalid')}
 if(videos.length){const fact=requireOfficialVideoMedia(request,'video');if(!['video/mp4','video/quicktime'].includes(fact.mimeType)||fact.sizeBytes>200*1024*1024||!fact.width||!fact.height||Math.min(fact.width,fact.height)<720||Math.max(fact.width,fact.height)>2160||fact.width/fact.height<.4||fact.width/fact.height>2.5||!fact.durationSeconds||fact.durationSeconds<3||fact.durationSeconds>10||!fact.framesPerSecond||fact.framesPerSecond<24||fact.framesPerSecond>60)return fail('kling_video_invalid')}
 const ratioRequired=['text_only','reference','extend'].includes(request.mode)
 if(ratioRequired&&!['16:9','9:16','1:1'].includes(request.ratio))return fail('kling_text_input_invalid')
 return {model_name:'kling-video-o1',prompt,mode:request.resolution==='1080p'?'pro':'std',...(request.mode!=='edit'?{duration:String(request.duration)}:{}),...(ratioRequired?{aspect_ratio:request.ratio}:{}),...(elements.length?{element_list:elements.map(element=>({element_id:element.element_id}))}:{}),...(images.length?{image_list:images.map(i=>({image_url:url(i.image_url.url),...(['first_frame','first_last_frame'].includes(request.mode)?{type:i.role==='last_frame'?'end_frame':'first_frame'}:{})}))}:{}),...(videos.length?{video_list:videos.map(i=>({video_url:url(i.video_url.url),refer_type:request.mode==='edit'?'base':'feature',keep_original_sound:'yes'}))}:{}),...(request.watermark!==undefined?{watermark_info:{enabled:request.watermark}}:{})}
}
