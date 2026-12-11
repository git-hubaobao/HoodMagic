import { afterEach, describe, expect, it, vi } from 'vitest'
import { createChatAudioApi } from '../../../preload/chatAudioApi'
import { CHAT_AUDIO_IPC } from '../../../shared/ipc/chatAudio'
import type { ChatAudioApi, ChatAudioMessageTarget } from '../../../shared/workbench/chatAudio'
import { chatAudioFixture } from './ChatAudioTestFixture'
import { type ChatAudioIpcRegistrar, type ChatAudioIpcServices, registerChatAudioIpc } from './registerChatAudioIpc'

type CopyRequest = ChatAudioMessageTarget & ({ kind: 'prompt' } | { kind: 'lyrics'; runId: string })
type CopyApi = ChatAudioApi & { copyChatAudioMessageContent(request: CopyRequest): Promise<void> }
const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close()
})

async function fixture() {
  const temporaryDirectory = `${process.cwd()}/../../tmp/chat-media-ui-20261004`
  const f = await chatAudioFixture({ temporaryDirectory })
  cleanups.push(() => f.close())
  type Handler = Parameters<ChatAudioIpcRegistrar['handle']>[1]
  const handlers = new Map<string, Handler>()
  const frame = { url: 'file:///fixture/renderer/index.html', parent: null }
  let alive = true
  const sender = { id: 1, mainFrame: frame, isDestroyed: () => !alive, send: vi.fn() }
  const event = { sender, senderFrame: frame }
  const writeClipboardText = vi.fn<(text: string) => void>()
  const services: ChatAudioIpcServices & { writeClipboardText(text: string): void } = {
    audio: () => f.current().service,
    auxiliary: () => f.current().auxiliary,
    output: () => ({}) as ReturnType<ChatAudioIpcServices['output']>,
    writeClipboardText,
  }
  const registration = registerChatAudioIpc(
    {
      handle: (channel, handler) => handlers.set(channel, handler),
      removeHandler: (channel) => handlers.delete(channel),
    },
    services,
    (request) => alive && request.sender.id === 1 && request.senderFrame === frame,
  )
  cleanups.push(() => registration.dispose())
  const api = createChatAudioApi({
    invoke: async (channel, value) => {
      const handler = handlers.get(channel)
      if (!handler) throw new Error('Unknown channel')
      return handler(event, value)
    },
    on: vi.fn(),
    removeListener: vi.fn(),
  }) as CopyApi
  return {
    f,
    api,
    handlers,
    event,
    writeClipboardText,
    closeSender: () => {
      alive = false
    },
  }
}

