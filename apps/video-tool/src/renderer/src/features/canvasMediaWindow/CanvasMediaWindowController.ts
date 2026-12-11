import type { AssetItem } from '@hoodmagic/video-core'
import type {
  CanvasMediaSubmission,
  CanvasMediaWindowApi,
  CanvasMediaWindowDraft,
  CanvasMediaWindowSession,
} from '../../../../shared/ipc/canvasMediaWindow'
import {
  createMediaWindowEditorDraft,
  imageWindowIssue,
  type MediaWindowEditorSnapshot,
  prepareMediaWindowVideoDraft,
  videoWindowIssue,
} from '../mediaWindow/MediaWindowEditorModel'

export type CanvasWindowFeedback =
  | 'session_read_failed'
  | 'source_changed'
  | 'reference_list_unavailable'
  | 'draft_protection_failed'
  | 'draft_saved'
  | 'draft_save_failed'
  | 'download_cancelled'
  | 'original_saved'
  | 'download_failed'
  | 'cannot_edit'
  | 'submission_failed'
  | 'submission_unknown'
  | 'preview_failed'
  | 'discard_failed'
  | 'recover_failed'
  | 'cancel_failed'

export type CanvasWindowState = {
  session?: CanvasMediaWindowSession | undefined
  draft?: CanvasMediaWindowDraft | undefined
  assets: readonly AssetItem[]
  dirty: boolean
  processing: boolean
  downloadBusy: boolean
  pauseSignal: number
  reloadSignal: number
  error?: CanvasWindowFeedback | undefined
  notice?: CanvasWindowFeedback | undefined
  leaveIntent?: 'preview' | 'close' | undefined
}

