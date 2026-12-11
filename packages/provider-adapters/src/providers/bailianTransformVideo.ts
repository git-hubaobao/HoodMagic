import { parseVideoOperationParameters, type VideoGenerationRequest } from '@hoodmagic/video-core'
import { VideoProviderError } from '../common'
import { requireOfficialVideoMedia, type OfficialVideoGenerationRequest, type OfficialVideoMedia } from './officialVideoMedia'
export const BAILIAN_TRANSFORM_VIDEO_MODELS = ['wan2.7-videoedit','videoretalk','video-style-transform'] as const
const fail=(code:string):never=>{throw new VideoProviderError(code,'Bailian transformation input is invalid.')}
export const assertBailianTransformRegion=(model:string,baseUrl:string):void=>{
  if(!['videoretalk','video-style-transform'].includes(model))return
  const host=new URL(baseUrl).hostname
  if(host!=='dashscope.aliyuncs.com'&&!/^[a-zA-Z0-9-]+\.cn-beijing\.maas\.aliyuncs\.com$/u.test(host))fail('bailian_model_region_invalid')
}
const matches=(value:OfficialVideoMedia,kind:string,mimes:readonly string[],mb:number,minSide:number,maxSide:number,minSeconds=0,maxSeconds=Infinity,ratio=Infinity):boolean=>
  value.kind===kind&&mimes.includes(value.mimeType)&&value.sizeBytes>0&&value.sizeBytes<=mb*1024*1024&&
  (kind==='audio'||!!value.width&&!!value.height&&Math.min(value.width,value.height)>=minSide&&Math.max(value.width,value.height)<=maxSide&&Math.max(value.width/value.height,value.height/value.width)<=ratio)&&
  (kind==='image'||!!value.durationSeconds&&value.durationSeconds>=minSeconds&&value.durationSeconds<=maxSeconds)
