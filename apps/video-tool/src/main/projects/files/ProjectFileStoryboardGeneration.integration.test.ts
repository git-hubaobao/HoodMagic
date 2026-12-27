import { DatabaseSync } from 'node:sqlite'
import { copyFile, mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { afterEach, expect, it, vi } from 'vitest'
import { createDefaultVideoToolData } from '@hoodmagic/storage'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import { generationStoragePaths } from '../../features/generation/sqlite/GenerationStoragePaths'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { ManagedContentStore } from '../../workbench/library/ManagedContentStore'
import { createWorkbenchProjectRuntime } from '../../workbench/projects/WorkbenchProjectRuntime'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { ChatTextService } from '../../workbench/chatText/ChatTextService'
import { AnimationService } from '../../animation/AnimationService'
import { CreativeProjectService } from '../../creative/CreativeProjectService'
import { CreativeProjectArchive } from '../../creative/CreativeProjectArchive'
import { WorkbenchLibraryService } from '../../workbench/library/WorkbenchLibraryService'
import type { GenerationExecutor, SubmitContext, SubmitResult } from '@hoodmagic/generation-core'
import type { ProviderConfigurationV5RuntimeCatalogPublicDto } from '../../media/mediaConfigurationV5Contracts'
import { builtInModelPresets } from '../../media/registry/builtInProviderPresets'
import { resolveGenerationCatalogCapability } from '../../features/generation/GenerationCatalogCapabilityResolver'
import { ManagedImageInputStore } from '../../features/generation/image/ManagedImageInputStore'
import { CanvasGenerationApplicationService } from '../../features/generation/canvas/CanvasGenerationApplicationService'
import { CanvasGenerationBindingResolver } from '../../features/generation/canvas/CanvasGenerationBindingResolver'
import { CanvasGenerationPreflightService } from '../../features/generation/canvas/CanvasGenerationPreflightService'
import { StoryboardRuntime } from '../../workbench/storyboard/StoryboardRuntime'
import { privateStoryboardInventory } from './ProjectFileStoryboardInventory'

import { SqliteStoryboardGeneration } from '../../workbench/storyboard/SqliteStoryboardGeneration'
vi.mock('./ProjectFilePreflight', async importOriginal => ({ ...await importOriginal<object>(), ...await import('./ProjectFileStoryboardInventory') }))
const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const action of cleanup.splice(0).reverse()) await action() })
async function setup() {
  const parent = resolve('../../tmp/storyboard-file'); await mkdir(parent, { recursive: true }); const root = await mkdtemp(join(parent, 'case-')), profile = join(root, 'profile'); await mkdir(profile)
  const paths = generationStoragePaths(profile); await mkdir(paths.storageRoot)
  const store = new SqliteGenerationRepository(paths.databasePath); cleanup.push(() => store.close())
  let data = createDefaultVideoToolData()
  const dataStore = { read: async () => data, transact: async (update: (value: typeof data) => typeof data) => { data = update(data); return data } }
  const managed = new ManagedContentStore(profile, store), projects = new CreativeProjectService(store, dataStore), workflows = new WorkflowRepository({ dataDirectory: profile })
  const chatText = new ChatTextService({ store, chatExists: async id => data.workspaceItems.some(item => item.id === id && item.kind === 'chat') })
  const neverExecute = vi.fn(async () => { throw new Error('Import must not execute code, render or call a supplier.') })
  const animation = new AnimationService({ persistence: { execute: input => store.workbench({ type: 'animationCall', input }) }, directory: join(profile, 'animation'), assets: { read: neverExecute, import: neverExecute, publish: neverExecute, exportFile: neverExecute }, createFrames: neverExecute }); cleanup.push(() => animation.dispose())
  const runtime = createWorkbenchProjectRuntime({ dataDirectory: profile, store, managed, readData: dataStore.read, transactData: dataStore.transact, getWorkflow: id => workflows.getWorkflow(id), getProjection: id => store.readAtomicProjection(id), applyCommand: neverExecute, dialog: { showOpenDialog: neverExecute, showSaveDialog: neverExecute }, documents: {} as never, annotations: {} as never }); cleanup.push(() => runtime.dispose())
  const exported = join(root, 'fixture.hoodcreative')
  const library = new WorkbenchLibraryService({ dataDirectory: profile, store, readData: dataStore.read, transactData: dataStore.transact, listCloudConnections: async () => [], listControlledArtifacts: async () => [...await store.listControlledArtifacts()], getTextItem: async () => undefined, cloud: { uploadFile: neverExecute, headObject: neverExecute }, dialog: { showOpenDialog: neverExecute, showSaveDialog: neverExecute, showMessageBox: neverExecute }, fetchImpl: neverExecute }); cleanup.push(() => library.dispose())
  const core = { getGenerationStorageRuntime: () => ({ readModel: store }), getVideoToolDataDir: () => profile, readVideoToolData: dataStore.read, getVideoToolDataStore: () => dataStore, getWorkbenchLibraryService: () => library, getWorkbenchProjectRuntime: () => runtime, getChatAudioService: () => ({ messages: async () => ({ items: [], total: 0 }) }), getVideoAnnotationService: () => ({}), getDirectorRuntime: () => ({ scenes: { get: neverExecute, versions: neverExecute } }) }
  const archive = new CreativeProjectArchive({ projects, core: core as never, workflows: { getWorkflowRepository: () => workflows } as never, animation, chatText, dialog: { showSaveDialog: async () => ({ canceled: false, filePath: exported }), showOpenDialog: async () => ({ canceled: false, filePaths: [exported] }) } })
  return { root, profile, store, dataStore, projects, managed, chatText, animation, neverExecute, archive, exported, workflows, library }
}

  async function projectFixture() {
    const f = await setup()
    const parent = await f.projects.createProject({ operationId: 'new', title: 'Same name', creationMode: 'canvas' }) as { projectId: string; sessionId: string }
    const task = await f.projects.createTask({ ...parent, operationId: 'board', title: 'Main', kind: 'canvas' }) as { workspaceItemId: string; taskId: string }
    const workflow = await f.workflows.getPrimaryWorkflow(task.workspaceItemId, createCanvasPrimaryWorkflow)
    return { ...f, ...parent, ...task, workflow, save: (operationId: string) => f.archive.saveFile({ operationId, projectId: parent.projectId, destination: f.exported }) }
  }

