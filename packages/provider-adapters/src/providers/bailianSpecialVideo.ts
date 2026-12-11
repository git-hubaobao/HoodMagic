import type { VideoGenerationRequest } from '@hoodmagic/video-core'
import { VideoProviderError } from '../common'
import { assertAvatarMedia, requireOfficialVideoMedia } from './officialVideoMedia'
const fail = (code: string): never => { throw new VideoProviderError(code, 'Bailian video input is invalid.') }
export const BAILIAN_SPECIAL_VIDEO_MODELS = ['wan2.2-s2v','wan2.2-animate-move','wan2.2-animate-mix','happyhorse-1.0-t2v','happyhorse-1.1-t2v','happyhorse-1.0-i2v','happyhorse-1.1-i2v','happyhorse-1.0-r2v','happyhorse-1.1-r2v','happyhorse-1.0-video-edit'] as const
export const buildBailianSpecialVideoBody = (request: VideoGenerationRequest): Record<string, unknown> => {
  const images = request.content.filter(i => i.type === 'image_url'), videos = request.content.filter(i => i.type === 'video_url'), audios = request.content.filter(i => i.type === 'audio_url')
  const prompt = request.content.filter(i => i.type === 'text').map(i => i.text).join('\n')
  if (request.returnLastFrame || request.tools?.length || request.attachments?.length) return fail('bailian_operation_unsupported')
  for (const item of request.content) {
    if (item.type === 'text') continue
    const url = item.type === 'image_url' ? item.image_url.url : item.type === 'video_url' ? item.video_url.url : item.audio_url.url
    let parsed: URL
    try { parsed = new URL(url) } catch { return fail('bailian_media_invalid') }
    if (!['https:','http:'].includes(parsed.protocol) || parsed.username || parsed.password) return fail('bailian_media_invalid')
  }
  if (request.model === 'wan2.2-s2v') {
    if (request.avatar?.quality || request.motionControl || request.lipSync || request.mode !== 'avatar' || images.length !== 1 || audios.length !== 1 || videos.length || !['480p','720p'].includes(request.resolution)) return fail('bailian_avatar_input_invalid')
    assertAvatarMedia(request)
    return {model: request.model,input:{image_url:images[0]!.image_url.url,audio_url:audios[0]!.audio_url.url},parameters:{resolution:request.resolution.toUpperCase()}}
  }
  if (['wan2.2-animate-move','wan2.2-animate-mix'].includes(request.model)) {
    if (request.mode !== 'motion_control' || images.length !== 1 || videos.length !== 1 || audios.length) return fail('bailian_motion_input_invalid')
    const image=requireOfficialVideoMedia(request,'image'),video=requireOfficialVideoMedia(request,'video')
    if (request.motionControl?.orientation || request.motionControl?.keepOriginalSound !== undefined || request.avatar || request.lipSync || request.seed !== undefined || request.generateAudio ||
        !['image/jpeg','image/png','image/bmp','image/webp'].includes(image.mimeType) || image.sizeBytes>5*1024*1024 ||
        !image.width || !image.height || Math.min(image.width,image.height)<200 || Math.max(image.width,image.height)>4096 || image.width/image.height<1/3 || image.width/image.height>3 ||
        !['video/mp4','video/quicktime','video/x-msvideo'].includes(video.mimeType) || video.sizeBytes>200*1024*1024 || !video.durationSeconds || video.durationSeconds<2 || video.durationSeconds>30 ||
        !video.width || !video.height || Math.min(video.width,video.height)<200 || Math.max(video.width,video.height)>2048) return fail('bailian_motion_media_invalid')
    return {model:request.model,input:{image_url:images[0]!.image_url.url,video_url:videos[0]!.video_url.url,watermark:request.watermark ?? false},parameters:{check_image:true,mode:request.motionControl?.quality === 'pro' ? 'wan-pro':'wan-std'}}
  }
  const kind = request.model.endsWith('-t2v') ? 'text_only' : request.model.endsWith('-i2v') ? 'first_frame' : request.model.endsWith('-r2v') ? 'reference' : request.model === 'happyhorse-1.0-video-edit' ? 'edit' : undefined
  if (!kind || kind !== request.mode || !prompt.trim() || prompt.length > 5000 || audios.length ||
      request.seed !== undefined && (!Number.isInteger(request.seed) || request.seed < 0 || request.seed > 2147483647)) return fail('bailian_happyhorse_input_invalid')
  if (!['480p','720p','1080p'].includes(request.resolution) || (kind === 'edit' && request.resolution === '480p')) return fail('bailian_resolution_invalid')
  if (kind !== 'edit' && (!Number.isInteger(request.duration) || request.duration < 3 || request.duration > 15)) return fail('bailian_duration_invalid')
  if ((kind === 'text_only' && (images.length || videos.length)) || (kind === 'first_frame' && (images.length !== 1 || videos.length)) ||
      (kind === 'reference' && (images.length < 1 || images.length > 9 || videos.length)) || (kind === 'edit' && (videos.length !== 1 || images.length > 5))) return fail('bailian_happyhorse_media_invalid')
  const media = [...images.map(i=>({type:kind === 'first_frame'?'first_frame':'reference_image',url:i.image_url.url})),...videos.map(i=>({type:'video',url:i.video_url.url}))]
  return {model:request.model,input:{prompt,...(media.length?{media}:{})},parameters:{
    resolution:request.resolution.toUpperCase(),...(kind!=='edit'?{duration:request.duration}:{}),
    ...(['text_only','reference'].includes(kind)?{ratio:request.ratio}:{}),
    ...(request.seed!==undefined?{seed:request.seed}:{}),...(request.watermark!==undefined?{watermark:request.watermark}:{}),
  }}
}
