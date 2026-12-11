import { createAcceptedGenerationRun, type GenerationRun } from '@hoodmagic/generation-core'
import { describe, expect, it, vi } from 'vitest'
import type { ChatAudioApi, ChatAudioMessagePage, ChatAudioMessageView } from '../../../../shared/workbench/chatAudio'
import { ChatAudioMessagesController } from './ChatAudioMessagesController'

function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>((yes) => { resolve = yes }); return { promise, resolve } }
function view(id: string, owner = 'chat-A', attempt = 1, runRevision = 0): ChatAudioMessageView {
  const at = `2026-09-30T12:00:${id === 'older' ? '00' : '10'}.000Z`, runId = `${id}-run-${attempt}`
  const accepted = createAcceptedGenerationRun({ type: 'start_generation', commandId: `${runId}-command`, workflowId: 'execution-scope', nodeId: id, mediaKind: 'audio', owner: { kind: 'chat', workspaceItemId: owner, messageId: id }, inputSnapshot: { prompt: `Original ${id}` }, configurationSnapshot: {}, submittedBy: 'user', expectedNodeRevision: 1 }, attempt, { clock: { now: () => at }, ids: { nextId: () => runId } })
  const run = { ...accepted, revision: runRevision } as GenerationRun
  return { message: { id, workspaceItemId: owner, executionScopeId: 'execution-scope', firstRunId: `${id}-run-1`, revision: 1, mode: 'speech', prompt: `Original ${id}`, lyrics: '', createdAt: at, updatedAt: at, attemptCount: attempt, latestRunId: runId }, generation: { runtimeV2Enabled: true, runs: [run], artifacts: [] } }
}
const page = (items: readonly ChatAudioMessageView[], total = items.length, nextCursor?: string): ChatAudioMessagePage => ({ workspaceItemId: 'chat-A', items, total, ...(nextCursor ? { nextCursor } : {}) })
function fixture() {
  const api = { listChatAudioMessages: vi.fn<ChatAudioApi['listChatAudioMessages']>(async () => page([view('newer')])), getChatAudioMessage: vi.fn<ChatAudioApi['getChatAudioMessage']>(async ({ messageId }) => view(messageId)) }
  const controller = new ChatAudioMessagesController(api, 'chat-A', 2)
  return { api, controller }
}

