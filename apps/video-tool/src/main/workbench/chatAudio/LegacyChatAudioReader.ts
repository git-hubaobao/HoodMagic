import { generationOwnerForExecution, type GenerationArtifact, type GenerationRun } from '@hoodmagic/generation-core'
import type { ChatAudioArtifactTarget, ChatAudioMessage, ChatAudioMessagePage, ChatAudioMessageTarget, ChatAudioMessageView, ChatAudioPageQuery, ChatAudioRunTarget } from '../../../shared/workbench/chatAudio'
import { chatAudioIdentity, chatAudioRevision } from '../../../shared/workbench/chatAudioValidation'
import { libraryRecord, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { projectAudioAssociatedVideos } from '../../features/generation/audio/AudioAssociatedVideoProjection'
import { ChatAudioOwnerBoundary, type ChatAudioOwnerDependencies } from './ChatAudioOwnerBoundary'

type HistoryDependencies = ChatAudioOwnerDependencies & Readonly<{ host: Pick<GenerationRuntimeHost, 'queries'> }>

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

/** Reads legacy owner, attempt and artifact identities without registering a
 * writer, submitting work, resuming a draft or synthesizing a deleted scope. */
export class LegacyChatAudioReader<T extends HistoryDependencies = HistoryDependencies> {
  protected stopped = false
  readonly owners: ChatAudioOwnerBoundary
  constructor(readonly dependencies: T) { this.owners = new ChatAudioOwnerBoundary(dependencies) }
  protected get generationEnabled(): boolean { return false }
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
  async output(input: ChatAudioArtifactTarget, readOnlyLegacy = false): Promise<{ run: GenerationRun; artifact: GenerationArtifact }> {
    const value = exact(input, ['workspaceItemId', 'messageId', 'runId', 'artifactId']), target = this.runTarget(value)
    const run = await this.requireRun(target, readOnlyLegacy)
    const artifactId = chatAudioIdentity(value.artifactId)
    const artifact = (await this.dependencies.host.queries.getArtifacts(run.id)).find((candidate) => candidate.id === artifactId)
    if (run.status !== 'succeeded' || !artifact || !run.artifactIds.includes(artifactId) || artifact.runId !== run.id || artifact.nodeId !== run.nodeId || artifact.workflowId !== run.workflowId || artifact.mediaKind !== 'audio' || artifact.availability !== 'available') throw new WorkbenchInputError('chat_audio_artifact_unavailable', 'This attempt has no verified available audio original.')
    return { run, artifact }
  }
  protected async requireMessage(target: ChatAudioMessageTarget, allowTrashed = false): Promise<ChatAudioMessage> {
    this.assertOpen(); await this.owners.assertChat(chatAudioIdentity(target.workspaceItemId))
    const message = await this.dependencies.store.workbench({ type: 'chatAudioMessage', input: { workspaceItemId: target.workspaceItemId, messageId: chatAudioIdentity(target.messageId) } })
    if (!message || !allowTrashed && message.deletedAt) throw new WorkbenchInputError('chat_audio_message_missing', 'This Chat audio message is unavailable.')
    return message
  }
  protected async requireRun(target: ChatAudioRunTarget, allowTrashed = false): Promise<GenerationRun> {
    const message = await this.requireMessage(target, allowTrashed)
    const run = await this.dependencies.host.queries.requireRun(chatAudioIdentity(target.runId))
    this.assertRunOwner(run, target)
    if (message.executionScopeId !== run.workflowId) throw new WorkbenchInputError('generation_owner_invalid', 'The attempt belongs to another execution partition.')
    return run
  }
  protected assertRunOwner(run: GenerationRun, target: ChatAudioMessageTarget): void {
    const owner = generationOwnerForExecution(run.owner, run)
    if (owner.kind !== 'chat' || owner.workspaceItemId !== target.workspaceItemId || owner.messageId !== target.messageId || run.mediaKind !== 'audio') throw new WorkbenchInputError('generation_owner_invalid', 'The attempt belongs to another Chat or message.')
  }
  protected runTarget(value: Record<string, unknown>): ChatAudioRunTarget { return { workspaceItemId: chatAudioIdentity(value.workspaceItemId), messageId: chatAudioIdentity(value.messageId), runId: chatAudioIdentity(value.runId) } }
  protected async view(message: ChatAudioMessage, cursor?: string, focusedRunId?: string): Promise<ChatAudioMessageView> {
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
    return { message, generation: { runtimeV2Enabled: this.generationEnabled, runs, artifacts, ...(selection ? { selection } : {}), ...(activeArtifact ? { activeArtifact } : {}) }, ...(page.nextCursor ? { nextAttemptCursor: page.nextCursor } : {}) }
  }
  protected assertOpen(): void { if (this.stopped) throw new WorkbenchInputError('runtime_closing', 'The audio workspace is closing.') }
}
