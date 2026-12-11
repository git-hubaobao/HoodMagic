import type { DirectorApi, DirectorRecovery, DirectorRecoverySave, DirectorScene, DirectorSceneContent, DirectorSceneSave, DirectorSceneVersion } from '../../../../shared/workbench/director'
import { parseDirectorSceneContent } from '../../../../shared/workbench/directorValidation'

export type DirectorDocumentState = Readonly<{
  phase: 'loading' | 'ready' | 'recovery' | 'error'
  scene?: DirectorScene; draft?: DirectorSceneContent; recoveries: readonly DirectorRecovery[]
  versions: readonly DirectorSceneVersion[]; dirty: boolean; saving: boolean; canUndo: boolean; canRedo: boolean
  errorCode?: string | undefined
  decisionPending?: boolean
}>
type DocumentApi = Pick<DirectorApi, 'getDirectorScene' | 'listDirectorRecoveries' | 'checkpointDirectorScene' | 'saveDirectorScene' | 'restoreDirectorRecovery' | 'discardDirectorRecovery' | 'listDirectorVersions' | 'restoreDirectorVersion'>
const clone = (content: DirectorSceneContent) => parseDirectorSceneContent(JSON.parse(JSON.stringify(content)))
const key = (content: DirectorSceneContent) => JSON.stringify(parseDirectorSceneContent(content))
const errorCode = (error: unknown): string => { const code = (error as { code?: unknown })?.code; return typeof code === 'string' && /^director_[a-z0-9_]+$/u.test(code) ? code : 'director_operation_failed' }
const failure = (code: string) => Object.assign(new Error(code), { code })
const HISTORY_BYTES = 16 * 1024 * 1024

/** One captured scene, one client recovery identity, and one serialized save stream.
 * A failed acknowledgement retains its exact operation ID. A later edit is never
 * replaced by an older save response, and a scene change never retargets this owner. */
export class DirectorDocumentController {
  private state: DirectorDocumentState = { phase: 'loading', recoveries: [], versions: [], dirty: false, saving: false, canUndo: false, canRedo: false }
  private readonly listeners = new Set<() => void>()
  private readonly undoStack: DirectorSceneContent[] = []
  private readonly redoStack: DirectorSceneContent[] = []
  private clientId: string
  private currentRecovery: DirectorRecovery | undefined
  private checkpointRequest: DirectorRecoverySave | undefined
  private saveRequest: DirectorSceneSave | undefined
  private saving: Promise<DirectorScene> | undefined
  private refreshing: Promise<DirectorScene> | undefined
  private initializing: Promise<void> | undefined
  private reviewing: Promise<void> | undefined
  private choiceTask: Promise<void> | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private closed = false
  private choicePending: { kind: 'restore' | 'discard' | 'version'; operationId: string; id: string; revision: number; sceneRevision: number } | undefined

