import type { ProviderHttpClient, VideoGenerationRequest, VideoProviderConfig } from '@hoodmagic/video-core'
import { asRecord, VideoProviderError } from '../common'
import { callKlingOfficial } from './klingOfficialTransport'
import { requireOfficialVideoMedia, type OfficialVideoMedia } from './officialVideoMedia'
import type { VideoProviderCallOptions } from './types'

export type KlingSelectionPoint = Readonly<{ x: number; y: number }>
export type KlingSelectionSession = Readonly<{ sessionId: string; normalizedVideo: string; fps: number; originalDuration: number; width: number; height: number; totalFrames: number }>
/** Main-private proof, produced only by the scoped session service. */
export type KlingMultiElementsSubmission = Readonly<{ sessionId: string; sourceIdentity: string; selectionRevision: number; selected: boolean; previewed: boolean }>
const fail = (code = 'kling_edit_invalid'): never => { throw new VideoProviderError(code, 'Kling edit source, selection or response is invalid.') }
const id = (value: unknown): string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,256}$/u.test(value) ? value : fail()
const url = (value: unknown): string => {
  if (typeof value !== 'string' || value.length > 16384) return fail()
  let parsed: URL; try { parsed = new URL(value) } catch { return fail() }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash) return fail()
  return value
}
const number = (value: unknown, minimum: number, maximum: number): number =>
  typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum ? value : fail()
