import { afterEach, describe, expect, it, vi } from 'vitest'
import { CHAT_AUDIO_CHANGED, CHAT_AUDIO_IPC, readChatAudioFailure } from '../../../shared/ipc/chatAudio'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { createChatAudioApi } from '../../../preload/chatAudioApi'
import { chatAudioFixture } from './ChatAudioTestFixture'
import { chatAudioWireError, registerChatAudioIpc, type ChatAudioIpcRegistrar, type ChatAudioIpcServices } from './registerChatAudioIpc'

type Handler = Parameters<ChatAudioIpcRegistrar['handle']>[1]
const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => { for (const close of cleanups.splice(0).reverse()) await close() })
function bridge(services: ChatAudioIpcServices) {
  const handlers = new Map<string, Handler>(), listeners = new Map<string, Set<(...args: any[]) => void>>()
  let allowed = true, destroyed = false
  const frame = { url: 'file:///fixture/renderer/index.html', parent: null }
  const sender = { id: 1, mainFrame: frame, isDestroyed: () => destroyed, send: vi.fn((channel: string, value: string) => { for (const listener of listeners.get(channel) ?? []) listener({}, value) }) }
  const event = { sender, senderFrame: frame }
  const registration = registerChatAudioIpc({ handle: (channel, handler) => { handlers.set(channel, handler) }, removeHandler: (channel) => { handlers.delete(channel) } }, services, () => allowed)
  cleanups.push(() => registration.dispose())
  const ipc = {
    invoke: vi.fn(async (channel: string, input: unknown) => { const handler = handlers.get(channel); if (!handler) throw new Error('Unknown channel'); return handler(event, input) }),
    on: (channel: string, listener: (...args: any[]) => void) => { const set = listeners.get(channel) ?? new Set(); set.add(listener); listeners.set(channel, set) },
    removeListener: (channel: string, listener: (...args: any[]) => void) => { listeners.get(channel)?.delete(listener) },
  }
  return { handlers, ipc, api: createChatAudioApi(ipc), event, sender, registration, setAllowed: (value: boolean) => { allowed = value }, setDestroyed: () => { destroyed = true } }
}
async function fixture() {
  const f = await chatAudioFixture(); cleanups.push(() => f.close())
  const output = { export: vi.fn(async () => ({ cancelled: true })), saveToLibrary: vi.fn(async () => ({ entryId: 'entry-A' })), addToCanvas: vi.fn(async () => ({ workspaceItemId: 'canvas-A', nodeId: 'node-1' })) }
  const b = bridge({ audio: () => f.current().service, auxiliary: () => f.current().auxiliary, output: () => output as unknown as ReturnType<ChatAudioIpcServices['output']>, writeClipboardText: vi.fn() })
  return { f, b, output }
}

