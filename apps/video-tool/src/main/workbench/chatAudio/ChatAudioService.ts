import type { ChatAudioRecipe } from '../../../shared/workbench/chatAudio'
import { ChatTimelineService } from '../chat/ChatTimelineService'
import { projectAudioAssociatedVideos } from '../../features/generation/audio/AudioAssociatedVideoProjection'
import type { ChatTimelineEntry, ChatTimelineQuery } from '../../../shared/workbench/chatAudio'
import { createHash } from 'node:crypto'
import { generationOwnerForExecution, isTerminalGenerationRun, validateGenerationCommand, type GenerationArtifact, type GenerationRun, type StartGenerationCommand } from '@hoodmagic/generation-core'
import type { ChatAudioAccepted, ChatAudioArtifactTarget, ChatAudioConfiguration, ChatAudioDraft, ChatAudioDraftSaveRequest, ChatAudioMessage, ChatAudioMessagePage, ChatAudioMessageTarget, ChatAudioMessageView, ChatAudioPageQuery, ChatAudioRunTarget, ChatAudioSubmitRequest } from '../../../shared/workbench/chatAudio'
import { chatAudioIdentity, chatAudioRevision, createChatAudioDraft, parseChatAudioDraft } from '../../../shared/workbench/chatAudioValidation'
import { libraryRecord, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { WorkbenchOperation, WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { chatAudioCommandRoot, type ChatAudioInvocationFactory } from './ChatAudioInvocationFactory'
import { chatAudioMessageId, chatAudioSubmissionId as submissionId } from './ChatAudioCommandIdentity'
import { ChatAudioOwnerBoundary } from './ChatAudioOwnerBoundary'

export type ChatAudioServiceDependencies = Readonly<{
  store: WorkbenchStorePort
  host: GenerationRuntimeHost
  factory: ChatAudioInvocationFactory
  legacyTimeline?(workspaceItemId: string): Promise<readonly ChatTimelineEntry[]>
  chatExists(workspaceItemId: string): Promise<boolean>
  listModelIdentities(): Promise<readonly { id: string; name: string }[]>
  enabled(): boolean
  beforeSubmit?(command: StartGenerationCommand): Promise<void>
  beforeRetry?(source: GenerationRun, commandId: string): Promise<void>
  beforeRecovery?(): Promise<void>
  watchWorkspace?(changed: () => void): () => void
  reportFailure?(code: string): void
}>
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
// History tokens encode several identities and keyset fields. They are opaque
// cursors, not identities; the SQLite catalog validates their decoded ownership.
const historyCursor = (value: unknown): string => {
  if (typeof value !== 'string' || !value.length || value.length > 2048) throw new WorkbenchInputError('invalid_chat_audio_cursor', 'The Chat history cursor is invalid.')
  return value
}
const exact = (value: unknown, keys: readonly string[]): Record<string, unknown> => {
  if (!libraryRecord(value) || Object.keys(value).some((key) => !keys.includes(key))) throw new WorkbenchInputError('invalid_chat_audio_request', 'The Chat audio request is invalid.')
  return value
}

/** Chat commands use their own durable owner, draft and message, while sharing the audio executor. */
export class ChatAudioService {
  readonly owners: ChatAudioOwnerBoundary
  private readonly listeners = new Set<(workspaceItemId: string) => void>()
  private readonly gates = new Map<string, Promise<unknown>>()
  private readonly preparing = new Map<string, AbortController>()
  private readonly background = new Set<Promise<unknown>>()
  private readonly unsubscribeRun: () => void
  private readonly unsubscribeWorkspace: (() => void) | undefined
  private stopped = false

  constructor(readonly dependencies: ChatAudioServiceDependencies) {
    this.owners = new ChatAudioOwnerBoundary(dependencies)
    dependencies.host.registerChatAudioOwnerGuard(this.owners)
    dependencies.host.registerPreRecoveryHook(async () => { await this.synchronizeDeletedOwners(); await dependencies.beforeRecovery?.() })
    this.unsubscribeRun = dependencies.host.registerRunUpdatedListener((run) => {
      if (run.owner?.kind === 'chat' && run.mediaKind === 'audio') this.changed(run.owner.workspaceItemId)
    })
    this.unsubscribeWorkspace = dependencies.watchWorkspace?.(() => {
      this.track(this.synchronizeDeletedOwners(), 'chat_audio_owner_refresh_failed')
    })
  }
  subscribe(listener: (workspaceItemId: string) => void): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  async configuration(): Promise<ChatAudioConfiguration> {
    this.assertOpen()
    if (!this.dependencies.enabled()) return { enabled: false, models: [] }
    const models = []
    for (const identity of await this.dependencies.listModelIdentities()) {
      // A removed, disabled or unsupported binding is not advertised as runnable.
      try { models.push(await this.dependencies.factory.describe(identity.id, identity.name)) }
      catch { this.dependencies.reportFailure?.('chat_audio_model_unavailable') }
    }
    return { enabled: true, models }
  }
  async draft(workspaceItemId: string) { this.assertOpen(); return (await this.owners.state(chatAudioIdentity(workspaceItemId), true)).draft }
  async saveDraft(input: ChatAudioDraftSaveRequest) {
    this.assertOpen()
    const value = exact(input, ['operationId', 'workspaceItemId', 'expectedRevision', 'draft'])
    const request = { operationId: chatAudioIdentity(value.operationId), workspaceItemId: chatAudioIdentity(value.workspaceItemId), expectedRevision: chatAudioRevision(value.expectedRevision), draft: parseChatAudioDraft(value.draft) }
    return this.exclusive(`draft:${request.workspaceItemId}`, async () => {
      const state = await this.owners.state(request.workspaceItemId, true)
      // The catalog returns an exact old mutation receipt before checking its
      // revision. A completed save remains replayable if its original later moves
      // or disappears. A new stale request still fails the catalog's revision gate.
      if (state.draft.revision <= request.expectedRevision)
        await this.validateVideoDraftReferences(request.draft, state.draft.draft)
      const saved = await this.dependencies.store.workbench({ type: 'chatAudioSaveDraft', input: request })
      this.changed(request.workspaceItemId)
      return saved
    })
  }

  private async validateVideoDraftReferences(draft: ChatAudioDraft, previous: ChatAudioDraft): Promise<void> {
    const references = draft.video_to_sound.references, retained = previous.video_to_sound.references
    // Existing unavailable references stay editable and visible. Only new
    // selections are admitted here; execution revalidates every frozen original.
    if (JSON.stringify(references) === JSON.stringify(retained)) return
    if (references.length > 1) throw new WorkbenchInputError('chat_audio_reference_invalid', 'A video-to-sound draft accepts one video original.')
    const added = references.filter((reference) => !retained.some((item) => item.entryId === reference.entryId && item.placementId === reference.placementId && item.expectedRevision === reference.expectedRevision))
    if (!added.length) return
    const library = this.dependencies.factory.dependencies.getLibrary()
    await library.initialize()
    for (const reference of added) {
      const stored = await library.sources.requireEntry(reference.entryId)
      const placement = stored.placements.find((item) => item.id === reference.placementId && item.entryId === reference.entryId && item.scope.kind === 'local' && !item.deletedAt)
      if (!placement || stored.entry.revision !== reference.expectedRevision)
        throw new WorkbenchInputError('chat_audio_reference_changed', 'The selected local video changed or was removed. Select it again.')
      if (stored.entry.contentKind !== 'video') throw new WorkbenchInputError('chat_audio_reference_invalid', 'Video-to-sound requires an original video file.')
      const original = await library.sources.resolveLocal(stored.entry)
      if (!('filePath' in original) || !original.filePath || !original.mimeType.startsWith('video/') || !Number.isSafeInteger(original.sizeBytes) || original.sizeBytes <= 0)
        throw new WorkbenchInputError('chat_audio_reference_invalid', 'The selected original is not an available video file.')
      const current = await library.sources.requireEntry(reference.entryId)
      if (current.entry.revision !== reference.expectedRevision || !current.placements.some((item) => item.id === reference.placementId && item.scope.kind === 'local' && !item.deletedAt))
        throw new WorkbenchInputError('chat_audio_reference_changed', 'The selected video changed while its original was being read.')
    }
  }

  async submit(input: ChatAudioSubmitRequest): Promise<ChatAudioAccepted> {
    this.assertEnabled()
    const value = exact(input, ['commandId', 'workspaceItemId', 'expectedDraftRevision', 'coverPreparationOperationId'])
    const request: ChatAudioSubmitRequest = { commandId: chatAudioIdentity(value.commandId), workspaceItemId: chatAudioIdentity(value.workspaceItemId), expectedDraftRevision: chatAudioRevision(value.expectedDraftRevision), ...(value.coverPreparationOperationId === undefined ? {} : { coverPreparationOperationId: chatAudioIdentity(value.coverPreparationOperationId) }) }
    return this.exclusive(`submit:${request.commandId}`, async () => {
      // Lookup is before compilation. A lost reply followed by editing the next draft
      // observes the original acceptance, not a second model call or a fresh snapshot.
      const previous = await this.acceptance({ workspaceItemId: request.workspaceItemId, commandId: request.commandId })
      if (previous) {
        if (previous.acceptedDraftRevision !== request.expectedDraftRevision || previous.run.inputSnapshot.coverPreparationOperationId !== request.coverPreparationOperationId) throw new WorkbenchInputError('operation_conflict', 'This command was accepted for a different draft revision.')
        return previous
      }
      const state = await this.owners.state(request.workspaceItemId)
      if (state.draft.revision !== request.expectedDraftRevision) throw new WorkbenchInputError('chat_audio_draft_conflict', 'Save and confirm the current audio draft before submitting.')
      let operation = await this.dependencies.store.workbench({ type: 'beginOperation', input: {
        id: submissionId(request.commandId), kind: 'create_generation', fingerprint: workbenchFingerprint({ kind: 'chat_audio_submit', ...request }), state: 'preparing', privateData: { kind: 'chat_audio_submit', request }, publicResult: {},
      } })
      const controller = new AbortController(); this.preparing.set(request.commandId, controller)
      try {
        let command: StartGenerationCommand
        const intent = operation.privateData
        if (!libraryRecord(intent) || intent.kind !== 'chat_audio_submit' || workbenchFingerprint(intent.request) !== workbenchFingerprint(request)) throw new WorkbenchInputError('chat_audio_submission_record_invalid', 'The accepted submission record is inconsistent. Its original data is preserved.')
        if (operation.state === 'compiled' && libraryRecord(intent.command)) {
          command = intent.command as unknown as StartGenerationCommand
          validateGenerationCommand(command)
          if (command.commandId !== request.commandId || command.owner?.kind !== 'chat' || command.owner.workspaceItemId !== request.workspaceItemId || command.expectedNodeRevision !== request.expectedDraftRevision) throw new WorkbenchInputError('chat_audio_submission_record_invalid', 'The frozen submission belongs to a different draft.')
        } else {
          command = await this.dependencies.factory.compile({ commandId: request.commandId, messageId: chatAudioMessageId(request.commandId), state, signal: controller.signal, ...(request.coverPreparationOperationId ? { coverPreparationOperationId: request.coverPreparationOperationId } : {}) })
          operation = await this.update(operation, 'compiled', { kind: 'chat_audio_submit', request, command }, {})
        }
        controller.signal.throwIfAborted()
        await this.dependencies.beforeSubmit?.(command)
        const run = await this.dependencies.host.startChatAudio(command)
        const accepted = this.accepted(run)
        // Acceptance already committed atomically with its message and content roots.
        // A failure of this auxiliary acknowledgement cannot turn it into a rejection.
        try {
          await this.update(operation, 'completed', operation.privateData, { runId: run.id })
          await this.dependencies.store.workbench({ type: 'replaceRoots', input: { ownerKind: 'operation', ownerId: chatAudioCommandRoot(request.commandId), roots: [] } })
        } catch { this.dependencies.reportFailure?.('chat_audio_acceptance_journal_pending') }
        this.changed(request.workspaceItemId)
        return accepted
      } catch (error) {
        const accepted = await this.acceptance({ workspaceItemId: request.workspaceItemId, commandId: request.commandId }).catch(() => undefined)
        if (accepted) return accepted
        // Keep a compiled command and its retained originals for explicit recovery.
        if (operation.state === 'preparing') await this.dependencies.store.workbench({ type: 'replaceRoots', input: { ownerKind: 'operation', ownerId: chatAudioCommandRoot(request.commandId), roots: [] } }).catch(() => { this.dependencies.reportFailure?.('chat_audio_preparation_cleanup_pending') })
        throw error
      } finally { this.preparing.delete(request.commandId) }
    })
  }

  async acceptance(input: { workspaceItemId: string; commandId: string }): Promise<ChatAudioAccepted | undefined> {
    this.assertOpen()
    const value = exact(input, ['workspaceItemId', 'commandId'])
    const workspaceItemId = chatAudioIdentity(value.workspaceItemId), commandId = chatAudioIdentity(value.commandId)
    const record = await this.dependencies.store.workbench({ type: 'chatAudioAcceptance', input: { workspaceItemId, commandId } })
    if (!record) return undefined
    const run = await this.dependencies.host.queries.requireRun(record.runId)
    this.assertRunOwner(run, { workspaceItemId, messageId: record.messageId })
    return this.accepted(run)
  }
  async timeline(input: ChatTimelineQuery) {
    this.assertOpen()
    const value = exact(input, ['workspaceItemId', 'cursor', 'limit'])
    const workspaceItemId = chatAudioIdentity(value.workspaceItemId)
    await this.owners.assertChat(workspaceItemId)
    const entries: ChatTimelineEntry[] = [...await this.dependencies.legacyTimeline?.(workspaceItemId) ?? []]
    // Enumerate message identities, never attempt rows or each source's first page.
    for (const trash of [false, true]) {
      let cursor: string | undefined
      do {
        const page = await this.dependencies.store.workbench({ type: 'chatAudioMessages', input: { workspaceItemId, trash, limit: 100, ...(cursor ? { cursor } : {}) } })
        entries.push(...page.items.map(message => ({ kind: 'audio' as const, id: message.id, createdAt: message.createdAt, ...(message.deletedAt ? { legacyDeleted: true } : {}) })))
        cursor = page.nextCursor
      } while (cursor)
    }
    return ChatTimelineService.page(entries, { workspaceItemId, ...(value.cursor === undefined ? {} : { cursor: String(value.cursor) }), ...(value.limit === undefined ? {} : { limit: Number(value.limit) }) })
  }
  async messages(input: ChatAudioPageQuery): Promise<ChatAudioMessagePage> {
    this.assertOpen()
    const value = exact(input, ['workspaceItemId', 'trash', 'cursor', 'limit'])
    const workspaceItemId = chatAudioIdentity(value.workspaceItemId)
    await this.owners.assertChat(workspaceItemId)
    const query: ChatAudioPageQuery = { workspaceItemId, ...(value.trash === undefined ? {} : { trash: value.trash === true }), ...(value.cursor === undefined ? {} : { cursor: historyCursor(value.cursor) }), ...(value.limit === undefined ? {} : { limit: chatAudioRevision(value.limit) }) }
    const page = await this.dependencies.store.workbench({ type: 'chatAudioMessages', input: query })
    const items: ChatAudioMessageView[] = []
    for (const message of page.items) items.push(await this.view(message))
    return { ...page, items }
  }
  async message(input: ChatAudioMessageTarget & { cursor?: string; runId?: string }): Promise<ChatAudioMessageView> {
    const value = exact(input, ['workspaceItemId', 'messageId', 'cursor', 'runId'])
    const target = { workspaceItemId: chatAudioIdentity(value.workspaceItemId), messageId: chatAudioIdentity(value.messageId) }
    const message = await this.requireMessage(target, true)
    const runId = value.runId === undefined ? undefined : chatAudioIdentity(value.runId)
    if (runId) await this.requireRun({ ...target, runId }, true)
    return this.view(message, value.cursor === undefined ? undefined : historyCursor(value.cursor), runId)
  }
  async recipe(input: ChatAudioRunTarget): Promise<ChatAudioRecipe> {
    const source = await this.requireRun(this.runTarget(exact(input, ['workspaceItemId', 'messageId', 'runId'])))
    const snapshot = source.inputSnapshot, creation = libraryRecord(snapshot.creation) ? snapshot.creation : {}
    const mode = creation.intent === 'music' || creation.intent === 'video_to_sound' || creation.intent === 'text_to_sound' ? creation.intent : 'speech'
    const references: {entryId:string; placementId:string; expectedRevision:number}[] = []
    const frozenReferences = Array.isArray(snapshot.references) ? snapshot.references : []
    for (const reference of frozenReferences) {
      if (!libraryRecord(reference) || !libraryRecord(reference.source) || reference.source.kind !== 'workbench_content' || typeof reference.source.contentId !== 'string') continue
      const stored = await this.dependencies.store.workbench({type:'findSource',input:{source:{kind:'managed_file',fileId:reference.source.contentId}}})
      const placement = stored?.placements.find(placement => !placement.deletedAt && placement.scope.kind === 'local')
      if (!stored || !placement || stored.entry.availability !== 'available') continue
      try {
        await this.dependencies.factory.dependencies.getLibrary().sources.resolveLocal(stored.entry)
        references.push({entryId:stored.entry.id,placementId:placement.id,expectedRevision:stored.entry.revision})
      } catch { /* Missing originals remain explicitly unavailable; no stale identities are restored. */ }
    }
    const parsed = parseChatAudioDraft({ ...createChatAudioDraft(), mode,
      [mode]: { prompt: snapshot.prompt, modelConfigId: source.configurationSnapshot.modelConfigId,
        parameterState: snapshot.parameterState, references, lyrics: creation.lyrics ?? '',
        instrumental: creation.instrumental ?? false, musicInputMode: creation.musicInputMode ?? 'description', speechInstruction: creation.speechInstruction ?? '' },
    })
    return { mode, draft: parsed[mode], unavailableReferenceCount: frozenReferences.length - references.length }
  }

  async regenerate(input: ChatAudioRunTarget & { commandId: string }): Promise<ChatAudioAccepted> {
    this.assertEnabled()
    const value = exact(input, ['workspaceItemId', 'messageId', 'runId', 'commandId']), target = this.runTarget(value), commandId = chatAudioIdentity(value.commandId)
    return this.exclusive(`command:${commandId}`, async () => {
      const source = await this.requireRun(target)
      // The durable operation fingerprint prevents command reuse for another historical source.
      await this.dependencies.store.workbench({ type: 'beginOperation', input: {
        id: submissionId(commandId), kind: 'create_generation', fingerprint: workbenchFingerprint({ kind: 'chat_audio_regenerate', ...target, commandId }),
        state: 'preparing', privateData: { kind: 'chat_audio_regenerate', ...target, commandId }, publicResult: {},
      } })
      const previous = await this.acceptance({ workspaceItemId: target.workspaceItemId, commandId })
      if (previous) return previous
      if (!['succeeded', 'failed', 'cancelled', 'abandoned'].includes(source.status)) throw new WorkbenchInputError('chat_audio_attempt_active', 'Wait for the previous outcome before starting a new message.')
      const state = await this.owners.state(target.workspaceItemId)
      const messageId = chatAudioMessageId(commandId)
      const command: StartGenerationCommand = Object.freeze({ type: 'start_generation', commandId,
        workflowId: source.workflowId, nodeId: messageId, owner: { kind: 'chat' as const, workspaceItemId: target.workspaceItemId, messageId },
        mediaKind: 'audio', inputSnapshot: source.inputSnapshot, configurationSnapshot: source.configurationSnapshot,
        submittedBy: 'user', expectedNodeRevision: state.draft.revision,
      })
      validateGenerationCommand(command)
      await this.dependencies.beforeRetry?.(source, commandId)
      const release = this.owners.authorizeRegeneration(command)
      try {
        // Configuration admission and executor preflight still validate the current binding and retained originals.
        const run = await this.dependencies.host.startChatAudio(command)
        this.changed(target.workspaceItemId)
        return this.accepted(run)
      } finally { release() }
    })
  }

  async retry(input: ChatAudioRunTarget & { commandId: string }): Promise<ChatAudioAccepted> {
    this.assertEnabled()
    const value = exact(input, ['workspaceItemId', 'messageId', 'runId', 'commandId']), commandId = chatAudioIdentity(value.commandId)
    const target = this.runTarget(value)
    return this.exclusive(`command:${commandId}`, async () => {
      const source = await this.requireRun(target)
      const previous = await this.acceptance({ workspaceItemId: target.workspaceItemId, commandId })
      if (previous) { if (previous.messageId !== target.messageId || previous.run.retrySourceRunId !== source.id) throw new WorkbenchInputError('operation_conflict', 'This retry command belongs to another attempt.'); return previous }
      if (!['failed', 'cancelled', 'succeeded', 'abandoned'].includes(source.status)) throw new WorkbenchInputError(source.status === 'submission_unknown' ? 'submission_unknown' : 'chat_audio_attempt_active', 'The previous outcome must be known before explicitly generating another attempt.')
      await this.dependencies.beforeRetry?.(source, commandId)
      const run = await this.dependencies.host.retry({ type: 'retry_generation', commandId, sourceRunId: source.id, mode: 'same_snapshot' })
      this.changed(target.workspaceItemId); return this.accepted(run)
    })
  }
  async recover(input: ChatAudioRunTarget & { commandId: string }): Promise<ChatAudioAccepted> {
    this.assertEnabled()
    const value = exact(input, ['workspaceItemId', 'messageId', 'runId', 'commandId']), target = this.runTarget(value), commandId = chatAudioIdentity(value.commandId)
    return this.exclusive(`command:${commandId}`, async () => {
      const source = await this.requireRun(target)
      const run = await this.dependencies.host.reconcileProviderResult({ type: 'reconcile_generation_result', sourceRunId: source.id, commandId })
      this.assertRunOwner(run, target)
      this.changed(target.workspaceItemId); return this.accepted(run)
    })
  }
  async refresh(input: ChatAudioRunTarget): Promise<GenerationRun> {
    const target = this.runTarget(exact(input, ['workspaceItemId', 'messageId', 'runId']))
    const run = await this.requireRun(target)
    if (isTerminalGenerationRun(run)) return run
    // The shared scheduler is the only execution owner. Refresh observes its durable
    // state; it does not run an unleased prepare/reconcile concurrently with it.
    return this.dependencies.host.queries.requireRun(run.id)
  }
  async cancel(input: ChatAudioRunTarget & { commandId: string }): Promise<GenerationRun> {
    const value = exact(input, ['workspaceItemId', 'messageId', 'runId', 'commandId']), target = this.runTarget(value)
    await this.requireRun(target)
    const run = await this.cancelAccepted(target.runId, chatAudioIdentity(value.commandId))
    this.changed(target.workspaceItemId); return run
  }
  async pin(input: ChatAudioArtifactTarget & { commandId: string; expectedSelectionRevision: number }) {
    this.assertEnabled()
    const value = exact(input, ['workspaceItemId', 'messageId', 'runId', 'artifactId', 'commandId', 'expectedSelectionRevision'])
    const target = { ...this.runTarget(value), artifactId: chatAudioIdentity(value.artifactId) }
    const { run } = await this.output(target)
    const selection = await this.dependencies.host.pinArtifact({ type: 'pin_generation_artifact', commandId: chatAudioIdentity(value.commandId), workflowId: run.workflowId, nodeId: run.nodeId, runId: run.id, artifactId: target.artifactId, expectedSelectionRevision: chatAudioRevision(value.expectedSelectionRevision) })
    this.changed(target.workspaceItemId); return selection
  }
  async resume(input: ChatAudioMessageTarget & { commandId: string; expectedSelectionRevision: number }) {
    this.assertEnabled()
    const value = exact(input, ['workspaceItemId', 'messageId', 'commandId', 'expectedSelectionRevision'])
    const message = await this.requireMessage({ workspaceItemId: chatAudioIdentity(value.workspaceItemId), messageId: chatAudioIdentity(value.messageId) })
    const selection = await this.dependencies.host.resumeAutoSelection({ type: 'resume_auto_generation_selection', commandId: chatAudioIdentity(value.commandId), workflowId: message.executionScopeId, nodeId: message.id, expectedSelectionRevision: chatAudioRevision(value.expectedSelectionRevision) })
    this.changed(message.workspaceItemId); return selection
  }
  async trash(input: ChatAudioMessageTarget & { operationId: string; expectedRevision: number; restore?: boolean }): Promise<ChatAudioMessage> {
    this.assertOpen()
    const value = exact(input, ['workspaceItemId', 'messageId', 'operationId', 'expectedRevision', 'restore'])
    const request = { operationId: chatAudioIdentity(value.operationId), workspaceItemId: chatAudioIdentity(value.workspaceItemId), messageId: chatAudioIdentity(value.messageId), expectedRevision: chatAudioRevision(value.expectedRevision), ...(value.restore === undefined ? {} : { restore: value.restore === true }) }
    await this.requireMessage(request, true)
    const message = await this.dependencies.store.workbench({ type: 'chatAudioTrashMessage', input: request })
    if (!request.restore) await this.cancelMessageAttempts(message)
    this.changed(request.workspaceItemId); return message
  }
  async output(input: ChatAudioArtifactTarget, readOnlyLegacy = false): Promise<{ run: GenerationRun; artifact: GenerationArtifact }> {
    const value = exact(input, ['workspaceItemId', 'messageId', 'runId', 'artifactId']), target = this.runTarget(value)
    const run = await this.requireRun(target, readOnlyLegacy)
    const artifactId = chatAudioIdentity(value.artifactId)
    const artifact = (await this.dependencies.host.queries.getArtifacts(run.id)).find((candidate) => candidate.id === artifactId)
    if (run.status !== 'succeeded' || !artifact || !run.artifactIds.includes(artifactId) || artifact.runId !== run.id || artifact.nodeId !== run.nodeId || artifact.workflowId !== run.workflowId || artifact.mediaKind !== 'audio' || artifact.availability !== 'available') throw new WorkbenchInputError('chat_audio_artifact_unavailable', 'This attempt has no verified available audio original.')
    return { run, artifact }
  }
  async synchronizeDeletedOwners(): Promise<void> {
    if (this.stopped) return
    return this.exclusive('owner-recovery', async () => {
      let cursor: string | undefined
      do {
        const page = await this.dependencies.store.workbench({ type: 'chatAudioScopes', input: { limit: 100, ...(cursor ? { cursor } : {}) } })
        for (const state of page.items) {
          if (!state.scope.deletedAt && await this.dependencies.chatExists(state.scope.workspaceItemId)) continue
          const result = await this.dependencies.store.workbench({ type: 'chatAudioDeleteScope', input: { workspaceItemId: state.scope.workspaceItemId, operationId: `chat-audio-delete:${hash(state.scope.id)}` } })
          for (const runId of result.activeRunIds) {
            try { await this.cancelAccepted(runId, `chat-audio-owner-cancel:${hash(runId)}`) }
            catch { this.dependencies.reportFailure?.('chat_audio_deleted_owner_cancellation_pending') }
          }
          this.changed(state.scope.workspaceItemId)
        }
        cursor = page.nextCursor
      } while (cursor && !this.stopped)
    })
  }
  async dispose(): Promise<void> {
    this.stopped = true; this.unsubscribeRun(); this.unsubscribeWorkspace?.()
    for (const controller of this.preparing.values()) controller.abort()
    await Promise.allSettled([...this.gates.values(), ...this.background])
    this.listeners.clear()
  }

  private async requireMessage(target: ChatAudioMessageTarget, allowTrashed = false): Promise<ChatAudioMessage> {
    this.assertOpen(); await this.owners.assertChat(chatAudioIdentity(target.workspaceItemId))
    const message = await this.dependencies.store.workbench({ type: 'chatAudioMessage', input: { workspaceItemId: target.workspaceItemId, messageId: chatAudioIdentity(target.messageId) } })
    if (!message || !allowTrashed && message.deletedAt) throw new WorkbenchInputError('chat_audio_message_missing', 'This Chat audio message is unavailable.')
    return message
  }
  private async requireRun(target: ChatAudioRunTarget, allowTrashed = false): Promise<GenerationRun> {
    const message = await this.requireMessage(target, allowTrashed)
    const run = await this.dependencies.host.queries.requireRun(chatAudioIdentity(target.runId))
    this.assertRunOwner(run, target)
    if (message.executionScopeId !== run.workflowId) throw new WorkbenchInputError('generation_owner_invalid', 'The attempt belongs to another execution partition.')
    return run
  }
  private assertRunOwner(run: GenerationRun, target: ChatAudioMessageTarget): void {
    const owner = generationOwnerForExecution(run.owner, run)
    if (owner.kind !== 'chat' || owner.workspaceItemId !== target.workspaceItemId || owner.messageId !== target.messageId || run.mediaKind !== 'audio') throw new WorkbenchInputError('generation_owner_invalid', 'The attempt belongs to another Chat or message.')
  }
  private accepted(run: GenerationRun): ChatAudioAccepted {
    const owner = generationOwnerForExecution(run.owner, run)
    if (owner.kind !== 'chat') throw new WorkbenchInputError('generation_owner_invalid', 'The accepted attempt does not belong to a Chat.')
    return { workspaceItemId: owner.workspaceItemId, messageId: owner.messageId, acceptedDraftRevision: run.expectedNodeRevision, run }
  }
  private runTarget(value: Record<string, unknown>): ChatAudioRunTarget { return { workspaceItemId: chatAudioIdentity(value.workspaceItemId), messageId: chatAudioIdentity(value.messageId), runId: chatAudioIdentity(value.runId) } }
  private async view(message: ChatAudioMessage, cursor?: string, focusedRunId?: string): Promise<ChatAudioMessageView> {
    const d = this.dependencies
    const page = await d.store.workbench({ type: 'chatAudioAttempts', input: { workspaceItemId: message.workspaceItemId, messageId: message.id, limit: 20, ...(cursor ? { cursor } : {}) } })
    const selection = await d.host.queries.getSelection(message.executionScopeId, message.id)
    const ids = [...page.runIds]
    // The selected older version remains usable even when it is not on this attempt page.
    if (selection?.runId && !ids.includes(selection.runId)) ids.push(selection.runId)
    // Usage/source navigation resolves the exact historical attempt, even beyond
    // the latest page, without changing selection or creating another generation.
    if (focusedRunId && !ids.includes(focusedRunId)) ids.push(focusedRunId)
    const runs: GenerationRun[] = [], artifacts: GenerationArtifact[] = []
    for (const id of ids) {
      const run = await d.host.queries.requireRun(id); this.assertRunOwner(run, { workspaceItemId: message.workspaceItemId, messageId: message.id }); runs.push(run)
      artifacts.push(...(await d.host.queries.getArtifacts(run.id)).map(projectAudioAssociatedVideos))
    }
    const activeArtifact = selection?.artifactId ? artifacts.find((artifact) => artifact.id === selection.artifactId) : undefined
    return { message, generation: { runtimeV2Enabled: d.enabled(), runs, artifacts, ...(selection ? { selection } : {}), ...(activeArtifact ? { activeArtifact } : {}) }, ...(page.nextCursor ? { nextAttemptCursor: page.nextCursor } : {}) }
  }
  private async cancelMessageAttempts(message: ChatAudioMessage): Promise<void> {
    let cursor: string | undefined
    do {
      const page = await this.dependencies.store.workbench({ type: 'chatAudioAttempts', input: { workspaceItemId: message.workspaceItemId, messageId: message.id, limit: 100, ...(cursor ? { cursor } : {}) } })
      for (const id of page.runIds) {
        const run = await this.dependencies.host.queries.requireRun(id)
        if (!isTerminalGenerationRun(run)) {
          try { await this.cancelAccepted(id, `chat-audio-trash-cancel:${hash(id)}`) }
          catch { this.dependencies.reportFailure?.('chat_audio_message_cancellation_pending') }
        }
      }
      cursor = page.nextCursor
    } while (cursor)
  }
  private async cancelAccepted(runId: string, commandId: string): Promise<GenerationRun> {
    const command = { type: 'cancel_generation' as const, runId, commandId, reason: 'user' as const }
    try { return await this.dependencies.host.cancel(command) }
    catch (error) {
      if ((error as { code?: unknown })?.code !== 'revision_conflict') throw error
      await this.dependencies.host.waitForRun(runId)
      return this.dependencies.host.cancel(command)
    }
  }
  private update(operation: WorkbenchOperation, state: string, privateData: unknown, publicResult: unknown) { return this.dependencies.store.workbench({ type: 'updateOperation', input: { id: operation.id, expectedRevision: operation.revision, state, privateData, publicResult } }) }
  private exclusive<T>(key: string, action: () => Promise<T>): Promise<T> {
    const task = (this.gates.get(key) ?? Promise.resolve()).catch(() => {}).then(() => { this.assertOpen(); return action() })
    this.gates.set(key, task); void task.finally(() => { if (this.gates.get(key) === task) this.gates.delete(key) }).catch(() => {})
    return task
  }
  private track(task: Promise<unknown>, code: string): void { const guarded = task.catch(() => this.dependencies.reportFailure?.(code)).finally(() => { this.background.delete(guarded) }); this.background.add(guarded) }
  private changed(workspaceItemId: string): void { if (this.stopped) return; for (const listener of this.listeners) { try { listener(workspaceItemId) } catch { this.dependencies.reportFailure?.('chat_audio_listener_failed') } } }
  private assertOpen(): void { if (this.stopped) throw new WorkbenchInputError('runtime_closing', 'The audio workspace is closing.') }
  private assertEnabled(): void { this.assertOpen(); if (!this.dependencies.enabled()) throw new WorkbenchInputError('chat_audio_disabled', 'Audio generation is disabled.') }
}
