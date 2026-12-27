import type { AnimationApi, AnimationContent, AnimationDocument } from '../../../../shared/animation/contracts'

export type AnimationEditorState = Readonly<{ document?: AnimationDocument; draft?: AnimationContent; dirty: boolean; saving: boolean; composing: boolean; error?: string }>
/** One serialized save queue retains every unsaved edit, including edits made
 * while a save is in flight. Conflicts are surfaced without overwriting either draft. */
export class AnimationEditorController {
  readonly editorId = crypto.randomUUID()
  private leaseTimer: ReturnType<typeof setInterval> | undefined
  private leaseId: string | undefined
  private leaseReady = true
  private state: AnimationEditorState = { dirty: false, saving: false, composing: false }
  private listeners = new Set<() => void>()
  private undoStack: AnimationContent[] = []
  private redoStack: AnimationContent[] = []
  private sequence = 0
  private saveTail = Promise.resolve()
  private timer: ReturnType<typeof setTimeout> | undefined
  private pendingSave: { sequence: number; operationId: string; revision: number; content: AnimationContent } | undefined
  constructor(private readonly api: AnimationApi) {}
  getSnapshot = (): AnimationEditorState => this.state
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  async open(id: string): Promise<void> {
    await this.prepare()
    if (this.leaseId !== id) { await this.releaseLease(); await this.api.editorLease?.({ animationId: id, editorId: this.editorId, action: 'acquire' }); this.leaseId = id; this.leaseReady = true }
    const document = await this.api.get(id)
    if (this.state.document?.id !== document.id || this.state.document.revision !== document.revision) {
      this.undoStack = []; this.redoStack = []
    }
    this.pendingSave = undefined
    this.set({ document, draft: document.content, dirty: false, saving: false, composing: false })
    if (!this.leaseTimer && this.api.editorLease) this.leaseTimer = setInterval(() => { const animationId = this.leaseId; if (animationId) void this.api.editorLease({ animationId, editorId: this.editorId, action: 'acquire' }).then(() => { this.leaseReady = true }).catch(error => { this.leaseReady = false; this.set({ ...this.state, error: error instanceof Error ? error.message : 'animation_manual_lease_lost' }) }) }, 10000)
  }
  async close(): Promise<void> { await this.prepare(); await this.releaseLease() }
  private async releaseLease(): Promise<void> { if (this.leaseTimer) clearInterval(this.leaseTimer); this.leaseTimer = undefined; if (this.leaseId) { await this.api.editorLease?.({ animationId: this.leaseId, editorId: this.editorId, action: 'release' }); this.leaseId = undefined } }
  edit(update: (draft: AnimationContent) => AnimationContent): void {
    if (!this.state.draft || !this.leaseReady) return
    this.undoStack.push(this.state.draft); if (this.undoStack.length > 100) this.undoStack.shift()
    this.redoStack = []; this.sequence++
    this.set({ ...this.state, draft: update(this.state.draft), dirty: true, error: undefined })
    this.schedule()
  }
  composing(value: boolean): void { this.set({ ...this.state, composing: value }); if (!value) this.schedule() }
  undo(): void { const previous = this.undoStack.pop(); if (!previous || !this.state.draft) return; this.redoStack.push(this.state.draft); this.sequence++; this.set({ ...this.state, draft: previous, dirty: true, error: undefined }); this.schedule() }
  redo(): void { const next = this.redoStack.pop(); if (!next || !this.state.draft) return; this.undoStack.push(this.state.draft); this.sequence++; this.set({ ...this.state, draft: next, dirty: true, error: undefined }); this.schedule() }
  save(): Promise<void> {
    if (this.timer) clearTimeout(this.timer)
    const work = this.saveTail.then(async () => {
      if (!this.state.dirty || !this.state.draft || !this.state.document) return
      if (this.state.composing) throw new Error('animation_composition_pending')
      const document = this.state.document
      // Reuse the same identity when the prior acknowledgement may have been lost.
      const pending = this.pendingSave ?? { sequence: this.sequence, operationId: crypto.randomUUID(), revision: document.revision, content: this.state.draft }
      this.pendingSave = pending
      this.set({ ...this.state, saving: true, error: undefined })
      try {
        const saved = await this.api.save({ operationId: pending.operationId, animationId: document.id, expectedRevision: pending.revision, content: pending.content, editorId: this.editorId })
        this.pendingSave = undefined
        const dirty = this.sequence !== pending.sequence
        this.set({ ...this.state, document: saved, draft: dirty ? this.state.draft : saved.content, dirty, saving: false, error: undefined })
        if (dirty) this.schedule()
      } catch (error) {
        this.set({ ...this.state, saving: false, dirty: true, error: error instanceof Error ? error.message : 'animation_save_failed' })
        throw error
      }
    })
    this.saveTail = work.catch(() => {})
    return work
  }
  async prepare(): Promise<void> {
    if (this.timer) clearTimeout(this.timer)
    if (this.state.composing) throw new Error('animation_composition_pending')
    await this.saveTail
    while (this.state.dirty) await this.save()
  }
  async copyDraft(): Promise<AnimationDocument> {
    if (!this.state.draft) throw new Error('animation_missing')
    const created = await this.api.create({ operationId: crypto.randomUUID(), title: `${this.state.draft.title} (copy)`, template: 'title' })
    return this.api.save({ operationId: crypto.randomUUID(), animationId: created.id, expectedRevision: created.revision, content: this.state.draft })
  }
  async saveCopyAndOpen(): Promise<void> {
    const saved = await this.copyDraft()
    if (this.timer) clearTimeout(this.timer)
    this.pendingSave = undefined; this.undoStack = []; this.redoStack = []
    await this.releaseLease(); await this.api.editorLease?.({ animationId: saved.id, editorId: this.editorId, action: 'acquire' }); this.leaseId = saved.id; this.leaseReady = true
    this.set({ document: saved, draft: saved.content, dirty: false, saving: false, composing: false })
    await this.open(saved.id)
  }
  dispose(): void { if (this.timer) clearTimeout(this.timer); if (this.leaseTimer) clearInterval(this.leaseTimer); if (this.leaseId && !this.state.dirty && !this.state.saving) void this.releaseLease().catch(() => {}); this.listeners.clear() }
  private schedule(): void { if (this.timer) clearTimeout(this.timer); if (!this.state.composing) this.timer = setTimeout(() => { void this.save().catch(() => {}) }, 900) }
  private set(state: { [K in keyof AnimationEditorState]: AnimationEditorState[K] | undefined }): void {
    const { document, draft, error, ...rest } = state
    this.state = { ...rest, ...(document ? { document } : {}), ...(draft ? { draft } : {}), ...(error ? { error } : {}) } as AnimationEditorState
    for (const listener of this.listeners) listener()
  }
}