async function ready() {
  const f = await projectFixture()
  const png = await sharp({ create: { width: 512, height: 512, channels: 3, background: 'red' } }).png().toBuffer()
  const image = await new ManagedImageInputStore(f.profile).put(png)
  const catalog: ProviderConfigurationV5RuntimeCatalogPublicDto = {
    version: 5, providerProfiles: [{ id: 'p1', providerDefinitionId: 'openai-compatible', enabled: true, name: 'Mock provider' }],
    providerConnections: [{ id: 'c1', providerProfileId: 'p1', slotId: 'generation', enabled: true, endpoint: { status: 'configured' },
      credential: { fields: [], complete: true, usable: true }, configurationStatus: { state: 'complete' } }],
    mediaModelConfigs: [{ id: 'model-1', providerConnectionId: 'c1', mediaKind: 'image', upstreamModel: 'gpt-image-2', adapterId: 'openai.images',
      capabilitySchemaId: 'capability.openai.images.v1', capabilityValues: builtInModelPresets().find(p => p.upstreamModel === 'gpt-image-2')!.capabilityValues,
      label: 'Image', contractVersion: 1, enabled: true, buildStatus: { state: 'supported' }, configurationStatus: { state: 'complete' },
      connectionTestSupport: { mode: 'unsupported', reasonCode: 'not_required' }, runtimeReadiness: { state: 'ready' },
      surfaceAvailability: { canvas: { state: 'ready' }, chat: { state: 'ready' } } }], defaults: {}, retiredModelBindings: [],
  }
  const submit = vi.fn(async (_input: unknown, { run }: SubmitContext): Promise<SubmitResult> => ({ disposition: 'completed', artifacts: [{
    id: 'original', runId: run.id, workflowId: run.workflowId, nodeId: run.nodeId, mediaKind: 'image', role: 'image', outputIndex: 0, isPrimary: true,
    origin: 'provider_generation', availability: 'available', locator: { kind: 'controlled_local', url: `hoodmagic-image://generation-content/${image.contentHash}` },
    contentIdentity: `sha256:${image.contentHash}`, metadata: { ...image }, createdAt: run.acceptedAt,
  }] }))
  const cancel = vi.fn<GenerationExecutor['cancel']>(async () => ({ disposition: 'cancelled' }))
  const executor: GenerationExecutor<unknown> = { mediaKind: 'image', capabilities: { mediaKind: 'image', asynchronous: true,
    supportsCancellation: true, supportsReconciliation: true, supportsMultipleOutputs: false, supportsIdempotencyKey: false, maxOutputs: 1, acceptedInputMedia: [] },
    prepare: async () => ({}), discardPrepared: async () => {}, submit, cancel,
    reconcile: async () => ({ status: 'unknown' }), materialize: async () => [] }
  const getWorkflow = (id: string) => f.workflows.getWorkflow(id)
  const host = new GenerationRuntimeHost({ dataDirectory: f.profile, getWorkflow, getRuntimeCatalog: async () => catalog,
    store: f.store, resolveCanvasOwner: async (workflow, nodeId) => ({
      kind: 'canvas', workspaceItemId: f.workspaceItemId, workflowId: workflow.id, nodeId,
    }) })
  cleanup.push(async () => { await host.dispose() })
  host.registerExecutor(executor)
  const preflight = new CanvasGenerationPreflightService({ getWorkflow, bindings: new CanvasGenerationBindingResolver({ queries: host.queries }),
    resolveCatalogCapability: async node => resolveGenerationCatalogCapability(node, catalog) })
  const application = new CanvasGenerationApplicationService({ preflight, generationHost: host })
  const runtime = new StoryboardRuntime({ store: f.store, library: f.library, host, readImage: async () => png, catalog: async () => catalog,
    image: {} as never, text: {} as never, audioArtifacts: {} as never, resolveAudioBinding: f.neverExecute,
    validateAudioReferences: f.neverExecute, resolveVideoBinding: f.neverExecute })
  cleanup.push(() => runtime.dispose())
  runtime.registerCanvasIntents({ workflows: f.workflows, application,
    resolveBoard: async () => ({ workflowId: f.workflow.id, workspaceItemId: f.workspaceItemId }) })
  await runtime.initialize()
  const book = await f.store.workbench({ type: 'createStoryboardBook', input: { commandId: 'create', title: 'Standalone' } })
  const imageColumn = book.columns.find(c => c.kind === 'image')!
  const { bookId, rowId, cellId, columnId } = book.cells.find(c => c.columnId === imageColumn.columnId)!
  const target = { bookId, rowId, cellId, columnId }, commandId = 'generate-cell'
  await f.store.workbench({ type: 'applyStoryboardCommand', input: { bookId, clientId: 'test', commandId: 'draft',
    guard: { cells: [{ cellId, expectedDraftRevision: 0 }] }, operation: { kind: 'saveCellDraft', cellId,
      draft: { modelConfigId: 'model-1', prompt: 'Lighthouse', parameters: {}, contextSelections: [], mediaSelections: [] } } } })
  await f.workflows.applyCanvasCommand({ workflowId: f.workflow.id, expectedGraphRevision: f.workflow.revision, commandId: 'place-book',
    operations: [{ type: 'add_nodes', nodes: [{ id: 'source', position: { x: 10, y: 20 }, type: 'storyboard_source',
      data: { bookId, rowScope: { kind: 'selected', rowIds: [rowId] } } }] }] })
  const { contextToken } = await runtime.generations.preview(target)
  const start = () => runtime.generations.start({ target, commandId, expectedContextToken: contextToken, expectedDraftRevision: 1, expectedValueRevision: 0 })
  return { ...f, target, commandId, start, runtime, host, submit, png }
}

