import { parseVideoOperationParameters, type VideoGenerationRequest } from '@hoodmagic/video-core'
import { asRecord, VideoProviderError } from '../common'
import { requireOfficialVideoMedia } from './officialVideoMedia'

export const BAILIAN_PORTRAIT_MODELS = ['emoji-v1','emo-v1','liveportrait'] as const
const fail=(code:string):never=>{throw new VideoProviderError(code,'Bailian portrait request is invalid.')}
export const assertBailianPortraitRegion=(model:string,baseUrl:string):void=>{
  if(!(BAILIAN_PORTRAIT_MODELS as readonly string[]).includes(model))return
  const host=new URL(baseUrl).hostname
  if(host!=='dashscope.aliyuncs.com'&&!/^[a-zA-Z0-9-]+\.cn-beijing\.maas\.aliyuncs\.com$/u.test(host))fail('bailian_model_region_invalid')
}
export type BailianPortraitPlan = Readonly<{
  payload: Record<string,unknown>
  detection: Record<string,unknown>
  imageWidth: number
  imageHeight: number
}>
/** Builds an immutable plan before the first required detection. No caller-supplied bounding box is accepted. */
export const buildBailianPortraitPlan=(request:VideoGenerationRequest):BailianPortraitPlan=>{
  if(!(BAILIAN_PORTRAIT_MODELS as readonly string[]).includes(request.model))return fail('bailian_model_unsupported')
  if(!parseVideoOperationParameters(request as unknown as Record<string,unknown>) || request.tools?.length ||
    request.returnLastFrame||request.attachments?.length||request.providerAttachments?.length||request.callbackUrl||
    request.avatar||request.motionControl||request.lipSync||request.seed!==undefined||request.watermark||request.generateAudio||
    request.editRange||request.annotationDocument||request.annotationPrompt||request.primarySource||request.providerResources?.length)
    return fail('bailian_portrait_parameters_invalid')
  const images=request.content.filter(x=>x.type==='image_url'),audios=request.content.filter(x=>x.type==='audio_url')
  const emoji=request.model==='emoji-v1',live=request.model==='liveportrait'
  if(request.content.some(x=>x.type==='video_url')||images.length!==1||audios.length!==(emoji?0:1)||
    request.mode!==(emoji?'first_frame':'avatar')||!['first_frame','reference_image'].includes(images[0]!.role??''))return fail('bailian_portrait_inputs_invalid')
  const allowed=emoji?'emojiPreset':live?'livePortrait':'emo'
  if(request.bailian&&Object.keys(request.bailian).some(key=>key!==allowed))return fail('bailian_portrait_parameters_invalid')
  const image=requireOfficialVideoMedia(request,'image'),width=image.width,height=image.height
  if(!['image/jpeg','image/png','image/bmp','image/webp'].includes(image.mimeType)||
    !width||!height||!Number.isInteger(width)||!Number.isInteger(height)||
    image.sizeBytes>10*1024*1024||Math.min(width,height)<(live?1:400)||Math.max(width,height)>(live?4096:7000)||
    live&&Math.max(width/height,height/width)>2)return fail('bailian_portrait_image_invalid')
  for(const item of [...images,...audios]){
    const value=item.type==='image_url'?item.image_url.url:item.audio_url.url
    let url:URL;try{url=new URL(value)}catch{return fail('bailian_media_url_invalid')}
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.hash)return fail('bailian_media_url_invalid')
  }
  if(!emoji){
    const audio=requireOfficialVideoMedia(request,'audio')
    if(!['audio/wav','audio/x-wav','audio/mpeg'].includes(audio.mimeType)||audio.sizeBytes>15*1024*1024||
      !audio.durationSeconds||!Number.isFinite(audio.durationSeconds)||audio.durationSeconds<(live?1:0)||audio.durationSeconds>(live?180:60))
      return fail('bailian_portrait_audio_invalid')
  }
  if(!live&&request.resolution!=='512p'||emoji&&request.ratio!=='1:1'||request.model==='emo-v1'&&!['1:1','3:4'].includes(request.ratio))
    return fail('bailian_portrait_output_invalid')
  if(emoji&&!request.bailian?.emojiPreset)return fail('bailian_emoji_preset_required')
  const p=request.bailian?.livePortrait
  const parameters=live?{
    ...(p?.template!==undefined?{template_id:p.template}:{}),
    ...(p?.eyeMoveFrequency!==undefined?{eye_move_freq:p.eyeMoveFrequency}:{}),
    ...(p?.framesPerSecond!==undefined?{video_fps:p.framesPerSecond}:{}),
    ...(p?.mouthMoveStrength!==undefined?{mouth_move_strength:p.mouthMoveStrength}:{}),
    ...(p?.pasteBack!==undefined?{paste_back:p.pasteBack}:{}),
    ...(p?.headMoveStrength!==undefined?{head_move_strength:p.headMoveStrength}:{}),
  }:request.bailian?.emo?.styleLevel!==undefined?{style_level:request.bailian.emo.styleLevel}:{}
  return Object.freeze({
    imageWidth:width,imageHeight:height,
    detection:{model:emoji?'emoji-detect-v1':live?'liveportrait-detect':'emo-detect-v1',input:{image_url:image.url},
      ...(!live?{parameters:{ratio:emoji?'1:1':request.ratio}}:{})},
    payload:{model:request.model,input:{image_url:image.url,...(emoji?{driven_id:request.bailian!.emojiPreset}:{audio_url:audios[0]!.audio_url.url})},
      ...(Object.keys(parameters).length?{parameters}:{})},
  })
}
const bbox=(value:unknown,width:number,height:number):readonly number[]=>{
  if(!Array.isArray(value)||value.length!==4||Object.keys(value).length!==4||
    !value.every(x=>Number.isSafeInteger(x)&&x>=0)||value[0]>=value[2]||value[1]>=value[3]||value[2]>width||value[3]>height)
    return fail('bailian_portrait_detection_invalid')
  return Object.freeze([...value] as number[])
}
/** Detection is same-call, same-image, same-account. A failed detection never submits generation. */
export const completeBailianPortraitPlan=(plan:BailianPortraitPlan,result:unknown):Record<string,unknown>=>{
  const output=asRecord(asRecord(result).output),model=plan.payload.model
  if(output.code)return fail('bailian_portrait_detection_failed')
  if(model==='liveportrait'){
    if(output.pass!==true)return fail('bailian_portrait_detection_failed')
    return plan.payload
  }
  if(model==='emo-v1'&&output.check_pass!==true)return fail('bailian_portrait_detection_failed')
  const face=bbox(model==='emoji-v1'?output.bbox_face:output.face_bbox,plan.imageWidth,plan.imageHeight)
  const extended=bbox(model==='emoji-v1'?output.ext_bbox_face:output.ext_bbox,plan.imageWidth,plan.imageHeight)
  if(face[0]!<extended[0]!||face[1]!<extended[1]!||face[2]!>extended[2]!||face[3]!>extended[3]!)
    return fail('bailian_portrait_detection_invalid')
  return {...plan.payload,input:{...asRecord(plan.payload.input),face_bbox:face,ext_bbox:extended}}
}
