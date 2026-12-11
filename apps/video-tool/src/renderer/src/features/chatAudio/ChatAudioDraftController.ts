import { ChatAudioClientError, readChatAudioFailure } from '../../../../shared/ipc/chatAudio'
import type { ChatAudioAccepted, ChatAudioApi, ChatAudioDraft, ChatAudioDraftRecord, ChatAudioDraftSaveRequest, ChatAudioMode, ChatAudioModeDraft, ChatAudioSubmitRequest } from '../../../../shared/workbench/chatAudio'
import { createChatAudioDraft, parseChatAudioDraft } from '../../../../shared/workbench/chatAudioValidation'

export type AudioDraftSnapshot = Readonly<{ version: number; draft: ChatAudioDraft }>
type ReferenceSelection = Readonly<{ mode: ChatAudioMode; version: number; previous: ChatAudioModeDraft['references']; selected: ChatAudioModeDraft['references'] }>
type Save = Readonly<{ request: ChatAudioDraftSaveRequest; snapshot: AudioDraftSnapshot; referenceSelection?: ReferenceSelection }>
export type PendingAudioSubmission = Readonly<{ request: ChatAudioSubmitRequest; snapshot: AudioDraftSnapshot }>
export type ChatAudioDraftState = Readonly<{
  phase: 'idle' | 'loading' | 'ready' | 'failed'; record: ChatAudioDraftRecord | undefined; draft: ChatAudioDraft
  editRevision: number; dirty: boolean; saving: boolean; submission: 'idle' | 'submitting' | 'unknown'
  loadError: string | undefined; saveError: string | undefined; submitError: string | undefined
  pending: PendingAudioSubmission | undefined; accepted: ChatAudioAccepted | undefined
  rejected: PendingAudioSubmission | undefined; conflict: ChatAudioDraftRecord | undefined
}>
type Api = Pick<ChatAudioApi, 'getChatAudioDraft' | 'saveChatAudioDraft' | 'submitChatAudio' | 'getChatAudioAcceptance'>
const error = (code: string, unknown = false) => new ChatAudioClientError({ code, retryable: unknown, outcome: unknown ? 'unknown' : 'rejected' })
export const chatAudioFailureCode = (value: unknown, fallback: string): string => readChatAudioFailure(value)?.code ?? fallback
const stable = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`).join(',')}}`
  return JSON.stringify(value)
}
export const chatAudioDraftIdentity = (draft: ChatAudioDraft): string => stable(draft)

/** One mounted Chat owns this controller. A queued mutation never consults the active Chat. */
export class ChatAudioDraftController {
  private state: ChatAudioDraftState = Object.freeze({ phase: 'idle', record: undefined, draft: createChatAudioDraft(), editRevision: 0, dirty: false, saving: false, submission: 'idle', loadError: undefined, saveError: undefined, submitError: undefined, pending: undefined, accepted: undefined, rejected: undefined, conflict: undefined })
  private readonly listeners = new Set<() => void>()
  private readonly acceptedCommands = new Set<string>()
  private writes: Promise<unknown> = Promise.resolve()
  private loadTask: Promise<void> | undefined
  private submitTask: Promise<ChatAudioAccepted> | undefined
  private pendingSave: Save | undefined
  private savedLocalRevision = 0
  private readonly referenceEditVersions: Record<ChatAudioMode, number> = { speech: 0, music: 0, video_to_sound: 0, text_to_sound: 0 }
  private readonly snapshotReferenceVersions = new WeakMap<AudioDraftSnapshot, Readonly<Record<ChatAudioMode, number>>>()
  private readonly rejectedReferenceVersions: Record<ChatAudioMode, Set<number>> = { speech: new Set(), music: new Set(), video_to_sound: new Set(), text_to_sound: new Set() }
  private loadEpoch = 0
  private stopped = false
  constructor(readonly api: Api, readonly workspaceItemId: string, readonly options: Readonly<{ id?: () => string; timeoutMs?: number; accepted?(result: ChatAudioAccepted): void }> = {}) {}
  getSnapshot = (): ChatAudioDraftState => this.state
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  capture(): AudioDraftSnapshot {
    const snapshot = Object.freeze({ version: this.state.editRevision, draft: parseChatAudioDraft(this.state.draft) })
    this.snapshotReferenceVersions.set(snapshot, { ...this.referenceEditVersions })
    return snapshot
  }

