import { parseKlingVideoParameters } from '@hoodmagic/video-core'
import type { VideoGenerationRequest } from '@hoodmagic/video-core'
import { VideoProviderError } from '../common'
export type KlingResolvedVideoElement = Readonly<{ elementId: string; referenceType: 'image_refer' | 'video_refer' }>
const fail = (): never => { throw new VideoProviderError('kling_element_scope_or_combination_invalid', 'Kling elements must be current scoped resources compatible with this operation.') }
export const klingVideoElements = (request: VideoGenerationRequest, resolved: readonly KlingResolvedVideoElement[] = []): readonly Record<string, string>[] => {
  const parameters = request.kling
  if (parameters && !parseKlingVideoParameters(parameters)) return fail()
  const selected = parameters?.elements ?? []
  if (resolved.length !== selected.length || resolved.some(item => !/^[a-zA-Z0-9_-]{1,256}$/u.test(item.elementId) || !['image_refer', 'video_refer'].includes(item.referenceType))) return fail()
  if (!selected.length) return []
  if (request.model === 'kling-video-o1') {
    const images=request.content.filter(item=>item.type==='image_url').length, videos=request.content.filter(item=>item.type==='video_url').length
    if(!['reference','edit','extend'].includes(request.mode)||resolved.some(item=>item.referenceType!=='image_refer'||!/^[1-9][0-9]{0,18}$/u.test(item.elementId)||BigInt(item.elementId)>9223372036854775807n)||images+resolved.length>(videos?4:7))return fail()
    return resolved.map((item,index)=>({type:'element',element_id:item.elementId,id:selected[index]!.alias}))
  }
  const frame = ['first_frame', 'first_last_frame'].includes(request.mode)
  const omni = request.model === 'kling-3.0-omni'
  if ((!omni && !(request.model === 'kling-3.0' && frame)) || !['first_frame', 'first_last_frame', 'reference', 'edit'].includes(request.mode)) return fail()
  const imageCount = request.content.filter(item => item.type === 'image_url').length
  const videoCount = request.content.filter(item => item.type === 'video_url').length
  const imageElements = resolved.filter(item => item.referenceType === 'image_refer').length
  const videoElements = resolved.length - imageElements
  if (!omni && videoElements) return fail()
  if (frame) {
    if (resolved.length > 3) return fail()
  } else if (videoCount) {
    if (videoElements > 1 || videoElements && (imageElements || imageCount) || imageCount + imageElements > 4) return fail()
  } else if (videoElements > 3 || imageCount + imageElements > (videoElements ? 4 : 7)) return fail()
  return resolved.map((item, index) => ({ type: 'element', element_id: item.elementId, id: selected[index]!.alias }))
}
export const klingVideoNativeSettings = (request: VideoGenerationRequest): Readonly<{ audio: 'native' | 'original' | 'off'; multi_shot?: boolean }> => {
  const parameters = request.kling
  if (parameters && !parseKlingVideoParameters(parameters)) return fail()
  const active = request.model === 'kling-3.0-omni' || request.model === 'kling-3.0' && ['text_only', 'first_frame', 'first_last_frame'].includes(request.mode)
  if (!active && parameters && Object.keys(parameters).length) return fail()
  const audio = parameters?.audio ?? (request.generateAudio ? 'native' : 'off')
  const hasVideo = request.content.some(item => item.type === 'video_url')
  if (audio === 'original' && !(request.model === 'kling-3.0-omni' && request.mode === 'edit' && hasVideo)) return fail()
  if (hasVideo && request.model === 'kling-3.0-omni') {
    if (request.mode === 'edit') {
      if (audio === 'native' || parameters?.multiShot === true) return fail()
      return { audio, multi_shot: false }
    }
    if (audio !== 'off' || parameters?.multiShot === false) return fail()
    return { audio, multi_shot: true }
  }
  return { audio, ...(parameters?.multiShot === undefined ? {} : { multi_shot: parameters.multiShot }) }
}
