import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  parseVideoOperationParameters,
  type VideoAnnotationDocumentRef,
  type VideoPrimarySourceIdentity,
} from '@hoodmagic/video-core'
import {
  type ChatMediaSource,
  type ChatMediaSubmission,
  type ChatMediaWindowDraft,
  type ChatMediaWindowSession,
  mediaWindowIdentifier,
  parseOpenChatMediaWindow,
} from '../../../shared/ipc/chatMediaWindow'
import type { AnnotationSaveReceipt, VideoAnnotationTargetSaveRequest } from '../../../shared/ipc/videoAnnotation'
import type { RendererGenerationRuntimeModelDto } from '../../../shared/providerConfigurationV5Contracts'
import { withChatMediaRecoveryUrl } from './ChatMediaWindowResourceUrl'
import { mediaSessionResourceUrl, releaseMediaSessionResource } from './MediaSessionResources'
import { parseAnnotationTargetSave } from './VideoAnnotationTargetSupport'

export type ResolvedChatMedia = {
  kind: 'image' | 'video'
  mediaUrl: string
  title: string
  revision: string
  width?: number | undefined
  height?: number | undefined
  durationSeconds?: number | undefined
  primarySource?: VideoPrimarySourceIdentity | undefined
  modelConfigId?: string | undefined
  availability: ChatMediaWindowSession['availability']
}
export type ChatMediaWindowJournal = {
  version: 1
  revision: string
  draft?: ChatMediaWindowDraft
  draftRevision?: number
  submission?: ChatMediaSubmission
  commandId?: string
  fingerprint?: string
  sourceChanged?: boolean
  legacyDraft?: ChatMediaWindowDraft
}
type Entry = {
  id: string
  key: string
  owner: number
  workspaceItemId: string
  source: ChatMediaSource
  resolved: ResolvedChatMedia
  mode: 'preview' | 'edit'
  journal: ChatMediaWindowJournal
  dirty: boolean
  annotations: Set<string>
  pending?: Promise<ChatMediaSubmission>
  closed: boolean
  resourceRecoveryId: string
  publicationSequence: number
  observedDraftRevision: number
  initialFrameId?: string | undefined
  frameSelectionRevision?: number | undefined
}
export type ChatMediaWindowDependencies = {
  resolveSource(workspaceItemId: string, source: ChatMediaSource): Promise<ResolvedChatMedia>
  readEnvironment(): Promise<{
    theme: 'dark' | 'light'
    language: 'zh' | 'en'
    models: readonly RendererGenerationRuntimeModelDto[]
  }>
  loadJournal(key: string): Promise<ChatMediaWindowJournal | undefined>
  mutateJournal(
    key: string,
    update: (current: ChatMediaWindowJournal | undefined) => ChatMediaWindowJournal,
  ): Promise<ChatMediaWindowJournal>
  assertOwnerActive?(owner: number): void
  publish(owner: number, session: ChatMediaWindowSession): void
  exportOriginal(
    owner: number,
    workspaceItemId: string,
    source: ChatMediaSource,
    sessionId: string,
  ): Promise<{ cancelled: boolean }>
  submit(
    workspaceItemId: string,
    source: ChatMediaSource,
    draft: ChatMediaWindowDraft,
    taskId: string,
  ): Promise<{ taskId: string }>
  findSubmission(
    taskId: string,
  ): Promise<{ status: 'accepted' | 'acceptance_unknown' | 'failed'; taskId: string } | undefined>
  captureAnnotation(
    source: VideoPrimarySourceIdentity,
    timestamp: number,
  ): Promise<import('@hoodmagic/video-core').VideoAnnotationFrame>
  loadAnnotation(ref: VideoAnnotationDocumentRef): Promise<import('@hoodmagic/video-core').VideoAnnotationDocument>
  saveAnnotation(
    request: import('@hoodmagic/video-core').VideoAnnotationSaveRequest,
  ): Promise<VideoAnnotationDocumentRef>
  readOperationDraft?(
    workspaceItemId: string,
    source: VideoPrimarySourceIdentity,
  ): Promise<import('../../../shared/ipc/videoAnnotation').ChatVideoOperationDraftSnapshot>
  saveAnnotationTarget?(
    workspaceItemId: string,
    source: VideoPrimarySourceIdentity,
    request: VideoAnnotationTargetSaveRequest,
    legacyDraft?: import('../../../shared/ipc/chatMediaWindow').ChatMediaOperationDraft,
  ): Promise<AnnotationSaveReceipt>
  projectAnnotation?(
    reference: VideoAnnotationDocumentRef,
  ): Promise<readonly import('@hoodmagic/video-core').VideoAnnotationMaterialProjection[]>
}
export class ChatMediaWindowInputError extends Error {}
const fail = (message: string): never => {
  throw new ChatMediaWindowInputError(message)
}
const fingerprint = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const clone = <T>(value: T): T => structuredClone(value)
const record = (input: unknown): Record<string, unknown> => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('Invalid media window request.')
  return input as Record<string, unknown>
}
const exact = (value: Record<string, unknown>, keys: string[]) => {
  if (Object.keys(value).some((key) => !keys.includes(key))) throw new TypeError('Unsupported media window field.')
}