  load(force = false): Promise<void> {
    if (this.loadTask) return this.loadTask
    if (!force && this.state.phase === 'ready') return Promise.resolve()
    if (this.state.dirty || this.pendingSave || this.state.pending) return Promise.reject(error('chat_audio_local_draft_pending'))
    const epoch = ++this.loadEpoch, version = this.state.editRevision
    this.set({ phase: this.state.record ? 'ready' : 'loading', loadError: undefined })
    const task = this.call(this.api.getChatAudioDraft(this.workspaceItemId), 'chat_audio_draft_load_timeout').then((value) => {
      const record = this.record(value)
      if (this.stopped || epoch !== this.loadEpoch || version !== this.state.editRevision || this.state.dirty || this.pendingSave) return
      if (this.state.record && record.revision < this.state.record.revision) return
      this.savedLocalRevision = version
      this.set({ phase: 'ready', record, draft: record.draft, dirty: false, loadError: undefined, saveError: undefined })
    }).catch((failure: unknown) => {
      if (!this.stopped && epoch === this.loadEpoch) this.set({ phase: this.state.record ? 'ready' : 'failed', loadError: chatAudioFailureCode(failure, 'chat_audio_draft_load_failed') })
      throw failure
    }).finally(() => { if (this.loadTask === task) this.loadTask = undefined })
    this.loadTask = task
    return task
  }
  edit(update: (draft: ChatAudioDraft) => ChatAudioDraft): void {
    this.assertReady()
    const draft = parseChatAudioDraft(update(this.state.draft))
    if (chatAudioDraftIdentity(draft) === chatAudioDraftIdentity(this.state.draft)) return
    for (const mode of ['speech', 'music', 'video_to_sound', 'text_to_sound'] as const) {
      if (stable(draft[mode].references) !== stable(this.state.draft[mode].references)) this.referenceEditVersions[mode] += 1
    }
    this.set({ draft, editRevision: this.state.editRevision + 1, dirty: true, submitError: undefined })
  }
  patchMode(mode: ChatAudioMode, patch: Partial<ChatAudioModeDraft>): void { this.edit((draft) => ({ ...draft, [mode]: { ...draft[mode], ...patch } })) }
  selectMode(mode: ChatAudioMode): void { this.edit((draft) => ({ ...draft, mode })) }
  save(): Promise<ChatAudioDraftRecord> {
    this.assertReady()
    const snapshot = this.capture()
    return this.enqueue(() => this.persist(snapshot))
  }
  /** Main must acknowledge the selected original before a picker finishes. */
  selectReferences(mode: ChatAudioMode, references: ChatAudioModeDraft['references'], isCurrent: () => boolean): Promise<void> {
    this.assertReady()
    const snapshot = this.capture()
    return this.enqueue(async () => {
      // Reconcile any unknown prior save and preserve edits that preceded the
      // selection. A late picker cannot start writing into a different target.
      await this.persist(snapshot)
      if (!isCurrent() || this.state.draft.mode !== mode || stable(this.state.draft[mode].references) !== stable(snapshot.draft[mode].references)) throw error('chat_audio_draft_conflict')
      const previous = this.state.draft[mode].references
      this.patchMode(mode, { references })
      const ownedVersion = this.referenceEditVersions[mode], selected = this.state.draft[mode].references, selectedSnapshot = this.capture()
      await this.persist(selectedSnapshot, { mode, version: ownedVersion, previous, selected })
    })
  }
  async flush(): Promise<void> {
    // Failed initial reads contain no editable local data and must not trap navigation.
    if (!this.state.record) return
    await this.enqueue(async () => {
      for (let pass = 0; this.state.dirty || this.pendingSave; pass += 1) {
        if (pass >= 20) throw error('chat_audio_still_editing')
        await this.persist(this.capture())
      }
      if (this.state.pending) throw error('chat_audio_acceptance_unknown', true)
    })
  }
  withSavedSnapshot<T>(action: (record: ChatAudioDraftRecord, snapshot: AudioDraftSnapshot) => Promise<T>): Promise<T> {
    this.assertReady()
    const snapshot = this.capture()
    return this.enqueue(async () => action(await this.persist(snapshot), snapshot))
  }

  submit(coverPreparationOperationId?: string): Promise<ChatAudioAccepted> {
    this.assertReady()
    if (this.submitTask) return this.submitTask
    const existing = this.state.pending, snapshot = existing?.snapshot ?? this.capture()
    this.set({ submission: 'submitting', submitError: undefined })
    const task = this.enqueue(async () => {
      if (existing) return this.deliver(existing)
      const record = await this.persist(snapshot)
      const request: ChatAudioSubmitRequest = { workspaceItemId: this.workspaceItemId, commandId: this.id(), expectedDraftRevision: record.revision, ...(coverPreparationOperationId ? { coverPreparationOperationId } : {}) }
      const pending = Object.freeze({ request, snapshot })
      this.set({ pending })
      return this.deliver(pending)
    }).catch((failure: unknown) => {
      if (!this.stopped) this.set({ submission: this.state.pending ? 'unknown' : 'idle', submitError: chatAudioFailureCode(failure, 'chat_audio_submission_failed') })
      throw failure
    }).finally(() => { if (this.submitTask === task) this.submitTask = undefined })
    this.submitTask = task
    return task
  }
  async checkAcceptance(): Promise<ChatAudioAccepted | undefined> {
    const pending = this.state.pending
    if (!pending) return this.state.accepted
    const result = await this.call(this.api.getChatAudioAcceptance({ workspaceItemId: this.workspaceItemId, commandId: pending.request.commandId }), 'chat_audio_acceptance_timeout')
    if (result) this.accept(result, pending)
    else if (this.state.pending === pending) this.set({ submission: 'unknown', submitError: 'chat_audio_acceptance_unknown' })
    return result
  }