  constructor(readonly sceneId: string, private readonly api: DocumentApi, private readonly id: () => string = () => crypto.randomUUID(), private readonly saveDelay = 600, private readonly timeoutMs = 30_000) { this.clientId = `editor-${id()}` }
  preview?: (content: DirectorSceneContent) => import('../../../../shared/workbench/director').DirectorScenePreview | undefined
  readonly getSnapshot = (): DirectorDocumentState => this.state
  readonly subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  initialize(): Promise<void> {
    if (this.closed) return Promise.reject(failure('director_document_closed'))
    if (this.state.phase === 'ready' || this.state.phase === 'recovery') return Promise.resolve()
    if (!this.initializing) this.initializing = this.load().finally(() => { this.initializing = undefined })
    return this.initializing
  }
  edit(update: (content: DirectorSceneContent) => DirectorSceneContent): void {
    this.assertReady()
    this.assertEditable()
    const previous = this.state.draft!, next = clone(update(clone(previous)))
    if (key(previous) === key(next)) return
    this.undoStack.push(previous); this.redoStack.length = 0; this.trimHistory()
    this.setDraft(next); this.schedule()
  }
  undo(): void {
    this.assertReady(); this.assertEditable()
    const previous = this.undoStack.pop()
    if (!previous) return
    this.redoStack.push(this.state.draft!); this.setDraft(previous); this.schedule()
  }
  redo(): void {
    this.assertReady(); this.assertEditable()
    const next = this.redoStack.pop()
    if (!next) return
    this.undoStack.push(this.state.draft!); this.setDraft(next); this.schedule()
  }
  /** Navigation/window-close waits here, so persistence failure cannot unmount the owner. */
  flush(): Promise<DirectorScene> {
    clearTimeout(this.timer); this.timer = undefined
    if (this.saving) return this.saving
    if (this.state.phase !== 'ready') return Promise.reject(failure(this.state.phase === 'recovery' ? 'director_recovery_decision_required' : this.state.errorCode ?? 'director_document_not_ready'))
    this.publish({ ...this.state, saving: true, errorCode: undefined })
    const task = this.drain().catch((error) => { this.publish({ ...this.state, errorCode: errorCode(error) }); throw error }).finally(() => {
      if (this.saving === task) this.saving = undefined
      this.publish({ ...this.state, saving: false })
    })
    this.saving = task; return task
  }
  refreshPreview(): Promise<DirectorScene> {
    if (this.refreshing) return this.refreshing
    const task = (async () => {
      const scene = await this.flush()
      let preview: import('../../../../shared/workbench/director').DirectorScenePreview | undefined
      try { preview = this.preview?.(scene.content) } catch { return scene }
      if (!preview) return scene
      // One refresh identity survives a lost response; newer drafts remain owned.
      this.saveRequest = { operationId: this.id(), sceneId: this.sceneId, expectedRevision: scene.revision, content: clone(scene.content), preview }
      return this.flush()
    })().finally(() => { if (this.refreshing === task) this.refreshing = undefined })
    this.refreshing = task
    return task
  }
  async prepareLeave(): Promise<void> {
    if (this.initializing) await this.initializing
    if (this.refreshing) await this.refreshing
    if (this.reviewing) await this.reviewing
    if (this.choiceTask) await this.choiceTask
    if (this.choicePending) throw failure('director_recovery_acknowledgement_pending')
    // Existing recovery copies may remain unchosen in Main. No local edits exist
    // in that phase, so leaving does not discard or silently accept one of them.
    if (this.state.phase === 'recovery' && !this.state.dirty) return
    if (this.state.phase === 'error' && !this.state.dirty) return
    if (this.state.dirty || this.saving || this.checkpointRequest || this.saveRequest) await this.flush()
  }
  openSaved(): void {
    if (this.choicePending || this.choiceTask) throw failure('director_recovery_acknowledgement_pending')
    if (this.state.phase !== 'recovery' || !this.state.scene) throw failure('director_recovery_decision_required')
    // Keeping the saved scene must not overwrite the recovery copy the user
    // deliberately left available. Further edits get a new recovery identity.
    this.clientId = `editor-${this.id()}`
    this.currentRecovery = undefined; this.checkpointRequest = undefined; this.saveRequest = undefined
    this.undoStack.length = 0; this.redoStack.length = 0
    this.publish({ ...this.state, phase: 'ready', draft: clone(this.state.scene.content), dirty: false, saving: false, canUndo: false, canRedo: false, errorCode: undefined })
  }
  async reviewRecovery(): Promise<void> {
    clearTimeout(this.timer)
    if (this.choicePending || this.choiceTask) throw failure('director_recovery_acknowledgement_pending')
    if (this.reviewing) return this.reviewing
    const task = (async () => {
      // Settle an in-flight operation first. On conflict, checkpoint the latest
      // local intent without trying to overwrite the newer formal scene again.
      await this.saving?.catch(() => {})
      if (this.saveRequest) {
        try { await this.flush() } catch (error) {
          if (!['director_revision_conflict', 'director_recovery_conflict'].includes(errorCode(error))) throw error
        }
      }
      if (this.state.dirty && this.state.draft && this.state.scene) await this.checkpointLatest()
      const [scene, recoveries] = await Promise.all([this.request(this.api.getDirectorScene(this.sceneId)), this.request(this.api.listDirectorRecoveries(this.sceneId))])
      this.assertOwned(scene)
      this.currentRecovery = undefined; this.checkpointRequest = undefined; this.saveRequest = undefined
      this.undoStack.length = 0; this.redoStack.length = 0
      this.publish({ phase: 'recovery', scene, draft: clone(scene.content), recoveries, versions: [], dirty: false, saving: false, canUndo: false, canRedo: false })
    })().catch((error) => { this.publish({ ...this.state, errorCode: errorCode(error) }); throw error }).finally(() => { if (this.reviewing === task) this.reviewing = undefined })
    this.reviewing = task; return task
  }
  async chooseRecovery(recoveryId: string, restore: boolean): Promise<void> {
    if (this.state.phase !== 'recovery' || !this.state.scene) throw failure('director_recovery_decision_required')
    const recovery = this.state.recoveries.find((item) => item.id === recoveryId)
    if (!recovery) throw failure('director_recovery_conflict')
    const kind = restore ? 'restore' : 'discard'
    const intent = this.choicePending
    if (intent && (intent.kind !== kind || intent.id !== recovery.id || intent.revision !== recovery.revision || intent.sceneRevision !== this.state.scene.revision)) throw failure('director_recovery_acknowledgement_pending')
    if (this.choiceTask) return this.choiceTask
    const pending = intent ?? { kind, operationId: this.id(), id: recovery.id, revision: recovery.revision, sceneRevision: this.state.scene.revision }
    this.choicePending = pending
    this.publish({ ...this.state, saving: true, errorCode: undefined })
    const task = (async () => { try {
      const request = { operationId: pending.operationId, sceneId: this.sceneId, recoveryId: recovery.id, expectedRecoveryRevision: pending.revision, expectedSceneRevision: pending.sceneRevision }
      if (restore) {
        const scene = await this.request(this.api.restoreDirectorRecovery(request)); this.assertOwned(scene)
        this.choicePending = undefined
        this.publish({ ...this.state, phase: 'ready', scene, draft: clone(scene.content), recoveries: this.state.recoveries.filter((item) => item.id !== recovery.id), dirty: false, saving: false, canUndo: false, canRedo: false })
      } else {
        await this.request(this.api.discardDirectorRecovery(request)); this.choicePending = undefined
        this.publish({ ...this.state, recoveries: this.state.recoveries.filter((item) => item.id !== recovery.id), saving: false })
      }
    } catch (error) {
      if (['director_revision_conflict', 'director_recovery_conflict', 'director_scene_unavailable'].includes(errorCode(error))) this.choicePending = undefined
      this.publish({ ...this.state, saving: false, errorCode: errorCode(error) }); throw error
    } })().finally(() => { if (this.choiceTask === task) this.choiceTask = undefined })
    this.choiceTask = task; return task
  }
  async retryPendingAction(): Promise<void> {
    const pending = this.choicePending
    if (pending?.kind === 'version') return this.restoreVersion(pending.revision)
    if (pending) return this.chooseRecovery(pending.id, pending.kind === 'restore')
    if (this.state.phase === 'error') return this.initialize()
    await this.flush()
  }
  async loadVersions(): Promise<void> {
    await this.prepareLeave()
    const versions = await this.request(this.api.listDirectorVersions(this.sceneId))
    if (versions.some((version) => version.sceneId !== this.sceneId)) throw failure('director_version_unavailable')
    this.publish({ ...this.state, versions })
  }
  async restoreVersion(revision: number): Promise<void> {
    const saved = await this.flush(), pending = this.choicePending
    if (pending && (pending.kind !== 'version' || pending.revision !== revision || pending.sceneRevision !== saved.revision)) throw failure('director_recovery_acknowledgement_pending')
    if (this.choiceTask) return this.choiceTask
    const choice = pending ?? { kind: 'version' as const, operationId: this.id(), id: this.sceneId, revision, sceneRevision: saved.revision }
    this.choicePending = choice
    this.publish({ ...this.state, saving: true })
    const task = (async () => { try {
      const scene = await this.request(this.api.restoreDirectorVersion({ operationId: choice.operationId, sceneId: this.sceneId, expectedRevision: choice.sceneRevision, sourceRevision: revision }))
      this.assertOwned(scene); this.choicePending = undefined
      this.undoStack.length = 0; this.redoStack.length = 0
      this.publish({ ...this.state, scene, draft: clone(scene.content), dirty: false, canUndo: false, canRedo: false, errorCode: undefined })
    } catch (error) {
      if (['director_revision_conflict', 'director_version_unavailable', 'director_scene_unavailable'].includes(errorCode(error))) this.choicePending = undefined
      this.publish({ ...this.state, errorCode: errorCode(error) }); throw error
    } })().finally(() => { if (this.choiceTask === task) this.choiceTask = undefined; this.publish({ ...this.state, saving: false }) })
    this.choiceTask = task; return task
  }
  async dispose(): Promise<void> {
    clearTimeout(this.timer)
    await Promise.allSettled([this.initializing, this.reviewing, this.choiceTask, this.saving, this.refreshing].filter((task): task is Promise<void> | Promise<DirectorScene> => !!task))
    // Unexpected unmount still attempts a recovery checkpoint, never a reset or
    // new source scene. Ordinary navigation is gated by prepareLeave before this.
    try {
      if (this.saveRequest && this.state.phase === 'ready') await this.flush()
      if (this.state.dirty && this.state.scene && this.state.draft) await this.checkpointLatest()
    } finally { this.closed = true; this.listeners.clear() }
  }