/** Owner-scoped Chat media sessions. Business authority never comes from a URL or active project. */
export class ChatMediaWindowService {
  private readonly annotationSaves = new Map<string, number>()
  hasUnsavedAnnotations(workspaceItemId: string, source: VideoPrimarySourceIdentity): boolean {
    return [...this.entries.values()].some(
      (entry) =>
        !entry.closed &&
        entry.resolved.kind === 'video' &&
        entry.workspaceItemId === workspaceItemId &&
        isDeepStrictEqual(entry.resolved.primarySource, source) &&
        (entry.dirty || this.annotationSaves.has(entry.id)),
    )
  }
  private readonly entries = new Map<string, Entry>()
  private readonly retiredOwners = new Set<number>()
  private disposed = false
  private readonly opening = new Map<string, Promise<{ sessionId: string }>>()
  constructor(private readonly dependencies: ChatMediaWindowDependencies) {}
  /** Synchronous Main permission queries never load sources or alter a journal. */
  hasOwnedSession(owner: number): boolean {
    return (
      !this.disposed &&
      !this.retiredOwners.has(owner) &&
      [...this.entries.values()].some((entry) => entry.owner === owner && !entry.closed)
    )
  }
  hasActiveVideoPreview(owner: number): boolean {
    if (this.disposed || this.retiredOwners.has(owner)) return false
    const entries = [...this.entries.values()].filter((entry) => entry.owner === owner && !entry.closed)
    const entry = entries[0]
    return (
      entries.length === 1 &&
      entry?.mode === 'preview' &&
      entry.resolved.kind === 'video' &&
      entry.resolved.availability === 'available'
    )
  }
  private async mutateJournal(
    key: string,
    update: (current: ChatMediaWindowJournal | undefined) => ChatMediaWindowJournal,
  ) {
    const journal = await this.dependencies.mutateJournal(key, (current) => {
      if (
        current &&
        (current.version !== 1 ||
          (current.draftRevision !== undefined &&
            (!Number.isSafeInteger(current.draftRevision) || current.draftRevision < 0)))
      )
        return fail('Saved editor draft cannot be read. It has not been overwritten.')
      return update(current)
    })
    // Sessions in two parent windows share a persisted source, not editor state.
    // Only the saved snapshot/outcome is synchronized; unsaved UI drafts remain local.
    for (const entry of this.entries.values()) if (!entry.closed && entry.key === key) entry.journal = clone(journal)
    return journal
  }
  private async publishKey(key: string): Promise<void> {
    await Promise.all(
      [...this.entries.values()]
        .filter((entry) => !entry.closed && entry.key === key)
        .map((entry) => this.publish(entry)),
    )
  }
  private key(_owner: number, workspaceItemId: string, source: ChatMediaSource) {
    // Persisted key deliberately omits ephemeral webContents/session IDs.
    return fingerprint([workspaceItemId, source])
  }
  async open(owner: number, input: unknown): Promise<{ sessionId: string }> {
    if (this.disposed || this.retiredOwners.has(owner)) return fail('The parent window is closed.')
    this.dependencies.assertOwnerActive?.(owner)
    const request = parseOpenChatMediaWindow(input)
    const key = this.key(owner, request.workspaceItemId, request.source)
    const existing = [...this.entries.values()].find((e) => !e.closed && e.owner === owner && e.key === key)
    if (existing) {
      // Verify that the origin still exists, but never replace a working editor/draft.
      await this.verify(existing, true)
      if (request.initialMode === 'edit' && existing.mode !== 'edit') {
        existing.mode = 'edit'
      }
      if (request.initialFrameId !== undefined) {
        existing.initialFrameId = request.initialFrameId
        existing.frameSelectionRevision = (existing.frameSelectionRevision ?? 0) + 1
      }
      await this.publish(existing)
      return { sessionId: existing.id }
    }
    const openingKey = `${owner}:${key}`
    const pending = this.opening.get(openingKey)
    if (pending) {
      const result = await pending
      const entry = this.entries.get(result.sessionId)
      if (!entry || entry.closed) return fail('The parent window is closed.')
      if (request.initialMode === 'edit' && entry.mode !== 'edit') {
        entry.mode = 'edit'
      }
      if (request.initialFrameId !== undefined) {
        entry.initialFrameId = request.initialFrameId
        entry.frameSelectionRevision = (entry.frameSelectionRevision ?? 0) + 1
      }
      await this.publish(entry)
      return result
    }
    const operation = (async () => {
      const resolved = await this.dependencies.resolveSource(request.workspaceItemId, request.source)
      let journal = await this.dependencies.loadJournal(key)
      if (
        journal &&
        (journal.version !== 1 ||
          (journal.draftRevision !== undefined &&
            (!Number.isSafeInteger(journal.draftRevision) || journal.draftRevision < 0)))
      )
        return fail('Saved editor draft cannot be read. It has not been overwritten.')
      if (!journal || journal.revision !== resolved.revision) {
        // Recovery/replacement does not erase authored work or an unknown paid
        // outcome. The existing annotation service independently rechecks hashes.
        journal = await this.mutateJournal(key, (latest) =>
          !latest
            ? { version: 1, revision: resolved.revision }
            : latest.revision === resolved.revision
              ? latest
              : { ...latest, revision: resolved.revision, sourceChanged: true },
        )
      }
      if (journal.submission && ['submitting', 'accepted', 'acceptance_unknown'].includes(journal.submission.status)) {
        const taskId = journal.submission.taskId
        const commandId = journal.commandId
        const observedStatus = journal.submission.status
        const recovered = journal.submission.taskId
          ? await this.dependencies.findSubmission(journal.submission.taskId)
          : undefined
        if (recovered || journal.submission.status === 'submitting') {
          journal = await this.mutateJournal(key, (latest) => {
            if (
              !latest ||
              latest.commandId !== commandId ||
              latest.submission?.taskId !== taskId ||
              latest.submission?.status !== observedStatus
            )
              return latest ?? journal!
            // A dispatch can finish while this reopen lookup is pending.
            // Never regress that newer outcome using an older missing lookup.
            if (!recovered && latest.submission?.status !== 'submitting') return latest
            return {
              ...latest,
              submission: recovered ?? { status: 'acceptance_unknown', ...(taskId ? { taskId } : {}) },
            }
          })
        }
      }
      if (
        resolved.kind === 'video' &&
        resolved.availability === 'available' &&
        resolved.primarySource &&
        this.dependencies.readOperationDraft
      ) {
        const target = await this.dependencies.readOperationDraft(request.workspaceItemId, resolved.primarySource)
        if (target.draft)
          journal = await this.mutateJournal(key, (latest) => {
            const current = latest ?? journal!
            const draft: ChatMediaWindowDraft = { kind: 'video', operationDraft: target.draft! }
            if (isDeepStrictEqual(current.draft, draft)) return current
            return {
              ...current,
              ...(current.draft ? { legacyDraft: current.legacyDraft ?? current.draft } : {}),
              draft,
              draftRevision: (current.draftRevision ?? 0) + 1,
            }
          })
      }
      if (this.disposed || this.retiredOwners.has(owner)) return fail('The parent window is closed.')
      this.dependencies.assertOwnerActive?.(owner)
      const entry: Entry = {
        id: randomUUID(),
        key,
        owner,
        workspaceItemId: request.workspaceItemId,
        source: clone(request.source),
        resolved,
        mode: request.initialMode,
        journal: clone(journal),
        dirty: false,
        annotations: new Set(),
        closed: false,
        resourceRecoveryId: randomUUID(),
        publicationSequence: 0,
        observedDraftRevision: journal.draftRevision ?? 0,
        initialFrameId: request.initialFrameId,
        frameSelectionRevision: 0,
      }
      this.entries.set(entry.id, entry)
      try {
        await this.publish(entry)
        if (entry.closed || this.disposed || this.retiredOwners.has(owner)) return fail('The parent window is closed.')
        return { sessionId: entry.id }
      } catch (error) {
        entry.closed = true
        this.entries.delete(entry.id)
        releaseMediaSessionResource(entry.id)
        throw error
      }
    })()
    this.opening.set(openingKey, operation)
    try {
      return await operation
    } finally {
      this.opening.delete(openingKey)
    }
  }
  private entry(owner: number, sessionId: string): Entry {
    const entry = this.entries.get(sessionId)
    if (
      !mediaWindowIdentifier(sessionId) ||
      !entry ||
      entry.closed ||
      this.disposed ||
      entry.owner !== owner ||
      this.retiredOwners.has(owner)
    )
      return fail('Chat media session does not belong to the caller.')
    this.dependencies.assertOwnerActive?.(owner)
    return entry
  }
  assertOwnedSession(owner: number, sessionId: string): void {
    this.entry(owner, sessionId)
  }
  /** Used by narrow ancillary IPC before exposing references or opening a native picker. */
  async assertSession(owner: number, sessionId: string): Promise<void> {
    await this.verify(this.entry(owner, sessionId), true)
  }
  hasDirtyOwner(owner: number): boolean {
    return [...this.entries.values()].some(
      (entry) => entry.owner === owner && !entry.closed && (entry.dirty || this.annotationSaves.has(entry.id)),
    )
  }
  private async verify(entry: Entry, allowUnavailable = false): Promise<ResolvedChatMedia> {
    const current = await this.dependencies.resolveSource(entry.workspaceItemId, entry.source)
    if (entry.closed) return fail('Media window is closed.')
    this.entry(entry.owner, entry.id)
    if (current.kind !== entry.resolved.kind || !isDeepStrictEqual(current.primarySource, entry.resolved.primarySource))
      return fail('The original media changed. Reopen it before editing.')
    if (current.availability !== 'available' && allowUnavailable) {
      // Keep the exact previous content revision, while exposing loss/recovery state.
      if (entry.resolved.availability !== current.availability) entry.resourceRecoveryId = randomUUID()
      entry.resolved = { ...current, revision: entry.resolved.revision }
      return entry.resolved
    }
    if (current.revision !== entry.resolved.revision)
      return fail('The original media changed. Reopen it before editing.')
    if (entry.resolved.availability !== 'available' && current.availability === 'available')
      entry.resourceRecoveryId = randomUUID()
    entry.resolved = current
    return current
  }
  private async projection(entry: Entry): Promise<ChatMediaWindowSession> {
    const environment = await this.dependencies.readEnvironment()
    this.entry(entry.owner, entry.id)
    return clone({
      sessionId: entry.id,
      workspaceItemId: entry.workspaceItemId,
      source: entry.source,
      kind: entry.resolved.kind,
      primarySource: entry.resolved.primarySource,
      ...(entry.initialFrameId
        ? { initialFrameId: entry.initialFrameId, frameSelectionRevision: entry.frameSelectionRevision ?? 0 }
        : {}),
      mediaUrl: mediaSessionResourceUrl(
        entry.owner,
        'chat',
        entry.id,
        withChatMediaRecoveryUrl(entry.resolved.mediaUrl, entry.resourceRecoveryId),
        async () => {
          await this.verify(this.entry(entry.owner, entry.id))
        },
      ),
      title: entry.resolved.title,
      width: entry.resolved.width,
      height: entry.resolved.height,
      durationSeconds: entry.resolved.durationSeconds,
      mode: entry.mode,
      ...environment,
      originalModelConfigId: entry.resolved.modelConfigId,
      availability: entry.resolved.availability,
      draft: entry.journal.draft,
      submission: entry.journal.submission,
      draftRevision: entry.journal.draftRevision ?? 0,
      draftMatchesSubmission:
        !!entry.journal.fingerprint && entry.journal.fingerprint === fingerprint(entry.journal.draft),
      savedDraftSourceChanged: entry.journal.sourceChanged === true,
    })
  }
  async read(owner: number, sessionId: string): Promise<ChatMediaWindowSession> {
    const entry = this.entry(owner, sessionId)
    await this.verify(entry, true)
    entry.observedDraftRevision = entry.journal.draftRevision ?? 0
    return this.projection(entry)
  }
  private async publish(entry: Entry): Promise<void> {
    const owner = entry.owner
    if (entry.closed || this.entries.get(entry.id) !== entry) return
    const sequence = ++entry.publicationSequence
    let view: ChatMediaWindowSession
    try {
      view = await this.projection(entry)
    } catch (error) {
      if (entry.closed) return
      throw error
    }
    // A slow environment read must not overwrite a newer event or be retargeted
    // to a replacement window. New publications never wait for the old read.
    if (
      !entry.closed &&
      this.entries.get(entry.id) === entry &&
      entry.owner === owner &&
      entry.publicationSequence === sequence
    ) {
      this.dependencies.publish(owner, view)
    }
  }
  async synchronize(): Promise<void> {
    await Promise.all(
      [...this.entries.values()]
        .filter((e) => !e.closed)
        .map(async (entry) => {
          // Images dispatch asynchronously after the local task is accepted. A later
          // unknown upstream outcome must close the retry gate in this open editor.
          if (
            !entry.pending &&
            entry.journal.submission?.taskId &&
            ['accepted', 'acceptance_unknown'].includes(entry.journal.submission.status)
          ) {
            const { commandId, submission } = entry.journal
            const known = await this.dependencies.findSubmission(submission!.taskId!)
            if (!entry.closed && !entry.pending && known && known.status !== submission!.status) {
              await this.mutateJournal(entry.key, (latest) => {
                if (
                  !latest ||
                  latest.commandId !== commandId ||
                  latest.submission?.taskId !== submission!.taskId ||
                  latest.submission?.status !== submission!.status
                )
                  return latest ?? entry.journal
                return { ...latest, submission: known }
              })
            }
          }
          if (!entry.closed) await this.publish(entry)
        })
        .map((operation) => operation.catch(() => {})),
    )
  }
  async setMode(owner: number, sessionId: string, value: unknown): Promise<ChatMediaWindowSession> {
    const request = record(value)
    exact(request, ['mode'])
    if (request.mode !== 'preview' && request.mode !== 'edit') throw new TypeError('Invalid window mode.')
    const entry = this.entry(owner, sessionId)
    await this.verify(entry, true)
    entry.mode = request.mode
    await this.publish(entry)
    return this.projection(entry)
  }
  markDirty(owner: number, sessionId: string, value: unknown): void {
    const request = record(value)
    exact(request, ['dirty'])
    if (typeof request.dirty !== 'boolean') throw new TypeError('Invalid dirty state.')
    this.entry(owner, sessionId).dirty = request.dirty
  }
  isDirty(owner: number, sessionId: string): boolean {
    return this.entry(owner, sessionId).dirty
  }
  private expectedRevision(entry: Entry, value: unknown): number {
    if (value === undefined) return entry.observedDraftRevision
    if (!Number.isSafeInteger(value) || Number(value) < 0) throw new TypeError('Invalid media window draft revision.')
    return Number(value)
  }
  private async validateDraft(entry: Entry, input: unknown, generating: boolean): Promise<ChatMediaWindowDraft> {
    const raw = record(input)
    if (raw.kind !== entry.resolved.kind) return fail('The editor type does not match its source.')
    const modelId = raw.kind === 'video' ? record(raw.operationDraft).modelConfigId : raw.modelConfigId
    if (typeof modelId !== 'string') return fail('Choose an editing model.')
    const model = (await this.dependencies.readEnvironment()).models.find(
      (m) =>
        m.modelConfigId === modelId &&
        m.mediaKind === entry.resolved.kind &&
        m.readiness === 'ready' &&
        m.surfaces.chat === 'ready',
    )
    if (!model) return fail('The selected editing model is unavailable.')
    if (raw.kind === 'video' && model.mediaKind === 'video') {
      exact(raw, ['kind', 'operationDraft'])
      const draft = record(raw.operationDraft)
      exact(draft, [
        'source',
        'modelConfigId',
        'prompt',
        'duration',
        'resolution',
        'aspectRatio',
        'outputFormat',
        'direction',
        'referenceAssetIds',
        'attachments',
        'annotationDocument',
        'annotationPrompt',
        'editRange',
        'generateAudio',
        'watermark',
        'cameraFixed',
        'seed',
        'enableWebSearch',
        'returnLastFrame',
      ])
      if (model.capabilities.operations?.edit !== 'ready') return fail('This model does not support video editing.')
      if (!isDeepStrictEqual(draft.source, entry.resolved.primarySource))
        return fail('The primary video must be the original window source.')
      if (typeof draft.prompt !== 'string' || draft.prompt.length > 32000 || (generating && !draft.prompt.trim()))
        return fail('Enter a valid editing instruction.')
      if (
        !model.capabilities.supportedResolutions.includes(draft.resolution as never) ||
        !model.capabilities.supportedRatios.includes((draft.aspectRatio ?? 'adaptive') as never) ||
        !(model.capabilities.outputFormats ?? ['mp4']).includes(draft.outputFormat as never)
      )
        return fail('The selected output parameters are not supported.')
      if (
        typeof draft.duration !== 'number' ||
        !Number.isFinite(draft.duration) ||
        (draft.duration !== -1 &&
          (draft.duration < model.capabilities.durationMin || draft.duration > model.capabilities.durationMax)) ||
        (draft.duration === -1 &&
          !model.capabilities.allowSmartDuration &&
          !model.capabilities.inputRules?.editDurationFollowsSource)
      )
        return fail('The duration is not supported by the selected model.')
      const operation = parseVideoOperationParameters({
        primarySource: draft.source,
        annotationDocument: draft.annotationDocument,
        annotationPrompt: draft.annotationPrompt,
        editRange: draft.editRange,
        outputFormat: draft.outputFormat,
      })
      if (!operation) return fail('Invalid editing source, annotation or time range.')
      if (
        operation.editRange &&
        entry.resolved.durationSeconds &&
        operation.editRange.endSeconds > entry.resolved.durationSeconds
      )
        return fail('The edit range exceeds the original video.')
      if (operation.annotationDocument) {
        if (!model.capabilities.annotationEditing) return fail('This model does not support annotation editing.')
        const document = await this.dependencies.loadAnnotation(operation.annotationDocument)
        if (!isDeepStrictEqual(document.source, entry.resolved.primarySource))
          return fail('The annotation belongs to another source.')
      }
      if (
        draft.referenceAssetIds !== undefined &&
        (!Array.isArray(draft.referenceAssetIds) ||
          draft.referenceAssetIds.length > 32 ||
          draft.referenceAssetIds.some((id) => !mediaWindowIdentifier(id)) ||
          new Set(draft.referenceAssetIds).size !== draft.referenceAssetIds.length)
      )
        return fail('Invalid reference identities.')
      if (draft.attachments !== undefined && (!Array.isArray(draft.attachments) || draft.attachments.length > 16))
        return fail('Invalid editing attachments.')
      for (const field of ['generateAudio', 'watermark', 'cameraFixed', 'enableWebSearch', 'returnLastFrame'])
        if (draft[field] !== undefined && typeof draft[field] !== 'boolean')
          throw new TypeError('Invalid video option.')
      if (draft.seed !== undefined && (!Number.isSafeInteger(draft.seed) || Number(draft.seed) < -1))
        throw new TypeError('Invalid seed.')
    } else if (raw.kind === 'image' && model.mediaKind === 'image') {
      exact(raw, ['kind', 'modelConfigId', 'prompt', 'size', 'quality', 'outputFormat', 'mask'])
      if (!model.capabilities.referenceImage || (raw.mask && !model.capabilities.maskedEdit))
        return fail('This model does not support the requested image editing.')
      if (
        typeof raw.prompt !== 'string' ||
        raw.prompt.length > 32000 ||
        (generating && !raw.prompt.trim()) ||
        typeof raw.size !== 'string' ||
        raw.size.length > 64 ||
        !model.capabilities.supportedQualities.includes(raw.quality as never) ||
        !model.capabilities.supportedFormats.includes(raw.outputFormat as never)
      )
        return fail('Invalid image editing parameters.')
      if (raw.mask) {
        const mask = record(raw.mask)
        exact(mask, ['base64', 'mimeType'])
        if (
          mask.mimeType !== 'image/png' ||
          typeof mask.base64 !== 'string' ||
          mask.base64.length > 6 * 1024 * 1024 ||
          !/^[A-Za-z0-9+/]+={0,2}$/u.test(mask.base64)
        )
          return fail('Invalid edit mask.')
      }
    } else return fail('Invalid editor model.')
    return clone(input as ChatMediaWindowDraft)
  }
  async save(owner: number, sessionId: string, value: unknown): Promise<ChatMediaWindowSession> {
    const request = record(value)
    exact(request, ['draft', 'expectedDraftRevision'])
    const entry = this.entry(owner, sessionId)
    const expected = this.expectedRevision(entry, request.expectedDraftRevision)
    await this.verify(entry)
    const draft = await this.validateDraft(entry, request.draft, false)
    const saved = await this.mutateJournal(entry.key, (latest) => {
      if (entry.closed) return fail('Media window is closed.')
      this.entry(owner, sessionId)
      const current = latest ?? entry.journal
      if ((current.draftRevision ?? 0) !== expected)
        return fail(
          'Chat draft revision conflict. Your local edits are retained; reload the saved draft before replacing it.',
        )
      return { ...current, draft, draftRevision: expected + 1, sourceChanged: false }
    })
    if (entry.closed) return fail('Media window is closed.')
    entry.dirty = false
    entry.observedDraftRevision = saved.draftRevision ?? 0
    await this.publish(entry)
    return this.projection(entry)
  }
  async download(owner: number, sessionId: string): Promise<{ cancelled: boolean }> {
    const entry = this.entry(owner, sessionId)
    await this.verify(entry, true)
    const result = await this.dependencies.exportOriginal(owner, entry.workspaceItemId, clone(entry.source), sessionId)
    // Saving can recover a missing local video; keep the stable source identity.
    if (!entry.closed) {
      const recovered = await this.dependencies.resolveSource(entry.workspaceItemId, entry.source)
      if (
        recovered.availability === 'available' &&
        !entry.resolved.revision.startsWith('unavailable:') &&
        recovered.revision !== entry.resolved.revision
      )
        return fail('The recovered original changed. Reopen it before editing.')
      if (entry.resolved.availability !== 'available' && recovered.availability === 'available')
        entry.resourceRecoveryId = randomUUID()
      entry.resolved = recovered
      await this.mutateJournal(entry.key, (latest) => ({ ...(latest ?? entry.journal), revision: recovered.revision }))
      await this.publish(entry)
    }
    return result
  }
  async submit(owner: number, sessionId: string, value: unknown): Promise<ChatMediaSubmission> {
    const request = record(value)
    exact(request, ['draft', 'commandId', 'expectedDraftRevision'])
    if (!mediaWindowIdentifier(request.commandId)) throw new TypeError('Invalid generation command identity.')
    const entry = this.entry(owner, sessionId)
    if (entry.resolved.kind === 'video')
      return fail('Save annotations and generate from the Chat input area. Existing tasks remain in history.')
    // Set the promise before the first await, so rapid clicks cannot both pass admission.
    if (entry.pending) return entry.pending
    const operation = this.runSubmission(
      entry,
      request.commandId,
      request.draft,
      this.expectedRevision(entry, request.expectedDraftRevision),
    )
    entry.pending = operation
    try {
      return await operation
    } finally {
      if (entry.pending === operation) delete entry.pending
    }
  }
  private async runSubmission(
    entry: Entry,
    commandId: string,
    input: unknown,
    expected: number,
  ): Promise<ChatMediaSubmission> {
    const current = await this.verify(entry)
    if (current.availability !== 'available')
      return fail('The original is missing or has not been saved. Download/recover it before editing.')
    const draft = await this.validateDraft(entry, input, true)
    const valueFingerprint = fingerprint(draft)
    const taskId = `media-edit-${fingerprint([entry.key, commandId]).slice(0, 40)}`
    const existing = await this.dependencies.findSubmission(taskId)
    let dispatch = false
    // Read/admit/write is one disk transaction, including across parent windows
    // and a close/reopen. Writing an old whole-journal snapshot is never safe.
    const admitted = await this.mutateJournal(entry.key, (latest) => {
      if (entry.closed) return fail('Media window is closed.')
      this.entry(entry.owner, entry.id)
      const journal = latest ?? entry.journal
      const previous = journal.submission
      if (journal.commandId === commandId && journal.fingerprint !== valueFingerprint)
        return fail('A generation command cannot be reused with different input.')
      if (previous?.status === 'acceptance_unknown' || previous?.status === 'submitting') return journal
      if (
        previous?.status === 'accepted' &&
        (journal.fingerprint === valueFingerprint || journal.commandId === commandId)
      )
        return journal
      if ((journal.draftRevision ?? 0) !== expected)
        return fail('Chat draft revision conflict. Save or reload the current draft before generating.')
      if (!existing) dispatch = true
      return {
        ...journal,
        version: 1,
        revision: current.revision,
        draft,
        draftRevision: expected + 1,
        commandId,
        fingerprint: valueFingerprint,
        submission: existing ?? { status: 'submitting', taskId },
      }
    })
    if (!dispatch) return clone(admitted.submission!)
    entry.dirty = false
    entry.observedDraftRevision = admitted.draftRevision ?? 0
    await this.publishKey(entry.key)
    let outcome: ChatMediaSubmission
    try {
      const result = await this.dependencies.submit(entry.workspaceItemId, clone(entry.source), draft, taskId)
      outcome = { status: 'accepted', taskId: result.taskId }
    } catch (error) {
      const known = await this.dependencies.findSubmission(taskId)
      const unknown =
        known?.status === 'acceptance_unknown' ||
        (error && typeof error === 'object' && 'code' in error && error.code === 'video_task_create_outcome_unknown')
      outcome = {
        status: unknown ? 'acceptance_unknown' : known?.status === 'accepted' ? 'accepted' : 'failed',
        taskId,
        error: unknown
          ? 'Acceptance is unknown. Check task history; do not submit again.'
          : 'Editing could not be submitted. Check the model, source and parameters; your draft is preserved.',
      }
    }
    await this.mutateJournal(entry.key, (latest) => {
      if (!latest || latest.commandId !== commandId || latest.submission?.taskId !== taskId) return latest ?? admitted
      // A late completion owns only its outcome, never a reopened editor's
      // newer draft, source revision, annotations or generation command.
      return { ...latest, submission: outcome }
    })
    await this.publishKey(entry.key)
    return clone(outcome)
  }
  async capture(owner: number, sessionId: string, value: unknown) {
    const request = record(value)
    exact(request, ['source', 'timestamp'])
    const entry = this.entry(owner, sessionId)
    await this.verify(entry)
    if (
      !isDeepStrictEqual(request.source, entry.resolved.primarySource) ||
      typeof request.timestamp !== 'number' ||
      !Number.isFinite(request.timestamp) ||
      request.timestamp < 0
    )
      return fail('Annotation source does not belong to this window.')
    const frame = await this.dependencies.captureAnnotation(entry.resolved.primarySource!, request.timestamp)
    if (entry.closed) return fail('Media window is closed.')
    this.entry(owner, sessionId)
    entry.annotations.add(frame.id)
    return frame
  }
  async loadAnnotation(owner: number, sessionId: string, ref: unknown) {
    const entry = this.entry(owner, sessionId)
    await this.verify(entry)
    const document = await this.dependencies.loadAnnotation(ref as VideoAnnotationDocumentRef)
    if (entry.closed) return fail('Media window is closed.')
    this.entry(owner, sessionId)
    if (!isDeepStrictEqual(document.source, entry.resolved.primarySource))
      return fail('Annotation source does not belong to this window.')
    document.keyframes.forEach((frame) => {
      entry.annotations.add(frame.frame.id)
    })
    return document
  }
  async saveAnnotation(owner: number, sessionId: string, value: unknown) {
    const entry = this.entry(owner, sessionId)
    await this.verify(entry)
    const request = record(value)
    if (
      !isDeepStrictEqual(request.source, entry.resolved.primarySource) ||
      !Array.isArray(request.keyframes) ||
      request.keyframes.some(
        (frame) =>
          !frame || typeof frame !== 'object' || !entry.annotations.has((frame as { frameId: string }).frameId),
      )
    )
      return fail('Annotation frames do not belong to this window.')
    return this.dependencies.saveAnnotation(value as import('@hoodmagic/video-core').VideoAnnotationSaveRequest)
  }