describe('standalone Chat audio Main/preload bridge', () => {
  it('pages message identities, aggregates retries, and exposes old removed records without restore capability', async () => {
    const { f, b } = await fixture(), runtime = f.current(), saved = await runtime.save()
    const first = await b.api.submitChatAudio({ workspaceItemId: 'chat-A', commandId: 'common-message', expectedDraftRevision: saved.revision })
    await runtime.host.waitForIdle()
    await b.api.retryChatAudio({ workspaceItemId: 'chat-A', messageId: first.messageId, runId: first.run.id, commandId: 'common-attempt-2' })
    await runtime.host.waitForIdle()
    const page = await b.api.listChatTimeline({ workspaceItemId: 'chat-A', limit: 1 })
    expect(page.items).toHaveLength(1)
    expect(page.items[0]).toMatchObject({ kind: 'audio', id: first.messageId })
    expect((await b.api.getChatAudioMessage({ workspaceItemId: 'chat-A', messageId: first.messageId })).message.attemptCount).toBe(2)
    const message = (await b.api.getChatAudioMessage({ workspaceItemId: 'chat-A', messageId: first.messageId })).message
    await runtime.service.trash({ workspaceItemId: 'chat-A', messageId: first.messageId, expectedRevision: message.revision, operationId: 'legacy-removed-fixture' })
    expect((await b.api.listChatTimeline({ workspaceItemId: 'chat-A' })).items[0]).toMatchObject({ legacyDeleted: true })
    expect(b.handlers.has('hoodmagic:chat-audio:trash')).toBe(false)
    expect(b.api).not.toHaveProperty('trashChatAudioMessage')
    await expect(b.api.retryChatAudio({ workspaceItemId: 'chat-A', messageId: first.messageId, runId: first.run.id, commandId: 'forbidden-removed-retry' })).rejects.toThrow('chat_audio_message_missing')
    await expect(b.api.listChatTimeline({ workspaceItemId: 'missing' })).rejects.toThrow()
  })
  it('locates an exact old audio attempt beyond the latest page without changing its selection or charging again', async () => {
    const { f, b } = await fixture(), runtime = f.current(), saved = await runtime.save()
    const first = await b.api.submitChatAudio({ workspaceItemId: 'chat-A', commandId: 'history-original', expectedDraftRevision: saved.revision })
    await runtime.host.waitForIdle()
    const acceptedRunIds = [first.run.id]
    for (let index = 0; index < 22; index += 1) {
      const retried = await b.api.retryChatAudio({ workspaceItemId: 'chat-A', messageId: first.messageId, runId: first.run.id, commandId: `history-retry-${index}` })
      acceptedRunIds.push(retried.run.id)
      await runtime.host.waitForIdle()
    }
    const recent = await b.api.getChatAudioMessage({ workspaceItemId: 'chat-A', messageId: first.messageId })
    // The active selection can also be included outside the latest page. Choose
    // a proven off-page attempt; never confuse that selected-row inclusion with
    // the independent historical source-locate operation under test.
    const offPageRunId = acceptedRunIds.find((id) => !recent.generation.runs.some((run) => run.id === id))
    expect(offPageRunId).toBeDefined()
    expect(recent.generation.runs.length).toBeLessThan(acceptedRunIds.length)
    const calls = f.request.mock.calls.length
    const historical = await b.api.getChatAudioMessage({ workspaceItemId: 'chat-A', messageId: first.messageId, runId: offPageRunId! })
    const located = historical.generation.runs.find((run) => run.id === offPageRunId)
    expect({ id: located?.id, status: located?.status, errorCode: located?.error?.code }).toEqual({ id: offPageRunId, status: 'succeeded', errorCode: undefined })
    expect(historical.generation.selection).toEqual(recent.generation.selection)
    expect(f.request).toHaveBeenCalledTimes(calls)
    await expect(b.api.getChatAudioMessage({ workspaceItemId: 'chat-B', messageId: first.messageId, runId: first.run.id })).rejects.toThrow('HOODMAGIC_CHAT_AUDIO:')
    expect(f.getWorkflow).not.toHaveBeenCalled()
  })
  it('round-trips a real saved draft and accepted run without creating a Canvas or submitting twice', async () => {
    const { f, b } = await fixture(), a = f.current()
    expect([...b.handlers.keys()].sort()).toEqual(Object.values(CHAT_AUDIO_IPC).sort())
    expect(Object.keys(b.api).sort()).toEqual([...Object.keys(CHAT_AUDIO_IPC), 'onChatAudioChanged'].sort())
    expect((await b.api.getChatAudioConfiguration()).models).toHaveLength(2)
    const original = await b.api.getChatAudioDraft('chat-A')
    const saved = await b.api.saveChatAudioDraft({ workspaceItemId: 'chat-A', operationId: 'ipc-save-A', expectedRevision: original.revision, draft: { ...original.draft, speech: { ...original.draft.speech, modelConfigId: 'speech-model-A', prompt: 'Read this standalone Chat' } } })
    const command = { workspaceItemId: 'chat-A', commandId: 'ipc-submit-A', expectedDraftRevision: saved.revision }
    const [one, two] = await Promise.all([b.api.submitChatAudio(command), b.api.submitChatAudio(command)])
    expect(one.run.id).toBe(two.run.id)
    await a.host.waitForIdle()
    expect(f.request).toHaveBeenCalledOnce(); expect(f.getWorkflow).not.toHaveBeenCalled()
    const page = await b.api.listChatAudioMessages({ workspaceItemId: 'chat-A' })
    expect(page.total).toBe(1); expect(page.items[0]!.generation.runs[0]!.status).toBe('succeeded')
    expect(JSON.stringify(page)).not.toMatch(/chat-audio-fixture-only|credentials|filePath|apiKey/)
    expect((await b.api.getChatAudioAcceptance({ workspaceItemId: 'chat-A', commandId: 'ipc-submit-A' }))?.run.id).toBe(one.run.id)
  })
  it('rejects cross-owner actions, unknown draft fields, detached frames and untrusted renderers before execution', async () => {
    const { f, b } = await fixture(); const saved = await f.current().save()
    const accepted = await b.api.submitChatAudio({ workspaceItemId: 'chat-A', commandId: 'owner-submit', expectedDraftRevision: saved.revision })
    await f.current().host.waitForIdle()
    await expect(b.api.cancelChatAudio({ workspaceItemId: 'chat-B', messageId: accepted.messageId, runId: accepted.run.id, commandId: 'foreign-cancel' })).rejects.toThrow('HOODMAGIC_CHAT_AUDIO:')
    await expect(b.api.saveChatAudioDraft({ workspaceItemId: 'chat-A', expectedRevision: saved.revision, operationId: 'unsafe-draft', draft: { ...saved.draft, workflowId: 'canvas-never' } } as never)).rejects.toThrow('invalid_chat_audio_draft')
    const handler = b.handlers.get(CHAT_AUDIO_IPC.getChatAudioConfiguration)!
    await expect(handler({ ...b.event, senderFrame: null }, null)).rejects.toThrow('Untrusted')
    b.setAllowed(false)
    await expect(b.api.getChatAudioConfiguration()).rejects.toThrow('Untrusted')
    expect(f.request).toHaveBeenCalledOnce()
  })
  it('emits only the owning Chat identity and removes listeners without disrupting another subscriber', async () => {
    const { f, b } = await fixture(), first = vi.fn(), second = vi.fn()
    const stopA = b.api.onChatAudioChanged(first), stopB = b.api.onChatAudioChanged(second)
    await b.api.getChatAudioDraft('chat-A')
    await f.current().save('chat-B', 'Different Chat', 'speech-model-B')
    expect(first).toHaveBeenLastCalledWith('chat-B'); expect(second).toHaveBeenLastCalledWith('chat-B')
    stopA(); stopA(); first.mockClear()
    await f.current().save('chat-A', 'Next text')
    expect(first).not.toHaveBeenCalled(); expect(second).toHaveBeenLastCalledWith('chat-A')
    expect(b.sender.send.mock.calls.every(([channel, owner]) => channel === CHAT_AUDIO_CHANGED && typeof owner === 'string')).toBe(true)
    stopB(); b.setDestroyed(); await f.current().save('chat-A', 'Still durable')
    b.registration.dispose(); expect(b.handlers.size).toBe(0)
  })
  it('preserves captured artifact and destination identities for explicit output actions', async () => {
    const { b, output } = await fixture()
    const target = { workspaceItemId: 'chat-A', messageId: 'message-A', runId: 'run-A', artifactId: 'audio-A' }
    await b.api.exportChatAudioArtifact(target)
    await b.api.saveChatAudioArtifactToLibrary({ ...target, operationId: 'save-original', title: 'Original', folderId: null })
    await b.api.addChatAudioArtifactToCanvas({ ...target, operationId: 'insert-original', targetWorkspaceItemId: 'canvas-A', expectedGraphRevision: 7 })
    expect(output.export).toHaveBeenCalledExactlyOnceWith(target)
    expect(output.saveToLibrary).toHaveBeenCalledExactlyOnceWith({ ...target, operationId: 'save-original', title: 'Original', folderId: null })
    expect(output.addToCanvas).toHaveBeenCalledExactlyOnceWith({ ...target, operationId: 'insert-original', targetWorkspaceItemId: 'canvas-A', expectedGraphRevision: 7 })
  })
  it('does not expose arbitrary provider errors or confuse a transport failure with a proven rejection', async () => {
    const { b } = await fixture()
    const raw = new Error('test-private-original C:/private/audio.wav test-only-credential')
    expect(chatAudioWireError(raw)).toEqual({ code: 'chat_audio_operation_failed', retryable: true, outcome: 'unknown' })
    expect(chatAudioWireError(new WorkbenchInputError('chat_audio_model_required', 'Private diagnostic'))).toMatchObject({ code: 'chat_audio_model_required', outcome: 'rejected' })
    const handler = b.handlers.get(CHAT_AUDIO_IPC.getChatAudioConfiguration)!
    expect(await handler(b.event, null, 'unexpected')).toMatchObject({ ok: false, error: { code: 'invalid_chat_audio_request' } })
    b.ipc.invoke.mockResolvedValueOnce({ ok: false, error: { code: 'chat_audio_draft_conflict', retryable: false, outcome: 'rejected' } })
    const error = await b.api.getChatAudioDraft('chat-A').catch((error: unknown) => error)
    // Equivalent to Electron's cross-context Error clone: all custom properties are gone.
    const cloned = new Error((error as Error).message)
    expect(readChatAudioFailure(cloned)).toEqual({ code: 'chat_audio_draft_conflict', retryable: false, outcome: 'rejected' })
    expect(readChatAudioFailure(raw)).toBeUndefined()
  })
  it('reports proven historical snapshot and authorization rejection while retaining unknown receipt semantics', async () => {
    const { f, b } = await fixture()
    const runtime = f.current()
    const target = { workspaceItemId: 'chat-A', messageId: 'source-message', runId: 'source-run', commandId: 'history-command' }
    const handler = b.handlers.get(CHAT_AUDIO_IPC.regenerateChatAudio)!
    for (const code of ['chat_audio_snapshot_mismatch', 'chat_audio_submission_record_invalid']) {
      const error = new WorkbenchInputError(code, 'Private source path and credential must not cross IPC.')
      vi.spyOn(runtime.service, 'regenerate').mockRejectedValueOnce(error)
      expect(await handler(b.event, target)).toEqual({
        ok: false, error: { code, retryable: false, outcome: 'rejected' },
      })
      vi.spyOn(runtime.service, 'regenerate').mockRejectedValueOnce(error)
      const received = await b.api.regenerateChatAudio(target).catch((error: unknown) => error)
      expect(readChatAudioFailure(new Error((received as Error).message))).toEqual({
        code, retryable: false, outcome: 'rejected',
      })
      expect((received as Error).message).not.toMatch(/Private|credential/)
    }
    vi.spyOn(runtime.service, 'regenerate').mockRejectedValueOnce(new Error('Lost reply at an unknown commit boundary'))
    expect(await handler(b.event, target)).toEqual({
      ok: false, error: { code: 'chat_audio_operation_failed', retryable: true, outcome: 'unknown' },
    })
    expect(f.request).not.toHaveBeenCalled()
  })
})
