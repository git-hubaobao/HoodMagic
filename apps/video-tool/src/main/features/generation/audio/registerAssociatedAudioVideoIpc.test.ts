import { describe, expect, it, vi } from 'vitest'
import { ASSOCIATED_AUDIO_VIDEO_IPC } from '../../../../shared/ipc/associatedAudioVideo'
import type { AudioAssociatedVideoOutputService } from './AudioAssociatedVideoOutputService'
import { registerAssociatedAudioVideoIpc } from './registerAssociatedAudioVideoIpc'

function fixture(trusted = true) {
  const handlers = new Map<string, (...args: any[]) => Promise<unknown>>()
  const registrar = { handle: (channel: string, action: (...args: any[]) => Promise<unknown>) => { handlers.set(channel, action) }, removeHandler: vi.fn((channel: string) => handlers.delete(channel)) }
  const service = { export: vi.fn(async () => ({ cancelled: false })), reveal: vi.fn(async () => {}), saveToLibrary: vi.fn(async () => ({ entryId: 'entry-one' })) }
  const registration = registerAssociatedAudioVideoIpc(registrar as any, () => service as unknown as AudioAssociatedVideoOutputService, () => trusted)
  return { handlers, registrar, service, registration, event: { sender: { id: 1 } } }
}
describe('associated audio video IPC', () => {
  it('routes the exact selected target and disposes every isolated channel', async () => {
    const f = fixture(), target = { workflowId: 'workflow', nodeId: 'node', runId: 'run', parentArtifactId: 'audio', associatedArtifactId: 'video' }
    await expect(f.handlers.get(ASSOCIATED_AUDIO_VIDEO_IPC.exportAssociatedAudioVideo)!(f.event, target)).resolves.toEqual({ ok: true, value: { cancelled: false } })
    expect(f.service.export).toHaveBeenCalledWith(target)
    await expect(f.handlers.get(ASSOCIATED_AUDIO_VIDEO_IPC.revealAssociatedAudioVideo)!(f.event, target)).resolves.toEqual({ ok: true, value: undefined })
    f.registration.dispose()
    expect(f.handlers.size).toBe(0)
  })
  it('rejects untrusted or missing frames without touching files', async () => {
    const f = fixture(false)
    await expect(f.handlers.get(ASSOCIATED_AUDIO_VIDEO_IPC.exportAssociatedAudioVideo)!(f.event, {})).rejects.toThrow('Untrusted')
    const g = fixture()
    await expect(g.handlers.get(ASSOCIATED_AUDIO_VIDEO_IPC.revealAssociatedAudioVideo)!({ ...g.event, senderFrame: null }, {})).rejects.toThrow('Untrusted')
    expect(f.service.export).not.toHaveBeenCalled(); expect(g.service.reveal).not.toHaveBeenCalled()
  })
  it('rejects extra arguments and never leaks local paths or provider error details', async () => {
    const f = fixture()
    await expect(f.handlers.get(ASSOCIATED_AUDIO_VIDEO_IPC.exportAssociatedAudioVideo)!(f.event, {}, 'extra')).resolves.toEqual({ ok: false, error: { code: 'associated_audio_video_invalid' } })
    f.service.reveal.mockRejectedValueOnce(new Error('C:/private/secret-key media failed'))
    const reply = await f.handlers.get(ASSOCIATED_AUDIO_VIDEO_IPC.revealAssociatedAudioVideo)!(f.event, {})
    expect(reply).toEqual({ ok: false, error: { code: 'associated_audio_video_operation_failed' } })
  })
})