describe('Chat audio copy through the narrow Main bridge', () => {
  it('copies the persisted source prompt, not the newer composer draft or Renderer-supplied text', async () => {
    const { f, api, writeClipboardText } = await fixture()
    const runtime = f.current()
    const saved = await runtime.save('chat-A', 'Persisted original prompt')
    const accepted = await api.submitChatAudio({
      workspaceItemId: 'chat-A',
      commandId: 'copy-source',
      expectedDraftRevision: saved.revision,
    })
    await runtime.host.waitForIdle()
    const current = await runtime.save('chat-A', 'Keep this different current composer draft')
    const calls = f.request.mock.calls.length
    await api.copyChatAudioMessageContent({ workspaceItemId: 'chat-A', messageId: accepted.messageId, kind: 'prompt' })
    expect(writeClipboardText).toHaveBeenCalledExactlyOnceWith('Persisted original prompt')
    expect(await api.getChatAudioDraft('chat-A')).toEqual(current)
    expect(f.request).toHaveBeenCalledTimes(calls)
    expect(f.getWorkflow).not.toHaveBeenCalled()
  })

  it('uses the exact captured attempt lyrics and does not fall back to another returned version', async () => {
    const { f, api, writeClipboardText } = await fixture()
    const runtime = f.current()
    const saved = await runtime.save()
    const accepted = await api.submitChatAudio({
      workspaceItemId: 'chat-A',
      commandId: 'copy-lyrics-owner',
      expectedDraftRevision: saved.revision,
    })
    await runtime.host.waitForIdle()
    const view = await runtime.service.message({ workspaceItemId: 'chat-A', messageId: accepted.messageId })
    const selectedRun = view.generation.runs[0]!
    const read = vi.spyOn(runtime.service, 'message').mockResolvedValueOnce({
      ...view,
      message: { ...view.message, lyrics: 'Message fallback must not win' },
      generation: {
        ...view.generation,
        runs: [
          {
            ...selectedRun,
            id: 'another-returned-attempt',
            inputSnapshot: { ...selectedRun.inputSnapshot, creation: { lyrics: 'Other attempt must not win' } },
          },
          {
            ...selectedRun,
            inputSnapshot: { ...selectedRun.inputSnapshot, creation: { lyrics: 'Lyrics from the captured attempt' } },
          },
        ],
      },
    })
    await api.copyChatAudioMessageContent({
      workspaceItemId: 'chat-A',
      messageId: accepted.messageId,
      runId: accepted.run.id,
      kind: 'lyrics',
    })
    expect(read).toHaveBeenLastCalledWith({
      workspaceItemId: 'chat-A',
      messageId: accepted.messageId,
      runId: accepted.run.id,
    })
    expect(writeClipboardText).toHaveBeenCalledExactlyOnceWith('Lyrics from the captured attempt')
    expect(f.request).toHaveBeenCalledOnce()
  })

  it('rejects arbitrary text, foreign Chat/run identities and missing lyric attempts before writing', async () => {
    const { f, api, writeClipboardText } = await fixture()
    const runtime = f.current()
    const saved = await runtime.save('chat-A')
    const accepted = await api.submitChatAudio({
      workspaceItemId: 'chat-A',
      commandId: 'copy-owned-A',
      expectedDraftRevision: saved.revision,
    })
    await runtime.host.waitForIdle()
    const savedB = await runtime.save('chat-B')
    const other = await api.submitChatAudio({
      workspaceItemId: 'chat-B',
      commandId: 'copy-owned-B',
      expectedDraftRevision: savedB.revision,
    })
    await runtime.host.waitForIdle()
    const target = { workspaceItemId: 'chat-A', messageId: accepted.messageId, kind: 'prompt' as const }
    const malformed = [
      { ...target, text: 'Arbitrary Renderer text must never be copied' },
      { ...target, kind: 'clipboard-read' },
      { ...target, kind: 'lyrics' },
      { ...target, runId: other.run.id },
      { ...target, workspaceItemId: 'chat-B' },
      { ...target, kind: 'lyrics', runId: other.run.id },
      { ...target, messageId: other.messageId },
    ]
    for (const value of malformed) await expect(api.copyChatAudioMessageContent(value as CopyRequest)).rejects.toThrow()
    expect(writeClipboardText).not.toHaveBeenCalled()
    expect(f.request).toHaveBeenCalledTimes(2)
  })

  it('denies detached frames and a dedicated child caller, and rechecks a sender closed during the read', async () => {
    const { f, api, handlers, event, writeClipboardText, closeSender } = await fixture()
    const runtime = f.current()
    const saved = await runtime.save()
    const accepted = await api.submitChatAudio({
      workspaceItemId: 'chat-A',
      commandId: 'copy-closing-source',
      expectedDraftRevision: saved.revision,
    })
    await runtime.host.waitForIdle()
    const target: CopyRequest = { workspaceItemId: 'chat-A', messageId: accepted.messageId, kind: 'prompt' }
    const channel = (CHAT_AUDIO_IPC as Record<string, string>).copyChatAudioMessageContent!
    const handler = handlers.get(channel)!
    await expect(handler({ ...event, senderFrame: null }, target)).rejects.toThrow('Untrusted')
    await expect(handler({ ...event, sender: { ...event.sender, id: 2 } }, target)).rejects.toThrow('Untrusted')
    const view = await runtime.service.message({ workspaceItemId: target.workspaceItemId, messageId: target.messageId })
    let release!: () => void, reached!: () => void
    const entered = new Promise<void>((resolve) => {
      reached = resolve
    })
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.spyOn(runtime.service, 'message').mockImplementationOnce(async () => {
      reached()
      await gate
      return view
    })
    const pending = api.copyChatAudioMessageContent(target)
    await entered
    closeSender()
    release()
    await expect(pending).rejects.toThrow()
    expect(writeClipboardText).not.toHaveBeenCalled()
  })

  it('sanitizes clipboard failures without returning persisted content or private diagnostics', async () => {
    const { f, api, writeClipboardText } = await fixture()
    const runtime = f.current()
    const saved = await runtime.save('chat-A', 'Sensitive source text stays local')
    const accepted = await api.submitChatAudio({
      workspaceItemId: 'chat-A',
      commandId: 'copy-write-error',
      expectedDraftRevision: saved.revision,
    })
    await runtime.host.waitForIdle()
    writeClipboardText.mockImplementationOnce(() => {
      throw new Error('Private C:/clipboard/source.txt diagnostic')
    })
    const failure = await api
      .copyChatAudioMessageContent({
        workspaceItemId: 'chat-A',
        messageId: accepted.messageId,
        kind: 'prompt',
      })
      .catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).toContain('HOODMAGIC_CHAT_AUDIO:')
    expect((failure as Error).message).not.toMatch(/Sensitive|Private|source.txt/)
    expect(f.request).toHaveBeenCalledOnce()
  })
})
