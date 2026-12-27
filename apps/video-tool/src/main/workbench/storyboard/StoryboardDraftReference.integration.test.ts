import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rename } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import sharp from 'sharp'
import { expect, it, vi } from 'vitest'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { type WorkbenchLibraryDependencies, WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import { StoryboardMediaService } from './StoryboardMediaService'
import { StoryboardCellInvocationFactory, type StoryboardInvocationDependencies } from './StoryboardCellInvocationFactory'
import { StoryboardShotCompiler } from './StoryboardShotCompiler'
import { allocateStoryboardIdentities, remapPortableStoryboard } from './StoryboardPortable'
import { emptyStoryboardDraft } from '../../../shared/workbench/storyboardDefaults'
import type { PortableStoryboardDocument } from '../../../shared/workbench/portableStoryboard'
import { createMainImageExecutionConfiguration } from '../../features/generation/image/ImageGenerationRequestPreparerSnapshot'
import { resolveGenerationCatalogCapabilityForIdentity } from '../../features/generation/GenerationCatalogCapabilityResolver'
import { schemaForNativeResult } from '../../creative/tools/NativeToolResultSchemas'
import { validateNativeDomainSchema } from '../../creative/tools/CreativeDomainToolContract'

vi.mock('../../features/generation/GenerationCatalogCapabilityResolver', () => ({ resolveGenerationCatalogCapabilityForIdentity: vi.fn() }))

it('imports adopted media and independent draft originals through separate real Main/SQLite paths and reopens both', async () => {
  const root = resolve('..', '..', 'tmp', 'main-tests'); await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'storyboard-independent-reference-'))
  const bodyPath = join(directory, 'body.png'), referencePath = join(directory, 'reference.png')
  await sharp({ create: { width: 48, height: 32, channels: 3, background: '#5577aa' } }).png().toFile(bodyPath)
  await sharp({ create: { width: 40, height: 60, channels: 3, background: '#aa7755' } }).png().toFile(referencePath)
  let store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
  const forbiddenNetwork = vi.fn(async () => { throw Error('No provider or remote file transport authorized in this fixture.') })
  const dialogPaths = [bodyPath, referencePath]
  const showOpenDialog = vi.fn(async (_options: unknown) => ({ canceled: false, filePaths: [dialogPaths.shift()!] }))
  const createLibrary = () => new WorkbenchLibraryService({
    dataDirectory: directory, store, readData: async () => createDefaultVideoToolData(), listCloudConnections: async () => [], listControlledArtifacts: async () => [], getTextItem: async () => undefined,
    dialog: { showOpenDialog, showSaveDialog: async () => { throw Error('Unexpected save dialog') }, showMessageBox: async () => { throw Error('Unexpected confirmation') } } as unknown as WorkbenchLibraryDependencies['dialog'],
    cloud: { headObject: forbiddenNetwork, uploadFile: forbiddenNetwork }, fetchImpl: forbiddenNetwork,
  })
  let library = createLibrary()
  try {
    const doc = await store.workbench({ type: 'createStoryboardBook', input: { commandId: 'book', title: 'Independent references' } })
    const cell = doc.cells.find(c => doc.columns.find(column => column.columnId === c.columnId)?.kind === 'image')!
    const target = { bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }
    const media = new StoryboardMediaService(store, library, () => {})
    await media.import({ commandId: 'body-import', target, expectedValueRevision: 0, role: 'reference_image' })
    const before = await store.workbench({ type: 'getStoryboardCell', input: { target } })
    const request = { commandId: 'draft-import', target, expectedDraftRevision: 0, mediaKind: 'image' as const }
    const receipt = await media.importDraftReference(request)
    expect(await media.importDraftReference(request)).toEqual(receipt)
    const saved = await store.workbench({ type: 'getStoryboardCell', input: { target } })
    expect(saved.value).toEqual(before.value); expect(saved.valueRevision).toBe(before.valueRevision)
    expect(saved.draftRevision).toBe(1); expect(saved.draft.references).toHaveLength(1)
    const adopted = await media.previews(target), references = await media.draftReferencePreviews(target)
    // JSON transport omits explicit undefined optional metadata from the
    // native in-process DTO; validate the actual public transport shape.
    validateNativeDomainSchema(schemaForNativeResult('storyboard_draft_previews')!,JSON.parse(JSON.stringify(references)))
    expect(adopted[0]?.source).toMatchObject({ name: 'body.png', width: 48, height: 32 })
    expect(references[0]?.source).toMatchObject({ name: 'reference.png', width: 40, height: 60, availability: 'available' })
    expect(references[0]?.source.contentId).not.toBe(adopted[0]?.source.contentId)
    expect(showOpenDialog).toHaveBeenCalledTimes(2)
    expect(showOpenDialog.mock.calls[0]?.[0]).toMatchObject({ filters: [{ extensions: ['png', 'jpg', 'jpeg', 'webp'] }] })
    const captured = await store.workbench({ type: 'captureStoryboardPortable', input: { bookIds: [target.bookId], includeHistory: false } })
    expect(captured.contents).toHaveLength(2)
    await library.dispose(); await store.close()
    store = new SqliteGenerationRepository(join(directory, 'generation.sqlite')); library = createLibrary()
    const reopened = await store.workbench({ type: 'getStoryboardCell', input: { target } })
    expect(reopened.value).toEqual(before.value); expect(reopened.draft.references).toEqual(saved.draft.references)
    const reference = references[0]!.source
    const original = await library.managed.resolve(reference.contentId)
    expect(await readFile(original.filePath)).toEqual(await readFile(referencePath))
    expect(forbiddenNetwork).not.toHaveBeenCalled()
    console.log('STORYBOARD_DRAFT_REFERENCE_EVIDENCE ' + JSON.stringify({ directory, bodyContentId: adopted[0]?.source.contentId, draftContentId: reference.contentId, bodyUnchanged: true, reopened: true, portableContents: captured.contents.length, providerCalls: 0 }))
  } finally { await library.dispose(); await store.close() }
})