  async projectAnnotation(owner: number, sessionId: string, reference: unknown) {
    await this.loadAnnotation(owner, sessionId, reference)
    this.entry(owner, sessionId)
    if (!this.dependencies.projectAnnotation) return fail('Annotation projection is unavailable.')
    return this.dependencies.projectAnnotation(reference as VideoAnnotationDocumentRef)
  }
  async saveAnnotationTarget(owner: number, sessionId: string, input: unknown): Promise<AnnotationSaveReceipt> {
    const entry = this.entry(owner, sessionId),
      request = parseAnnotationTargetSave(input)
    const expected = entry.journal.draftRevision ?? 0
    this.annotationSaves.set(entry.id, (this.annotationSaves.get(entry.id) ?? 0) + 1)
    entry.dirty = true
    try {
      await this.verify(entry)
      if (
        entry.resolved.kind !== 'video' ||
        !entry.resolved.primarySource ||
        !isDeepStrictEqual(request.annotation.source, entry.resolved.primarySource) ||
        request.annotation.keyframes.some((frame) => !entry.annotations.has(frame.frameId))
      )
        return fail('Annotation frames do not belong to this window.')
      if (!this.dependencies.saveAnnotationTarget) return fail('Annotation target saving is unavailable.')
      this.entry(owner, sessionId)
      const receipt = await this.dependencies.saveAnnotationTarget(
        entry.workspaceItemId,
        entry.resolved.primarySource,
        request,
        entry.journal.draft?.kind === 'video' ? entry.journal.draft.operationDraft : undefined,
      )
      // The target service owns its durable receipt. A finished save cannot acquire
      // a closed session or a different author's newer media draft.
      if (entry.closed) return receipt
      this.entry(owner, sessionId)
      const authoritative =
        receipt.prompt !== undefined && this.dependencies.readOperationDraft
          ? await this.dependencies
              .readOperationDraft(entry.workspaceItemId, entry.resolved.primarySource!)
              .catch(() => undefined)
          : undefined
      if (
        receipt.prompt !== undefined &&
        this.dependencies.readOperationDraft &&
        (!authoritative?.draft || authoritative.revision !== receipt.targetRevision)
      )
        return receipt
      let applied = false
      await this.mutateJournal(entry.key, (latest) => {
        const journal = latest ?? entry.journal
        if (entry.closed || (journal.draftRevision ?? 0) !== expected) return journal
        this.entry(owner, sessionId)
        applied = true
        if (journal.draft?.kind !== 'video' && !authoritative?.draft) return journal
        const operationDraft = authoritative?.draft
          ? structuredClone(authoritative.draft)
          : { ...(journal.draft as Extract<ChatMediaWindowDraft, { kind: 'video' }>).operationDraft }
        if (receipt.prompt !== undefined) operationDraft.prompt = receipt.prompt
        if (receipt.annotationPrompt) operationDraft.annotationPrompt = receipt.annotationPrompt
        if (receipt.materials.length) operationDraft.annotationDocument = receipt.document
        else delete operationDraft.annotationDocument
        return { ...journal, draft: { kind: 'video', operationDraft }, draftRevision: (journal.draftRevision ?? 0) + 1 }
      })
      if (applied && !entry.closed) {
        entry.dirty = false
        entry.observedDraftRevision = entry.journal.draftRevision ?? 0
        await this.publishKey(entry.key)
      }
      return receipt
    } finally {
      const count = (this.annotationSaves.get(entry.id) ?? 1) - 1
      if (count) this.annotationSaves.set(entry.id, count)
      else this.annotationSaves.delete(entry.id)
    }
  }
  close(owner: number, sessionId: string): void {
    const entry = this.entry(owner, sessionId)
    entry.closed = true
    this.entries.delete(entry.id)
    releaseMediaSessionResource(entry.id)
    this.annotationSaves.delete(entry.id)
  }
  requestClose(owner: number, sessionId: string): void {
    this.close(owner, sessionId)
  }
  closeOwner(owner: number): void {
    this.retiredOwners.add(owner)
    for (const entry of [...this.entries.values()])
      if (entry.owner === owner) {
        entry.closed = true
        this.entries.delete(entry.id)
        this.annotationSaves.delete(entry.id)
        releaseMediaSessionResource(entry.id)
      }
  }
  dispose(): void {
    this.disposed = true
    for (const entry of [...this.entries.values()]) this.closeOwner(entry.owner)
  }
}