export const buildBailianTransformBody=(request:VideoGenerationRequest):Record<string,unknown>=>{
  if(!parseVideoOperationParameters(request as unknown as Record<string,unknown>))return fail('bailian_parameters_invalid')
  if(!(BAILIAN_TRANSFORM_VIDEO_MODELS as readonly string[]).includes(request.model))return fail('bailian_model_unsupported')
  const images=request.content.filter(item=>item.type==='image_url'),videos=request.content.filter(item=>item.type==='video_url'),audios=request.content.filter(item=>item.type==='audio_url')
  if(request.tools?.length||request.returnLastFrame||request.attachments?.length||request.providerAttachments?.length||request.callbackUrl||request.avatar||request.motionControl||request.lipSync||videos.length!==1)
    return fail('bailian_operation_unsupported')
  for(const item of request.content){
    if(item.type==='text')continue
    const value=item.type==='image_url'?item.image_url.url:item.type==='video_url'?item.video_url.url:item.audio_url.url
    let url:URL;try{url=new URL(value)}catch{return fail('bailian_media_url_invalid')}
    if(!['https:','http:'].includes(url.protocol)||url.username||url.password||url.hash)return fail('bailian_media_url_invalid')
  }
  const video=requireOfficialVideoMedia(request,'video'),extra=request.bailian
  if(request.model==='videoretalk'){
    if(request.mode!=='lip_sync'||audios.length!==1||images.length>1||images.some(item=>item.role!=='reference_image')||request.seed!==undefined||request.generateAudio||request.watermark||
        extra&&Object.keys(extra).some(key=>key!=='retalk'))return fail('bailian_retalk_parameters_invalid')
    const audio=requireOfficialVideoMedia(request,'audio')
    if(!matches(video,'video',['video/mp4','video/quicktime','video/x-msvideo'],300,640,2048,2,120)||
      !video.framesPerSecond||video.framesPerSecond<15||video.framesPerSecond>60||!['avc1','avc3','hvc1','hev1'].includes(video.codec??'')||
      !matches(audio,'audio',['audio/wav','audio/x-wav','audio/mpeg','audio/aac'],30,0,Infinity,2,120))return fail('bailian_retalk_media_invalid')
    if(images.length&&!matches(requireOfficialVideoMedia(request,'image'),'image',['image/jpeg','image/png','image/bmp','image/webp'],10,1,4096,0,Infinity,2))return fail('bailian_retalk_media_invalid')
    if(extra?.retalk?.faceMatchThreshold!==undefined&&!images.length)return fail('bailian_retalk_reference_image_required')
    return {model:request.model,input:{video_url:videos[0]!.video_url.url,audio_url:audios[0]!.audio_url.url,...(images.length?{ref_image_url:images[0]!.image_url.url}:{})},
      ...(extra?.retalk?{parameters:{...(extra.retalk.extendVideo!==undefined?{video_extension:extra.retalk.extendVideo}:{}),...(extra.retalk.faceMatchThreshold!==undefined?{query_face_threshold:extra.retalk.faceMatchThreshold}:{})}}:{})}
  }
  if(request.mode!=='edit'||audios.length||request.generateAudio)return fail('bailian_transform_operation_invalid')
  if(request.model==='video-style-transform'){
    if(request.annotationDocument||request.annotationPrompt||images.length||request.seed!==undefined||request.watermark||request.editRange||!['540p','720p'].includes(request.resolution)||
      extra&&Object.keys(extra).some(key=>key!=='style'))return fail('bailian_style_parameters_invalid')
    if(!matches(video,'video',['video/mp4','video/quicktime','video/x-msvideo','video/x-matroska','video/x-flv','video/mp2t','video/mpeg','application/mxf'],100,256,4096,0,30,1.8))return fail('bailian_style_media_invalid')
    const style=extra?.style
    return {model:request.model,input:{video_url:videos[0]!.video_url.url},parameters:{min_len:request.resolution==='540p'?540:720,
      ...(style?{style:style.id,...(style.framesPerSecond!==undefined?{video_fps:style.framesPerSecond}:{}),...(style.animateEmotion!==undefined?{animate_emotion:style.animateEmotion}:{}),...(style.superResolution!==undefined?{use_SR:style.superResolution}:{})}:{})}}
  }
  if(images.length>4||!['720p','1080p'].includes(request.resolution)||extra&&Object.keys(extra).some(key=>!['promptExtend','negativePrompt','audioSetting'].includes(key)))return fail('bailian_videoedit_parameters_invalid')
  const prompt=request.content.filter(item=>item.type==='text').map(item=>item.text).join('\n')
  if(prompt.length>5000||!matches(video,'video',['video/mp4','video/quicktime'],100,240,4096,2,10,8))return fail('bailian_videoedit_media_invalid')
  for(const image of images){
    const facts=(request as OfficialVideoGenerationRequest).providerMedia?.filter(item=>item.kind==='image'&&item.url===image.image_url.url)
    if(facts?.length!==1||!facts[0]!.contentIdentity||!matches(facts[0]!,'image',['image/jpeg','image/png','image/bmp','image/webp'],20,240,8000,0,Infinity,8))return fail('bailian_videoedit_media_invalid')
  }
  const range=request.editRange
  if(range&&(range.startSeconds!==0||!Number.isInteger(range.endSeconds)||range.endSeconds<2||range.endSeconds>10||range.endSeconds>video.durationSeconds!))return fail('bailian_videoedit_range_invalid')
  if(request.ratio!=='adaptive'&&!['16:9','9:16','1:1','4:3','3:4'].includes(request.ratio))return fail('bailian_ratio_invalid')
  if(request.seed!==undefined&&(!Number.isInteger(request.seed)||request.seed<0||request.seed>2147483647))return fail('bailian_seed_invalid')
  return {model:request.model,input:{...(prompt?{prompt}:{}),...(extra?.negativePrompt!==undefined?{negative_prompt:extra.negativePrompt}:{}),media:[{type:'video',url:videos[0]!.video_url.url},...images.map(item=>({type:'reference_image',url:item.image_url.url}))]},
    parameters:{resolution:request.resolution.toUpperCase(),...(request.ratio==='adaptive'?{}:{ratio:request.ratio}),...(range?{duration:range.endSeconds}:{}),
      ...(extra?.promptExtend!==undefined?{prompt_extend:extra.promptExtend}:{}),...(extra?.audioSetting!==undefined?{audio_setting:extra.audioSetting}:{}),
      ...(request.seed!==undefined?{seed:request.seed}:{}),...(request.watermark!==undefined?{watermark:request.watermark}:{})}}
}
