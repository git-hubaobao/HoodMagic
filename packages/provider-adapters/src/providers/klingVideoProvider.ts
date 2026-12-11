import { klingVideoElements, klingVideoNativeSettings, type KlingResolvedVideoElement } from './klingVideoElements'
import { stringifyKlingElementRequest } from './klingElementProvider'
import {buildKlingO1Body} from './klingO1Video'
import {buildKlingMultiElementsBody,type KlingMultiElementsSubmission} from './klingMultiElementsProvider'
import type { ProviderHttpClient, VideoGenerationRequest, VideoTask, VideoTaskStatus } from '@hoodmagic/video-core'
import { asRecord, stringValue, VideoProviderError } from '../common'
import { FetchProviderHttpClient } from '../http/providerHttpClient'
import { assertAvatarMedia, requireOfficialVideoMedia, type OfficialVideoGenerationRequest } from './officialVideoMedia'
import { callKlingOfficial } from './klingOfficialTransport'
import type { VideoProviderAdapter, VideoProviderCallOptions } from './types'

const fail = (code: string): never => { throw new VideoProviderError(code, 'Kling video input or response is invalid.') }
const mediaUrl = (value: string): string => {
  let u: URL
  try { u = new URL(value) } catch { return fail('kling_media_invalid') }
  if (u.protocol !== 'https:' || u.username || u.password) return fail('kling_media_invalid')
  return value
}
export type KlingLipSyncSubmission = Readonly<{
  sessionId: string; faceId: string; soundFile: string
  audioStartMs: number; audioEndMs: number; insertAtMs: number
  soundVolume?: number; originalAudioVolume?: number
}>
export type KlingVideoProviderOptions = Readonly<{
  withMultiElements?: (request: OfficialVideoGenerationRequest, config: Parameters<VideoProviderAdapter['createTask']>[1], submit: (proof: KlingMultiElementsSubmission) => Promise<VideoTask>) => Promise<VideoTask>
  resolveElements?: (request: VideoGenerationRequest, config: Parameters<VideoProviderAdapter['createTask']>[1]) => Promise<readonly KlingResolvedVideoElement[]>

  prepareLipSync?: (request: VideoGenerationRequest, config: Parameters<VideoProviderAdapter['createTask']>[1], options?: VideoProviderCallOptions) => Promise<KlingLipSyncSubmission>
}>
export const klingVideoCreatePath = (model: string, mode: string): string => {
  if (model === 'kling-multi-elements' && mode === 'edit') return '/v1/videos/multi-elements'
  if (model === 'kling-video-o1' && ['text_only','first_frame','first_last_frame','reference','edit','extend'].includes(mode)) return '/v1/videos/omni-video'
  if (model === 'kling-avatar' && mode === 'avatar') return '/v1/videos/avatar/image2video'
  if (model === 'kling-lip-sync' && mode === 'lip_sync') return '/v1/videos/advanced-lip-sync'
  if (['kling-3.0','kling-2.6'].includes(model) && mode === 'motion_control') return '/motion-control/' + model
  if (model === 'kling-3.0-omni' && ['text_only', 'first_frame', 'first_last_frame', 'reference', 'edit'].includes(mode)) return '/omni-video/kling-3.0-omni'
  if (['kling-3.0', 'kling-3.0-turbo','kling-2.6','kling-2.5-turbo'].includes(model)) {
    if (mode === 'text_only') return '/text-to-video/' + model
    if (mode === 'first_frame' || (model !== 'kling-3.0-turbo' && mode === 'first_last_frame')) return '/image-to-video/' + model
  }
  return fail('kling_operation_unsupported')
}
export const buildKlingVideoRequestBody = (request: VideoGenerationRequest, lipSync?: KlingLipSyncSubmission, resolvedElements?: readonly KlingResolvedVideoElement[]): Record<string, unknown> => {
  klingVideoCreatePath(request.model, request.mode)
  if (request.model === 'kling-video-o1') return buildKlingO1Body(request, resolvedElements)
  const elements = klingVideoElements(request, resolvedElements)
  const nativeSettings = klingVideoNativeSettings(request)
  const images = request.content.filter(item => item.type === 'image_url')
  const videos = request.content.filter(item => item.type === 'video_url')
  const audios = request.content.filter(item => item.type === 'audio_url')
  const prompt = request.content.filter(item => item.type === 'text').map(item => item.text).join('\n')
  if (request.tools?.length || request.returnLastFrame || request.seed !== undefined || request.attachments?.length) return fail('kling_parameter_unsupported')
  const options = { ...(request.watermark !== undefined ? { watermark_info: { enabled: request.watermark } } : {}) }
  if (request.mode === 'avatar') {
    assertAvatarMedia(request)
    if (images.length !== 1 || audios.length !== 1 || videos.length || prompt.length > 2500) return fail('kling_avatar_input_invalid')
    return { image: mediaUrl(images[0]!.image_url.url), sound_file: mediaUrl(audios[0]!.audio_url.url), ...(prompt ? { prompt } : {}), mode: request.avatar?.quality ?? 'std', ...options }
  }
  if (request.mode === 'lip_sync') {
    if (!lipSync || videos.length !== 1 || audios.length !== 1 || images.length) return fail('kling_face_detection_required')
    if (!lipSync.sessionId || !lipSync.faceId || !Number.isSafeInteger(lipSync.audioStartMs) || !Number.isSafeInteger(lipSync.audioEndMs) || !Number.isSafeInteger(lipSync.insertAtMs) ||
        lipSync.audioStartMs < 0 || lipSync.audioEndMs - lipSync.audioStartMs < 2000 || lipSync.insertAtMs < 0 ||
        [lipSync.soundVolume, lipSync.originalAudioVolume].some(value => value !== undefined && (!Number.isFinite(value) || value < 0 || value > 2))) return fail('kling_lip_sync_range_invalid')
    return { session_id: lipSync.sessionId, face_choose: [{
      face_id: lipSync.faceId, sound_file: mediaUrl(lipSync.soundFile),
      sound_start_time: lipSync.audioStartMs, sound_end_time: lipSync.audioEndMs, sound_insert_time: lipSync.insertAtMs,
      ...(lipSync.soundVolume !== undefined ? { sound_volume: lipSync.soundVolume } : {}),
      ...(lipSync.originalAudioVolume !== undefined ? { original_audio_volume: lipSync.originalAudioVolume } : {}),
    }], ...options }
  }
  const media = (request as OfficialVideoGenerationRequest).providerMedia ?? []
  for (const item of images) {
    const image = media.find(fact => fact.kind === 'image' && fact.url === item.image_url.url)
    if (!image || !['image/jpeg','image/png'].includes(image.mimeType) || image.sizeBytes > 50 * 1024 * 1024 ||
        !image.width || !image.height || Math.min(image.width,image.height) < 300 || image.width/image.height < .4 || image.width/image.height > 2.5) return fail('kling_image_invalid')
  }
  if (['kling-3.0-turbo','kling-2.5-turbo'].includes(request.model) && request.generateAudio) return fail('kling_parameter_unsupported')
  if (videos.length) {
    const video = requireOfficialVideoMedia(request, 'video')
    const motion = request.mode === 'motion_control'
    const low = motion ? 340 : 700, high = motion ? 3850 : 4553
    const maxDuration = motion ? request.motionControl?.orientation === 'image' ? 10 : 30 : 15.5
    if (!['video/mp4','video/quicktime'].includes(video.mimeType) || video.sizeBytes > (motion ? 100 : 200) * 1024 * 1024 ||
        !video.width || !video.height || Math.min(video.width,video.height) < low || Math.max(video.width,video.height) > high ||
        !video.durationSeconds || video.durationSeconds < 3 || video.durationSeconds > maxDuration ||
        (!motion && (video.width*video.height > 8294400 || video.width/video.height < .4 || video.width/video.height > 2 || (request.kling?.audio ?? (request.generateAudio ? 'native' : 'off')) === 'native'))) return fail('kling_video_invalid')
  }
  if (audios.length || !prompt.trim() || prompt.length > (request.mode === 'motion_control' || request.model.startsWith('kling-2.') || request.model === 'kling-3.0-turbo' ? 2500 : 3072)) return fail('kling_input_invalid')
  const allowedResolutions = request.model === 'kling-3.0-turbo' || request.model.startsWith('kling-2.') || request.mode === 'motion_control' ? ['720p', '1080p'] : ['720p', '1080p', '4k']
  if (!allowedResolutions.includes(request.resolution)) return fail('kling_resolution_invalid')
  if (request.mode === 'motion_control') {
    if (images.length !== 1 || videos.length !== 1 || !request.motionControl || !['image', 'video'].includes(request.motionControl.orientation ?? '')) return fail('kling_motion_input_invalid')
    return { contents: [{ type: 'prompt', text: prompt }, { type: 'image', url: mediaUrl(images[0]!.image_url.url) }, { type: 'video', url: mediaUrl(videos[0]!.video_url.url) }],
      settings: { resolution: request.resolution, character_orientation: request.motionControl.orientation, audio: request.motionControl.keepOriginalSound === false ? 'off' : 'original' }, options }
  }
  if (request.model.startsWith('kling-2.') && (![5,10].includes(request.duration) || request.mode === 'first_last_frame' && request.resolution !== '1080p' || request.model === 'kling-2.6' && request.generateAudio && request.resolution !== '1080p')) return fail('kling_parameter_coupling_invalid')
  if (!Number.isInteger(request.duration) || request.duration < 3 || request.duration > 15) return fail('kling_duration_invalid')
  if (request.mode === 'text_only' && (images.length || videos.length || !['16:9','9:16','1:1'].includes(request.ratio))) return fail('kling_text_input_invalid')
  if (request.mode === 'first_frame' && (images.length !== 1 || videos.length)) return fail('kling_frame_input_invalid')
  if (request.mode === 'first_last_frame' && (images.length !== 2 || !images.some(i => i.role === 'first_frame') || !images.some(i => i.role === 'last_frame') || videos.length)) return fail('kling_frame_input_invalid')
  if (request.mode === 'edit' && videos.length !== 1) return fail('kling_edit_input_invalid')
  if (images.length > (videos.length ? 4 : 7) || videos.length > 1) return fail('kling_reference_limit')
  const settings = { resolution: request.resolution, duration: request.duration,
    ...(!['kling-3.0-turbo','kling-2.5-turbo'].includes(request.model) ? nativeSettings : {}),
    ...(['text_only','reference'].includes(request.mode) ? { aspect_ratio: request.ratio } : {}),
  }
  if (request.model !== 'kling-3.0-omni' && request.mode === 'text_only') return { prompt, settings, options }
  return { contents: [
    { type: 'prompt', text: prompt },
    ...images.map((image, i) => ({ type: image.role === 'reference_image' ? 'refer_image' : image.role ?? 'first_frame', url: mediaUrl(image.image_url.url), id: 'image_' + (i + 1) })),
    ...videos.map((video, i) => ({ type: request.mode === 'edit' ? 'base_video' : 'feature_video', url: mediaUrl(video.video_url.url), id: 'video_' + (i + 1) })),
    ...elements,
  ], settings, options }
}
const statuses: Record<string, VideoTaskStatus> = { submitted: 'queued', processing: 'running', succeed: 'succeeded', succeeded: 'succeeded', failed: 'failed' }
export const mapKlingVideoTask = (value: Record<string, unknown>, fallback: VideoTask): VideoTask => {
  const data = Array.isArray(value.data)
    ? asRecord(value.data.find(item => (asRecord(item).id ?? asRecord(item).task_id) === fallback.providerTaskId))
    : asRecord(value.data)
  const id = stringValue(data.id) ?? stringValue(data.task_id)
  if (!id || (fallback.providerTaskId && id !== fallback.providerTaskId)) return fail('kling_task_identity_mismatch')
  const rawStatus = stringValue(data.status) ?? stringValue(data.task_status) ?? 'submitted'
  const status = statuses[rawStatus] ?? 'unknown'
  const outputs = Array.isArray(data.outputs) ? data.outputs.filter(item => asRecord(item).type === 'video') : asRecord(data.task_result).videos
  const videoUrl = Array.isArray(outputs) ? stringValue(asRecord(outputs[0]).url) : undefined
  if (status === 'succeeded' && !videoUrl) return fail('kling_output_missing')
  const now = new Date().toISOString()
  return { ...fallback, provider: 'kling', providerTaskId: id, status, rawStatus, updatedAt: now,
    ...(videoUrl ? { videoUrl: mediaUrl(videoUrl) } : {}),
    ...(status === 'failed' ? { error: { code: 'kling_generation_failed', message: 'Kling video generation failed.' } } : {}),
    ...(['succeeded', 'failed'].includes(status) ? { completedAt: now } : {}) }
}
export const createKlingVideoProvider = (
  client: ProviderHttpClient = new FetchProviderHttpClient({ maxRedirects: 0 }), options: KlingVideoProviderOptions = {},
): VideoProviderAdapter => ({
  type: 'kling',
  async createTask(request, config, controls) {
    const path = klingVideoCreatePath(request.model, request.mode)
    if (request.model === 'kling-multi-elements') {
      if (!options.withMultiElements) return fail('kling_edit_session_required')
      return options.withMultiElements(request as OfficialVideoGenerationRequest, config, async proof => {
        const body = buildKlingMultiElementsBody(request, proof)
        const submissionId = (request as OfficialVideoGenerationRequest).editSessionSubmissionId
        if (!submissionId || !/^[A-Za-z0-9._:-]{1,256}$/u.test(submissionId)) return fail('kling_edit_submission_required')
        body.external_task_id = 'hm-' + submissionId
        const response = await callKlingOfficial(client, config.baseUrl, config.apiKey, path, body, controls)
        const taskId = stringValue(asRecord(response.data).task_id)
        if (!taskId) return fail('kling_task_identity_missing')
        const now = new Date().toISOString()
        return mapKlingVideoTask(response, { id: taskId, providerTaskId: taskId, provider:'kling', model:request.model, mode:'edit', status:'queued', createdAt:now, updatedAt:now })
      })
    }
    const lip = request.mode === 'lip_sync' ? await options.prepareLipSync?.(request, config, controls) : undefined
    const elements = request.kling?.elements?.length ? await options.resolveElements?.(request, config) : undefined
    const body = buildKlingVideoRequestBody(request, lip, elements)
    const response = await callKlingOfficial(client, config.baseUrl, config.apiKey, path, body, controls, request.model === 'kling-video-o1' ? stringifyKlingElementRequest : JSON.stringify)
    const data = asRecord(response.data), id = stringValue(data.id) ?? stringValue(data.task_id)
    if (!id) return fail('kling_task_identity_missing')
    const now = new Date().toISOString()
    return mapKlingVideoTask(response, { id, providerTaskId: id, model: request.model, provider: 'kling', status: 'queued', mode: request.mode, request, createdAt: now, updatedAt: now })
  },
  async getTask(id, config, previous, controls) {
    if (!/^[a-zA-Z0-9_-]+$/u.test(id)) return fail('kling_task_identity_invalid')
    const path = config.defaultModel === 'kling-multi-elements' ? '/v1/videos/multi-elements/' + id : config.defaultModel === 'kling-video-o1' ? '/v1/videos/omni-video/' + id : config.defaultModel === 'kling-avatar' ? '/v1/videos/avatar/image2video/' + id
      : config.defaultModel === 'kling-lip-sync' ? '/v1/videos/advanced-lip-sync/' + id : '/tasks?task_ids=' + encodeURIComponent(id)
    const response = await callKlingOfficial(client, config.baseUrl, config.apiKey, path, undefined, controls)
    const now = new Date().toISOString()
    return mapKlingVideoTask(response, previous ?? { id, providerTaskId: id, model: config.defaultModel, provider: 'kling', status: 'unknown', createdAt: now, updatedAt: now })
  },
  async cancelTask() { return fail('video_remote_cancel_unsupported') },
})