async function generate() {
  const f = await ready(), { target, commandId, runtime, host } = f
  const result = await f.start()
  expect(result.runId, JSON.stringify(result)).toBeTruthy()
  await vi.waitFor(async () => expect(await runtime.generations.get({ commandId, target })).toMatchObject({ state: 'succeeded', versionIds: [expect.any(String)] }), { timeout: 5000 })
  const run = await host.queries.requireRun(result.runId!)
  return { ...f, run }
}

it('saves a native Canvas cell result with its read-only row link, reopens and copies without execution', async () => {
  const f = await generate(), g = await setup(), copy = await setup()
  const { bookId, rowId, cellId } = f.target
  const task = await f.projects.createTask({ projectId: f.projectId, sessionId: f.sessionId, operationId: 'other', title: 'Other', kind: 'canvas' }) as { workspaceItemId: string }
  const other = await f.workflows.getPrimaryWorkflow(task.workspaceItemId, createCanvasPrimaryWorkflow)
  await f.workflows.applyCanvasCommand({ workflowId: other.id, expectedGraphRevision: other.revision, commandId: 'share-book',
    operations: [{ type: 'add_nodes', nodes: [{ id: 'shared', position: { x: 0, y: 0 }, type: 'storyboard_source',
      data: { bookId, rowScope: { kind: 'selected', rowIds: [rowId] } } }] }] })
  await f.save('with-generation')
  expect((await privateStoryboardInventory(f.profile))[0]!.links).toHaveLength(1)
  await copyFile(f.exported, g.exported)
  await g.archive.openFile({ operationId: 'open', source: g.exported })
  const capture = async (project: typeof g, id: string) => (await project.store.workbench({ type: 'captureStoryboardPortable', input: { bookIds: [id], includeHistory: true } })).books[0]!
  const book = await capture(g, bookId)
  expect(book.document.columns).toHaveLength(17)
  expect(book.document.columns.some(c => c.binding.kind === 'prompt' && c.binding.role === 'storyboard_video')).toBe(true)
  const original = book.versions.find(v => v.mediaSource)!
  expect(original).toMatchObject({ cellId, sourceRunId: f.run.id, sourceArtifactId: 'original', frozenInputId: f.commandId, foreignHistory: true })
  expect(book.document.cells.find(c => c.cellId === cellId)?.value).toMatchObject({ kind: 'media', slots: [{ selectedVersionId: original.versionId }] })
  expect(book.snapshots[0]!.acceptedRevisions[cellId]).toBe(0)
  expect(await readFile((await g.managed.resolve(original.mediaSource!.contentId)).filePath)).toEqual(f.png)
  expect(book.snapshots).toMatchObject([{ snapshotId: f.commandId, rowId, snapshot: { cellId, sourceRunId: f.run.id,
    canvasOwner: { workflowId: f.workflow.id, nodeId: f.run.nodeId }, foreignHistory: true } }])
  expect(JSON.stringify(book.snapshots)).not.toMatch(/canvasBinding|canvasRunFingerprint|modelConfigId|workspaceItemId/)
  expect(await g.store.workbench({ type: 'getStoryboardGenerationRecord', input: { commandId: f.commandId, target: f.target } })).toBeUndefined()
  await g.archive.saveFile({ operationId: 'again', projectId: f.projectId, destination: g.exported })
  await g.archive.saveCopy({ operationId: 'copy', projectId: f.projectId, destination: copy.exported })
  await copy.archive.openFile({ operationId: 'open-copy', source: copy.exported })
  const newId = (await copy.store.workbench({ type: 'listStoryboardBooks', input: {} })).items[0]!.bookId
  expect(newId).not.toBe(bookId)
  const mapped = await capture(copy, newId), candidate = mapped.versions.find(v => v.mediaSource)!
  expect(candidate.sourceRunId).not.toBe(f.run.id)
  expect(mapped.snapshots).toMatchObject([{ snapshotId: candidate.frozenInputId, snapshot: { cellId: candidate.cellId, sourceRunId: candidate.sourceRunId } }])
  const owner = mapped.snapshots[0]!.snapshot.canvasOwner as { workflowId: string; nodeId: string }
  expect(owner.workflowId).not.toBe(f.workflow.id)
  expect((await copy.workflows.getWorkflow(owner.workflowId)).nodes).toContainEqual(expect.objectContaining({ id: owner.nodeId, type: 'image_generation' }))
  expect(f.submit).toHaveBeenCalledTimes(1)
  for (const project of [f,g,copy]) expect(project.neverExecute).not.toHaveBeenCalled()
}, 30000)