export const assertKlingSelectionVideo = (video: OfficialVideoMedia): void => {
  if (video.kind !== 'video' || !/^sha256:[a-f0-9]{64}$/u.test(video.contentIdentity) ||
      !['video/mp4','video/quicktime'].includes(video.mimeType) || !video.width || !video.height ||
      Math.min(video.width,video.height) < 720 || Math.max(video.width,video.height) > 2160 ||
      ![24,30,60].includes(video.framesPerSecond ?? 0) || !video.durationSeconds ||
      !((video.durationSeconds >= 2 && video.durationSeconds <= 5) || (video.durationSeconds >= 7 && video.durationSeconds <= 10))) fail('kling_edit_video_invalid')
}
export const buildKlingMultiElementsBody = (request: VideoGenerationRequest, proof?: KlingMultiElementsSubmission): Record<string, unknown> => {
  const settings = request.kling?.editSession
  if (request.provider !== 'kling' || request.model !== 'kling-multi-elements' || request.mode !== 'edit' || !settings || !proof ||
      settings.selectionRevision !== proof.selectionRevision || !id(proof.sessionId)) return fail('kling_edit_session_required')
  const video = requireOfficialVideoMedia(request,'video'); assertKlingSelectionVideo(video)
  if (proof.sourceIdentity !== video.contentIdentity || !['addition','swap','removal'].includes(settings.editMode) ||
      !['std','pro'].includes(settings.quality) || (settings.editMode !== 'addition' && (!proof.selected || !proof.previewed))) return fail('kling_edit_selection_required')
  if (request.generateAudio || request.tools?.length || request.returnLastFrame || request.seed !== undefined || request.attachments?.length ||
      request.editRange || request.draft || request.extendDirection || request.kling?.audio !== undefined || request.kling?.multiShot !== undefined || request.kling?.elements !== undefined ||
      request.content.some(item => item.type === 'audio_url') || ![5,10].includes(request.duration) ||
      (request.duration === 5 ? video.durationSeconds! > 5 : video.durationSeconds! < 7)) return fail('kling_edit_parameter_invalid')
  const images = request.content.filter(item => item.type === 'image_url')
  if (settings.editMode === 'addition' ? images.length < 1 || images.length > 2 : settings.editMode === 'swap' ? images.length !== 1 : images.length !== 0) return fail('kling_edit_image_count')
  const facts = (request as import('./officialVideoMedia').OfficialVideoGenerationRequest).providerMedia ?? []
  for (const image of images) {
    const fact = facts.find(f => f.kind === 'image' && f.url === image.image_url.url)
    if (!fact || !['image/jpeg','image/png'].includes(fact.mimeType) || fact.sizeBytes <= 0 || fact.sizeBytes > 10*1024*1024 ||
        !fact.width || !fact.height || Math.min(fact.width,fact.height) < 300 || fact.width/fact.height < .4 || fact.width/fact.height > 2.5) return fail('kling_edit_image_invalid')
  }
  const prompt = request.content.filter(item => item.type === 'text').map(item => item.text).join('\n')
    .replace(/@视频(\d+)/gu, '<<<video_$1>>>').replace(/@图片(\d+)/gu, '<<<image_$1>>>')
  const invalidAlias = [...prompt.matchAll(/<<<(video|image)_(\d+)>>>/gu)].some((match) => match[1] === 'video' ? Number(match[2]) !== 1 : Number(match[2]) < 1 || Number(match[2]) > images.length)
  if (invalidAlias || !prompt.trim() || prompt.length > 2500 || !prompt.includes('<<<video_1>>>') || images.some((_, i) => !prompt.includes('<<<image_'+(i+1)+'>>>')) ||
      (settings.negativePrompt !== undefined && settings.negativePrompt.length > 2500)) return fail('kling_edit_prompt_invalid')
  return { session_id: proof.sessionId, edit_mode: settings.editMode, ...(images.length ? {image_list: images.map(image => ({image:url(image.image_url.url)}))}:{}),
    prompt, ...(settings.negativePrompt ? {negative_prompt:settings.negativePrompt}:{}), mode:settings.quality, duration:String(request.duration),
    ...(request.watermark !== undefined ? {watermark_info:{enabled:request.watermark}}:{}) }
}
export const createKlingMultiElementsProvider = (client: ProviderHttpClient) => {
  const call = async (suffix: string, body: Record<string,unknown>, config: VideoProviderConfig, expected?: string, options?: VideoProviderCallOptions) => {
    const response = await callKlingOfficial(client,config.baseUrl,config.apiKey,'/v1/videos/multi-elements/'+suffix,body,options)
    const data = asRecord(response.data)
    if (data.status !== 0 || (expected && id(data.session_id) !== expected)) return fail('kling_edit_session_mismatch')
    return data
  }
  return {
    async initialize(video: OfficialVideoMedia, config: VideoProviderConfig, options?: VideoProviderCallOptions): Promise<KlingSelectionSession> {
      assertKlingSelectionVideo(video)
      const data = await call('init-selection',{video_url:url(video.url)},config,undefined,options)
      const sessionId = id(data.session_id), fps = number(data.fps,1,120), totalFrames = number(data.total_frame,1,1200)
      if (![24,30,60].includes(fps) || !Number.isInteger(totalFrames)) return fail()
      return {sessionId,normalizedVideo:url(data.normalized_video),fps,totalFrames,originalDuration:number(data.original_duration,1,100000),
        width:number(data.width,720,2160),height:number(data.height,720,2160)}
    },
    async selection(action: 'add'|'delete', sessionId: string, frameIndex: number, points: readonly KlingSelectionPoint[], config: VideoProviderConfig, options?: VideoProviderCallOptions): Promise<void> {
      id(sessionId)
      if (!['add','delete'].includes(action) || !Number.isSafeInteger(frameIndex) || frameIndex < 0 || points.length < 1 || points.length > 10 ||
          points.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1)) return fail('kling_edit_points_invalid')
      const data = await call(action+'-selection',{session_id:sessionId,frame_index:frameIndex,points:points.map(p=>({x:p.x,y:p.y}))},config,sessionId,options)
      if (asRecord(data.res).frame_index !== frameIndex) return fail('kling_edit_frame_mismatch')
    },
    async clear(sessionId: string, config: VideoProviderConfig, options?: VideoProviderCallOptions): Promise<void> {
      await call('clear-selection',{session_id:id(sessionId)},config,sessionId,options)
    },
    async preview(sessionId: string, config: VideoProviderConfig, options?: VideoProviderCallOptions): Promise<string> {
      const data = await call('preview-selection',{session_id:id(sessionId)},config,sessionId,options)
      return url(asRecord(data.res).video)
    },
  }
}