it('compiles and freezes a restored adopted original using current Main file verification while retaining old missing metadata', async () => {
  const root = resolve('..', '..', 'tmp', 'main-tests'); await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'storyboard-restored-adopted-original-'))
  const originalPath = join(directory, 'same-original.png')
  await sharp({ create: { width: 36, height: 24, channels: 3, background: '#5a7998' } }).png().toFile(originalPath)
  const bytes = await readFile(originalPath), hash = createHash('sha256').update(bytes).digest('hex'), contentId = hash + '.png'
  const store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
  const forbiddenNetwork = vi.fn(async () => { throw Error('No provider or remote file transport authorized in this fixture.') })
  const library = new WorkbenchLibraryService({
    dataDirectory: directory, store, readData: async () => createDefaultVideoToolData(), listCloudConnections: async () => [], listControlledArtifacts: async () => [], getTextItem: async () => undefined,
    dialog: { showOpenDialog: forbiddenNetwork, showSaveDialog: forbiddenNetwork, showMessageBox: forbiddenNetwork } as unknown as WorkbenchLibraryDependencies['dialog'],
    cloud: { headObject: forbiddenNetwork, uploadFile: forbiddenNetwork }, fetchImpl: forbiddenNetwork,
  })
  try {
    const source = await store.workbench({ type: 'createStoryboardBook', input: { commandId: 'source', title: 'Recovered original' } })
    const captured = await store.workbench({ type: 'captureStoryboardPortable', input: { bookIds: [source.book.bookId], includeHistory: false } })
    const book = captured.books[0]!, originalCell = book.document.cells.find(cell => source.columns.find(column => column.columnId === cell.columnId)?.kind === 'image')!
    const payload: PortableStoryboardDocument = { ...captured, books: [{ ...book,
      document: { ...book.document, cells: book.document.cells.map(cell => cell.cellId === originalCell.cellId ? { ...cell, value: { kind: 'media', slots: [{ slotId: 'old-slot', selectedVersionId: 'old-version', role: 'reference_image', order: 0, includedInVideoInput: true }] } } : cell) },
      versions: [{ versionId: 'old-version', cellId: originalCell.cellId, origin: 'import', createdAt: '2026-10-18T00:00:00.000Z', mediaSource: { contentId, mediaKind: 'image', name: 'Previously missing original', availability: 'missing' } }],
    }], contents: [{ kind: 'missing', dependencyId: contentId, label: 'Missing original' }] }
    const mapped = remapPortableStoryboard(payload, allocateStoryboardIdentities(payload))
    const imported = await store.workbench({ type: 'importStoryboardPortable', input: { operationId: 'import-missing', document: mapped } })
    let document = await store.workbench({ type: 'getStoryboardBook', input: { bookId: imported.bookIds[0]! } })
    const cell = document.cells.find(item => item.value.kind === 'media' && item.value.slots.length === 1)!, value = cell.value
    if (value.kind !== 'media') throw Error('Expected imported media cell')
    const slot = value.slots[0]!, target = { bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }
    const versionsBefore = await store.workbench({ type: 'listStoryboardCellVersions', input: target })
    await store.workbench({ type: 'applyStoryboardCommand', input: { commandId: 'visible-draft', clientId: 'test', bookId: cell.bookId, guard: { cells: [{ cellId: cell.cellId, expectedDraftRevision: cell.draftRevision }] }, operation: { kind: 'saveCellDraft', cellId: cell.cellId, draft: { ...emptyStoryboardDraft(), modelConfigId: 'model', mediaSelections: [slot.slotId] } } } })
    document = await store.workbench({ type: 'getStoryboardBook', input: { bookId: cell.bookId } })
    const media = new StoryboardMediaService(store, library, () => {})
    const compiler = new StoryboardShotCompiler({
      getVersion: versionId => store.workbench({ type: 'getStoryboardVersion', input: { versionId } }),
      resolveOriginal: id => media.original(id), validateModel: async () => ({ capabilityVersion: 'restored-original/1', diagnostics: [] }),
    })
    const model = { id: 'model', mediaKind: 'image', providerConnectionId: 'connection', upstreamModel: 'image-expand' }
    const execution = createMainImageExecutionConfiguration({ providerProfileId: 'profile', modelConfigId: model.id, providerConnectionId: model.providerConnectionId, adapterId: 'kling.image-expand', contractVersion: 1, upstreamModel: model.upstreamModel, capabilitySchemaId: 'image', capabilityValues: { referenceImage: true, textToImage: false } })
    vi.mocked(resolveGenerationCatalogCapabilityForIdentity).mockReturnValue({ providerId: 'profile', modelId: model.upstreamModel, outputMediaKind: 'image', acceptedInputMediaKinds: ['image'], executionConfiguration: execution, imagePromptRequirement: 'optional' })
    const persistInput = vi.fn(async (input: { bytes: Uint8Array }) => {
      expect(Buffer.from(input.bytes)).toEqual(bytes)
      return { kind: 'managed_input', inputId: hash, contentIdentity: 'sha256:' + hash, contentHash: hash, mimeType: 'image/png', width: 36, height: 24, sizeBytes: bytes.length }
    })
    const factory = new StoryboardCellInvocationFactory({ store, library, image: { persistInput }, catalog: async () => ({ mediaModelConfigs: [model], providerConnections: [{ id: 'connection', providerProfileId: 'profile' }] }) } as unknown as StoryboardInvocationDependencies)
    const compile = () => compiler.compile(document, cell.rowId, { configuration: { modelConfigId: 'target-video-model' }, prompt: { mode: 'replace', text: 'Use the restored original.' } })
    expect(await media.original(contentId)).toBeUndefined()
    const before = await compile()
    expect(before.preview.state).toBe('preparing')
    expect(before.preview.diagnostics).toContainEqual(expect.objectContaining({ code: 'storyboard_reference_missing' }))
    await expect(factory.prepare(target)).rejects.toMatchObject({ code: 'content_missing' })
    expect(persistInput).not.toHaveBeenCalled()

    const restored = await library.managed.importFile(originalPath)
    expect(restored.content.id).toBe(contentId)
    const after = await compile(), frozen = await factory.prepare(target)
    expect(after.preview.state).toBe('ready')
    expect(after.references).toHaveLength(1)
    expect(after.references[0]).toMatchObject({ slotId: slot.slotId, versionId: slot.selectedVersionId, source: { contentId, availability: 'missing' }, original: { contentId, sha256: hash, mediaKind: 'image', width: 36, height: 24 } })
    expect(frozen.inputSnapshot).toMatchObject({ mode: { type: 'image_to_image', input: { kind: 'managed_input', contentHash: hash } } })
    expect(frozen.contentIds).toEqual([contentId])
    expect(await store.workbench({ type: 'listStoryboardCellVersions', input: target })).toEqual(versionsBefore)
    expect((await store.workbench({ type: 'getStoryboardCell', input: { target } })).value).toEqual(value)

    // A registered record cannot make a physically absent original executable.
    const managed = await library.managed.resolve(contentId), heldPath = join(directory, 'isolated-original-held.png')
    await rename(managed.filePath, heldPath)
    try {
      expect((await compile()).preview.state).toBe('preparing')
      await expect(factory.prepare(target)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally { await rename(heldPath, managed.filePath) }
    expect(forbiddenNetwork).not.toHaveBeenCalled()
    console.log('STORYBOARD_RESTORED_ADOPTED_ORIGINAL_EVIDENCE ' + JSON.stringify({ directory, contentId, slotId: slot.slotId, versionId: slot.selectedVersionId, missingBeforeRestore: true, compiledAfterRestore: true, frozenAfterRestore: true, missingPhysicalFileRejected: true, historicalMetadataUnchanged: true, providerCalls: 0 }))
  } finally { await library.dispose(); await store.close() }
})