describe('bounded standalone audio history query state', () => {
  it('never downgrades a visible run when a normal refresh returns an older revision', async () => {
    const f = fixture()
    const completed = view('message', 'chat-A', 1, 7)
    f.api.listChatAudioMessages.mockResolvedValueOnce(page([completed])).mockResolvedValueOnce(page([view('message', 'chat-A', 1, 2)]))
    await f.controller.refresh(); await f.controller.refresh()
    expect(f.controller.getSnapshot().items[0]!.generation.runs[0]!.revision).toBe(7)
  })
  it('does not turn a stale expanded cache into the current run after a later stale refresh', async () => {
    const f = fixture()
    f.api.getChatAudioMessage.mockResolvedValueOnce(view('message', 'chat-A', 1, 1))
    await f.controller.focus('message')
    f.api.listChatAudioMessages.mockResolvedValueOnce(page([view('message', 'chat-A', 1, 7)])).mockResolvedValueOnce(page([view('message', 'chat-A', 1, 2)]))
    await f.controller.refresh(); await f.controller.refresh()
    expect(f.controller.getSnapshot().items[0]!.generation.runs[0]!.revision).toBe(7)
  })
  it('queries only the captured Chat and retains existing rows on a failed refresh', async () => {
    const f = fixture(); await f.controller.refresh()
    f.api.listChatAudioMessages.mockRejectedValueOnce(new Error('Query unavailable'))
    await expect(f.controller.refresh()).rejects.toThrow('Query unavailable')
    expect(f.controller.getSnapshot()).toMatchObject({ total: 1, items: [{ message: { id: 'newer' } }], error: 'chat_audio_history_load_failed', loading: false })
    expect(f.api.listChatAudioMessages.mock.calls.every(([query]) => query.workspaceItemId === 'chat-A')).toBe(true)
  })
  it('never replaces the current query with a foreign-owner response', async () => {
    const f = fixture(); await f.controller.refresh()
    f.api.listChatAudioMessages.mockResolvedValueOnce({ ...page([view('foreign', 'chat-B')]), workspaceItemId: 'chat-B' })
    await expect(f.controller.refresh()).rejects.toThrow('history_reply_invalid')
    expect(f.controller.getSnapshot().items[0]!.message.id).toBe('newer')
  })
  it('rejects a mixed-owner attempt nested in an otherwise matching message', async () => {
    const f = fixture(), mixed = view('mixed')
    f.api.listChatAudioMessages.mockResolvedValueOnce(page([{ ...mixed, generation: { ...mixed.generation, runs: [view('mixed', 'chat-B').generation.runs[0]!] } }]))
    await expect(f.controller.refresh()).rejects.toThrow('history_reply_invalid')
    expect(f.controller.getSnapshot().items).toEqual([])
  })
  it('deduplicates repeated page rows and never starts a second load-more request on a double click', async () => {
    const f = fixture(), gate = deferred<ChatAudioMessagePage>()
    f.api.listChatAudioMessages.mockResolvedValueOnce(page([view('newer')], 2, 'cursor-A')).mockReturnValueOnce(gate.promise)
    await f.controller.refresh(); const a = f.controller.loadMore(), b = f.controller.loadMore(); expect(a).toBe(b)
    gate.resolve(page([view('newer'), view('older')], 2)); await a
    expect(f.controller.getSnapshot().items.map((item) => item.message.id)).toEqual(['newer', 'older'])
    expect(f.api.listChatAudioMessages.mock.calls[1]![0]).toMatchObject({ cursor: 'cursor-A' })
  })
  it('refreshes every already-loaded page so new messages do not silently replace the scrolled history', async () => {
    const f = fixture()
    f.api.listChatAudioMessages.mockResolvedValueOnce(page([view('newer')], 2, 'first')).mockResolvedValueOnce(page([view('older')], 2))
    await f.controller.refresh(); await f.controller.loadMore()
    f.api.listChatAudioMessages.mockResolvedValueOnce(page([view('newest'), view('newer')], 3, 'after-new')).mockResolvedValueOnce(page([view('older')], 3))
    await f.controller.refresh()
    expect(new Set(f.controller.getSnapshot().items.map((item) => item.message.id))).toEqual(new Set(['newest', 'newer', 'older']))
    expect(f.api.listChatAudioMessages.mock.calls.at(-1)![0].cursor).toBe('after-new')
  })
  it('does not mix a late active-page response into trash after changing the view', async () => {
    const f = fixture(), late = deferred<ChatAudioMessagePage>(), removed = { ...view('removed'), message: { ...view('removed').message, deletedAt: '2026-09-30T13:00:00.000Z' } }
    f.api.listChatAudioMessages.mockReturnValueOnce(late.promise).mockResolvedValueOnce(page([removed]))
    const first = f.controller.refresh(); await f.controller.setTrash(true)
    late.resolve(page([view('active-only')])); await first
    expect(f.controller.getSnapshot()).toMatchObject({ trash: true, items: [{ message: { id: 'removed' } }] })
  })
  it('coalesces repeated change events and performs one follow-up refresh', async () => {
    const f = fixture(), first = deferred<ChatAudioMessagePage>()
    f.api.listChatAudioMessages.mockReturnValueOnce(first.promise)
    const a = f.controller.refresh(), b = f.controller.refresh(), c = f.controller.refresh()
    expect(a).toBe(b); expect(a).toBe(c); first.resolve(page([view('first')]))
    await a; await vi.waitFor(() => expect(f.api.listChatAudioMessages).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(f.controller.getSnapshot().items[0]?.message.id).toBe('newer'))
  })
  it('retains older attempts and their cursor when the latest attempt refreshes', async () => {
    const f = fixture(), latest = { ...view('message', 'chat-A', 3), nextAttemptCursor: 'older-attempts' }, older = { ...view('message', 'chat-A', 2), nextAttemptCursor: 'oldest-attempt' }
    f.api.listChatAudioMessages.mockResolvedValue(page([latest])); f.api.getChatAudioMessage.mockResolvedValueOnce(older)
    await f.controller.refresh(); await f.controller.loadOlderAttempts('message')
    expect(f.controller.getSnapshot().items[0]!.generation.runs.map((run) => run.id)).toEqual(['message-run-3', 'message-run-2'])
    f.api.listChatAudioMessages.mockResolvedValueOnce(page([{ ...view('message', 'chat-A', 4), nextAttemptCursor: 'new-cursor' }]))
    await f.controller.refresh()
    expect(f.controller.getSnapshot().items[0]!.generation.runs.map((run) => run.id)).toEqual(['message-run-4', 'message-run-3', 'message-run-2'])
    expect(f.controller.getSnapshot().items[0]!.nextAttemptCursor).toBe('oldest-attempt')
  })
  it('never downgrades an observed run revision while loading an older attempt page', async () => {
    const f = fixture(), newer = { ...view('message', 'chat-A', 3, 7), nextAttemptCursor: 'before' }
    f.api.listChatAudioMessages.mockResolvedValueOnce(page([newer])); f.api.getChatAudioMessage.mockResolvedValueOnce(view('message', 'chat-A', 3, 2))
    await f.controller.refresh(); await f.controller.loadOlderAttempts('message')
    expect(f.controller.getSnapshot().items[0]!.generation.runs[0]!.revision).toBe(7)
  })
  it('resolves a requested historical run beyond the first page without pinning it or generating', async () => {
    const f = fixture(), old = view('historic', 'chat-A', 1)
    f.api.getChatAudioMessage.mockResolvedValueOnce(old)
    await f.controller.focus('historic', 'historic-run-1')
    expect(f.api.getChatAudioMessage).toHaveBeenCalledExactlyOnceWith({ workspaceItemId: 'chat-A', messageId: 'historic', runId: 'historic-run-1' })
    expect(f.controller.getSnapshot()).toMatchObject({ focusedMessageId: 'historic', focusedRunId: 'historic-run-1' })
    expect(f.api.listChatAudioMessages).not.toHaveBeenCalled()
  })
  it('does not silently focus the newest version when an exact historical run is absent', async () => {
    const f = fixture(); await expect(f.controller.focus('historic', 'not-the-returned-run')).rejects.toThrow('history_reply_invalid')
    expect(f.controller.getSnapshot().focusedMessageId).toBeUndefined()
  })
  it('keeps the last requested source focus when earlier focus queries finish out of order', async () => {
    const f = fixture(), a = deferred<ChatAudioMessageView>(), b = deferred<ChatAudioMessageView>()
    f.api.getChatAudioMessage.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise)
    const first = f.controller.focus('first'), second = f.controller.focus('second')
    b.resolve(view('second')); await second; a.resolve(view('first')); await first
    expect(f.controller.getSnapshot().focusedMessageId).toBe('second')
  })
  it('opens a removed message read-only without switching the common stream', async () => {
    const f = fixture(), removed = { ...view('removed'), message: { ...view('removed').message, deletedAt: '2026-09-30T15:00:00.000Z' } }
    f.api.getChatAudioMessage.mockResolvedValueOnce(removed); f.api.listChatAudioMessages.mockResolvedValueOnce(page([removed]))
    await f.controller.focus('removed')
    expect(f.controller.getSnapshot()).toMatchObject({ trash: false, focusedMessageId: 'removed' })
    expect(f.api.listChatAudioMessages).not.toHaveBeenCalled()
  })
  it('waits for load-more before refreshing and does not drop its freshly accepted page', async () => {
    const f = fixture(), more = deferred<ChatAudioMessagePage>()
    f.api.listChatAudioMessages.mockResolvedValueOnce(page([view('newer')], 2, 'next')).mockReturnValueOnce(more.promise).mockResolvedValueOnce(page([view('newer')], 2, 'next')).mockResolvedValueOnce(page([view('older')], 2))
    await f.controller.refresh(); const loading = f.controller.loadMore(), refreshing = f.controller.refresh()
    more.resolve(page([view('older')], 2)); await loading; await refreshing
    expect(f.controller.getSnapshot().items).toHaveLength(2)
  })
  it('detaches a stopped controller without applying a late response', async () => {
    const f = fixture(), wait = deferred<ChatAudioMessagePage>(), listener = vi.fn()
    f.api.listChatAudioMessages.mockReturnValueOnce(wait.promise); f.controller.subscribe(listener)
    const work = f.controller.refresh(); f.controller.dispose(); listener.mockClear(); wait.resolve(page([view('late')]))
    await work; expect(listener).not.toHaveBeenCalled(); expect(f.controller.getSnapshot().items).toEqual([])
  })
})
