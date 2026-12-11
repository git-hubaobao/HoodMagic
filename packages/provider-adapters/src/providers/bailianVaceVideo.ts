import { parseVideoOperationParameters, type VideoGenerationRequest } from '@hoodmagic/video-core'
import { VideoProviderError } from '../common'
import type { OfficialVideoGenerationRequest, OfficialVideoMedia } from './officialVideoMedia'

export const BAILIAN_VACE_MODELS = ['wan2.1-vace-plus','wanx2.1-vace-plus'] as const
const fail=(code:string):never=>{throw new VideoProviderError(code,'Bailian VACE input is invalid.')}
const sizes:Readonly<Record<string,string>>={'16:9':'1280*720','9:16':'720*1280','1:1':'960*960','4:3':'1088*832','3:4':'832*1088'}
export const buildBailianVaceBody=(request:VideoGenerationRequest):Record<string,unknown>=>{
  const extra=request.bailian,v=extra?.vace
  if(!(BAILIAN_VACE_MODELS as readonly string[]).includes(request.model)||!v||!parseVideoOperationParameters(request as unknown as Record<string,unknown>))return fail('bailian_vace_parameters_invalid')
  if(request.generateAudio||request.returnLastFrame||request.tools?.length||request.attachments?.length||request.providerAttachments?.length||request.callbackUrl||request.avatar||request.motionControl||request.lipSync||request.editRange||request.resolution!=='720p'||
    Object.keys(extra!).some(key=>!['promptExtend','vace'].includes(key)))return fail('bailian_vace_parameters_invalid')
  const prompt=request.content.filter(item=>item.type==='text').map(item=>item.text).join('\n')
  if(!prompt.trim()||prompt.length>800)return fail('bailian_vace_prompt_invalid')
  const images=request.content.filter(item=>item.type==='image_url'),videos=request.content.filter(item=>item.type==='video_url')
  if(request.content.some(item=>item.type==='audio_url'))return fail('bailian_vace_media_invalid')
  const fact=(kind:'image'|'video',url:string):OfficialVideoMedia=>{
    let parsed:URL;try{parsed=new URL(url)}catch{return fail('bailian_media_url_invalid')}
    if(!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password||parsed.hash||/[\u3400-\u9fff]/u.test(decodeURI(url)))return fail('bailian_media_url_invalid')
    const matches=(request as OfficialVideoGenerationRequest).providerMedia?.filter(item=>item.kind===kind&&item.url===url)
    if(matches?.length!==1||!matches[0]!.contentIdentity)return fail('video_media_facts_required')
    const f=matches[0]!
    if(!f.width||!f.height||!f.sizeBytes||f.sizeBytes>(kind==='image'?10:50)*1024*1024)return fail('bailian_vace_media_invalid')
    if(kind==='image'&&!['image/jpeg','image/png','image/bmp','image/tiff','image/webp'].includes(f.mimeType))return fail('bailian_vace_media_invalid')
    if(kind==='video'&&(f.mimeType!=='video/mp4'||!f.framesPerSecond||f.framesPerSecond<16||!f.durationSeconds||f.durationSeconds>5))return fail('bailian_vace_media_invalid')
    return f
  }
  const imageFacts=images.map(item=>fact('image',item.image_url.url)),videoFacts=videos.map(item=>fact('video',item.video_url.url))
  const standardImage=(f:OfficialVideoMedia)=>{if(Math.min(f.width!,f.height!)<360||Math.max(f.width!,f.height!)>2000)return fail('bailian_vace_media_invalid')}
  if(request.seed!==undefined&&(!Number.isInteger(request.seed)||request.seed<0||request.seed>2147483647))return fail('bailian_seed_invalid')
  const input:Record<string,unknown>={prompt,function:v.function},parameters:Record<string,unknown>={
    ...(extra?.promptExtend!==undefined?{prompt_extend:extra.promptExtend}:{}),
    ...(request.seed!==undefined?{seed:request.seed}:{}),...(request.watermark!==undefined?{watermark:request.watermark}:{})}
  const allowed:Readonly<Record<string,readonly string[]>>={
    image_reference:['function','imageRoles'],video_repainting:['function','controlCondition','strength'],
    video_edit:['function','mask','controlCondition','maskType','expandRatio','expandMode'],
    video_extension:['function','controlCondition','extensionMedia','extensionFrames'],video_outpainting:['function','outpaint']}
  if(Object.keys(v).some(key=>!allowed[v.function]!.includes(key)))return fail('bailian_vace_inactive_parameter')
  if(v.function==='image_reference'){
    if(request.mode!=='reference'||images.length<1||images.length>3||videos.length||request.duration!==5||!sizes[request.ratio])return fail('bailian_vace_reference_invalid')
    imageFacts.forEach(standardImage)
    if(v.imageRoles&&(v.imageRoles.length!==images.length)||images.length>1&&!v.imageRoles)return fail('bailian_vace_image_roles_required')
    input.ref_images_url=images.map(item=>item.image_url.url)
    parameters.size=sizes[request.ratio];parameters.duration=5
    if(v.imageRoles)parameters.obj_or_bg=[...v.imageRoles]
  }else if(v.function==='video_extension'){
    if(!['extend','first_frame','last_frame','first_last_frame'].includes(request.mode)||request.duration!==5||images.length>2||videos.length>3||!images.length&&!videos.length)return fail('bailian_vace_extension_invalid')
    imageFacts.forEach(standardImage)
    const assignments=request.mode==='extend'?v.extensionFrames??[]:images.map((item,index)=>({kind:item.role,referenceIndex:index}))
    if(assignments.length!==images.length||new Set(assignments.map(item=>item.kind)).size!==assignments.length)return fail('bailian_vace_frame_roles_required')
    for(const frame of assignments){
      if(!['first_frame','last_frame'].includes(frame.kind??'')||!images[frame.referenceIndex])return fail('bailian_vace_frame_roles_required')
      input[frame.kind+'_url']=images[frame.referenceIndex]!.image_url.url
    }
    const clips=v.extensionMedia??[]
    if(clips.length!==videos.length)return fail('bailian_vace_clip_roles_required')
    let clipSeconds=0
    for(const clip of clips){
      const item=videos[clip.referenceIndex],f=videoFacts[clip.referenceIndex]
      if(!item||!f)return fail('bailian_vace_clip_roles_required')
      if(clip.kind==='control_video')input.video_url=item.video_url.url
      else{
        if(f.durationSeconds!>3)return fail('bailian_vace_clip_duration_invalid')
        clipSeconds+=f.durationSeconds!
        input[clip.kind+'_url']=item.video_url.url
      }
    }
    if(clipSeconds>3)return fail('bailian_vace_clip_duration_invalid')
    const control=clips.find(item=>item.kind==='control_video')
    if(control){
      if(!['posebodyface','depth'].includes(v.controlCondition??''))return fail('bailian_vace_control_required')
      const f=videoFacts[control.referenceIndex]!
      if([...imageFacts,...videoFacts].some(other=>other.width!==f.width||other.height!==f.height||other.kind==='video'&&other.framesPerSecond!==f.framesPerSecond))return fail('bailian_vace_control_media_mismatch')
      parameters.control_condition=v.controlCondition
    }else if(v.controlCondition!==undefined)return fail('bailian_vace_control_video_required')
    parameters.duration=5
  }else{
    if(request.mode!=='edit')return fail('bailian_vace_operation_invalid')
    const mask=v.function==='video_edit'?v.mask:undefined
    if(v.function==='video_edit'&&!mask)return fail('bailian_vace_mask_required')
    const primary=videos.filter((_item,index)=>!(mask?.kind==='video'&&mask.referenceIndex===index))
    const primaryFacts=videoFacts.filter((_item,index)=>!(mask?.kind==='video'&&mask.referenceIndex===index))
    if(primary.length!==1)return fail('bailian_vace_primary_video_invalid')
    const source=primaryFacts[0]!
    input.video_url=primary[0]!.video_url.url
    const refs=images.filter((_item,index)=>!(mask?.kind==='image'&&mask.referenceIndex===index))
    const refFacts=imageFacts.filter((_item,index)=>!(mask?.kind==='image'&&mask.referenceIndex===index))
    if(refs.length>(v.function==='video_outpainting'?0:1))return fail('bailian_vace_reference_count')
    refFacts.forEach(standardImage)
    if(refs.length)input.ref_images_url=refs.map(item=>item.image_url.url)
    if(v.function==='video_repainting'){
      if(!v.controlCondition)return fail('bailian_vace_control_required')
      parameters.control_condition=v.controlCondition
      if(v.strength!==undefined)parameters.strength=v.strength
    }else if(v.function==='video_edit'){
      const mf=mask!.kind==='image'?imageFacts[mask!.referenceIndex]:videoFacts[mask!.referenceIndex]
      if(!mf||mf.width!==source.width||mf.height!==source.height)return fail('bailian_vace_mask_mismatch')
      if(mask!.kind==='image'){
        input.mask_image_url=images[mask!.referenceIndex]!.image_url.url
        if(mask!.frameId!==undefined){
          if(mask!.frameId>source.framesPerSecond!*source.durationSeconds!+1)return fail('bailian_vace_mask_frame_invalid')
          input.mask_frame_id=mask!.frameId
        }
        if(v.maskType!==undefined)parameters.mask_type=v.maskType
        if(v.maskType==='fixed'&&(v.expandMode!==undefined||v.expandRatio!==undefined))return fail('bailian_vace_inactive_parameter')
        if(v.expandMode!==undefined)parameters.expand_mode=v.expandMode
        if(v.expandRatio!==undefined)parameters.expand_ratio=v.expandRatio
      }else{
        if(mf.framesPerSecond!==source.framesPerSecond||mf.durationSeconds!==source.durationSeconds||mf.mimeType!==source.mimeType||mask!.frameId!==undefined||v.maskType!==undefined||v.expandRatio!==undefined||v.expandMode!==undefined)return fail('bailian_vace_mask_mismatch')
        input.mask_video_url=videos[mask!.referenceIndex]!.video_url.url
      }
      if(v.controlCondition!==undefined){
        if(!['posebodyface','depth'].includes(v.controlCondition))return fail('bailian_vace_control_invalid')
        parameters.control_condition=v.controlCondition
      }
    }else if(v.function==='video_outpainting'){
      for(const [key,value] of Object.entries(v.outpaint??{}))parameters[key+'_scale']=value
    }
  }
  return {model:request.model,input,parameters}
}
