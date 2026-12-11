import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { GenerationArtifact, GenerationExecutor, GenerationRun } from '@hoodmagic/generation-core'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import sharp from 'sharp'
import { expect, it, vi } from 'vitest'
import type { StoryboardCellAddress, StoryboardCellVersion } from '../../../shared/workbench/storyboardContracts'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { WorkbenchLibraryService, type WorkbenchLibraryDependencies } from '../library/WorkbenchLibraryService'
import { StoryboardCellGenerationService } from './StoryboardCellGenerationService'
import { StoryboardGenerationOwnerGuard } from './StoryboardGenerationOwnerGuard'
import { StoryboardMediaService } from './StoryboardMediaService'
import { StoryboardResultMaterializer } from './StoryboardResultMaterializer'

const evidenceDirectory = resolve('..', '..', 'output', 'storyboard-cell-isolation-2026-10-19')
const address = (cell: StoryboardCellAddress): StoryboardCellAddress => ({ bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId })
const imports = (versions: readonly StoryboardCellVersion[]) => versions.filter(version => version.origin === 'import' && version.mediaSource)

async function fixture() {
  const root = resolve('..', '..', 'tmp', 'main-tests')
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'storyboard-cell-isolation-'))
  const image = join(directory, 'same-original.png'), otherImage = join(directory, 'different-original.png')
  await sharp({ create: { width: 64, height: 40, channels: 3, background: '#466b8d' } }).png().toFile(image)
  await sharp({ create: { width: 64, height: 40, channels: 3, background: '#a96a4d' } }).png().toFile(otherImage)
  const dialogFiles: string[][] = []
  const forbidden = vi.fn(async () => { throw Error('This fixture permits no supplier, cloud or external dialog calls') })
  const showOpenDialog = vi.fn(async () => ({ canceled: false, filePaths: dialogFiles.shift()! }))
  let store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
  const makeLibrary = () => new WorkbenchLibraryService({
    dataDirectory: directory, store, readData: async () => createDefaultVideoToolData(),
    listCloudConnections: async () => [], listControlledArtifacts: async () => [], getTextItem: async () => undefined,
    dialog: { showOpenDialog, showSaveDialog: forbidden, showMessageBox: forbidden } as unknown as WorkbenchLibraryDependencies['dialog'],
    cloud: { headObject: forbidden, uploadFile: forbidden }, fetchImpl: forbidden,
  })
  let library = makeLibrary()
  const created = await store.workbench({ type: 'createStoryboardBook', input: { commandId: 'book', title: 'Cell history isolation' } })
  await store.workbench({ type: 'applyStoryboardCommand', input: { commandId: 'second-row', clientId: 'test', bookId: created.book.bookId, guard: { structureRevision: created.book.structureRevision }, operation: { kind: 'insertRows', count: 1 } } })
  const document = await store.workbench({ type: 'getStoryboardBook', input: { bookId: created.book.bookId } })
  const column = document.columns.find(item => item.kind === 'image')!
  const targets = document.rows.map(row => address(document.cells.find(cell => cell.rowId === row.rowId && cell.columnId === column.columnId)!))
  return {
    directory, image, otherImage, targets, dialogFiles, forbidden, showOpenDialog,
    get store() { return store }, get library() { return library },
    get media() { return new StoryboardMediaService(store, library, () => {}) },
    async reopen() {
      await library.dispose(); await store.close()
      store = new SqliteGenerationRepository(join(directory, 'generation.sqlite')); library = makeLibrary()
    },
    async close() { await library.dispose(); await store.close() },
  }
}

