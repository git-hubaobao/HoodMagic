import { WAN_GENERATION_CONTRACTS, parseVideoOperationParameters, type VideoGenerationRequest } from '@hoodmagic/video-core'
import { VideoProviderError } from '../common'
import type { OfficialVideoGenerationRequest, OfficialVideoMedia } from './officialVideoMedia'

const fail = (code: string): never => { throw new VideoProviderError(code, 'Wan video input is outside this exact model contract.') }
const validUrl = (value: string): string => {
  let url: URL
  try { url = new URL(value) } catch { return fail('bailian_media_url_invalid') }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.hash) return fail('bailian_media_url_invalid')
  return value
}
const factsFor = (request: VideoGenerationRequest, kind: OfficialVideoMedia['kind'], url: string): OfficialVideoMedia => {
  const values = (request as OfficialVideoGenerationRequest).providerMedia?.filter(value => value.kind === kind && value.url === url)
  if (values?.length !== 1 || !values[0]!.contentIdentity || !Number.isSafeInteger(values[0]!.sizeBytes) || values[0]!.sizeBytes <= 0)
    return fail('video_authoritative_media_required')
  return values[0]!
}
const sizeFor = (resolution: string, ratio: string): string => {
  const sizes: Record<string, Record<string, string>> = {
    '480p': { '16:9': '832*480', '9:16': '480*832', '1:1': '624*624' },
    '720p': { '16:9': '1280*720', '9:16': '720*1280', '1:1': '960*960', '4:3': '1088*832', '3:4': '832*1088' },
    '1080p': { '16:9': '1920*1080', '9:16': '1080*1920', '1:1': '1440*1440', '4:3': '1632*1248', '3:4': '1248*1632' },
  }
  return sizes[resolution]?.[ratio] ?? fail('bailian_ratio_invalid')
}
export const isBailianGenerationModel = (model: string): boolean => Object.hasOwn(WAN_GENERATION_CONTRACTS, model)
export const assertBailianGenerationRegion = (model: string, baseUrl: string): void => {
  const contract = WAN_GENERATION_CONTRACTS[model]
  if (contract?.region === 'cn-beijing' || model === 'wanx2.1-vace-plus') {
    const host = new URL(baseUrl).hostname
    if (host !== 'dashscope.aliyuncs.com' && !/^[a-zA-Z0-9-]+\.cn-beijing\.maas\.aliyuncs\.com$/u.test(host)) return fail('bailian_model_region_invalid')
  }
}
export const buildBailianGenerationBody = (request: VideoGenerationRequest): Record<string, unknown> => {
  if(!parseVideoOperationParameters(request as unknown as Record<string,unknown>))return fail('bailian_parameters_invalid')
  const spec = WAN_GENERATION_CONTRACTS[request.model]
  if (!spec || !spec.modes.includes(request.mode)) return fail('bailian_model_operation_unsupported')
  if (!spec.resolutions.includes(request.resolution) || !Number.isInteger(request.duration) || request.duration < spec.minimum || request.duration > spec.maximum ||
      (spec.durationOptions && !spec.durationOptions.includes(request.duration))) return fail('bailian_parameters_invalid')
  if (request.returnLastFrame || request.tools?.length || request.attachments?.length || request.providerAttachments?.length || request.callbackUrl ||
      request.avatar || request.lipSync || request.motionControl || request.generateAudio && spec.audio === 'none') return fail('bailian_operation_unsupported')
  if (request.seed !== undefined && (!Number.isInteger(request.seed) || request.seed < 0 || request.seed > 2147483647)) return fail('bailian_seed_invalid')
  const prompt = request.content.filter(item => item.type === 'text').map(item => item.text).join('\n')
  if (prompt.length > spec.promptMaximum || (['text','reference26','reference27'].includes(spec.kind) && !prompt.trim())) return fail('bailian_prompt_invalid')
  const images = request.content.filter(item => item.type === 'image_url'), videos = request.content.filter(item => item.type === 'video_url'), audios = request.content.filter(item => item.type === 'audio_url')
  if (images.length > spec.images || videos.length > spec.videos || audios.length > spec.audios) return fail('bailian_media_combination_invalid')
  for (const image of images) {
    const url = image.image_url.url
    const inline = request.model === 'wan2.7-r2v' && url.startsWith('data:')
    const facts = factsFor(request, 'image', inline ? url : validUrl(url))
    if (inline) {
      const prefix = 'data:' + facts.mimeType + ';base64,'
      const payload = url.slice(prefix.length)
      const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0
      if (!url.startsWith(prefix) || facts.sizeBytes > 20 * 1024 * 1024 ||
          payload.length % 4 || payload.length / 4 * 3 - padding !== facts.sizeBytes ||
          !/^[A-Za-z0-9+/]+={0,2}$/u.test(payload)) return fail('bailian_media_url_invalid')
    }
    const legacy = spec.kind === 'frames' || request.model.startsWith('wan2.1-') || request.model.startsWith('wanx2.1-') || request.model.startsWith('wan2.2-')
    if (!['image/jpeg','image/png','image/bmp','image/webp'].includes(facts.mimeType) || facts.sizeBytes > (legacy ? 10 : 20) * 1024 * 1024 ||
        !facts.width || !facts.height || facts.width < 240 || facts.height < 240 || facts.width > 8000 || facts.height > 8000 ||
        (request.model.startsWith('wan2.7-') && (facts.width / facts.height < 1/8 || facts.width / facts.height > 8))) return fail('bailian_image_invalid')
  }
  for (const video of videos) {
    const facts = factsFor(request, 'video', validUrl(video.video_url.url))
    const minimum = spec.kind === 'image27' ? 2 : 1, maximum = spec.kind === 'image27' ? 10 : 30
    if (!['video/mp4','video/quicktime'].includes(facts.mimeType) || facts.sizeBytes > 100 * 1024 * 1024 || !facts.durationSeconds ||
        facts.durationSeconds < minimum || facts.durationSeconds > maximum || !facts.width || !facts.height ||
        (spec.kind !== 'reference26' && (facts.width < 240 || facts.height < 240 || facts.width > 4096 || facts.height > 4096 || facts.width / facts.height < 1/8 || facts.width / facts.height > 8)))
      return fail('bailian_video_invalid')
    if (spec.kind === 'image27' && request.duration <= facts.durationSeconds) return fail('bailian_extension_duration_invalid')
  }
  for (const audio of audios) {
    const facts = factsFor(request, 'audio', validUrl(audio.audio_url.url))
    if (!['audio/mpeg','audio/wav','audio/x-wav'].includes(facts.mimeType) || facts.sizeBytes > 15 * 1024 * 1024 || !facts.durationSeconds ||
        facts.durationSeconds < (spec.kind === 'reference27' ? 1 : request.model.startsWith('wan2.7-') ? 2 : 3) || facts.durationSeconds > (spec.kind === 'reference27' ? 10 : 30)) return fail('bailian_audio_invalid')
  }
  const extra = request.bailian
  const allowed = spec.kind === 'reference26' ? ['negativePrompt','shotType'] : ['negativePrompt','promptExtend', ...(spec.kind === 'reference27' ? ['reference'] : []), ...(['wan2.6-t2v','wan2.6-i2v','wan2.6-i2v-flash'].includes(request.model) ? ['shotType'] : [])]
  if (extra && Object.keys(extra).some(key => !allowed.includes(key))) return fail('bailian_parameter_unsupported')
  if (extra?.negativePrompt !== undefined && extra.negativePrompt.length > 500 || extra?.shotType !== undefined && !['single','multi'].includes(extra.shotType) ||
      extra?.shotType !== undefined && extra.promptExtend === false && spec.kind !== 'reference26') return fail('bailian_parameters_invalid')
  const input: Record<string, unknown> = { ...(prompt ? { prompt } : {}), ...(extra?.negativePrompt !== undefined ? { negative_prompt:extra.negativePrompt } : {}) }
  const parameters: Record<string, unknown> = {
    ...(extra?.promptExtend !== undefined ? { prompt_extend:extra.promptExtend } : {}),
    ...(extra?.shotType !== undefined ? { shot_type:extra.shotType } : {}),
    duration: request.duration, ...(request.seed !== undefined ? { seed: request.seed } : {}),
    ...(request.watermark !== undefined ? { watermark: request.watermark } : {}),
    ...(spec.audio === 'toggle' ? { audio: request.generateAudio } : {}),
  }
  if (audios.length && spec.audio === 'toggle' && !request.generateAudio) return fail('bailian_driving_audio_disabled')
  if (spec.kind === 'text') {
    if (images.length || videos.length || (request.mode === 'text_only' && audios.length) || (request.mode === 'reference' && audios.length !== 1)) return fail('bailian_media_combination_invalid')
    if (request.model.startsWith('wan2.7-')) { parameters.resolution = request.resolution.toUpperCase(); parameters.ratio = request.ratio }
    else parameters.size = sizeFor(request.resolution, request.ratio)
    if (audios.length) input.audio_url = audios[0]!.audio_url.url
  } else if (spec.kind === 'first') {
    if (images.length !== 1 || videos.length || (request.mode === 'reference' && audios.length !== 1) || (request.mode === 'first_frame' && audios.length)) return fail('bailian_media_combination_invalid')
    input.img_url = images[0]!.image_url.url
    if (audios.length) input.audio_url = audios[0]!.audio_url.url
    parameters.resolution = request.resolution.toUpperCase()
  } else if (spec.kind === 'frames') {
    if (images.length !== 2 || videos.length || audios.length || images[0]!.role !== 'first_frame' || images[1]!.role !== 'last_frame') return fail('bailian_media_combination_invalid')
    input.first_frame_url = images[0]!.image_url.url; input.last_frame_url = images[1]!.image_url.url
    parameters.resolution = request.resolution.toUpperCase()
  } else if (spec.kind === 'image27') {
    if (videos.length) {
      if (request.mode !== 'extend' || videos.length !== 1 || images.length > 1 || audios.length) return fail('bailian_media_combination_invalid')
      input.media = [{ type: 'first_clip', url: videos[0]!.video_url.url }, ...images.map(item => ({ type: 'last_frame', url: item.image_url.url }))]
    } else {
      if (images.length < 1 || images.length > 2 || request.mode === 'extend' ||
          (request.mode === 'first_frame' && (images.length !== 1 || audios.length)) || (request.mode === 'first_last_frame' && (images.length !== 2 || audios.length)) ||
          (request.mode === 'reference' && audios.length !== 1)) return fail('bailian_media_combination_invalid')
      input.media = [...images.map((item,index) => ({ type: index === 0 ? 'first_frame' : 'last_frame', url: item.image_url.url })), ...audios.map(item => ({ type: 'driving_audio', url: item.audio_url.url }))]
    }
    parameters.resolution = request.resolution.toUpperCase()
  } else {
    const selectedFirst = extra?.reference?.firstFrameImageIndex
    const referenceCount = images.length + videos.length - (selectedFirst === undefined ? 0 : 1)
    if (referenceCount < 1 || referenceCount > 5 || spec.kind === 'reference26' && audios.length || spec.kind === 'reference27' && videos.length && request.duration > 10) return fail('bailian_media_combination_invalid')
    if (selectedFirst !== undefined && (!images[selectedFirst] || request.ratio !== 'adaptive')) return fail('bailian_reference_first_frame_invalid')
    const voices = extra?.reference?.voices ?? []
    const usedAudio = new Set<number>()
    for (const voice of voices) {
      if (!(voice.mediaKind === 'image' ? images[voice.referenceIndex] : videos[voice.referenceIndex]) || !audios[voice.audioIndex] ||
          voice.mediaKind === 'image' && voice.referenceIndex === selectedFirst) return fail('bailian_reference_voice_target_invalid')
      usedAudio.add(voice.audioIndex)
    }
    if (usedAudio.size !== audios.length) return fail('bailian_reference_voice_binding_required')
    let imageIndex = 0, videoIndex = 0
    const ordered = request.content.filter(item => item.type === 'image_url' || item.type === 'video_url').map(item => {
      const kind = item.type === 'image_url' ? 'image' : 'video'
      const index = kind === 'image' ? imageIndex++ : videoIndex++
      const voice = voices.find(value => value.mediaKind === kind && value.referenceIndex === index)
      return {
        type: kind === 'image' ? index === selectedFirst ? 'first_frame' : 'reference_image' : 'reference_video',
        url: item.type === 'image_url' ? item.image_url.url : item.video_url.url,
        ...(voice ? {reference_voice:audios[voice.audioIndex]!.audio_url.url} : {}),
      }
    })
    if (spec.kind === 'reference26') { input.reference_urls = ordered.map(item => item.url); parameters.size = sizeFor(request.resolution,request.ratio) }
    else { input.media = ordered; parameters.resolution = request.resolution.toUpperCase(); if(selectedFirst === undefined) parameters.ratio = request.ratio }
  }
  if ('ratio' in parameters && !['16:9','9:16','1:1','4:3','3:4'].includes(request.ratio)) return fail('bailian_ratio_invalid')
  return { model: request.model, input, parameters }
}
