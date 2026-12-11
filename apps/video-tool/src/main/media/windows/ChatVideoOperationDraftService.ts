import { isDeepStrictEqual as same } from 'node:util'
import type {
  VideoAnnotationDocumentRef,
  VideoAnnotationMaterialProjection,
  VideoAnnotationSaveRequest,
  VideoAnnotationSaveResult,
  VideoPrimarySourceIdentity,
} from '@hoodmagic/video-core'
import { parseVideoOperationParameters } from '@hoodmagic/video-core'
import type { ChatMediaOperationDraft } from '../../../shared/ipc/chatMediaWindow'
import type {
  AnnotationSaveReceipt,
  ChatVideoOperationDraftChanged,
  ChatVideoOperationDraftIdentity,
  ChatVideoOperationDraftSnapshot,
} from '../../../shared/ipc/videoAnnotation'
import {
  type AnnotationJournalStore,
  assertAnnotationPromptBaseline,
  emptyVideoOperationDraft,
  migrateProjectedVideoAnnotationPrompt,
  nextTargetRevision,
  parseAnnotationTargetSave,
  parseLocalVideoOperationDraft,
  targetFingerprint,
  targetIdentifier,
  targetRecord,
  targetReference,
  targetSource,
  validateAnnotationPromptMaterials,
} from './VideoAnnotationTargetSupport'

