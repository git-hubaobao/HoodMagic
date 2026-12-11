import { isTerminalGenerationRun, type GenerationRun } from '@hoodmagic/generation-core'
import type { ChatTextApi, ChatTextGenerationView } from '../../../shared/workbench/chatText'
import { libraryIdentity, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import type { TextGenerationRuntime } from '../../features/generation/text/TextGenerationRuntime'
import type { ChatTextStorePort } from './ChatTextStoreContracts'
import { ChatTextInvocationFactory } from './ChatTextInvocationFactory'
import { ChatTextOwnerBoundary } from './ChatTextOwnerBoundary'

export type ChatTextGenerationDependencies = Readonly<{
  host: GenerationRuntimeHost
  textRuntime: Pick<TextGenerationRuntime, 'prepareStandalone'>
  listModels(): Promise<readonly { id: string; name: string }[]>
  listWorkspaceIds(): Promise<readonly string[]>
}>

/** Native draft/message/run/artifact lifecycle. Unknown submissions are only queried, never replaced. */
export class ChatTextGenerationService {
  private readonly owners: ChatTextOwnerBoundary
  private readonly factory: ChatTextInvocationFactory
  private readonly gates = new Map<string, Promise<unknown>>()
  private readonly outputGates = new Map<string, Promise<void>>()
  constructor(private readonly d: ChatTextGenerationDependencies & { store: ChatTextStorePort; chatExists(workspaceItemId: string): Promise<boolean>; changed?(workspaceItemId: string): void }) {
    this.owners = new ChatTextOwnerBoundary(d); this.factory = new ChatTextInvocationFactory(d.textRuntime)
    d.host.registerChatTextOwnerGuard(this.owners)
    d.host.registerRunUpdatedListener(run => {
      if (run.owner?.kind !== 'chat' || run.mediaKind !== 'text') return
      d.changed?.(run.owner.workspaceItemId)
      if (run.status === 'succeeded') void this.materialize(run).catch(() => { /* The persisted artifact remains recoverable through get/list/restart. */ })
    })
    d.host.registerPreRecoveryHook(async () => {
      for (const workspaceItemId of await d.listWorkspaceIds()) {
        const records = await d.store.workbench({ type: 'chatTextGenerationRecords', input: { workspaceItemId } })
        for (const record of records) {
          const run = await d.host.queries.getRun(record.runId)
          if (run?.status === 'succeeded') await this.materialize(run)
        }
      }
    })
  }
  readonly configuration: ChatTextApi['getChatTextConfiguration'] = async () => ({ models: await this.d.listModels() })
  readonly submit: ChatTextApi['submitChatText'] = async input => {
    libraryIdentity(input.commandId); libraryIdentity(input.workspaceItemId)
    if (!Number.isSafeInteger(input.expectedDraftRevision) || input.expectedDraftRevision < 0) throw new WorkbenchInputError('chat_text_invalid_revision', 'A non-negative draft revision is required.')
    if (Object.keys(input).some(key => !['commandId', 'workspaceItemId', 'expectedDraftRevision'].includes(key))) throw new WorkbenchInputError('chat_text_request_invalid', 'Unknown native Chat text request field.')
    return this.exclusive(input.commandId, async () => {
      const state = await this.owners.state(input.workspaceItemId, true)
      const previous = await this.d.host.queries.getCommandRun(state.executionScopeId, input.commandId)
      if (previous) {
        if (previous.owner?.kind !== 'chat' || previous.owner.workspaceItemId !== input.workspaceItemId || previous.mediaKind !== 'text' || previous.expectedNodeRevision !== input.expectedDraftRevision) throw new WorkbenchInputError('operation_conflict', 'This command was accepted for a different native Chat draft.')
        return this.view(previous)
      }
      if (state.draft.revision !== input.expectedDraftRevision) throw new WorkbenchInputError('chat_text_draft_conflict', 'Save the current native Chat text draft before submitting.')
      const command = await this.factory.compile({ commandId: input.commandId, executionScopeId: state.executionScopeId, draft: state.draft })
      let run: GenerationRun
      try { run = await this.d.host.startChatText(command) }
      catch (error) { const accepted = await this.d.host.queries.getCommandRun(state.executionScopeId, input.commandId); if (!accepted) throw error; run = accepted }
      return this.view(run)
    })
  }
  readonly list: ChatTextApi['listChatTextGenerations'] = async input => {
    await this.owners.state(input.workspaceItemId, true)
    const records = await this.d.store.workbench({ type: 'chatTextGenerationRecords', input })
    return Promise.all(records.map(async record => this.view(await this.d.host.queries.requireRun(record.runId))))
  }
  readonly get: ChatTextApi['getChatTextGeneration'] = async input => this.view(await this.requireRun(input))
  readonly cancel: ChatTextApi['cancelChatText'] = async input => {
    const run = await this.requireRun(input); libraryIdentity(input.commandId)
    if (isTerminalGenerationRun(run)) return this.view(run)
    return this.view(await this.d.host.cancel({ type: 'cancel_generation', commandId: input.commandId, runId: run.id, reason: 'user' }))
  }
  readonly recover: ChatTextApi['recoverChatText'] = async input => {
    const run = await this.requireRun(input)
    return this.view(isTerminalGenerationRun(run) || run.status === 'submission_unknown' ? run : await this.d.host.reconcileAcceptedRun(run.id))
  }
  private async requireRun(input: { workspaceItemId: string; runId: string }) {
    libraryIdentity(input.workspaceItemId); libraryIdentity(input.runId)
    const run = await this.d.host.queries.requireRun(input.runId)
    if (run.owner?.kind !== 'chat' || run.owner.workspaceItemId !== input.workspaceItemId || run.mediaKind !== 'text') throw new WorkbenchInputError('chat_text_owner_invalid', 'The run belongs to a different Chat owner or media kind.')
    const validation = await this.owners.validateRun(run)
    if (!validation.ok) throw new WorkbenchInputError(validation.error.code, validation.error.message)
    return run
  }
  private async view(run: GenerationRun): Promise<ChatTextGenerationView> {
    const owner = run.owner
    if (owner?.kind !== 'chat' || run.mediaKind !== 'text') throw new WorkbenchInputError('chat_text_owner_invalid', 'The run is not native Chat text.')
    await this.materialize(run)
    const records = await this.d.store.workbench({ type: 'chatTextGenerationRecords', input: { workspaceItemId: owner.workspaceItemId } })
    return { workspaceItemId: owner.workspaceItemId, messageId: owner.messageId, run, artifacts: await this.d.host.queries.getArtifacts(run.id), outputs: records.find(record => record.runId === run.id)?.outputs ?? [] }
  }
  private materialize(run: GenerationRun): Promise<void> {
    if (run.status !== 'succeeded' || run.owner?.kind !== 'chat' || run.mediaKind !== 'text') return Promise.resolve()
    const previous = this.outputGates.get(run.id); if (previous) return previous
    const owner = run.owner
    const task = (async () => {
      const artifacts = await this.d.host.queries.getArtifacts(run.id)
      for (const artifact of artifacts) {
        if (artifact.mediaKind !== 'text') continue
        const text = await this.d.host.resolveTextArtifact(artifact)
        if (typeof text !== 'string') throw new WorkbenchInputError('chat_text_output_missing', 'The completed text artifact has no controlled original.')
        await this.d.store.workbench({ type: 'chatTextGenerationOutput', input: { workspaceItemId: owner.workspaceItemId, messageId: owner.messageId, runId: run.id, artifactId: artifact.id, text, expectedRevision: 1 } })
      }
      this.d.changed?.(owner.workspaceItemId)
    })().finally(() => { if (this.outputGates.get(run.id) === task) this.outputGates.delete(run.id) })
    this.outputGates.set(run.id, task); return task
  }
  private async exclusive<T>(key: string, action: () => Promise<T>): Promise<T> {
    const previous = this.gates.get(key) ?? Promise.resolve(), task = previous.catch(() => {}).then(action)
    this.gates.set(key, task)
    try { return await task } finally { if (this.gates.get(key) === task) this.gates.delete(key) }
  }
}