it('recovers an old unreceipted native result only with exact preflight proof and never auto-adopts or resubmits it', async () => {
  const f = await ready()
  const missing = vi.spyOn(SqliteStoryboardGeneration.prototype, 'attachCanvasRun').mockImplementation(() => {})
  try { await expect(f.start()).rejects.toThrow('Canvas acceptance was not confirmed') } finally { missing.mockRestore() }
  await vi.waitFor(async () => expect((await f.host.queries.getCommandRun(f.workflow.id, f.commandId))?.status).toBe('succeeded'))
  const db = new DatabaseSync(generationStoragePaths(f.profile).databasePath)
  try {
    const old = db.prepare('SELECT frozen_input_json FROM storyboard_generation_requests').get()!
    db.exec(`UPDATE storyboard_generation_requests SET frozen_input_json=json_set(frozen_input_json,'$.canvasBinding.fingerprint','other')`)
    await f.runtime.generations.initialize()
    expect(db.prepare('SELECT state,run_id FROM storyboard_generation_requests').get()).toMatchObject({ state: 'submission_unknown', run_id: null })
    await expect(privateStoryboardInventory(f.profile)).rejects.toThrow('incomplete project')
    db.prepare('UPDATE storyboard_generation_requests SET frozen_input_json=?').run(old.frozen_input_json!)
    await f.runtime.generations.initialize()
    const versions = await f.store.workbench({ type: 'listStoryboardCellVersions', input: f.target })
    expect(versions).toMatchObject([{ sourceArtifactId: 'original', frozenInputId: f.commandId }])
    expect((await f.store.workbench({ type: 'getStoryboardBook', input: { bookId: f.target.bookId } })).cells.find(c => c.cellId === f.target.cellId)?.valueRevision).toBe(0)
    await f.save('recovered')
    expect(f.submit).toHaveBeenCalledTimes(1)
  } finally { db.close() }
}, 30000)

