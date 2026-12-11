import { describe, expect, it, vi } from 'vitest'
import { CHAT_AUDIO_CHANGED, CHAT_AUDIO_IPC, readChatAudioFailure } from '../shared/ipc/chatAudio'
import { createChatAudioApi } from './chatAudioApi'

describe('bounded Chat audio preload API', () => {
  it.each([undefined, {}, { ok: 'yes' }, { ok: false }, { ok: false, error: { code: 'C:/private', retryable: true, outcome: 'unknown' } }])('rejects an invalid envelope without exposing its payload: %j', async (reply) => {
    const api = createChatAudioApi({ invoke: vi.fn(async () => reply), on: vi.fn(), removeListener: vi.fn() })
    const error = await api.getChatAudioConfiguration().catch((error: unknown) => error)
    expect(readChatAudioFailure(error)).toEqual({ code: 'chat_audio_reply_invalid', retryable: true, outcome: 'unknown' })
    expect((error as Error).message).not.toContain('private')
  })
  it('wraps no-argument reads with null and keeps command objects unchanged', async () => {
    const ipc = { invoke: vi.fn(async () => ({ ok: true, value: undefined })), on: vi.fn(), removeListener: vi.fn() }
    const api = createChatAudioApi(ipc)
    await api.getChatAudioConfiguration()
    const request = { commandId: 'captured-command', workspaceItemId: 'chat-A', expectedDraftRevision: 8 }
    await api.submitChatAudio(request)
    expect(ipc.invoke.mock.calls).toEqual([[CHAT_AUDIO_IPC.getChatAudioConfiguration, null], [CHAT_AUDIO_IPC.submitChatAudio, request]])
  })
  it('does not leak Electron events and unsubscribes idempotently', () => {
    const ipc = { invoke: vi.fn(), on: vi.fn(), removeListener: vi.fn() }, callback = vi.fn()
    const stop = createChatAudioApi(ipc).onChatAudioChanged(callback)
    const receive = ipc.on.mock.calls[0]![1] as (event: unknown, owner: unknown) => void
    receive({ sender: 'private-electron-event' }, 'chat-A'); receive({}, { workspaceItemId: 'chat-B' }); receive({}, 'bad\u0000id')
    expect(callback).toHaveBeenCalledExactlyOnceWith('chat-A')
    stop(); stop(); receive({}, 'chat-B')
    expect(callback).toHaveBeenCalledOnce(); expect(ipc.removeListener).toHaveBeenCalledExactlyOnceWith(CHAT_AUDIO_CHANGED, receive)
  })
  it('exposes identity-only prompt/lyrics copy without arbitrary write or clipboard read', async () => {
    const ipc = { invoke: vi.fn(async () => ({ ok: true, value: undefined })), on: vi.fn(), removeListener: vi.fn() }
    const api = createChatAudioApi(ipc)
    const request = { workspaceItemId: 'chat-A', messageId: 'message-A', kind: 'lyrics' as const, runId: 'run-A' }
    expect(await api.copyChatAudioMessageContent(request)).toBeUndefined()
    expect(ipc.invoke).toHaveBeenCalledExactlyOnceWith(CHAT_AUDIO_IPC.copyChatAudioMessageContent, request)
    expect(api).not.toHaveProperty('readClipboard')
    expect(api).not.toHaveProperty('writeClipboardText')
  })
})
