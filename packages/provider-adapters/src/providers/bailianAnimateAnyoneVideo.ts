import { parseVideoOperationParameters, type VideoGenerationRequest } from '@hoodmagic/video-core'
import { asRecord, VideoProviderError } from '../common'
import { requireOfficialVideoMedia } from './officialVideoMedia'
export type AnimateAnyoneTemplate = Readonly<{ templateId: string; durationSeconds: number; sourceContentIdentity: string }>
const fail = (code: string): never => { throw new VideoProviderError(code, 'AnimateAnyone requires a current scoped action template and a valid detected portrait.') }
export const buildAnimateAnyonePlan = (request: VideoGenerationRequest, template: AnimateAnyoneTemplate | undefined, baseUrl: string) => {
  const host = new URL(baseUrl).hostname
  if (host !== 'dashscope.aliyuncs.com' && !/^[a-zA-Z0-9-]+\.cn-beijing\.maas\.aliyuncs\.com$/u.test(host)) return fail('bailian_model_region_invalid')
  if (!parseVideoOperationParameters(request as unknown as Record<string, unknown>) || request.model !== 'animate-anyone-gen2' || request.mode !== 'first_frame' ||
    request.tools?.length || request.seed !== undefined || request.returnLastFrame || request.generateAudio || request.watermark ||
    request.avatar || request.motionControl || request.lipSync || request.kling || request.primarySource || request.annotationDocument ||
    request.annotationPrompt || request.attachments?.length || request.providerResources?.length || request.outputFormat === 'mov' ||
    !request.bailian?.animateAnyone || Object.keys(request.bailian).some(key => key !== 'animateAnyone') ||
    request.content.filter(item => item.type !== 'text').length !== 1 || request.resolution !== '720p') return fail('bailian_animate_anyone_parameters_invalid')
  if (!template || !/^[a-zA-Z0-9._:-]{1,256}$/u.test(template.templateId) || !/^sha256:[a-f0-9]{64}$/u.test(template.sourceContentIdentity) ||
    !Number.isFinite(template.durationSeconds) || template.durationSeconds < 2 || template.durationSeconds > 60) return fail('bailian_animate_anyone_template_required')
  const image = requireOfficialVideoMedia(request, 'image')
  if (!['image/jpeg','image/png','image/bmp'].includes(image.mimeType) || image.sizeBytes >= 5*1024*1024 ||
    !image.width || !image.height || Math.max(image.width,image.height) > 4096 || image.width/image.height > 2) return fail('bailian_animate_anyone_image_invalid')
  const url = new URL(image.url)
  if (!['https:','http:'].includes(url.protocol) || url.username || url.password || url.hash) return fail('bailian_media_url_invalid')
  const parameters = request.bailian.animateAnyone
  return {
    detection: {model:'animate-anyone-detect-gen2',input:{image_url:image.url}},
    payload: {model:request.model,input:{image_url:image.url,template_id:template.templateId},
      parameters:{...(parameters.useReferenceImageBackground === undefined ? {} : {use_ref_img_bg:parameters.useReferenceImageBackground}),
        ...(parameters.videoRatio === undefined ? {} : {video_ratio:parameters.videoRatio})}},
  }
}
export const assertAnimateAnyoneDetection = (value: unknown): void => {
  const output = asRecord(asRecord(value).output)
  if (output.check_pass !== true || !['half','full'].includes(String(output.bodystyle))) fail('bailian_animate_anyone_detection_failed')
}
