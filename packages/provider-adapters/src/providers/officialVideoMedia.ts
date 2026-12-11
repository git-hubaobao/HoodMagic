import type { VideoGenerationRequest } from '@hoodmagic/video-core'
import { VideoProviderError } from '../common'
export type OfficialVideoMedia = Readonly<{ kind: 'image' | 'video' | 'audio'; url: string; contentIdentity: string; mimeType: string; sizeBytes: number; width?: number; height?: number; durationSeconds?: number; framesPerSecond?: number; frameCount?: number; hasAudio?: boolean; audioCodec?: string; codec?: string; generatedBy?: Readonly<{provider:string;model:string;accountScope:string;generatedAt:string}> }>
/** Main-only authoritative facts; never accepted by the public request parser. */
export type OfficialVideoGenerationRequest = VideoGenerationRequest & { providerMedia?: readonly OfficialVideoMedia[]; editSessionOwner?: string; editSessionSubmissionId?: string }
export const requireOfficialVideoMedia = (request: VideoGenerationRequest, kind: OfficialVideoMedia['kind']): OfficialVideoMedia => {
  const entries = (request as OfficialVideoGenerationRequest).providerMedia?.filter(item => item.kind === kind)
  if (entries?.length !== 1 || !entries[0]!.contentIdentity || !Number.isFinite(entries[0]!.sizeBytes) || entries[0]!.sizeBytes <= 0)
    throw new VideoProviderError('video_authoritative_media_required', 'Authoritative source media is required.')
  const urls=request.content.flatMap(item=>item.type===kind+'_url'?[item.type==='image_url'?item.image_url.url:item.type==='video_url'?item.video_url.url:item.type==='audio_url'?item.audio_url.url:'']:[])
  if(urls.length!==1||urls[0]!==entries[0]!.url) throw new VideoProviderError('video_authoritative_media_required','Authoritative source identity does not match the request.')
  return entries[0]!
}
export const assertAvatarMedia = (request: VideoGenerationRequest): void => {
  const image = requireOfficialVideoMedia(request, 'image'), audio = requireOfficialVideoMedia(request, 'audio')
  const wan = request.model === 'wan2.2-s2v'
  const min = wan ? 400 : 300, max = wan ? 7000 : Number.MAX_SAFE_INTEGER
  if (!['image/jpeg','image/png', ...(wan ? ['image/bmp','image/webp'] : [])].includes(image.mimeType) ||
      !image.width || !image.height || image.width < min || image.height < min || image.width > max || image.height > max ||
      (!wan && (image.sizeBytes > 10 * 1024 * 1024 || image.width / image.height < 0.4 || image.width / image.height > 2.5)) ||
      !['audio/mpeg','audio/wav','audio/x-wav', ...(!wan ? ['audio/mp4','audio/aac','audio/x-m4a'] : [])].includes(audio.mimeType) ||
      audio.sizeBytes >= (wan ? 15 : 5) * 1024 * 1024 || !audio.durationSeconds || audio.durationSeconds < (wan ? 0 : 2) ||
      (wan ? audio.durationSeconds >= 20 : audio.durationSeconds > 300))
    throw new VideoProviderError('video_avatar_media_invalid', 'Portrait or driving audio is outside the service limits.')
}
