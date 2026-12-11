import { createAcceptedGenerationRun } from '@hoodmagic/generation-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChatAudioClientError } from '../../../../shared/ipc/chatAudio'
import type { ChatAudioAccepted, ChatAudioApi, ChatAudioDraftRecord, ChatAudioDraftSaveRequest, ChatAudioSubmitRequest } from '../../../../shared/workbench/chatAudio'
import { createChatAudioDraft, parseChatAudioDraft } from '../../../../shared/workbench/chatAudioValidation'
import { ChatAudioDraftController, chatAudioDraftIdentity } from './ChatAudioDraftController'

const cleanups: (() => void)[] = []
afterEach(() => { for (const close of cleanups.splice(0)) close(); vi.useRealTimers() })
const time = '2026-09-30T19:30:00.000Z'
const rejected = (code: string) => new ChatAudioClientError({ code, retryable: false, outcome: 'rejected' })
function deferred<T>() { let resolve!: (value: T) => void, reject!: (reason?: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }
function fixture(workspaceItemId = 'chat-A', options: { timeoutMs?: number; accepted?: (result: ChatAudioAccepted) => void } = {}) {
  let server: ChatAudioDraftRecord = { workspaceItemId, revision: 0, updatedAt: time, draft: createChatAudioDraft() }, nextId = 0, sequence = 0
  const receipts = new Map<string, ChatAudioDraftRecord>(), accepted = new Map<string, ChatAudioAccepted>()
  const save = async (request: ChatAudioDraftSaveRequest): Promise<ChatAudioDraftRecord> => {
    const old = receipts.get(request.operationId); if (old) return old
    if (request.workspaceItemId !== workspaceItemId || request.expectedRevision !== server.revision) throw rejected('chat_audio_draft_conflict')
    server = { workspaceItemId, revision: server.revision + 1, updatedAt: time, draft: parseChatAudioDraft(request.draft) }
    receipts.set(request.operationId, server); return server
  }
  const accept = (request: ChatAudioSubmitRequest): ChatAudioAccepted => {
    const old = accepted.get(request.commandId); if (old) return old
    if (request.workspaceItemId !== workspaceItemId || request.expectedDraftRevision !== server.revision) throw rejected('chat_audio_draft_conflict')
    const messageId = `message-${++sequence}`
    const run = createAcceptedGenerationRun({ type: 'start_generation', commandId: request.commandId, workflowId: 'private-chat-scope', nodeId: messageId, mediaKind: 'audio', owner: { kind: 'chat', workspaceItemId, messageId }, inputSnapshot: { prompt: server.draft[server.draft.mode].prompt }, configurationSnapshot: {}, submittedBy: 'user', expectedNodeRevision: request.expectedDraftRevision }, sequence, { clock: { now: () => time }, ids: { nextId: () => `run-${sequence}` } })
    const result = { workspaceItemId, messageId, acceptedDraftRevision: request.expectedDraftRevision, run }
    accepted.set(request.commandId, result); return result
  }
  const api = {
    getChatAudioDraft: vi.fn<ChatAudioApi['getChatAudioDraft']>(async () => server),
    saveChatAudioDraft: vi.fn<ChatAudioApi['saveChatAudioDraft']>(save),
    submitChatAudio: vi.fn<ChatAudioApi['submitChatAudio']>(async (request) => accept(request)),
    getChatAudioAcceptance: vi.fn<ChatAudioApi['getChatAudioAcceptance']>(async (request) => accepted.get(request.commandId)),
  }
  const callback = vi.fn(options.accepted)
  const controller = new ChatAudioDraftController(api, workspaceItemId, { ...options, id: () => `${workspaceItemId}-command-${++nextId}`, accepted: callback })
  cleanups.push(() => controller.dispose())
  const ready = async (prompt = 'Draft A') => { await controller.load(); controller.patchMode('speech', { prompt, modelConfigId: 'speech-A' }); return controller }
  return { api, controller, ready, save, accept, accepted, receipts, callback, server: () => server, replaceServer: (prompt: string) => { server = { ...server, revision: server.revision + 1, draft: { ...server.draft, speech: { ...server.draft.speech, prompt } } } } }
}

describe('Chat audio draft revisions, command receipts and leave barrier', () => {
  it('never treats a failed initial read as an editable empty draft', async () => {
    const f = fixture(); f.api.getChatAudioDraft.mockRejectedValueOnce(new Error('Read failed'))
    await expect(f.controller.load()).rejects.toThrow('Read failed')
    expect(f.controller.getSnapshot().phase).toBe('failed')
    expect(() => f.controller.patchMode('speech', { prompt: 'Must not overwrite unknown data' })).toThrow('not_ready')
    await expect(f.controller.flush()).resolves.toBeUndefined()
    expect(f.api.saveChatAudioDraft).not.toHaveBeenCalled()
    await f.controller.load(); expect(f.controller.getSnapshot().phase).toBe('ready')
  })
  it('saves separate speech and music drafts, parameters and references across mode changes', async () => {
    const f = fixture(); await f.ready()
    f.controller.patchMode('music', { prompt: 'A music idea', lyrics: 'Literal ${verse}', modelConfigId: 'music-A', references: [{ entryId: 'audio-reference', placementId: 'placement-A', expectedRevision: 2 }] })
    f.controller.selectMode('music'); f.controller.selectMode('speech'); await f.controller.flush()
    expect(f.server().draft.speech.prompt).toBe('Draft A')
    expect(f.server().draft.music).toMatchObject({ prompt: 'A music idea', lyrics: 'Literal ${verse}', references: [{ entryId: 'audio-reference' }] })
    const fresh = new ChatAudioDraftController(f.api, 'chat-A'); cleanups.push(() => fresh.dispose()); await fresh.load()
    expect(fresh.getSnapshot().draft).toEqual(f.server().draft)
  })
  it('keeps two mounted Chat owners independent', async () => {
    const a = fixture('chat-A'), b = fixture('chat-B'); await Promise.all([a.ready('Owner A'), b.ready('Owner B')])
    await Promise.all([a.controller.flush(), b.controller.flush()])
    expect(a.server().draft.speech.prompt).toBe('Owner A'); expect(b.server().draft.speech.prompt).toBe('Owner B')
    expect(a.api.saveChatAudioDraft.mock.calls[0]![0].workspaceItemId).toBe('chat-A')
  })
  it('saves and reopens an unselected video-to-sound draft without borrowing another mode model', async () => {
    const f = fixture(); await f.ready()
    const video = { entryId: 'local-video', placementId: 'placement-video', expectedRevision: 7 }
    f.controller.selectMode('video_to_sound')
    f.controller.patchMode('video_to_sound', { prompt: 'Footsteps on wet pavement', references: [video] })
    expect(f.controller.getSnapshot().draft.video_to_sound.modelConfigId).toBeNull()
    f.controller.selectMode('speech'); f.controller.selectMode('music'); f.controller.selectMode('video_to_sound')
    await f.controller.flush()
    const fresh = new ChatAudioDraftController(f.api, 'chat-A'); cleanups.push(() => fresh.dispose()); await fresh.load()
    expect(fresh.getSnapshot().draft).toMatchObject({ mode: 'video_to_sound', video_to_sound: { prompt: 'Footsteps on wet pavement', modelConfigId: null, references: [video] }, speech: { modelConfigId: 'speech-A' } })
    expect(f.api.submitChatAudio).not.toHaveBeenCalled()
  })
  it('does not replace draft B when the acknowledgement for draft A arrives late', async () => {
    const f = fixture(); await f.ready(); const gate = deferred<void>()
    f.api.saveChatAudioDraft.mockImplementationOnce(async (request) => { const result = await f.save(request); await gate.promise; return result })
    const saving = f.controller.save(); await vi.waitFor(() => expect(f.api.saveChatAudioDraft).toHaveBeenCalledOnce())
    f.controller.patchMode('speech', { prompt: 'Draft B' }); gate.resolve(); await saving
    expect(f.controller.getSnapshot()).toMatchObject({ draft: { speech: { prompt: 'Draft B' } }, dirty: true })
    await f.controller.flush(); expect(f.server().draft.speech.prompt).toBe('Draft B')
    expect(f.api.saveChatAudioDraft.mock.calls.map(([request]) => request.expectedRevision)).toEqual([0, 1])
  })
  it('can save a corrected video draft after a definitely rejected reference without replaying the invalid request', async () => {
    const f = fixture(); await f.ready()
    f.controller.selectMode('video_to_sound')
    f.controller.patchMode('video_to_sound', { references: [{ entryId: 'missing-video', placementId: 'old-placement', expectedRevision: 2 }] })
    f.api.saveChatAudioDraft.mockRejectedValueOnce(rejected('chat_audio_reference_changed'))
    await expect(f.controller.save()).rejects.toThrow('reference_changed')
    expect(f.server().draft.video_to_sound.references).toEqual([])
    const valid = { entryId: 'available-video', placementId: 'available-placement', expectedRevision: 4 }
    f.controller.patchMode('video_to_sound', { references: [valid] })
    await f.controller.flush()
    expect(f.server().draft.video_to_sound).toMatchObject({ modelConfigId: null, references: [valid] })
    expect(f.api.saveChatAudioDraft).toHaveBeenCalledTimes(2)
    expect(f.api.saveChatAudioDraft.mock.calls[1]![0].operationId).not.toBe(f.api.saveChatAudioDraft.mock.calls[0]![0].operationId)
  })
  it('restores a rejected replacement, preserves later prompt edits and never replays an already queued tentative autosave', async () => {
    const f = fixture(); await f.controller.load()
    const old = { entryId: 'old-video', placementId: 'old-placement', expectedRevision: 1 }
    const selected = { entryId: 'new-video', placementId: 'new-placement', expectedRevision: 2 }
    f.controller.selectMode('video_to_sound'); f.controller.patchMode('video_to_sound', { references: [old], prompt: 'Before selection' }); await f.controller.save()
    f.api.saveChatAudioDraft.mockClear()
    const gate = deferred<ChatAudioDraftRecord>()
    f.api.saveChatAudioDraft.mockImplementationOnce(() => gate.promise)
    const choosing = f.controller.selectReferences('video_to_sound', [selected], () => true)
    const rejectedChoice = expect(choosing).rejects.toThrow('reference_changed')
    await vi.waitFor(() => expect(f.api.saveChatAudioDraft).toHaveBeenCalledOnce())
    f.controller.patchMode('video_to_sound', { prompt: 'Typed while Main checks the original' })
    const queued = f.controller.save(), rejectedQueued = expect(queued).rejects.toThrow('snapshot_superseded')
    gate.reject(rejected('chat_audio_reference_changed'))
    await rejectedChoice; await rejectedQueued
    expect(f.api.saveChatAudioDraft).toHaveBeenCalledOnce()
    expect(f.controller.getSnapshot()).toMatchObject({ dirty: true, saveError: 'chat_audio_reference_changed', draft: { video_to_sound: { references: [old], prompt: 'Typed while Main checks the original' } } })
    await f.controller.save()
    expect(f.server().draft.video_to_sound).toMatchObject({ references: [old], prompt: 'Typed while Main checks the original' })
    expect(f.api.saveChatAudioDraft.mock.calls[1]![0].draft.video_to_sound.references).toEqual([old])
    expect(f.api.saveChatAudioDraft.mock.calls[1]![0].operationId).not.toBe(f.api.saveChatAudioDraft.mock.calls[0]![0].operationId)
  })
  it('keeps a rejected unchanged replacement clean because the original draft is still the known saved version', async () => {
    const f = fixture(); await f.controller.load()
    const old = { entryId: 'old-video', placementId: 'old-placement', expectedRevision: 1 }
    f.controller.selectMode('video_to_sound'); f.controller.patchMode('video_to_sound', { references: [old] }); await f.controller.save()
    const revision = f.server().revision
    f.api.saveChatAudioDraft.mockRejectedValueOnce(rejected('chat_audio_reference_invalid'))
    await expect(f.controller.selectReferences('video_to_sound', [{ entryId: 'missing', placementId: 'missing', expectedRevision: 2 }], () => true)).rejects.toThrow('reference_invalid')
    expect(f.controller.getSnapshot()).toMatchObject({ dirty: false, saveError: 'chat_audio_reference_invalid', draft: { video_to_sound: { references: [old] } } })
    await f.controller.flush()
    expect(f.server().revision).toBe(revision)
  })
  it.each(['newer', 'aba'] as const)('does not roll a rejected reference back over a %s user selection', async newer => {
    const f = fixture(); await f.controller.load()
    const old = { entryId: 'old-video', placementId: 'old-placement', expectedRevision: 1 }
    const selected = { entryId: 'selected-video', placementId: 'selected-placement', expectedRevision: 2 }
    const latest = { entryId: 'latest-video', placementId: 'latest-placement', expectedRevision: 3 }
    f.controller.selectMode('video_to_sound'); f.controller.patchMode('video_to_sound', { references: [old] }); await f.controller.save()
    f.api.saveChatAudioDraft.mockClear()
    const gate = deferred<ChatAudioDraftRecord>(); f.api.saveChatAudioDraft.mockImplementationOnce(() => gate.promise)
    const choosing = f.controller.selectReferences('video_to_sound', [selected], () => true), failure = expect(choosing).rejects.toThrow('reference_changed')
    await vi.waitFor(() => expect(f.api.saveChatAudioDraft).toHaveBeenCalledOnce())
    f.controller.patchMode('video_to_sound', { references: [latest] })
    if (newer === 'aba') f.controller.patchMode('video_to_sound', { references: [selected] })
    gate.reject(rejected('chat_audio_reference_changed')); await failure
    expect(f.controller.getSnapshot().draft.video_to_sound.references).toEqual(newer === 'aba' ? [selected] : [latest])
    expect(f.server().draft.video_to_sound.references).toEqual([old])
  })
  it('reconciles an unknown accepted selection with its same operation instead of rolling it back', async () => {
    const f = fixture(); await f.controller.load(); f.controller.selectMode('video_to_sound'); await f.controller.save()
    f.api.saveChatAudioDraft.mockClear()
    const selected = { entryId: 'accepted-video', placementId: 'accepted-placement', expectedRevision: 2 }
    f.api.saveChatAudioDraft.mockImplementationOnce(async request => {
      await f.save(request)
      throw new ChatAudioClientError({ code: 'chat_audio_draft_save_timeout', retryable: true, outcome: 'unknown' })
    })
    await expect(f.controller.selectReferences('video_to_sound', [selected], () => true)).rejects.toThrow('save_timeout')
    expect(f.controller.getSnapshot().draft.video_to_sound.references).toEqual([selected])
    expect(f.server().draft.video_to_sound.references).toEqual([selected])
    await f.controller.save()
    expect(f.api.saveChatAudioDraft).toHaveBeenCalledTimes(2)
    expect(f.api.saveChatAudioDraft.mock.calls[1]![0].operationId).toBe(f.api.saveChatAudioDraft.mock.calls[0]![0].operationId)
    expect(f.controller.getSnapshot()).toMatchObject({ dirty: false, saveError: undefined })
  })
  it('restores an initially unknown selection when later same-operation reconciliation proves rejection', async () => {
    const f = fixture(); await f.controller.load()
    const old = { entryId: 'old-video', placementId: 'old-placement', expectedRevision: 1 }, selected = { entryId: 'unknown-A', placementId: 'placement-A', expectedRevision: 2 }
    f.controller.selectMode('video_to_sound'); f.controller.patchMode('video_to_sound', { references: [old], prompt: 'Original prompt' }); await f.controller.save()
    f.api.saveChatAudioDraft.mockClear()
    f.api.saveChatAudioDraft.mockRejectedValueOnce(new ChatAudioClientError({ code: 'chat_audio_draft_save_timeout', retryable: true, outcome: 'unknown' }))
    await expect(f.controller.selectReferences('video_to_sound', [selected], () => true)).rejects.toThrow('save_timeout')
    expect(f.controller.getSnapshot().draft.video_to_sound.references).toEqual([selected])
    expect(f.server().draft.video_to_sound.references).toEqual([old])
    f.controller.patchMode('video_to_sound', { prompt: 'Typed after the unknown response' })
    const gate = deferred<ChatAudioDraftRecord>(); f.api.saveChatAudioDraft.mockImplementationOnce(() => gate.promise)
    const reconciling = f.controller.flush(), definitiveFailure = expect(reconciling).rejects.toThrow('reference_changed')
    await vi.waitFor(() => expect(f.api.saveChatAudioDraft).toHaveBeenCalledTimes(2))
    const staleAutosave = f.controller.save(), staleFailure = expect(staleAutosave).rejects.toThrow('snapshot_superseded')
    gate.reject(rejected('chat_audio_reference_changed')); await definitiveFailure; await staleFailure
    expect(f.api.saveChatAudioDraft).toHaveBeenCalledTimes(2)
    expect(f.api.saveChatAudioDraft.mock.calls[1]![0].operationId).toBe(f.api.saveChatAudioDraft.mock.calls[0]![0].operationId)
    expect(f.controller.getSnapshot()).toMatchObject({ dirty: true, saveError: 'chat_audio_reference_changed', draft: { video_to_sound: { references: [old], prompt: 'Typed after the unknown response' } } })
    await f.controller.save()
    expect(f.api.saveChatAudioDraft).toHaveBeenCalledTimes(3)
    expect(f.api.saveChatAudioDraft.mock.calls[2]![0].draft.video_to_sound.references).toEqual([old])
    expect(f.api.saveChatAudioDraft.mock.calls[2]![0].operationId).not.toBe(f.api.saveChatAudioDraft.mock.calls[0]![0].operationId)
    expect(f.server().draft.video_to_sound).toMatchObject({ references: [old], prompt: 'Typed after the unknown response' })
  })
  it('invalidates a rejected A autosave even after a newer B selection owns the references', async () => {
    const f = fixture(); await f.controller.load(); f.controller.selectMode('video_to_sound'); await f.controller.save()
    f.api.saveChatAudioDraft.mockClear()
    const a = { entryId: 'A', placementId: 'placement-A', expectedRevision: 1 }, b = { entryId: 'B', placementId: 'placement-B', expectedRevision: 2 }
    const gate = deferred<ChatAudioDraftRecord>(); f.api.saveChatAudioDraft.mockImplementationOnce(() => gate.promise)
    const choosing = f.controller.selectReferences('video_to_sound', [a], () => true), choiceFailure = expect(choosing).rejects.toThrow('reference_changed')
    await vi.waitFor(() => expect(f.api.saveChatAudioDraft).toHaveBeenCalledOnce())
    const queuedA = f.controller.save(), abandonedFailure = expect(queuedA).rejects.toThrow('snapshot_superseded')
    f.controller.patchMode('video_to_sound', { references: [b], prompt: 'The newer B input' })
    gate.reject(rejected('chat_audio_reference_changed')); await choiceFailure; await abandonedFailure
    expect(f.api.saveChatAudioDraft).toHaveBeenCalledOnce()
    expect(f.controller.getSnapshot().draft.video_to_sound.references).toEqual([b])
    await f.controller.save()
    expect(f.api.saveChatAudioDraft).toHaveBeenCalledTimes(2)
    expect(f.api.saveChatAudioDraft.mock.calls[1]![0].draft.video_to_sound.references).toEqual([b])
    expect(f.server().draft.video_to_sound).toMatchObject({ references: [b], prompt: 'The newer B input' })
  })
  it('rechecks picker ownership after the save barrier and does not apply a stale selection', async () => {
    const f = fixture(); await f.controller.load(); f.controller.selectMode('video_to_sound')
    const gate = deferred<void>()
    f.api.saveChatAudioDraft.mockImplementationOnce(async request => { const saved = await f.save(request); await gate.promise; return saved })
    let current = true
    const choosing = f.controller.selectReferences('video_to_sound', [{ entryId: 'late-video', placementId: 'late-placement', expectedRevision: 2 }], () => current)
    const failure = expect(choosing).rejects.toThrow('draft_conflict')
    await vi.waitFor(() => expect(f.api.saveChatAudioDraft).toHaveBeenCalledOnce())
    current = false; f.controller.selectMode('music'); gate.resolve(); await failure
    expect(f.controller.getSnapshot().draft).toMatchObject({ mode: 'music', video_to_sound: { references: [] }, music: { references: [] } })
    expect(f.api.saveChatAudioDraft).toHaveBeenCalledOnce()
  })
  it('submits the click-time snapshot A while new edits B remain editable and are saved afterwards', async () => {
    const f = fixture(); await f.ready(); const gate = deferred<void>()
    f.api.submitChatAudio.mockImplementationOnce(async (request) => { const value = f.accept(request); await gate.promise; return value })
    const submitting = f.controller.submit(); await vi.waitFor(() => expect(f.api.submitChatAudio).toHaveBeenCalledOnce())
    f.controller.patchMode('speech', { prompt: 'Draft B', speechInstruction: 'New direction' })
    const savingB = f.controller.save(); gate.resolve(); const accepted = await submitting; await savingB
    expect(accepted.run.inputSnapshot.prompt).toBe('Draft A')
    expect(f.controller.getSnapshot().draft.speech).toMatchObject({ prompt: 'Draft B', speechInstruction: 'New direction' })
    expect(f.server().draft.speech.prompt).toBe('Draft B'); expect(f.api.submitChatAudio).toHaveBeenCalledOnce()
  })
  it('clears only an unchanged accepted input and does not undo acceptance when presentation throws', async () => {
    const f = fixture('chat-A', { accepted: () => { throw new Error('View refresh failed') } }); await f.ready()
    const result = await f.controller.submit(); expect(result.run.status).toBe('accepted')
    expect(f.controller.getSnapshot()).toMatchObject({ pending: undefined, submission: 'idle', draft: { speech: { prompt: '', modelConfigId: 'speech-A' } }, dirty: true })
    await f.controller.flush(); expect(f.server().draft.speech.prompt).toBe('')
    expect(f.callback).toHaveBeenCalledOnce()
  })
  it('does not clear an A→B→A edit sequence using mere text equality', async () => {
    const f = fixture(); await f.ready(); const gate = deferred<void>()
    f.api.submitChatAudio.mockImplementationOnce(async (request) => { const accepted = f.accept(request); await gate.promise; return accepted })
    const task = f.controller.submit(); await vi.waitFor(() => expect(f.api.submitChatAudio).toHaveBeenCalledOnce())
    f.controller.patchMode('speech', { prompt: 'Draft B' }); f.controller.patchMode('speech', { prompt: 'Draft A' }); gate.resolve(); await task
    expect(f.controller.getSnapshot().draft.speech.prompt).toBe('Draft A')
  })
  it('shares a single submit promise for rapid duplicate clicks', async () => {
    const f = fixture(); await f.ready()
    const first = f.controller.submit(), second = f.controller.submit()
    expect(first).toBe(second); expect((await first).run.id).toBe((await second).run.id)
    expect(f.api.submitChatAudio).toHaveBeenCalledOnce(); expect(f.callback).toHaveBeenCalledOnce()
  })
  it('recovers a lost acceptance response by command query without another submission', async () => {
    const f = fixture(); await f.ready()
    f.api.submitChatAudio.mockImplementationOnce(async (request) => { f.accept(request); throw new Error('Lost reply after acceptance') })
    const accepted = await f.controller.submit()
    expect(accepted.run.id).toBe('run-1'); expect(f.api.submitChatAudio).toHaveBeenCalledOnce()
    expect(f.controller.getSnapshot().pending).toBeUndefined(); expect(f.callback).toHaveBeenCalledOnce()
  })
  it('keeps an unknown outcome and retransmits only the same command after explicit retry', async () => {
    const f = fixture(); await f.ready()
    f.api.submitChatAudio.mockRejectedValueOnce(new Error('Transport unavailable'))
    await expect(f.controller.submit()).rejects.toThrow('Transport unavailable')
    const pending = f.controller.getSnapshot().pending!
    expect(f.controller.getSnapshot().submission).toBe('unknown')
    await expect(f.controller.flush()).rejects.toThrow('acceptance_unknown')
    await f.controller.submit()
    expect(f.api.submitChatAudio.mock.calls.map(([request]) => request)).toEqual([pending.request, pending.request])
  })
  it('saves new local input while acceptance is unknown but blocks leaving until the old command is resolved', async () => {
    const f = fixture(); await f.ready(); f.api.submitChatAudio.mockRejectedValueOnce(new Error('Unknown transport outcome'))
    await expect(f.controller.submit()).rejects.toThrow(); f.controller.patchMode('speech', { prompt: 'Draft B' })
    await f.controller.save(); expect(f.server().draft.speech.prompt).toBe('Draft B')
    await expect(f.controller.flush()).rejects.toThrow('acceptance_unknown')
    // A same-command redelivery is serialized by Main and can prove a rejected stale draft.
    await expect(f.controller.submit()).rejects.toThrow('draft_conflict')
    expect(f.controller.getSnapshot().pending).toBeUndefined(); expect(f.controller.getSnapshot().rejected?.snapshot.draft.speech.prompt).toBe('Draft A')
    await f.controller.flush(); expect(f.server().draft.speech.prompt).toBe('Draft B')
  })
  it('does not classify an explicit rejection as safe while its acceptance lookup also fails', async () => {
    const f = fixture(); await f.ready(); f.api.submitChatAudio.mockRejectedValueOnce(rejected('chat_audio_draft_conflict'))
    f.api.getChatAudioAcceptance.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Lookup failed'))
    await expect(f.controller.submit()).rejects.toThrow('draft_conflict')
    expect(f.controller.getSnapshot().submission).toBe('unknown'); expect(f.controller.getSnapshot().pending).toBeDefined()
  })
  it('replays a lost save acknowledgement using the original operation before saving a later edit', async () => {
    const f = fixture(); await f.ready()
    f.api.saveChatAudioDraft.mockImplementationOnce(async (request) => { await f.save(request); throw new Error('Save reply lost') })
    await expect(f.controller.save()).rejects.toThrow('Save reply lost')
    f.controller.patchMode('speech', { prompt: 'Draft B' }); await f.controller.save()
    const requests = f.api.saveChatAudioDraft.mock.calls.map(([request]) => request)
    expect(requests).toHaveLength(3); expect(requests[1]).toEqual(requests[0]); expect(requests[2]!.expectedRevision).toBe(1)
    expect(f.server().draft.speech.prompt).toBe('Draft B'); expect(f.controller.getSnapshot().dirty).toBe(false)
  })
  it('preserves local text on a concurrent save conflict and requires an explicit rebase decision', async () => {
    const f = fixture(); await f.ready(); f.replaceServer('Saved elsewhere')
    await expect(f.controller.save()).rejects.toThrow('draft_conflict')
    expect(f.controller.getSnapshot().draft.speech.prompt).toBe('Draft A')
    await f.controller.inspectConflict(); expect(f.controller.getSnapshot().conflict?.draft.speech.prompt).toBe('Saved elsewhere')
    await f.controller.resolveConflict('keep-local')
    expect(f.server().draft.speech.prompt).toBe('Draft A'); expect(f.controller.getSnapshot().dirty).toBe(false)
  })
  it('can explicitly keep the inspected saved draft without another write', async () => {
    const f = fixture(); await f.ready(); f.replaceServer('Saved version')
    await expect(f.controller.save()).rejects.toThrow(); await f.controller.inspectConflict()
    const count = f.api.saveChatAudioDraft.mock.calls.length
    await f.controller.resolveConflict('use-saved')
    expect(f.controller.getSnapshot().draft.speech.prompt).toBe('Saved version'); expect(f.api.saveChatAudioDraft).toHaveBeenCalledTimes(count)
  })
  it('refuses to overwrite a newer remote revision after an inspected conflict becomes stale', async () => {
    const f = fixture(); await f.ready(); f.replaceServer('Remote one'); await expect(f.controller.save()).rejects.toThrow()
    await f.controller.inspectConflict(); f.replaceServer('Remote two')
    await expect(f.controller.resolveConflict('keep-local')).rejects.toThrow('draft_conflict')
    expect(f.server().draft.speech.prompt).toBe('Remote two'); expect(f.controller.getSnapshot().draft.speech.prompt).toBe('Draft A')
  })
  it('does not overwrite new local edits with a delayed refresh response', async () => {
    const f = fixture(); await f.ready(); await f.controller.save(); const gate = deferred<ChatAudioDraftRecord>()
    f.api.getChatAudioDraft.mockReturnValueOnce(gate.promise)
    const refresh = f.controller.load(true); f.controller.patchMode('speech', { prompt: 'Draft B' }); gate.resolve(f.server()); await refresh
    expect(f.controller.getSnapshot().draft.speech.prompt).toBe('Draft B'); expect(f.controller.getSnapshot().dirty).toBe(true)
  })
  it('treats parameter order as equal while retaining literal template characters', async () => {
    const f = fixture(); await f.ready('${voice} is literal')
    f.controller.patchMode('speech', { parameterState: { schemaId: 'speech-v1', values: { speed: 1, format: 'mp3' } } })
    f.api.saveChatAudioDraft.mockImplementationOnce(async (request) => { const saved = await f.save(request); return { ...saved, draft: { ...saved.draft, speech: { ...saved.draft.speech, parameterState: { schemaId: 'speech-v1', values: { format: 'mp3', speed: 1 } } } } } })
    await f.controller.save(); expect(f.controller.getSnapshot().draft.speech.prompt).toBe('${voice} is literal')
    expect(chatAudioDraftIdentity(f.controller.getSnapshot().draft)).toBe(chatAudioDraftIdentity(f.server().draft))
  })
  it('never consumes input for an acceptance owned by another Chat', async () => {
    const f = fixture(); await f.ready()
    f.api.submitChatAudio.mockImplementationOnce(async (request) => ({ ...f.accept(request), workspaceItemId: 'chat-B' }))
    f.api.getChatAudioAcceptance.mockResolvedValue(undefined)
    await expect(f.controller.submit()).rejects.toThrow('reply_invalid')
    expect(f.controller.getSnapshot().draft.speech.prompt).toBe('Draft A'); expect(f.controller.getSnapshot().pending).toBeDefined()
  })
  it('binds explicit helper work to an acknowledged snapshot without applying results to newer edits', async () => {
    const f = fixture(); await f.ready(); const gate = deferred<void>(), action = vi.fn(async (record: ChatAudioDraftRecord) => { await gate.promise; return record.draft.speech.prompt })
    const helper = f.controller.withSavedSnapshot(action)
    await vi.waitFor(() => expect(action).toHaveBeenCalledOnce()); f.controller.patchMode('speech', { prompt: 'Draft B' }); gate.resolve()
    expect(await helper).toBe('Draft A'); expect(f.controller.getSnapshot().draft.speech.prompt).toBe('Draft B')
  })
  it('keeps a timed-out command queryable and reconciles a late accepted reply only once', async () => {
    const f = fixture('chat-A', { timeoutMs: 15 }); await f.ready(); const gate = deferred<ChatAudioAccepted>()
    f.api.submitChatAudio.mockReturnValueOnce(gate.promise)
    await expect(f.controller.submit()).rejects.toThrow('submission_timeout')
    const pending = f.controller.getSnapshot().pending!
    f.controller.patchMode('speech', { prompt: 'Draft B after timeout' }); gate.resolve(f.accept(pending.request))
    await vi.waitFor(() => expect(f.controller.getSnapshot().pending).toBeUndefined())
    expect(f.controller.getSnapshot().draft.speech.prompt).toBe('Draft B after timeout'); expect(f.callback).toHaveBeenCalledOnce()
    await f.controller.checkAcceptance(); expect(f.callback).toHaveBeenCalledOnce()
  })
  it('detaches presentation observers without retargeting an already-started save', async () => {
    const f = fixture(); await f.ready(); const gate = deferred<void>(), listener = vi.fn()
    f.controller.subscribe(listener)
    f.api.saveChatAudioDraft.mockImplementationOnce(async (request) => { await gate.promise; return f.save(request) })
    const saving = f.controller.save(); await vi.waitFor(() => expect(f.api.saveChatAudioDraft).toHaveBeenCalledOnce())
    f.controller.dispose(); listener.mockClear(); gate.resolve(); await saving
    expect(listener).not.toHaveBeenCalled(); expect(f.server().workspaceItemId).toBe('chat-A'); expect(f.server().draft.speech.prompt).toBe('Draft A')
  })
})