it('keeps each upload event independent across same-column cells while deduplicating original bytes, copy and restart', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime('2026-10-19T01:00:00.000Z')
  const f = await fixture()
  try {
    const [first, second] = f.targets as [StoryboardCellAddress, StoryboardCellAddress]
    const list = (target: StoryboardCellAddress) => f.store.workbench({ type: 'listStoryboardCellVersions', input: target })
    async function upload(target: StoryboardCellAddress, commandId: string, file: string, time: string) {
      vi.setSystemTime(time); f.dialogFiles.push([file])
      const cell = await f.store.workbench({ type: 'getStoryboardCell', input: { target } })
      const previous = new Set((await list(target)).map(version => version.versionId))
      const request = { commandId, target, expectedValueRevision: cell.valueRevision, role: 'reference_image' as const }
      const receipt = await f.media.import(request)
      expect(await f.media.import(request)).toEqual(receipt)
      return imports(await list(target)).find(version => !previous.has(version.versionId))!
    }
    const firstUpload = await upload(first, 'first-upload', f.image, '2026-10-19T01:01:00.000Z')
    expect(firstUpload).toMatchObject({ cellId: first.cellId, createdAt: '2026-10-19T01:01:00.000Z' })
    const secondUpload = await upload(second, 'second-upload', f.image, '2026-10-19T02:02:00.000Z')
    expect(secondUpload).toMatchObject({ cellId: second.cellId, createdAt: '2026-10-19T02:02:00.000Z' })
    expect(secondUpload.versionId).not.toBe(firstUpload.versionId)
    expect(secondUpload.mediaSource!.contentId).toBe(firstUpload.mediaSource!.contentId)
    const differentUpload = await upload(second, 'different-upload', f.otherImage, '2026-10-19T03:03:00.000Z')
    expect(differentUpload.mediaSource!.contentId).not.toBe(firstUpload.mediaSource!.contentId)
    const repeatUpload = await upload(first, 'repeat-upload', f.image, '2026-10-19T04:04:00.000Z')
    expect(repeatUpload.versionId).not.toBe(firstUpload.versionId)
    expect(repeatUpload.mediaSource!.contentId).toBe(firstUpload.mediaSource!.contentId)
    expect(f.showOpenDialog).toHaveBeenCalledTimes(4)
    const firstHistory = await list(first), secondHistory = await list(second)
    expect(firstHistory.every(version => version.cellId === first.cellId)).toBe(true)
    expect(secondHistory.every(version => version.cellId === second.cellId)).toBe(true)
    expect(firstHistory.some(version => secondHistory.some(other => other.versionId === version.versionId))).toBe(false)
    expect(imports(firstHistory)).toHaveLength(2); expect(imports(secondHistory)).toHaveLength(2)
    const managed = await f.store.workbench({ type: 'getManagedContent', input: { id: firstUpload.mediaSource!.contentId } })
    expect(managed?.createdAt).toBe(firstUpload.createdAt)
    const beforeSecond = await f.store.workbench({ type: 'getStoryboardCell', input: { target: second } })
    await expect(f.store.workbench({ type: 'applyStoryboardCommand', input: { commandId: 'reject-cross-cell-adoption', clientId: 'test', bookId: second.bookId, guard: { cells: [{ cellId: second.cellId, expectedValueRevision: beforeSecond.valueRevision }] }, operation: { kind: 'adoptCellVersion', cellId: second.cellId, versionId: firstUpload.versionId } } })).rejects.toMatchObject({ code: 'storyboard_owner_invalid' })
    expect(await f.store.workbench({ type: 'getStoryboardCell', input: { target: second } })).toEqual(beforeSecond)
    const book = await f.store.workbench({ type: 'getStoryboardBook', input: { bookId: first.bookId } })
    await f.store.workbench({ type: 'applyStoryboardCommand', input: { commandId: 'copy-first-row', clientId: 'test', bookId: first.bookId, guard: { structureRevision: book.book.structureRevision }, operation: { kind: 'copyRows', rowIds: [first.rowId] } } })
    const copiedBook = await f.store.workbench({ type: 'getStoryboardBook', input: { bookId: first.bookId } })
    const copied = address(copiedBook.cells.find(cell => cell.columnId === first.columnId && !f.targets.some(target => target.rowId === cell.rowId))!)
    const copiedHistory = await list(copied)
    expect(copiedHistory.every(version => version.cellId === copied.cellId && !firstHistory.some(original => original.versionId === version.versionId))).toBe(true)
    expect(imports(copiedHistory).map(version => version.createdAt)).toEqual(imports(firstHistory).map(version => version.createdAt))
    const original = await f.store.workbench({ type: 'getStoryboardCell', input: { target: first } })
    const copiedCell = await f.store.workbench({ type: 'getStoryboardCell', input: { target: copied } })
    if (original.value.kind !== 'media' || copiedCell.value.kind !== 'media') throw Error('Expected copied media slots')
    const originalSlotIds = new Set(original.value.slots.map(slot => slot.slotId))
    expect(copiedCell.value.slots.every(slot => !originalSlotIds.has(slot.slotId))).toBe(true)
    const duplicate = await f.store.workbench({ type: 'duplicateStoryboardBook', input: { commandId: 'duplicate', bookId: first.bookId, title: 'Independent history copy' } })
    const duplicateTarget = address(duplicate.cells.find(cell => cell.columnId === duplicate.columns.find(item => item.kind === 'image')!.columnId)!)
    const duplicateHistory = await list(duplicateTarget)
    expect(duplicateHistory.every(version => version.cellId === duplicateTarget.cellId && !firstHistory.some(original => original.versionId === version.versionId))).toBe(true)
    expect(imports(duplicateHistory).map(version => version.createdAt)).toEqual(imports(firstHistory).map(version => version.createdAt))
    const histories = [[first, firstHistory], [second, secondHistory], [copied, copiedHistory], [duplicateTarget, duplicateHistory]] as const
    await f.reopen()
    for (const [target, history] of histories) expect(await list(target)).toEqual(history)
    for (const version of [firstUpload, secondUpload, differentUpload, repeatUpload]) {
      expect(await f.store.workbench({ type: 'getStoryboardVersion', input: { versionId: version.versionId } })).toEqual(version)
      expect((await readFile((await f.library.managed.resolve(version.mediaSource!.contentId)).filePath)).byteLength).toBeGreaterThan(0)
    }
    expect(f.forbidden).not.toHaveBeenCalled()
    await mkdir(evidenceDirectory, { recursive: true })
    await writeFile(join(evidenceDirectory, 'main-upload-isolation.json'), JSON.stringify({ fixture: f.directory, sameColumn: first.columnId === second.columnId, independentCells: [first.cellId, second.cellId], uploadTimes: [firstUpload, secondUpload, differentUpload, repeatUpload].map(version => ({ versionId: version.versionId, cellId: version.cellId, createdAt: version.createdAt, contentId: version.mediaSource!.contentId })), sharedOriginalBytes: true, foreignAdoptionRejected: true, rowCopyRemapped: true, bookCopyRemapped: true, immutableVersionsPreservedAfterReopen: true, providerCalls: 0 }, null, 2))
  } finally { await f.close(); vi.useRealTimers() }
}, 30_000)