  private async load(): Promise<void> {
    this.publish({ ...this.state, phase: 'loading', errorCode: undefined })
    try {
      const [scene, recoveries] = await Promise.all([this.request(this.api.getDirectorScene(this.sceneId)), this.request(this.api.listDirectorRecoveries(this.sceneId))])
      this.assertOwned(scene)
      if (recoveries.some((draft) => draft.sceneId !== this.sceneId)) throw failure('director_recovery_conflict')
      this.publish({ phase: recoveries.length ? 'recovery' : 'ready', scene, draft: clone(scene.content), recoveries, versions: [], dirty: false, saving: false, canUndo: false, canRedo: false })
    } catch (error) { this.publish({ ...this.state, phase: 'error', errorCode: errorCode(error) }); throw error }
  }
  private async drain(): Promise<DirectorScene> {
    while (this.state.dirty || this.checkpointRequest || this.saveRequest) {
      this.assertReady()
      if (!this.saveRequest) {
        const recovery = await this.checkpointLatest(false)
        let preview: import('../../../../shared/workbench/director').DirectorScenePreview | undefined
        try { preview = this.preview?.(recovery.content) } catch { /* Preview is an attachment; a GPU failure never blocks scene saving. */ }
        this.saveRequest = { ...(preview ? { preview } : {}), operationId: this.id(), sceneId: this.sceneId, expectedRevision: this.state.scene!.revision, content: clone(recovery.content), recovery: { id: recovery.id, expectedRevision: recovery.revision } }
      }
      const request = this.saveRequest, scene = await this.request(this.api.saveDirectorScene(request))
      this.assertOwned(scene)
      if (scene.revision <= request.expectedRevision || key(scene.content) !== key(request.content)) throw failure('director_save_acknowledgement_invalid')
      this.saveRequest = undefined; this.currentRecovery = undefined
      this.publish({ ...this.state, scene, dirty: key(this.state.draft!) !== key(scene.content), recoveries: this.state.recoveries.filter((copy) => copy.id !== request.recovery?.id), errorCode: undefined })
    }
    return this.state.scene!
  }
  private async checkpointLatest(catchUp = true): Promise<DirectorRecovery> {
    let result: DirectorRecovery | undefined
    do {
      if (!this.checkpointRequest) {
        const content = clone(this.state.draft!)
        this.checkpointRequest = { operationId: this.id(), sceneId: this.sceneId, clientId: this.clientId, expectedRevision: this.currentRecovery?.revision ?? 0, baseRevision: this.state.scene!.revision, content }
      }
      const request = this.checkpointRequest, recovery = await this.request(this.api.checkpointDirectorScene(request))
      if (recovery.sceneId !== this.sceneId || recovery.clientId !== this.clientId || recovery.revision <= request.expectedRevision || key(recovery.content) !== key(request.content)) throw failure('director_save_acknowledgement_invalid')
      this.currentRecovery = recovery; this.checkpointRequest = undefined; result = recovery
      this.publish({ ...this.state, recoveries: [...this.state.recoveries.filter((item) => item.id !== recovery.id), recovery] })
    } while (catchUp && key(result.content) !== key(this.state.draft!))
    return result
  }
  private assertOwned(scene: DirectorScene): void { if (scene.id !== this.sceneId || scene.deletedAt) throw failure('director_scene_unavailable') }
  private assertReady(): void { if (this.closed || this.state.phase !== 'ready' || !this.state.scene || !this.state.draft) throw failure('director_document_not_ready') }
  private assertEditable(): void { if (this.reviewing || this.choicePending || this.choiceTask) throw failure('director_recovery_acknowledgement_pending') }
  private setDraft(draft: DirectorSceneContent): void { this.publish({ ...this.state, draft, dirty: key(draft) !== key(this.state.scene!.content), canUndo: this.undoStack.length > 0, canRedo: this.redoStack.length > 0 }) }
  private trimHistory(): void {
    while (this.undoStack.length > 50) this.undoStack.shift()
    let bytes = this.undoStack.reduce((sum, content) => sum + key(content).length * 2, 0)
    while (bytes > HISTORY_BYTES && this.undoStack.length > 1) bytes -= key(this.undoStack.shift()!).length * 2
  }
  private schedule(): void { clearTimeout(this.timer); if (this.saveDelay >= 0) this.timer = setTimeout(() => { void this.flush().catch(() => {}) }, this.saveDelay) }
  private publish(state: DirectorDocumentState): void {
    if (this.closed) return
    this.state = { ...state, decisionPending: !!this.choicePending }
    for (const listener of this.listeners) { try { listener() } catch { /* Rendering observers do not own durable writes. */ } }
  }
  private request<T>(pending: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(failure('director_acknowledgement_timeout')), this.timeoutMs) })
    return Promise.race([pending, timeout]).finally(() => { clearTimeout(timer) })
  }
}
