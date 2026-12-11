import { ASSOCIATED_AUDIO_VIDEO_IPC, type AssociatedAudioVideoApi, type AssociatedAudioVideoReply } from '../shared/ipc/associatedAudioVideo'

export function createAssociatedAudioVideoApi(ipc: { invoke(channel: string, value: unknown): Promise<unknown> }): AssociatedAudioVideoApi {
  const invoke = async <T>(channel: string, value: unknown): Promise<T> => {
    const reply = await ipc.invoke(channel, value) as AssociatedAudioVideoReply<T>
    if (!reply || typeof reply !== 'object' || typeof reply.ok !== 'boolean') throw new Error('associated_audio_video_reply_invalid')
    if (!reply.ok) {
      const code = typeof reply.error?.code === 'string' && /^[a-z][a-z0-9_]{0,95}$/u.test(reply.error.code)
        ? reply.error.code : 'associated_audio_video_operation_failed'
      throw Object.assign(new Error(code), { code })
    }
    return reply.value
  }
  return Object.freeze({
    exportAssociatedAudioVideo: (request) => invoke<{ cancelled: boolean }>(ASSOCIATED_AUDIO_VIDEO_IPC.exportAssociatedAudioVideo, request),
    revealAssociatedAudioVideo: (request) => invoke<void>(ASSOCIATED_AUDIO_VIDEO_IPC.revealAssociatedAudioVideo, request),
    saveAssociatedAudioVideoToLibrary: (request) => invoke<{ entryId: string }>(ASSOCIATED_AUDIO_VIDEO_IPC.saveAssociatedAudioVideoToLibrary, request),
  } satisfies AssociatedAudioVideoApi)
}