it('stores same-byte image generation candidates by exact cell/run/artifact and keeps adoption isolated after restart', async () => {
  const f = await fixture()
  let host: GenerationRuntimeHost | undefined, service: StoryboardCellGenerationService | undefined
  const submitted: GenerationRun[] = []
  try {
    const bytes = await readFile(f.image), identity = 'sha256:' + createHash('sha256').update(bytes).digest('hex')
    const artifact = (run: GenerationRun): GenerationArtifact => ({ id: 'artifact-' + run.id, runId: run.id, workflowId: run.workflowId, nodeId: run.nodeId, mediaKind: 'image', role: 'output', outputIndex: 0, isPrimary: true, availability: 'available', origin: 'provider_generation', locator: { kind: 'controlled_local', url: 'hoodmagic-image://artifact/' + run.id }, contentIdentity: identity, metadata: {}, createdAt: new Date().toISOString() })
    const executor: GenerationExecutor<null> = {
      mediaKind: 'image', capabilities: { mediaKind: 'image', asynchronous: false, supportsCancellation: true, supportsReconciliation: false, supportsMultipleOutputs: false, supportsIdempotencyKey: false, maxOutputs: 1, acceptedInputMedia: [] },
      prepare: async () => null, submit: async (_prepared, context) => { submitted.push(context.run); return { disposition: 'completed', artifacts: [artifact(context.run)] } },
      reconcile: async () => ({ status: 'unknown' }), cancel: async () => ({ disposition: 'cancelled' }), materialize: async run => [artifact(run)],
    }
    const open = () => {
      host = new GenerationRuntimeHost({ dataDirectory: f.directory, store: f.store, getWorkflow: async () => { throw Error('Storyboard must not read a Canvas workflow') }, reconcileDelayMs: 0 })
      host.registerStoryboardOwnerGuard(new StoryboardGenerationOwnerGuard(f.store)); host.registerExecutor(executor)
      const materializer = new StoryboardResultMaterializer({ library: f.library, host, audio: {} as never, readImage: async () => bytes })
      service = new StoryboardCellGenerationService({ store: f.store, host, changed: () => {}, adopted: () => {}, materialize: (run, output) => materializer.materialize(run, output), prepare: async target => {
        const cell = await f.store.workbench({ type: 'getStoryboardCell', input: { target } })
        return { mediaKind: 'image', inputSnapshot: { prompt: 'isolated image for ' + target.cellId }, configurationSnapshot: { modelConfigId: 'fixture-image-model', adapterId: 'fixture.image', upstreamModel: 'fixture', providerConnectionId: 'fixture-connection' }, dependencyGuard: { cells: [{ cellId: target.cellId, expectedValueRevision: cell.valueRevision, expectedDraftRevision: cell.draftRevision }] }, contextToken: 'context-' + target.cellId, contentIds: [], diagnostics: [] }
      } })
    }
    open()
    const [first, second] = f.targets as [StoryboardCellAddress, StoryboardCellAddress]
    const requests = f.targets.map((target, index) => ({ commandId: 'generate-' + index, target, expectedValueRevision: 0, expectedDraftRevision: 0, expectedContextToken: 'context-' + target.cellId }))
    for (const request of requests) await service!.start(request)
    await host!.waitForIdle()
    const views = await Promise.all(requests.map(request => service!.get({ commandId: request.commandId, target: request.target })))
    expect(views.every(view => view?.state === 'succeeded' && view.versionIds.length === 1)).toBe(true)
    const list = (target: StoryboardCellAddress) => f.store.workbench({ type: 'listStoryboardCellVersions', input: target })
    const histories = await Promise.all(f.targets.map(list))
    // Direct placement also records a cell snapshot; choose each artifact version
    // by its accepted command identity, independently of history ordering.
    const [firstVersion, secondVersion] = histories.map((history, index) => history.find(version => version.versionId === views[index]!.versionIds[0])!)
    expect(firstVersion!.cellId).toBe(first.cellId); expect(secondVersion!.cellId).toBe(second.cellId)
    expect(firstVersion!.versionId).not.toBe(secondVersion!.versionId)
    expect(firstVersion!.sourceRunId).not.toBe(secondVersion!.sourceRunId)
    expect(firstVersion!.sourceArtifactId).not.toBe(secondVersion!.sourceArtifactId)
    expect(firstVersion!.sourceRunId).toBe(views[0]!.runId); expect(secondVersion!.sourceRunId).toBe(views[1]!.runId)
    expect(firstVersion!.sourceArtifactId).toBe('artifact-' + views[0]!.runId)
    expect(secondVersion!.sourceArtifactId).toBe('artifact-' + views[1]!.runId)
    expect(firstVersion!.mediaSource!.contentId).toBe(secondVersion!.mediaSource!.contentId)
    expect(firstVersion!.mediaSource!.name).toBe(firstVersion!.sourceArtifactId + '.png')
    expect(secondVersion!.mediaSource!.name).toBe(secondVersion!.sourceArtifactId + '.png')
    expect(secondVersion!.mediaSource!.name).not.toBe(firstVersion!.mediaSource!.name)
    const sharedContent = await f.store.workbench({ type: 'getManagedContent', input: { id: firstVersion!.mediaSource!.contentId } })
    expect([firstVersion!.mediaSource!.name, secondVersion!.mediaSource!.name]).toContain(sharedContent!.originalName)
    const firstGenerated = await f.store.workbench({ type: 'getStoryboardCell', input: { target: first } })
    const secondGenerated = await f.store.workbench({ type: 'getStoryboardCell', input: { target: second } })
    if (firstGenerated.value.kind !== 'media' || secondGenerated.value.kind !== 'media') throw Error('Expected both generated results in their original cells')
    expect(firstGenerated.value.slots.map(slot => slot.selectedVersionId)).toEqual([firstVersion!.versionId])
    expect(secondGenerated.value.slots.map(slot => slot.selectedVersionId)).toEqual([secondVersion!.versionId])
    expect(firstGenerated.value.slots[0]!.slotId).not.toBe(secondGenerated.value.slots[0]!.slotId)
    expect(firstGenerated.valueRevision).toBeGreaterThan(requests[0]!.expectedValueRevision)
    expect(secondGenerated.valueRevision).toBeGreaterThan(requests[1]!.expectedValueRevision)
    await expect(f.store.workbench({ type: 'recordStoryboardCandidates', input: { commandId: requests[1]!.commandId, target: second, runId: views[1]!.runId!, versions: [{ ...firstVersion!, cellId: second.cellId }], allowAutoAdopt: false } })).rejects.toMatchObject({ code: 'storyboard_owner_invalid' })
    expect(await f.store.workbench({ type: 'getStoryboardCell', input: { target: second } })).toEqual(secondGenerated)
    await expect(f.store.workbench({ type: 'applyStoryboardCommand', input: { commandId: 'reject-stale-result-adoption', clientId: 'test', bookId: first.bookId, guard: { cells: [{ cellId: first.cellId, expectedValueRevision: 0 }] }, operation: { kind: 'adoptCellVersion', cellId: first.cellId, versionId: firstVersion!.versionId } } })).rejects.toMatchObject({ code: 'storyboard_revision_conflict' })
    expect(await f.store.workbench({ type: 'getStoryboardCell', input: { target: first } })).toEqual(firstGenerated)
    await expect(f.store.workbench({ type: 'applyStoryboardCommand', input: { commandId: 'reject-cross-cell-generated-adoption', clientId: 'test', bookId: second.bookId, guard: { cells: [{ cellId: second.cellId, expectedValueRevision: secondGenerated.valueRevision }] }, operation: { kind: 'adoptCellVersion', cellId: second.cellId, versionId: firstVersion!.versionId } } })).rejects.toMatchObject({ code: 'storyboard_owner_invalid' })
    expect(await f.store.workbench({ type: 'getStoryboardCell', input: { target: second } })).toEqual(secondGenerated)
    await f.store.workbench({ type: 'applyStoryboardCommand', input: { commandId: 'adopt-first-result', clientId: 'test', bookId: first.bookId, guard: { cells: [{ cellId: first.cellId, expectedValueRevision: firstGenerated.valueRevision }] }, operation: { kind: 'adoptCellVersion', cellId: first.cellId, versionId: firstVersion!.versionId, slotId: firstGenerated.value.slots[0]!.slotId } } })
    expect(await f.store.workbench({ type: 'getStoryboardCell', input: { target: second } })).toEqual(secondGenerated)
    const finalFirst = await f.store.workbench({ type: 'getStoryboardCell', input: { target: first } }), finalHistories = await Promise.all(f.targets.map(list))
    expect(finalFirst.value).toEqual(firstGenerated.value)
    expect(finalFirst.valueRevision).toBeGreaterThan(firstGenerated.valueRevision)
    await service!.dispose(); service = undefined; await host!.dispose(); host = undefined; await f.reopen(); open()
    for (let index = 0; index < f.targets.length; index++) {
      expect(await list(f.targets[index]!)).toEqual(finalHistories[index])
      expect(await service!.list(f.targets[index]!)).toHaveLength(1)
      expect(await service!.start(requests[index]!)).toMatchObject({ runId: views[index]!.runId, versionIds: views[index]!.versionIds })
    }
    expect(submitted).toHaveLength(2)
    expect(await f.store.workbench({ type: 'getStoryboardCell', input: { target: first } })).toEqual(finalFirst)
    expect(await f.store.workbench({ type: 'getStoryboardCell', input: { target: second } })).toEqual(secondGenerated)
    expect(await f.store.workbench({ type: 'getStoryboardVersion', input: { versionId: firstVersion!.versionId } })).toEqual(firstVersion)
    expect(await f.store.workbench({ type: 'getStoryboardVersion', input: { versionId: secondVersion!.versionId } })).toEqual(secondVersion)
    expect(await f.store.workbench({ type: 'getManagedContent', input: { id: sharedContent!.id } })).toEqual(sharedContent)
    expect(f.forbidden).not.toHaveBeenCalled()
    await mkdir(evidenceDirectory, { recursive: true })
    await writeFile(join(evidenceDirectory, 'main-generation-isolation.json'), JSON.stringify({ fixture: f.directory, localExecutorRuns: submitted.length, sharedOriginalContentId: firstVersion!.mediaSource!.contentId, sharedOriginalName: sharedContent!.originalName, candidates: [firstVersion, secondVersion].map(version => ({ versionId: version!.versionId, cellId: version!.cellId, sourceRunId: version!.sourceRunId, sourceArtifactId: version!.sourceArtifactId, name: version!.mediaSource!.name })), independentArtifactNames: true, foreignCandidateRejected: true, adoptionAffectedOnlyTarget: true, restartIdempotent: true, immutableVersionsPreserved: true, providerCalls: 0 }, null, 2))
  } finally { await service?.dispose(); await host?.dispose(); await f.close() }
}, 30_000)
