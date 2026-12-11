import { describe, expect, it, vi } from 'vitest'
import { ASSOCIATED_AUDIO_VIDEO_IPC } from '../shared/ipc/associatedAudioVideo'
import { createAssociatedAudioVideoApi } from './associatedAudioVideoApi'

describe('associated audio video preload', () => {
  const target = { workflowId: 'workflow', nodeId: 'node', runId: 'run', parentArtifactId: 'audio', associatedArtifactId: 'video' }
  it('keeps result ownership intact on every bridge method', async () => {
    const invoke = vi.fn(async () => ({ ok: true, value: { entryId: 'entry' } }))
    const api = createAssociatedAudioVideoApi({ invoke })
    await api.exportAssociatedAudioVideo(target)
    await api.revealAssociatedAudioVideo(target)
    const request = { ...target, operationId: 'save', title: 'Video', folderId: null }
    await expect(api.saveAssociatedAudioVideoToLibrary(request)).resolves.toEqual({ entryId: 'entry' })
    expect(invoke.mock.calls).toEqual([
      [ASSOCIATED_AUDIO_VIDEO_IPC.exportAssociatedAudioVideo, target],
      [ASSOCIATED_AUDIO_VIDEO_IPC.revealAssociatedAudioVideo, target],
      [ASSOCIATED_AUDIO_VIDEO_IPC.saveAssociatedAudioVideoToLibrary, request],
    ])
  })
  it('handles malformed replies and only exposes safe structured error codes', async () => {
    const invoke = vi.fn<any>().mockResolvedValueOnce(null).mockResolvedValueOnce({ ok: false, error: { code: 'C:/private/secret' } }).mockResolvedValueOnce({ ok: false, error: { code: 'associated_audio_video_unavailable' } })
    const api = createAssociatedAudioVideoApi({ invoke })
    await expect(api.revealAssociatedAudioVideo(target)).rejects.toThrow('associated_audio_video_reply_invalid')
    await expect(api.revealAssociatedAudioVideo(target)).rejects.toThrow('associated_audio_video_operation_failed')
    await expect(api.revealAssociatedAudioVideo(target)).rejects.toMatchObject({ code: 'associated_audio_video_unavailable' })
  })
})