it('rejects an unrelated node, orphan run, wrong row, or mismatched original without replacing the checkpoint', async () => {
  const f = await generate()
  const { bookId, rowId } = f.target
  const current = await f.store.workbench({ type: 'getStoryboardBook', input: { bookId } })
  await f.store.workbench({ type: 'applyStoryboardCommand', input: { commandId: 'insert', clientId: 'test', bookId,
    guard: { structureRevision: current.book.structureRevision }, operation: { kind: 'insertRows', count: 1, afterRowId: rowId } } })
  await f.save('before')
  const previous = await readFile(f.exported)
  const db = new DatabaseSync(generationStoragePaths(f.profile).databasePath)
  try {
    for (const key of ['node_id', 'run_id', 'row_id'] as const) {
      const other = key === 'row_id' ? db.prepare('SELECT id FROM storyboard_rows WHERE id<>?').get(rowId)!.id! : 'wrong'
      const original = db.prepare(`SELECT ${key} FROM storyboard_output_links`).get()![key]!
      db.prepare(`UPDATE storyboard_output_links SET ${key}=?`).run(other)
      await expect(privateStoryboardInventory(f.profile)).rejects.toThrow('incomplete project')
      db.prepare(`UPDATE storyboard_output_links SET ${key}=?`).run(original)
    }
    db.exec("UPDATE artifacts SET content_identity='sha256:wrong' WHERE id='original'")
    await expect(f.save('corrupt')).rejects.toThrow('incomplete project')
    expect((await readFile(f.exported)).equals(previous)).toBe(true)
  } finally { db.close() }
}, 30000)
