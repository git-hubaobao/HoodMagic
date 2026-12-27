import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import type { WorkflowTextGenerationAttachment } from '@hoodmagic/video-core'
import { expect, it, vi } from 'vitest'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { ManagedTextDocumentInputStore } from '../../features/generation/text/ManagedTextDocumentInputStore'
import { WorkbenchLibraryService, type WorkbenchLibraryDependencies } from '../library/WorkbenchLibraryService'
import { StoryboardCellInvocationFactory, type StoryboardInvocationDependencies } from './StoryboardCellInvocationFactory'
import { StoryboardMediaService } from './StoryboardMediaService'

vi.mock('../../features/generation/GenerationCatalogCapabilityResolver', () => ({
  resolveGenerationCatalogCapabilityForIdentity: () => ({ acceptedInputMediaKinds: [] }),
}))

it.each([
  { format: 'text/plain' as const, extension: 'txt' },
  { format: 'text/markdown' as const, extension: 'md' },
])('captures a legacy $format library text item as an independent managed document reference', async ({ format, extension }) => {
  const root = resolve('../../tmp/main-tests')
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'storyboard-legacy-library-text-'))
  const content = '# 完整素材库文字\n\n' + '旧文字条目原文，独立参考不能覆盖正文。\n'.repeat(120) + '资料末尾：legacy-reference-tail-' + extension
  const data = createDefaultVideoToolData()
  data.textLibraryItems = [{
    id: 'legacy-text', title: '旧资料', format, content,
    contentHash: createHash('sha256').update(content).digest('hex'),
    characterCount: content.length, byteCount: Buffer.byteLength(content), excerpt: '旧资料摘录',
    createdAt: '2026-10-19T00:00:00.000Z', updatedAt: '2026-10-19T00:00:00.000Z',
  }]
  let store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
  const forbidden = vi.fn(async () => { throw Error('No supplier, cloud, dialog or external fetch is authorized') })
  const getTextItem = vi.fn(async (id: string) => data.textLibraryItems?.find(item => item.id === id))
  const makeLibrary = () => new WorkbenchLibraryService({
    dataDirectory: directory, store, readData: async () => data,
    listCloudConnections: async () => [], listControlledArtifacts: async () => [], getTextItem,
    dialog: { showOpenDialog: forbidden, showSaveDialog: forbidden, showMessageBox: forbidden } as unknown as WorkbenchLibraryDependencies['dialog'],
    cloud: { headObject: forbidden, uploadFile: forbidden }, fetchImpl: forbidden,
  })
  let library = makeLibrary()
  try {
    const document = await store.workbench({ type: 'createStoryboardBook', input: { commandId: 'legacy-text-book', title: 'Legacy reference' } })
    const cell = document.cells.find(item => document.columns.some(column => column.columnId === item.columnId &&
      column.binding.kind === 'prompt' && column.binding.role === 'subject_prompt'))!
    const target = { bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }
    const sibling = document.cells.find(item => item.cellId !== cell.cellId && document.columns.find(column => column.columnId === item.columnId)?.kind === 'text')!
    const siblingTarget = { bookId: sibling.bookId, rowId: sibling.rowId, columnId: sibling.columnId, cellId: sibling.cellId }
    const siblingBefore = await store.workbench({ type: 'getStoryboardCell', input: { target: siblingTarget } })
    await store.workbench({ type: 'applyStoryboardCommand', input: {
      commandId: 'keep-body', bookId: cell.bookId, clientId: 'fixture',
      guard: { cells: [{ cellId: cell.cellId, expectedValueRevision: 0 }] },
      operation: { kind: 'setCellValue', cellId: cell.cellId, value: { kind: 'text', text: '已采用正文保持原样' } },
    } })
    await store.workbench({ type: 'applyStoryboardCommand', input: {
      commandId: 'keep-draft', bookId: cell.bookId, clientId: 'fixture',
      guard: { cells: [{ cellId: cell.cellId, expectedDraftRevision: 0 }] },
      operation: { kind: 'saveCellDraft', cellId: cell.cellId, draft: { ...cell.draft, prompt: '根据资料整理', modelConfigId: 'fixture-text' } },
    } })
    const before = await store.workbench({ type: 'getStoryboardCell', input: { target } })
    const page = await library.list({ scope: { kind: 'local' }, category: 'text' })
    const selected = page.items.find(item => item.entry.source.kind === 'text_item')!
    expect(selected.entry.source).toEqual({ kind: 'text_item', textItemId: 'legacy-text' })
    expect(await library.sources.resolveLocal(selected.entry)).toMatchObject({ text: content, mimeType: format, originalName: '旧资料.' + extension })
    const media = new StoryboardMediaService(store, library, () => {})
    const request = {
      commandId: 'attach-legacy-text', target, expectedDraftRevision: before.draftRevision,
      entryId: selected.entry.id, placementId: selected.placement.id, expectedEntryRevision: selected.entry.revision,
    }
    const receipt = await media.attachDraftLibrary(request)
    const readCount = getTextItem.mock.calls.length
    expect(await media.attachDraftLibrary(request)).toEqual(receipt)
    expect(getTextItem).toHaveBeenCalledTimes(readCount)
    const saved = await store.workbench({ type: 'getStoryboardCell', input: { target } })
    expect(saved.value).toEqual(before.value)
    expect(saved.valueRevision).toBe(before.valueRevision)
    expect(saved.draft.prompt).toBe(before.draft.prompt)
    expect(saved.draft.modelConfigId).toBe(before.draft.modelConfigId)
    expect(await store.workbench({ type: 'getStoryboardCell', input: { target: siblingTarget } })).toEqual(siblingBefore)
    expect(saved.draft.references).toHaveLength(1)
    const reference = saved.draft.references![0]!
    expect(reference.source.kind).toBe('document')
    if (reference.source.kind !== 'document') throw Error('Expected a managed document pair')
    const source = reference.source
    expect(source.name).toBe('旧资料.' + extension)
    const original = await library.managed.resolve(source.contentId)
    expect(original.content.contentKind).toBe('text')
    expect(original.content.mimeType).toBe(format)
    expect((await readFile(original.filePath, 'utf8'))).toBe(content)
    expect((await media.documentReferenceText({ target, referenceId: reference.referenceId })).text).toBe(content.trim())
    for (const [suffix, contentId] of [['', source.contentId], [':text', source.textContentId]]) {
      expect(await store.workbench({ type: 'getManagedRoot', input: { ownerKind: 'storyboard', ownerId: cell.cellId, referenceId: 'draft:' + reference.referenceId + suffix } })).toMatchObject({ id: contentId })
    }
    const image = document.cells.find(item => document.columns.find(column => column.columnId === item.columnId)?.kind === 'image')!
    await expect(media.attachDraftLibrary({ ...request, commandId: 'reject-image-text', target: { bookId: image.bookId, rowId: image.rowId, columnId: image.columnId, cellId: image.cellId }, expectedDraftRevision: image.draftRevision })).rejects.toMatchObject({ code: 'storyboard_reference_unsupported' })
    expect((await store.workbench({ type: 'getStoryboardCell', input: { target: { bookId: image.bookId, rowId: image.rowId, columnId: image.columnId, cellId: image.cellId } } })).draft).toEqual(image.draft)

    // The captured original is immutable even when the mutable legacy source disappears.
    data.textLibraryItems = []
    await library.dispose()
    await store.close()
    store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
    library = makeLibrary()
    const reopened = new StoryboardMediaService(store, library, () => {})
    expect(await store.workbench({ type: 'getStoryboardCell', input: { target } })).toEqual(saved)
    expect(await store.workbench({ type: 'getStoryboardCell', input: { target: siblingTarget } })).toEqual(siblingBefore)
    expect((await reopened.documentReferenceText({ target, referenceId: reference.referenceId })).text).toBe(content.trim())
    // Compile the captured original with the same Main document service used by
    // TextGenerationRuntime. Only provider admission remains a recording boundary.
    const documentInputs = new ManagedTextDocumentInputStore(directory)
    const importInput = vi.fn(async (input: { kind: 'document'; bytes: Uint8Array; name: string; mimeType: string }) => {
      expect(input.kind).toBe('document')
      expect(input.name).toBe(source.name)
      expect(input.mimeType).toBe(format)
      expect(Buffer.from(input.bytes)).toEqual(Buffer.from(content))
      return documentInputs.put(input.bytes, input.name)
    })
    const prepareStandalone = vi.fn(async (input: { modelConfigId: string; prompt: string; documentText: string; attachments: readonly WorkflowTextGenerationAttachment[] }) => ({ inputSnapshot: { ...input }, configurationSnapshot: { modelConfigId: input.modelConfigId } }))
    const factory = new StoryboardCellInvocationFactory({
      store, library, text: { prepareStandalone, importInput },
      catalog: async () => ({ mediaModelConfigs: [{ id: 'fixture-text', mediaKind: 'text', providerConnectionId: 'fixture-provider', upstreamModel: 'fixture' }], providerConnections: [{ id: 'fixture-provider', providerProfileId: 'fixture' }] }),
    } as unknown as StoryboardInvocationDependencies)
    const prepared = await factory.prepare(target)
    expect(importInput).toHaveBeenCalledTimes(1)
    const input = prepareStandalone.mock.calls[0]![0]
    expect(input).toMatchObject({ modelConfigId: before.draft.modelConfigId, prompt: before.draft.prompt, documentText: '' })
    expect(input.attachments).toHaveLength(1)
    const attachment = input.attachments[0]!
    expect(attachment.kind).toBe('document')
    if (attachment.kind !== 'document') throw Error('Expected a compiled original document attachment')
    expect(attachment).toMatchObject({ name: source.name, mimeType: format, format: extension, sizeBytes: Buffer.byteLength(content), characterCount: content.trim().length, processing: 'text-extraction', contentHash: createHash('sha256').update(content).digest('hex') })
    expect(await readFile(join(documentInputs.directory, attachment.inputId + '.original'))).toEqual(Buffer.from(content))
    const compiled = await documentInputs.read(attachment)
    expect(compiled).toMatchObject({ kind: 'document', name: source.name, mimeType: format, text: content.trim(), pages: [] })
    // A serialized recipe descriptor still resolves after a fresh service instance,
    // independently of the mutable library item and the extracted preview pair.
    const frozenAttachment = JSON.parse(JSON.stringify(prepared.inputSnapshot.attachments))[0] as typeof attachment
    expect(await new ManagedTextDocumentInputStore(directory).read(frozenAttachment)).toEqual(compiled)
    expect(await store.workbench({ type: 'getStoryboardCell', input: { target } })).toEqual(saved)
    expect(await store.workbench({ type: 'getStoryboardCell', input: { target: siblingTarget } })).toEqual(siblingBefore)
    expect(prepared.contentIds).toEqual([...new Set([source.contentId, source.textContentId])])
    expect(forbidden).not.toHaveBeenCalled()
    const output = resolve('../../output/storyboard-details-2026-10-19')
    await mkdir(output, { recursive: true })
    await writeFile(join(output, 'legacy-library-text-' + extension + '-evidence.json'), JSON.stringify({ directory, format, nativeLegacySource: true, managedOriginal: source.contentId, extractedText: source.textContentId, documentInput: attachment, bodyUnchanged: true, independentDraftPreserved: true, replayIdempotent: true, reopenedWithoutLegacySource: true, fullTextFrozen: true, fullTextCompiled: true, documentDescriptorReopened: true, wrongColumnRejected: true, providerCalls: 0 }, null, 2))
  } finally {
    await library.dispose()
    await store.close()
  }
}, 30_000)