/** Pure UI projection, not a Chat session adapter. Canvas model admission stays Canvas-specific. */
export function canvasEditorSnapshot(session: CanvasMediaWindowSession): MediaWindowEditorSnapshot {
  return {
    surface: 'canvas',
    kind: session.kind,
    primarySource: session.primarySource,
    ...(session.source.kind === 'managed_input' || session.source.kind === 'imported_result'
      ? {}
      : { source: session.source }),
    models: session.models,
    originalModelConfigId: session.originalModelConfigId,
    durationSeconds: session.durationSeconds,
    language: session.language,
    availability: session.availability,
    draft: session.draft,
  }
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const identity = (session: CanvasMediaWindowSession): string =>
  JSON.stringify([
    session.sessionId,
    session.workspaceItemId,
    session.workflowId,
    session.nodeId,
    session.kind,
    session.source,
    session.target,
    session.primarySource,
  ])

/**
 * One controller per session, bound once to Main's pinned Canvas identity. It has no
 * active-workspace selector, history ref, Chat API, global store, or submit hook.
 */
export class CanvasMediaWindowController {
  private state: CanvasWindowState = {
    assets: [],
    dirty: false,
    processing: false,
    downloadBusy: false,
    pauseSignal: 0,
    reloadSignal: 0,
  }
  private listeners = new Set<() => void>()
  private alive = false
  private lifetime = 0
  private sessionRevision = 0
  private authorRevision = 0
  private parameterDirty = false
  private savedDraft: CanvasMediaWindowDraft | undefined
  private draftBaseRevision = 0
  private commandId: string | undefined
  private playbackId = `canvas-media-window:${crypto.randomUUID()}`
  private acceptedAnnotationTarget: string | undefined
  private saveThenLeave: 'preview' | 'close' | undefined
  private pendingLeave: { promise: Promise<void>; resolve(): void; reject(error: Error): void } | undefined

  constructor(readonly api: CanvasMediaWindowApi) {}
  getSnapshot = (): CanvasWindowState => this.state
  subscribe = (callback: () => void): (() => void) => {
    this.listeners.add(callback)
    return () => {
      this.listeners.delete(callback)
    }
  }
  private patch(value: Partial<CanvasWindowState>) {
    if (!this.alive) return
    this.state = { ...this.state, ...value }
    for (const callback of this.listeners) callback()
  }
  private owns(session: CanvasMediaWindowSession, lifetime = this.lifetime) {
    return (
      this.alive &&
      lifetime === this.lifetime &&
      this.state.session !== undefined &&
      identity(session) === identity(this.state.session)
    )
  }
  private ownsSubmission(
    value: CanvasMediaSubmission | undefined,
    session: CanvasMediaWindowSession,
    pinnedTarget = session.targetNodeId,
  ) {
    return (
      (!value?.workflowId || value.workflowId === session.workflowId) &&
      (!value?.nodeId || !pinnedTarget || value.nodeId === pinnedTarget) &&
      (!value?.nodeId || session.target.kind !== 'existing' || value.nodeId === session.target.nodeId)
    )
  }
  private applySession = (next: CanvasMediaWindowSession) => {
    if (!this.alive) return false
    const previous = this.state.session
    if (
      (previous && identity(previous) !== identity(next)) ||
      (previous?.targetNodeId &&
        next.targetNodeId &&
        previous.targetNodeId !== next.targetNodeId &&
        next.targetNodeId !== this.acceptedAnnotationTarget) ||
      !this.ownsSubmission(next.submission, next, previous?.targetNodeId ?? next.targetNodeId)
    ) {
      this.patch({ error: 'source_changed' })
      return false
    }
    if (next.targetNodeId === this.acceptedAnnotationTarget) this.acceptedAnnotationTarget = undefined
    this.sessionRevision++
    if (!previous) {
      this.draftBaseRevision = next.draftRevision
      this.savedDraft = clone(createMediaWindowEditorDraft(canvasEditorSnapshot(next)))
      this.commandId = next.submission?.commandId
      this.patch({ session: next, draft: clone(this.savedDraft) })
    } else {
      // Session notifications update progress/preferences, never replace authored
      // editor state or change source when the main Canvas selects another version.
      this.patch({
        session: {
          ...next,
          ...(next.draftRevision < previous.draftRevision
            ? { draftRevision: previous.draftRevision, draft: previous.draft }
            : {}),
        },
        reloadSignal:
          previous.availability !== 'available' && next.availability === 'available'
            ? this.state.reloadSignal + 1
            : this.state.reloadSignal,
      })
    }
    return true
  }
  private applyResponse(next: CanvasMediaWindowSession, requestedRevision: number) {
    const current = this.state.session
    return this.applySession(
      current && requestedRevision !== this.sessionRevision
        ? { ...next, language: current.language, theme: current.theme }
        : next,
    )
  }
  connect = (): (() => void) => {
    this.alive = true
    const lifetime = ++this.lifetime
    const beforeRead = this.sessionRevision
    const offSession = this.api.onSessionChanged((session) => {
      if (this.alive && lifetime === this.lifetime) this.applySession(session)
    })
    const offPlayback = this.api.onPlaybackChanged((event) => {
      if (this.alive && event.playerId !== this.playbackId) this.patch({ pauseSignal: this.state.pauseSignal + 1 })
    })
    void this.api.readSession().then(
      (session) => {
        if (this.alive && lifetime === this.lifetime && beforeRead === this.sessionRevision) this.applySession(session)
      },
      () => {
        if (this.alive && lifetime === this.lifetime) this.patch({ error: 'session_read_failed' })
      },
    )
    void this.api.listAssets().then(
      (assets) => {
        if (this.alive && lifetime === this.lifetime) this.patch({ assets })
      },
      () => {
        if (this.alive && lifetime === this.lifetime) this.patch({ notice: 'reference_list_unavailable' })
      },
    )
    return () => {
      this.alive = false
      ++this.lifetime
      offSession()
      offPlayback()
      void this.api.notifyPlayback({ playerId: this.playbackId, playing: false }).catch(() => {})
    }
  }
  dismissError = () => this.patch({ error: undefined })
  dismissNotice = () => this.patch({ notice: undefined })
  mediaFailed = () => this.patch({ error: 'preview_failed' })
  mediaLoaded = () => {
    if (this.state.error === 'preview_failed') this.dismissError()
  }
  playback = (playing: boolean) => {
    void this.api.notifyPlayback({ playerId: this.playbackId, playing }).catch(() => {})
  }
  markDirty = (dirty: boolean) => {
    const next = dirty || this.parameterDirty
    if (next === this.state.dirty) return
    const session = this.state.session
    const lifetime = this.lifetime
    const revision = ++this.authorRevision
    this.patch({ dirty: next })
    void this.api.markDraftChanged({ dirty: next }).catch(() => {
      if (session && this.owns(session, lifetime) && revision === this.authorRevision)
        this.patch({ error: 'draft_protection_failed' })
    })
  }
  updateDraft = (draft: CanvasMediaWindowDraft, parameters = false) => {
    if (this.state.processing || draft.kind !== this.state.session?.kind) return
    if (parameters) this.parameterDirty = true
    this.patch({ draft: clone(draft) })
    this.markDirty(true)
  }
  /** Imports use only the Canvas child bridge and retire late results on disposal. */
  importLocalAssets: CanvasMediaWindowApi['importLocalAssets'] = async (request) => {
    const session = this.state.session
    const lifetime = this.lifetime
    if (!session || !request?.assetType || !['Image', 'Video', 'Audio'].includes(request.assetType))
      throw Error('Canvas reference import unavailable')
    const result = await this.api.importLocalAssets({
      assetType: request.assetType,
      allowMultiple: request.allowMultiple === true,
    })
    if (!this.owns(session, lifetime)) return { cancelled: true, items: [] }
    if (!result.cancelled && result.items) {
      const merged = new Map(this.state.assets.map((item) => [item.id, item]))
      for (const item of result.items) merged.set(item.id, item)
      this.patch({ assets: [...merged.values()] })
    }
    return result
  }
  download = async () => {
    const session = this.state.session
    const lifetime = this.lifetime
    if (!session || this.state.downloadBusy) return
    this.patch({ downloadBusy: true, error: undefined, notice: undefined })
    try {
      const result = await this.api.download()
      if (this.owns(session, lifetime))
        this.patch({ notice: result.cancelled ? 'download_cancelled' : 'original_saved' })
    } catch {
      if (this.owns(session, lifetime)) this.patch({ error: 'download_failed' })
    } finally {
      if (this.owns(session, lifetime)) this.patch({ downloadBusy: false })
    }
  }
  setMode = async (mode: 'preview' | 'edit') => {
    const session = this.state.session
    const lifetime = this.lifetime
    if (!session || this.state.processing) return
    const revision = this.sessionRevision
    this.playback(false)
    this.patch({ processing: true, pauseSignal: this.state.pauseSignal + 1 })
    try {
      const next = await this.api.setMode({ mode })
      if (this.owns(session, lifetime) && this.applyResponse(next, revision))
        this.patch({ error: undefined, notice: undefined })
    } catch {
      if (this.owns(session, lifetime)) this.patch({ error: 'cannot_edit' })
    } finally {
      if (this.owns(session, lifetime)) this.patch({ processing: false })
    }
  }
  requestLeave = (intent: 'preview' | 'close') => {
    if (this.state.processing) return
    if (this.state.dirty) this.patch({ leaveIntent: intent })
    else void this.finishLeave(intent)
  }
  prepareLeave = (): Promise<void> => {
    if (this.pendingLeave) {
      if (!this.state.processing && this.state.dirty) this.requestLeave('close')
      return this.pendingLeave.promise
    }
    if (this.state.processing) return Promise.reject(Error('The media operation is still pending.'))
    if (!this.state.session) return Promise.reject(Error('The media session is still loading.'))
    if (!this.state.dirty) return this.finishLeave('close')
    let resolve!: () => void
    let reject!: (error: Error) => void
    const promise = new Promise<void>((accept, fail) => {
      resolve = accept
      reject = fail
    })
    this.pendingLeave = { promise, resolve, reject }
    this.requestLeave('close')
    return promise
  }
  keepEditing = () => {
    this.saveThenLeave = undefined
    this.patch({ leaveIntent: undefined })
    this.pendingLeave?.reject(Error('Media navigation cancelled.'))
    this.pendingLeave = undefined
  }
  saveBeforeLeave = () => {
    this.saveThenLeave = this.state.leaveIntent
    this.patch({ leaveIntent: undefined })
  }
  private async finishLeave(intent: 'preview' | 'close') {
    if (intent === 'preview') await this.setMode('preview')
    else {
      try {
        await this.api.close()
        this.pendingLeave?.resolve()
        this.pendingLeave = undefined
      } catch {
        this.patch({ error: 'draft_protection_failed' })
        this.pendingLeave?.reject(Error('Could not close the media session.'))
        this.pendingLeave = undefined
        throw Error('Could not close the media session.')
      }
    }
  }
  discard = async () => {
    const session = this.state.session
    const lifetime = this.lifetime
    const intent = this.state.leaveIntent
    if (!session || !intent || this.state.processing) return
    try {
      await this.api.markDraftChanged({ dirty: false })
      if (!this.owns(session, lifetime)) return
      this.parameterDirty = false
      ++this.authorRevision
      this.patch({
        draft: clone(this.savedDraft ?? createMediaWindowEditorDraft(canvasEditorSnapshot(session))),
        dirty: false,
        leaveIntent: undefined,
      })
      this.saveThenLeave = undefined
      await this.finishLeave(intent)
    } catch {
      if (this.owns(session, lifetime)) this.patch({ error: 'discard_failed' })
    }
  }
  private applySubmission(value: CanvasMediaSubmission) {
    const session = this.state.session
    if (!session) return false
    if (!this.ownsSubmission(value, session)) {
      this.patch({ error: 'source_changed' })
      return false
    }
    return this.applySession({
      ...session,
      submission: value,
      ...(value.status === 'accepted'
        ? { draftMatchesSubmission: true, targetNodeId: value.nodeId ?? session.targetNodeId }
        : {}),
    })
  }
  recover = async () => this.submissionAction('recover')
  cancel = async () => this.submissionAction('cancel')
  private async submissionAction(action: 'recover' | 'cancel') {
    const session = this.state.session
    const lifetime = this.lifetime
    if (!session || this.state.processing) return
    this.patch({ processing: true })
    try {
      const value = await (action === 'recover' ? this.api.recoverSubmission() : this.api.cancelGeneration())
      if (this.owns(session, lifetime) && this.applySubmission(value)) this.patch({ error: undefined })
    } catch {
      if (this.owns(session, lifetime)) this.patch({ error: action === 'recover' ? 'recover_failed' : 'cancel_failed' })
    } finally {
      if (this.owns(session, lifetime)) this.patch({ processing: false })
    }
  }
  acceptAnnotationTarget = (nodeId: string) => {
    if (this.state.session?.target.kind === 'derived') this.acceptedAnnotationTarget = nodeId
  }
  completeAnnotationSave = async (
    operationDraft: import('../../components/generation/SharedOperationDraft').SharedOperationDraft,
  ) => {
    const session = this.state.session
    if (!session || session.kind !== 'video') throw Error('Canvas video session unavailable')
    const saved = await this.api.readSession()
    if (!this.owns(session) || !this.applyResponse(saved, this.sessionRevision))
      throw Error('Canvas annotation target changed')
    this.savedDraft =
      saved.draft?.kind === 'video' ? clone(saved.draft) : { kind: 'video', operationDraft: clone(operationDraft) }
    this.draftBaseRevision = saved.draftRevision
    await this.api.markDraftChanged({ dirty: false })
    if (!this.owns(session)) throw Error('Canvas annotation session changed')
    this.parameterDirty = false
    ++this.authorRevision
    this.patch({ draft: clone(this.savedDraft), dirty: false, error: undefined, notice: 'draft_saved' })
    await this.finishLeave('close')
  }
  runAction = async (value: CanvasMediaWindowDraft, generate: boolean) => {
    if (value.kind === 'video' && generate) throw Error('Generate edited videos from the Canvas node.')
    const session = this.state.session
    const lifetime = this.lifetime
    if (!session || this.state.processing) throw Error('Canvas operation pending')
    const status = session.submission?.status
    if (
      generate &&
      (status === 'submitting' ||
        status === 'acceptance_unknown' ||
        (status === 'accepted' && session.draftMatchesSubmission !== false && !this.state.dirty))
    )
      return
    const prepared: CanvasMediaWindowDraft =
      value.kind === 'video'
        ? {
            kind: 'video',
            operationDraft: prepareMediaWindowVideoDraft(canvasEditorSnapshot(session), value.operationDraft),
          }
        : value
    const issue = generate
      ? prepared.kind === 'video'
        ? videoWindowIssue(canvasEditorSnapshot(session), prepared.operationDraft, this.state.assets)
        : imageWindowIssue(canvasEditorSnapshot(session), prepared)
      : undefined
    if (issue) throw Error('Canvas editor validation failed')
    this.patch({ processing: true, error: undefined, notice: undefined })
    let attemptedSubmit = false
    try {
      const revision = this.sessionRevision
      const saved = await this.api.saveDraft({ draft: prepared, expectedDraftRevision: this.draftBaseRevision })
      if (!this.owns(session, lifetime)) return
      if (!this.applyResponse(saved, revision)) return
      this.savedDraft = clone(prepared)
      this.draftBaseRevision = saved.draftRevision
      await this.api.markDraftChanged({ dirty: false })
      if (!this.owns(session, lifetime)) return
      this.parameterDirty = false
      ++this.authorRevision
      this.patch({ draft: clone(prepared), dirty: false, notice: generate ? undefined : 'draft_saved' })
      if (generate) {
        if (status === 'accepted' || status === 'failed') this.commandId = undefined
        this.commandId ??= crypto.randomUUID()
        attemptedSubmit = true
        this.applySubmission({ status: 'submitting', commandId: this.commandId })
        const submission = await this.api.submit({
          commandId: this.commandId,
          draft: prepared,
          expectedDraftRevision: saved.draftRevision,
        })
        if (!this.owns(session, lifetime)) return
        this.applySubmission(submission)
        if (submission.status === 'failed') {
          this.commandId = undefined
          this.patch({ error: 'submission_failed' })
        }
      }
    } catch (failure) {
      if (this.owns(session, lifetime)) {
        if (attemptedSubmit) {
          // Lost IPC acknowledgement must never enable a new chargeable command.
          this.applySubmission({
            status: 'acceptance_unknown',
            ...(this.commandId ? { commandId: this.commandId } : {}),
          })
          const recovered = await this.api.recoverSubmission().catch(() => undefined)
          if (this.owns(session, lifetime) && recovered && recovered.status !== 'idle') this.applySubmission(recovered)
        } else this.patch({ error: 'draft_save_failed' })
      }
      if (!attemptedSubmit) throw failure
    } finally {
      if (this.owns(session, lifetime)) {
        this.patch({ processing: false })
        if (!generate && !this.state.error && this.saveThenLeave) {
          const intent = this.saveThenLeave
          this.saveThenLeave = undefined
          await this.finishLeave(intent)
        }
      }
    }
  }
}