  async inspectConflict(): Promise<ChatAudioDraftRecord> {
    this.assertReady()
    const record = this.record(await this.call(this.api.getChatAudioDraft(this.workspaceItemId), 'chat_audio_draft_load_timeout'))
    this.set({ conflict: record })
    return record
  }
  dismissConflict(): void { this.set({ conflict: undefined }) }
  resolveConflict(choice: 'keep-local' | 'use-saved'): Promise<void> {
    return this.enqueue(async () => {
      if (this.state.pending) throw error('chat_audio_acceptance_unknown', true)
      const record = this.state.conflict
      if (!record) throw error('chat_audio_conflict_not_inspected')
      this.pendingSave = undefined
      const nextVersion = this.state.editRevision + 1
      this.savedLocalRevision = choice === 'use-saved' ? nextVersion : nextVersion - 1
      this.set({ record, draft: choice === 'use-saved' ? record.draft : this.state.draft, editRevision: nextVersion, dirty: choice === 'keep-local', saveError: undefined, conflict: undefined })
      if (choice === 'keep-local') await this.persist(this.capture())
    })
  }
  dispose(): void { this.stopped = true; this.loadEpoch += 1; this.listeners.clear() }

  private async deliver(pending: PendingAudioSubmission): Promise<ChatAudioAccepted> {
    try {
      const previous = await this.call(this.api.getChatAudioAcceptance({ workspaceItemId: this.workspaceItemId, commandId: pending.request.commandId }), 'chat_audio_acceptance_timeout')
      if (previous) { this.accept(previous, pending); return previous }
      // Retransmission retains the same command ID and frozen acknowledged revision.
      // Main serializes this command and returns any existing acceptance before compiling.
      const sending = this.api.submitChatAudio(pending.request)
      void sending.then((result) => { if (!this.stopped && this.state.pending === pending) this.accept(result, pending) }).catch(() => {})
      const result = await this.call(sending, 'chat_audio_submission_timeout')
      this.accept(result, pending)
      return result
    } catch (failure) {
      let known: ChatAudioAccepted | undefined, queryConfirmed = false
      try { known = await this.call(this.api.getChatAudioAcceptance({ workspaceItemId: this.workspaceItemId, commandId: pending.request.commandId }), 'chat_audio_acceptance_timeout'); queryConfirmed = true } catch { /* A missing reply is not proof of rejection. */ }
      if (known) { this.accept(known, pending); return known }
      if (this.acceptedCommands.has(pending.request.commandId) && this.state.accepted) return this.state.accepted
      if (this.state.pending === pending && queryConfirmed && readChatAudioFailure(failure)?.outcome === 'rejected') this.set({ pending: undefined, rejected: pending, submission: 'idle' })
      throw failure
    }
  }
  private accept(result: ChatAudioAccepted, pending: PendingAudioSubmission): void {
    if (result.workspaceItemId !== this.workspaceItemId || result.run.commandId !== pending.request.commandId || result.acceptedDraftRevision !== pending.request.expectedDraftRevision || !result.run.id || !result.messageId) throw error('chat_audio_reply_invalid', true)
    if (this.acceptedCommands.has(pending.request.commandId)) return
    this.acceptedCommands.add(pending.request.commandId)
    if (this.stopped) return
    const unchanged = this.state.editRevision === pending.snapshot.version && chatAudioDraftIdentity(this.state.draft) === chatAudioDraftIdentity(pending.snapshot.draft)
    this.set({ pending: undefined, accepted: result, rejected: undefined, submission: 'idle', submitError: undefined })
    if (unchanged) {
      const mode = pending.snapshot.draft.mode
      this.patchMode(mode, { prompt: '', lyrics: '', references: [] })
    }
    try { this.options.accepted?.(result) } catch { /* Acceptance is durable even when presentation refresh fails. */ }
  }
  private async persist(snapshot: AudioDraftSnapshot, referenceSelection?: ReferenceSelection): Promise<ChatAudioDraftRecord> {
    this.assertReady()
    // Autosave/submit may already have captured the tentative reference while
    // Main was validating it. It cannot re-publish an explicitly rolled-back
    // selection or turn that older snapshot into a different generation input.
    const references = this.snapshotReferenceVersions.get(snapshot)
    if (references && (['speech', 'music', 'video_to_sound', 'text_to_sound'] as const).some(mode => this.rejectedReferenceVersions[mode].has(references[mode]))) throw error('chat_audio_snapshot_superseded')
    this.set({ saving: true, saveError: undefined })
    try {
      if (this.pendingSave) await this.commitSave(this.pendingSave)
      if (snapshot.version < this.savedLocalRevision) throw error('chat_audio_snapshot_superseded')
      if (snapshot.version === this.savedLocalRevision && chatAudioDraftIdentity(snapshot.draft) === chatAudioDraftIdentity(this.state.record!.draft)) return this.state.record!
      const save: Save = { request: { operationId: this.id(), workspaceItemId: this.workspaceItemId, expectedRevision: this.state.record!.revision, draft: snapshot.draft }, snapshot, ...(referenceSelection ? { referenceSelection } : {}) }
      this.pendingSave = save
      return await this.commitSave(save)
    } catch (failure) {
      // A definite rejection accepted no write. Allow a corrected draft to use
      // a new operation instead of replaying the same invalid reference forever.
      // Unknown receipts still retain the original ID for exact reconciliation.
      if (readChatAudioFailure(failure)?.outcome === 'rejected') this.pendingSave = undefined
      this.set({ saveError: chatAudioFailureCode(failure, 'chat_audio_draft_save_failed') })
      throw failure
    } finally { this.set({ saving: false }) }
  }
  private async commitSave(save: Save): Promise<ChatAudioDraftRecord> {
    try {
      const record = this.record(await this.call(this.api.saveChatAudioDraft(save.request), 'chat_audio_draft_save_timeout'))
      if (record.revision !== save.request.expectedRevision + 1 || chatAudioDraftIdentity(record.draft) !== chatAudioDraftIdentity(save.snapshot.draft)) throw error('chat_audio_reply_invalid', true)
      if (this.pendingSave === save) this.pendingSave = undefined
      this.savedLocalRevision = save.snapshot.version
      this.set({ record, ...(this.state.editRevision === save.snapshot.version ? { draft: record.draft } : {}), dirty: this.state.editRevision !== save.snapshot.version, saveError: undefined })
      return record
    } catch (failure) {
      // This context survives Unknown with pendingSave. A later same-operation
      // reconciliation can therefore reject the original selection exactly once,
      // even after the picker and its initial selectReferences call have ended.
      if (save.referenceSelection && readChatAudioFailure(failure)?.outcome === 'rejected') this.rejectReferenceSelection(save.referenceSelection)
      throw failure
    }
  }
  private rejectReferenceSelection(selection: ReferenceSelection): void {
    const { mode, version, previous, selected } = selection
    this.rejectedReferenceVersions[mode].add(version)
    // Only this operation's references can be restored. New prompt edits remain
    // in the draft, while newer references and A-to-B-to-A choices retain theirs.
    if (this.stopped || this.referenceEditVersions[mode] !== version || stable(this.state.draft[mode].references) !== stable(selected)) return
    this.patchMode(mode, { references: previous })
    if (chatAudioDraftIdentity(this.state.draft) === chatAudioDraftIdentity(this.state.record!.draft)) {
      this.savedLocalRevision = this.state.editRevision
      this.set({ dirty: false })
    }
  }
  private record(value: ChatAudioDraftRecord): ChatAudioDraftRecord {
    if (!value || value.workspaceItemId !== this.workspaceItemId || !Number.isSafeInteger(value.revision) || value.revision < 0 || typeof value.updatedAt !== 'string') throw error('chat_audio_reply_invalid', true)
    return Object.freeze({ ...value, draft: parseChatAudioDraft(value.draft) })
  }
  private id(): string { return this.options.id?.() ?? globalThis.crypto.randomUUID() }
  private assertReady(): void { if (this.stopped || this.state.phase !== 'ready' || !this.state.record) throw error('chat_audio_draft_not_ready') }
  private enqueue<T>(action: () => Promise<T>): Promise<T> {
    const task = this.writes.catch(() => {}).then(() => { if (this.stopped) throw error('runtime_closing'); return action() })
    this.writes = task
    return task
  }
  private call<T>(promise: Promise<T>, code: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(error(code, true)), this.options.timeoutMs ?? 30_000) })
    return Promise.race([promise, timeout]).finally(() => { if (timer) clearTimeout(timer) })
  }
  private set(patch: Partial<ChatAudioDraftState>): void { if (this.stopped) return; this.state = Object.freeze({ ...this.state, ...patch }); for (const listener of this.listeners) { try { listener() } catch { /* Observer failures do not own persistence. */ } } }
}