type Operation = {
  fingerprint: string
  revision?: number
  prepared?: VideoAnnotationSaveResult
  receipt?: AnnotationSaveReceipt
}
export type ChatVideoOperationJournal = {
  version: 1
  revision: number
  draft?: ChatMediaOperationDraft
  operations: Record<string, Operation>
  activeSource?: VideoPrimarySourceIdentity
}
const LIMIT = 2048
export function parseChatVideoOperationJournal(input: unknown): ChatVideoOperationJournal {
  const value = targetRecord(input, ['version', 'revision', 'draft', 'operations', 'activeSource'])
  if (value.version !== 1 || !Number.isSafeInteger(value.revision) || Number(value.revision) < 0)
    throw Error('The Chat video draft cannot be read. It has not been overwritten.')
  if (value.activeSource !== undefined) targetSource(value.activeSource)
  if (value.draft !== undefined)
    parseLocalVideoOperationDraft(value.draft, targetSource(targetRecord(value.draft).source))
  const operations = targetRecord(value.operations)
  if (Object.keys(operations).length > LIMIT) throw Error('The Chat video draft journal is full.')
  for (const [id, item] of Object.entries(operations)) {
    const operation = targetRecord(item, ['fingerprint', 'revision', 'prepared', 'receipt'])
    if (
      !targetIdentifier(id) ||
      typeof operation.fingerprint !== 'string' ||
      !/^[a-f0-9]{64}$/u.test(operation.fingerprint)
    )
      throw Error('Invalid Chat video draft receipt.')
    if (
      operation.revision !== undefined &&
      (!Number.isSafeInteger(operation.revision) || Number(operation.revision) < 1)
    )
      throw Error('Invalid Chat video draft receipt revision.')
    if (operation.prepared !== undefined)
      targetReference(targetRecord(operation.prepared, ['document', 'materials']).document)
    if (operation.receipt !== undefined) {
      const receipt = targetRecord(operation.receipt, [
        'operationId',
        'document',
        'materials',
        'targetRevision',
        'prompt',
        'annotationPrompt',
      ])
      if (
        receipt.operationId !== id ||
        !Number.isSafeInteger(receipt.targetRevision) ||
        Number(receipt.targetRevision) < 1 ||
        !Array.isArray(receipt.materials)
      )
        throw Error('Invalid Chat annotation receipt.')
      targetReference(receipt.document)
      if (!parseVideoOperationParameters(receipt)) throw Error('Invalid Chat annotation prompt receipt.')
    }
  }
  return structuredClone(input) as ChatVideoOperationJournal
}
export class ChatVideoOperationDraftService {
  constructor(
    private readonly dependencies: {
      store: AnnotationJournalStore<ChatVideoOperationJournal>
      verify(identity: ChatVideoOperationDraftIdentity): Promise<{ revision: string }>
      save(request: VideoAnnotationSaveRequest): Promise<VideoAnnotationSaveResult>
      project(reference: VideoAnnotationDocumentRef): Promise<readonly VideoAnnotationMaterialProjection[]>
      changed(event: ChatVideoOperationDraftChanged): void
    },
  ) {}
  private identity(value: Record<string, unknown>): ChatVideoOperationDraftIdentity {
    if (!targetIdentifier(value.workspaceItemId)) throw new TypeError('Invalid Chat video operation owner.')
    return { workspaceItemId: value.workspaceItemId, source: targetSource(value.source) }
  }
  private key(identity: ChatVideoOperationDraftIdentity) {
    return targetFingerprint(['chat-video-edit', identity])
  }
  private async snapshot(journal: ChatVideoOperationJournal | undefined): Promise<ChatVideoOperationDraftSnapshot> {
    const materials = journal?.draft?.annotationDocument
      ? await this.dependencies.project(journal.draft.annotationDocument)
      : []
    const draft = journal?.draft
      ? {
          ...structuredClone(journal.draft),
          ...migrateProjectedVideoAnnotationPrompt(
            journal.draft.prompt,
            journal.draft.annotationDocument,
            materials,
            journal.draft.annotationPrompt,
          ),
        }
      : undefined
    return { revision: journal?.revision ?? 0, ...(draft ? { draft } : {}), materials }
  }
  private activeKey(workspaceItemId: string) {
    return targetFingerprint(['chat-video-edit-active', workspaceItemId])
  }
  private async activate(identity: ChatVideoOperationDraftIdentity, onlyIfEmpty = false) {
    await this.dependencies.store.transaction(this.activeKey(identity.workspaceItemId), async (access) => {
      const current = await access.read()
      if (onlyIfEmpty && current?.activeSource) return
      if (!same(current?.activeSource, identity.source))
        await access.write({ version: 1, revision: 0, operations: {}, activeSource: identity.source })
    })
  }
  async read(input: unknown): Promise<ChatVideoOperationDraftSnapshot> {
    const value = targetRecord(input, ['workspaceItemId', 'source'])
    if (!targetIdentifier(value.workspaceItemId)) throw new TypeError('Invalid Chat video operation owner.')
    const source =
      value.source ??
      (await this.dependencies.store.transaction(
        this.activeKey(value.workspaceItemId),
        async (access) => (await access.read())?.activeSource,
      ))
    if (source === undefined) return { revision: 0, materials: [] }
    const identity = this.identity({ ...value, source })
    await this.dependencies.verify(identity)
    return this.dependencies.store.transaction(this.key(identity), async (access) => this.snapshot(await access.read()))
  }
  async write(input: unknown): Promise<ChatVideoOperationDraftSnapshot> {
    const value = targetRecord(input, [
      'workspaceItemId',
      'source',
      'operationId',
      'expectedRevision',
      'draft',
      'migrateIfEmpty',
      'activate',
    ])
    const identity = this.identity(value),
      draft = parseLocalVideoOperationDraft(value.draft, identity.source)
    if (
      !targetIdentifier(value.operationId) ||
      !Number.isSafeInteger(value.expectedRevision) ||
      Number(value.expectedRevision) < 0 ||
      (value.migrateIfEmpty !== undefined && typeof value.migrateIfEmpty !== 'boolean') ||
      (value.activate !== undefined && typeof value.activate !== 'boolean')
    )
      throw new TypeError('Invalid Chat video operation write.')
    const source = await this.dependencies.verify(identity)
    if (draft.annotationDocument && draft.annotationDocument.sourceRevision !== source.revision)
      throw Error('The video source changed. Your draft has not been overwritten.')
    const materials = draft.annotationDocument ? await this.dependencies.project(draft.annotationDocument) : []
    if (draft.annotationPrompt)
      validateAnnotationPromptMaterials(draft.prompt, draft.annotationPrompt, draft.annotationDocument, materials)
    const operationId = value.operationId,
      fingerprint = targetFingerprint(value)
    const snapshot = await this.dependencies.store.transaction(this.key(identity), async (access) => {
      const journal = (await access.read()) ?? { version: 1 as const, revision: 0, operations: {} }
      const previous = Object.hasOwn(journal.operations, operationId) ? journal.operations[operationId] : undefined
      if (previous && previous.fingerprint !== fingerprint)
        throw Error('A draft operation cannot be reused with different input.')
      if (previous) return this.snapshot(journal)
      if (value.migrateIfEmpty && journal.draft) return this.snapshot(journal)
      if (journal.revision !== value.expectedRevision)
        throw Error('The Chat editing draft changed. Reload the current draft before saving.')
      if (Object.keys(journal.operations).length >= LIMIT)
        throw Error('The Chat editing draft receipt limit was reached.')
      // Ordinary composer writes may not replace annotation state using an old snapshot.
      if (journal.draft && draft.annotationPrompt === undefined) {
        if (journal.draft.annotationDocument) draft.annotationDocument = journal.draft.annotationDocument
        else delete draft.annotationDocument
      }
      const revision = nextTargetRevision(journal.revision)
      await access.write({
        version: 1,
        revision,
        draft,
        operations: { ...journal.operations, [operationId]: { fingerprint, revision } },
      })
      return this.snapshot({ version: 1, revision, draft, operations: journal.operations })
    })
    if (value.activate !== false) await this.activate(identity)
    this.dependencies.changed({ ...identity, revision: snapshot.revision })
    return snapshot
  }
  async save(input: unknown, legacyDraft?: ChatMediaOperationDraft): Promise<AnnotationSaveReceipt> {
    const value = targetRecord(input, [
      'workspaceItemId',
      'source',
      'operationId',
      'expectedAnnotationDocument',
      'annotation',
      'prompt',
      'annotationPrompt',
      'expectedPrompt',
      'expectedAnnotationPrompt',
    ])
    const identity = this.identity(value)
    const { workspaceItemId: _owner, source: _source, ...fields } = value
    const request = parseAnnotationTargetSave(fields)
    if (!same(identity.source, request.annotation.source)) throw Error('Annotations belong to a different Chat source.')
    const source = await this.dependencies.verify(identity),
      operationId = request.operationId,
      fingerprint = targetFingerprint({ identity, request })
    const receipt = await this.dependencies.store.transaction(this.key(identity), async (access) => {
      let journal = (await access.read()) ?? { version: 1 as const, revision: 0, operations: {} }
      let previous = Object.hasOwn(journal.operations, operationId) ? journal.operations[operationId] : undefined
      if (previous && previous.fingerprint !== fingerprint)
        throw Error('An annotation save operation cannot be reused with different input.')
      if (previous?.receipt) {
        await this.dependencies.project(previous.receipt.document)
        return structuredClone(previous.receipt)
      }
      const draft =
        journal.draft ??
        (legacyDraft
          ? parseLocalVideoOperationDraft(legacyDraft, identity.source)
          : emptyVideoOperationDraft(identity.source))
      if (!same(draft.annotationDocument, request.expectedAnnotationDocument))
        throw Error('The Chat annotations changed. Your edits are retained; load the latest annotation version.')
      assertAnnotationPromptBaseline(
        request,
        draft,
        draft.annotationDocument ? await this.dependencies.project(draft.annotationDocument) : [],
      )
      if (Object.keys(journal.operations).length >= LIMIT && !previous)
        throw Error('The Chat editing draft receipt limit was reached.')
      let prepared = previous?.prepared
      if (!prepared) {
        prepared = await this.dependencies.save({
          ...request.annotation,
          ...(request.annotationPrompt ? { schemaVersion: 3 as const } : {}),
        })
        if (prepared.document.sourceRevision !== source.revision) throw Error('The video original changed during save.')
        previous = { fingerprint, prepared }
        journal = { ...journal, operations: { ...journal.operations, [operationId]: previous } }
        await access.write(journal)
      } else await this.dependencies.project(prepared.document)
      // Recheck ownership and original after file work; deletion cannot revive a target.
      if ((await this.dependencies.verify(identity)).revision !== source.revision)
        throw Error('The original video changed during save.')
      const revision = nextTargetRevision(journal.revision)
      const updated = { ...draft }
      if (request.prompt !== undefined && request.annotationPrompt) {
        validateAnnotationPromptMaterials(
          request.prompt,
          request.annotationPrompt,
          prepared.document,
          prepared.materials,
        )
        updated.prompt = request.prompt
        updated.annotationPrompt = request.annotationPrompt
      }
      if (prepared.materials.length) updated.annotationDocument = prepared.document
      else delete updated.annotationDocument
      const result: AnnotationSaveReceipt = {
        operationId,
        ...prepared,
        targetRevision: revision,
        ...(request.prompt !== undefined ? { prompt: updated.prompt, annotationPrompt: updated.annotationPrompt } : {}),
      }
      await access.write({
        ...journal,
        revision,
        draft: updated,
        operations: { ...journal.operations, [operationId]: { fingerprint, prepared, receipt: result } },
      })
      return result
    })
    await this.activate(identity, true)
    this.dependencies.changed({ ...identity, revision: receipt.targetRevision, receipt })
    return receipt
  }
}
