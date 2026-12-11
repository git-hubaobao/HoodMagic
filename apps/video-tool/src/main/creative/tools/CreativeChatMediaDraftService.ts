import { chatVideoDraftRevision, MAX_CHAT_VIDEO_DRAFT_RECEIPTS, sanitizeChatVideoDraft, setChatVideoDraft, type ChatVideoDraft } from '@hoodmagic/storage'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { CreativeProjectService } from '../CreativeProjectService'
import type { CreativeToolScope } from '../../../shared/creative/tools'
import { libraryIdentity, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { creativeFingerprint } from '../CreativeStore'
import { KnownToolRejectionError } from '../CreativeToolRejection'

type ReadRequest = { workspaceItemId: string; scope: CreativeToolScope }
export type CreativeChatMediaDraftWrite = ReadRequest & { operationId: string; expectedRevision: number; draft: unknown }
type DraftResult = { workspaceItemId: string; revision: number; draft: ChatVideoDraft | null }

/** The existing Chat image/video composer is one native draft, with JSON CAS and a durable write receipt. */
export class CreativeChatMediaDraftService {
  constructor(private readonly d: { core: MainCoreRuntime; projects: CreativeProjectService }) {}
  private async owner(input: ReadRequest) {
    libraryIdentity(input.workspaceItemId)
    if ((await this.d.projects.session(input.scope.sessionId)).projectId !== input.scope.projectId) throw new WorkbenchInputError('chat_media_scope_invalid', 'The granted session belongs to another project.')
    await this.d.projects.assertTask(input.scope.projectId, input.workspaceItemId)
  }
  async read(input: ReadRequest): Promise<DraftResult> {
    await this.owner(input)
    const item = (await this.d.core.readVideoToolData()).workspaceItems.find(item => item.id === input.workspaceItemId && item.kind === 'chat')
    if (item?.kind !== 'chat') throw new WorkbenchInputError('chat_owner_missing', 'The native Chat task is unavailable.')
    const draft = item.videoDraft ? structuredClone(item.videoDraft) : null
    if (draft?.composer?.image.references.length) draft.composer.image.references = await this.d.core.getImageReferenceStagingService().projectChatDraftReferences(draft.composer.image.references)
    return { workspaceItemId: item.id, revision: chatVideoDraftRevision(item.videoDraftRevision), draft }
  }
  async save(input: CreativeChatMediaDraftWrite): Promise<DraftResult> {
    await this.owner(input)
    const operationId = `creative-chat-media-${creativeFingerprint(input.operationId)}`, fingerprint = creativeFingerprint(input)
    const prior = await this.d.projects.replay(`${operationId}:complete`, { fingerprint })
    if (prior) return prior.result as DraftResult
    let prepared = await this.d.projects.replay(`${operationId}:prepare`, { fingerprint })
    if (!prepared) {
      const draft = sanitizeChatVideoDraft(input.draft)
      if (!draft || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) throw new WorkbenchInputError('chat_media_draft_invalid', 'Provide a valid native image/video composer draft and its exact revision.')
      if (draft.composer?.image.references.length) draft.composer.image.references = await this.d.core.getImageReferenceStagingService().projectChatDraftReferences(draft.composer.image.references, { retainForDraft: true })
      await this.d.projects.commit(`${operationId}:prepare`, { fingerprint }, [], { draft })
      prepared = { result: { draft } }
    }
    const draft = (prepared.result as { draft: ChatVideoDraft }).draft
    let result!: DraftResult, previousReferences: string[] = []
    await this.d.core.getVideoToolDataStore().transact(data => {
      const item = data.workspaceItems.find(item => item.id === input.workspaceItemId && item.kind === 'chat')
      if (item?.kind !== 'chat') throw new WorkbenchInputError('chat_owner_missing', 'The native Chat task is unavailable.')
      const previous = item.videoDraftReceipts?.find(receipt => receipt.operationId === operationId)
      if (previous) {
        if (previous.fingerprint !== fingerprint) throw new WorkbenchInputError('chat_media_operation_conflict', 'This native draft operation has different input.')
        result = { workspaceItemId: item.id, revision: previous.revision, draft }; return data
      }
      // This guard runs inside the owned transaction callback before any draft
      // mutation. A later persistence/receipt failure retains unknown semantics.
      if (chatVideoDraftRevision(item.videoDraftRevision) !== input.expectedRevision) throw new KnownToolRejectionError('chat_media_revision_conflict', 'Chat 图像／视频草稿已变化，请读取当前版本后合并。 The native Chat image/video draft changed. Read its current version before merging.', 'not_executed', [{ code: 'chat_media_revision_conflict', category: 'conflict', path: '$.expectedRevision', messageZh: '草稿版本已变化，尚未修改正文，请回读后合并。', messageEn: 'The draft revision changed before mutation; reread before merging.', effect: 'none', operationId: input.scope.operationId, recovery: 'after_reread' }])
      if ((item.videoDraftReceipts?.length ?? 0) >= MAX_CHAT_VIDEO_DRAFT_RECEIPTS) throw new WorkbenchInputError('chat_media_recovery_required', 'Reconcile pending native Chat draft receipts first.')
      previousReferences = item.videoDraft?.composer?.image.references.map(reference => reference.referenceId) ?? []
      const updated = setChatVideoDraft(data, item.id, draft), target = updated.workspaceItems.find(candidate => candidate.id === item.id)
      if (target?.kind !== 'chat') throw new Error('Native Chat draft target disappeared.')
      const revision = chatVideoDraftRevision(target.videoDraftRevision)
      result = { workspaceItemId: item.id, revision, draft }
      return { ...updated, workspaceItems: updated.workspaceItems.map(candidate => candidate.id === item.id && candidate.kind === 'chat' ? { ...candidate, videoDraftReceipts: [...(candidate.videoDraftReceipts ?? []), { operationId, fingerprint, revision }] } : candidate) }
    })
    await this.d.projects.commit(`${operationId}:complete`, { fingerprint }, [], result)
    await this.d.core.getVideoToolDataStore().transact(data => ({ ...data, workspaceItems: data.workspaceItems.map(item => item.id === input.workspaceItemId && item.kind === 'chat' ? { ...item, videoDraftReceipts: (item.videoDraftReceipts ?? []).filter(receipt => receipt.operationId !== operationId) } : item) }))
    if (previousReferences.length) await this.d.core.getImageReferenceStagingService().releaseUnusedDraftReferences(previousReferences)
    return result
  }
}
