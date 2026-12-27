import { copyFile, mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { afterEach, expect, it, vi } from 'vitest'
import { createDefaultVideoToolData } from '@hoodmagic/storage'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import { generationStoragePaths } from '../../features/generation/sqlite/GenerationStoragePaths'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { ManagedContentStore } from '../../workbench/library/ManagedContentStore'
import { createWorkbenchProjectRuntime } from '../../workbench/projects/WorkbenchProjectRuntime'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { ChatTextService } from '../../workbench/chatText/ChatTextService'
import { AnimationService } from '../../animation/AnimationService'
import { CreativeProjectService } from '../../creative/CreativeProjectService'
import { CreativeProjectArchive } from '../../creative/CreativeProjectArchive'
import { WorkbenchLibraryService } from '../../workbench/library/WorkbenchLibraryService'
import { createDirectorSceneContent } from '../../../shared/workbench/directorDefaults'
import { DirectorExportCoordinator } from '../../workbench/director/DirectorExportCoordinator'
import { StoryboardMediaService } from '../../workbench/storyboard/StoryboardMediaService'
import { sanitizePortableStoryboard } from '../../workbench/storyboard/StoryboardPortable'
import { remapProjectFileDirectors } from './ProjectFileDirectors'
import { copyProjectStoryboards } from './ProjectFileStoryboardCopy'
import { validateProjectStoryboards } from './ProjectFileStoryboards'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const action of cleanup.splice(0).reverse()) await action() })
async function setup() {
  const parent = resolve('../../tmp/storyboard-director'); await mkdir(parent, { recursive: true }); const root = await mkdtemp(join(parent, 'case-')), profile = join(root, 'profile'); await mkdir(profile)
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

async function adopted() {
  const f = await projectFixture()
  const sceneId = 'director-source'
  let seq = 0
  const content = createDirectorSceneContent('Scene', () => `part-${++seq}`)
  await f.store.workbench({ type: 'createDirectorScene', input: { operationId: 'scene', sceneId, content } })
  await f.store.workbench({ type: 'saveDirectorScene', input: { operationId: 'edit', sceneId, expectedRevision: 1, content: { ...content, title: 'Frozen' } } })
  const exporter = new DirectorExportCoordinator({ dataDirectory: f.profile, store: f.store, managed: f.managed,
    changed: () => {}, libraryChanged: () => {}, verifyTextures: async () => {},
    async render(snapshot, directory) {
      const originalPath = join(directory, 'original.png'), thumbnailPath = join(directory, 'thumbnail.png')
      await sharp({ create: { width: snapshot.width, height: snapshot.height, channels: 3, background: 'green' } }).png().toFile(originalPath)
      await sharp(originalPath).resize(50).png().toFile(thumbnailPath)
      return { originalPath, thumbnailPath }
    } })
  cleanup.push(() => exporter.dispose())
  const book = await f.store.workbench({ type: 'createStoryboardBook', input: { commandId: 'book', title: sceneId } })
  const image = book.columns.find(c => c.kind === 'image')!
  const { cellId, rowId, bookId, columnId } = book.cells.find(c => c.columnId === image.columnId)!
  const target = { cellId, rowId, bookId, columnId }
  const media = new StoryboardMediaService(f.store, f.library, () => {})
  for (const imageFrame of [0, 1]) {
    const { id } = await exporter.start({ operationId: `render-${imageFrame}`, sceneId, expectedRevision: 2, kind: 'image',
      shotId: content.activeShotId, spec: { resolution: '720p', aspect: '16:9', fps: 24 }, imageFrame })
    await vi.waitFor(async () => expect((await exporter.get(id)).state).toBe('completed'), { timeout: 5000 })
    const cell = await f.store.workbench({ type: 'getStoryboardCell', input: { target } })
    const slotId = cell.value.kind === 'media' ? cell.value.slots[0]!.slotId : undefined
    await media.attachDirector({ commandId: `attach-${imageFrame}`, target, expectedValueRevision: cell.valueRevision,
      exportId: id, role: 'reference_image', ...(slotId ? { slotId } : {}) })
  }
  await f.store.workbench({ type: 'saveDirectorScene', input: { operationId: 'next', sceneId, expectedRevision: 2, content } })
  return { ...f, target }
}

it('retains historical director versions across project save, reopen and a shared two-board copy', async () => {
  const f = await adopted(), g = await setup(), copy = await setup()
  const { bookId, rowId } = f.target
  const other = await f.projects.createTask({ projectId: f.projectId, sessionId: f.sessionId, operationId: 'second', title: 'Other', kind: 'canvas' }) as { workspaceItemId: string }
  for (const workflow of [f.workflow, await f.workflows.getPrimaryWorkflow(other.workspaceItemId, createCanvasPrimaryWorkflow)]) {
    await f.workflows.applyCanvasCommand({ workflowId: workflow.id, expectedGraphRevision: workflow.revision, commandId: `share-${workflow.id}`,
      operations: [{ type: 'add_nodes', nodes: [{ id: 'shared', position: { x: 0, y: 0 }, type: 'storyboard_source',
        data: { bookId, rowScope: { kind: 'selected', rowIds: [rowId] } } }] }] })
  }
  await f.save('save')
  await copyFile(f.exported, g.exported)
  await g.archive.openFile({ operationId: 'open', source: g.exported })
  const a = await g.archive.templateCapture(f.projectId)
  expect(a.directors!.outputs).toHaveLength(2)
  expect(a.directors!.outputs[0]!.contentId).toBe(a.directors!.outputs[1]!.contentId)
  await g.archive.saveCopy({ operationId: 'copy', projectId: f.projectId, destination: copy.exported })
  const opened = await copy.archive.openFile({ operationId: 'open-copy', source: copy.exported })
  const b = await copy.archive.templateCapture(opened.projectId)
  expect(b.payload.storyboards.books[0]!.document.book.bookId).not.toBe(bookId)
  expect(b.payload.storyboards.books[0]!.document.book.title).toBe('director-source')
  expect(b.directors!.scenes[0]!.scene.id).not.toBe('director-source')
  for (const capture of [a, b]) {
    const sources = capture.payload.storyboards.books[0]!.versions.flatMap(v => v.mediaSource?.director ?? [])
    expect(sources).toHaveLength(2)
    for (const { exportId, snapshot } of capture.directors!.outputs) {
      expect(sources).toContainEqual({ exportId, sceneId: snapshot.sceneId, sceneRevision: 2, shotId: snapshot.shotId, cameraId: snapshot.cameraId })
      if (capture === b) expect(a.directors!.outputs.some(o => o.exportId === exportId)).toBe(false)
    }
    expect(capture.boards.size).toBe(2)
    for (const { bundle } of capture.boards.values()) expect(bundle.storyboards!.books).toEqual(capture.payload.storyboards.books)
  }
  for (const profile of [f, g, copy]) expect(profile.neverExecute).not.toHaveBeenCalled()
}, 30000)

it('validates standalone frozen references against the exact project export and immutable version, never equal bytes', async () => {
  const f = await adopted()
  const { payload, directors, boards } = await f.archive.templateCapture(f.projectId)
  const bundles = new Map([...boards].map(([id, board]) => [id, board.bundle]))
  const book = payload.storyboards.books[0]!
  const [one, two] = book.versions.filter(v => v.mediaSource?.director)
  const source = one!.mediaSource!, other = two!.mediaSource!
  expect(source.contentId).toBe(other.contentId)
  const ref = source.director!
  const original = { contentId: source.contentId, mediaKind: source.mediaKind }
  const recipe = (media = source, versionId = one!.versionId) => sanitizePortableStoryboard({
    ...payload.storyboards, books: [{ ...book, snapshots: [{ snapshotId: 'snapshot', bookId: f.target.bookId,
      rowId: f.target.rowId, acceptedRevisions: {}, compilerVersion: 'storyboard-shot/1', semanticHash: 'a'.repeat(64),
      contentIds: [source.contentId], snapshot: { prompt: ref.exportId, references: [{ versionId, cellId: one!.cellId, original, source: media }] },
    }] }],
  })
  const storyboards = recipe()
  const validate = (document = storyboards) => validateProjectStoryboards({ ...payload, storyboards: document }, bundles, directors)
  expect(validate().size).toBe(1)
  expect(() => validateProjectStoryboards(payload, bundles)).toThrow()
  expect(() => validateProjectStoryboards({ ...payload, originals: [] }, bundles, directors)).toThrow()
  expect(() => validateProjectStoryboards(payload, bundles, { ...directors!, outputs: directors!.outputs.filter(o => o.exportId !== ref.exportId) })).toThrow()
  const { director: _removed, ...stripped } = source
  expect(() => validate(recipe(stripped))).toThrow()
  expect(() => validate(recipe({ ...source, sourceRunId: 'unrelated-run' }))).toThrow()
  expect(() => validate(recipe(other))).toThrow()
  expect(() => validate(recipe(source, two!.versionId))).toThrow()
  expect(() => validate(recipe({ ...source, mediaKind: 'video' }))).toThrow()
  for (const patch of [{ exportId: 'foreign' }, { sceneId: 'foreign' }, { sceneRevision: 3 }, { shotId: 'foreign' }, { cameraId: 'foreign' }]) {
    const versions = book.versions.map(v => v === one ? { ...v, mediaSource: { ...source, director: { ...ref, ...patch } } } : v)
    expect(() => validate({ ...payload.storyboards, books: [{ ...book, versions }] })).toThrow()
  }
  const remap: Record<string, string> = Object.create(null)
  const copied = remapProjectFileDirectors(directors!, remap)
  expect(() => copyProjectStoryboards(storyboards, new Map(), { ...remap })).toThrow()
  expect(() => copyProjectStoryboards(storyboards, new Map(), {}, copied)).toThrow()
  expect(() => copyProjectStoryboards(storyboards, new Map(), { ...remap, [one!.versionId]: remap[ref.exportId]! }, copied)).toThrow()
  expect(() => copyProjectStoryboards(storyboards, new Map(), { ...remap, [ref.sceneId]: 'foreign' }, copied)).toThrow()
  expect(() => copyProjectStoryboards(storyboards, new Map(), { ...remap, [ref.exportId]: remap[other.director!.exportId]! }, copied)).toThrow()
  const { mapped } = copyProjectStoryboards(storyboards, new Map(), remap, copied)
  const output = copied.outputs.find(o => o.exportId === remap[ref.exportId])!
  const { sceneId, sceneRevision, shotId, cameraId } = output.snapshot
  const expected = { exportId: output.exportId, sceneId, sceneRevision, shotId, cameraId }
  expect(mapped.books[0]!.snapshots[0]!.snapshot).toMatchObject({ prompt: ref.exportId, references: [{
    versionId: remap[one!.versionId], cellId: remap[one!.cellId], source: { director: expected },
  }] })
  expect(validateProjectStoryboards({ ...payload, storyboards: mapped }, bundles, copied).size).toBe(1)
  expect(() => validate(mapped)).toThrow()
  expect(storyboards).toEqual(recipe())
  expect(f.neverExecute).not.toHaveBeenCalled()
}, 30000)
