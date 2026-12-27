import { createLegacyProjectFixture } from '../projects/fixtures/legacyProjectFixture'
import { LegacyMigration } from '../projects/legacy/LegacyMigration'
import { captureLegacySource } from '../projects/legacy/LegacySourceSnapshot'
import { ProjectTemplateLibrary } from '../projects/ProjectTemplateLibrary'
import { undoPluginAdoption } from '../plugins/UndoPluginAdoption'
import { createDirectorSceneContent } from '../../shared/workbench/directorDefaults'
import { attachSource } from '../plugins/AttachSource'
import { attachEdit } from '../plugins/AttachEdit'
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDefaultVideoToolData } from '@hoodmagic/storage'
import { createCanvasPrimaryWorkflow, createPrimaryWorkflow, createStoryboardRowEdge, type WorkflowStoryboardSourceNode, type WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import { EditProjectService } from '../editProjects/EditProjectService'
import { generationStoragePaths } from '../features/generation/sqlite/GenerationStoragePaths'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { GenerationRuntimeHost } from '../features/generation/GenerationRuntimeHost'
import { portableProjectTestFixture } from '../workbench/projects/PortableProjectTestFixture'
import { ManagedContentStore, managedContentUrl } from '../workbench/library/ManagedContentStore'
import { createWorkbenchProjectRuntime } from '../workbench/projects/WorkbenchProjectRuntime'
import { CanvasIntentService } from '../workflows/CanvasIntentService'
import { validateIntent as validatePortableIntent } from '../projects/files/ProjectIntentHistory'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { getWorkflowFilePath } from '../workflows/workflowRepositorySupport'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { AnimationService } from '../animation/AnimationService'
import { createAnimationContent } from '../../shared/animation/model'
import { CreativeProjectService } from './CreativeProjectService'
import { ProjectFileStore } from '../projects/files/ProjectFileStore'
import { CreativeProjectArchive } from './CreativeProjectArchive'
import { archiveDigest, archiveJsonBytes, creativePortableValue, parseCreativeManifest, parseCreativePayload, remapCreativeIdentities } from './CreativeArchiveModel'
import { stageProjectContainer } from '../workbench/projects/ProjectContainerReader'
import { writeProjectContainer } from '../workbench/projects/ProjectContainerWriter'
import { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { StoryboardMediaService } from '../workbench/storyboard/StoryboardMediaService'
import { AnimationAdoptionService } from '../animation/AnimationAdoptionService'
import type { AnimationRender } from '../../shared/animation/contracts'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const action of cleanup.splice(0).reverse()) await action() })
async function setup() {
  const parent = resolve('../../tmp/creative-harness/archive'); await mkdir(parent, { recursive: true }); const root = await mkdtemp(join(parent, 'case-')), profile = join(root, 'profile'); await mkdir(profile)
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

describe('creative project archive business closure', () => {
  async function projectFixture() {
    const f = await setup()
    const parent = await f.projects.createProject({ operationId: 'new', title: 'Same name', creationMode: 'canvas' }) as { projectId: string; sessionId: string }
    const task = await f.projects.createTask({ ...parent, operationId: 'board', title: 'Main', kind: 'canvas' }) as { workspaceItemId: string; taskId: string }
    const workflow = await f.workflows.getPrimaryWorkflow(task.workspaceItemId, createCanvasPrimaryWorkflow)
    return { ...f, ...parent, ...task, workflow, save: (operationId: string) => f.archive.saveFile({ operationId, projectId: parent.projectId, destination: f.exported }) }
  }
  async function storyboardMediaFixture() {
    const f = await projectFixture()
    const book = await f.store.workbench({ type: 'createStoryboardBook', input: { commandId: 'create', title: 'Standalone' } })
    const image = book.columns.find(c => c.kind === 'image')!
    const { bookId, rowId, cellId, columnId } = book.cells.find(c => c.columnId === image.columnId)!
    const target = { bookId, rowId, cellId, columnId }
    const originals = []
    for (const [i, background] of ['#314561', '#faae45'].entries()) {
      const file = join(f.root, `asset-${i}.png`)
      await sharp({ create: { width: 4, height: 4, channels: 3, background } }).png().toFile(file)
      const { content } = await f.managed.importFile(file, { originalName: `asset-${i}.png`, ownerOperationId: `original-${i}` })
      originals.push(content)
      const cell = await f.store.workbench({ type: 'getStoryboardCell', input: { target } })
      const slotId = cell.value.kind === 'media' ? cell.value.slots[0]?.slotId : undefined
      await f.store.workbench({ type: 'attachStoryboardMedia', input: {
        target, commandId: `attach-${i}`, expectedValueRevision: cell.valueRevision, role: 'reference_image', ...(slotId ? { slotId } : {}),
        version: { cellId, versionId: `media-${i}`, origin: 'import', createdAt: book.book.createdAt,
          mediaSource: { contentId: content.id, mediaKind: 'image', name: `Frame ${i}`, availability: 'available' } },
      } })
    }
    return { ...f, book, target, originals }
  }
  it('v2 restores an unlinked book with replaced originals and remaps the complete slot/version history in a copy', async () => {
    const f = await storyboardMediaFixture(), g = await setup(), copy = await setup()
    const { bookId, cellId } = f.target
    const before = await f.store.workbench({ type: 'getStoryboardBook', input: { bookId } })
    await f.save('with-history')
    await copyFile(f.exported, g.exported)
    await g.archive.openFile({ operationId: 'open', source: g.exported })
    expect(await g.store.workbench({ type: 'getStoryboardBook', input: { bookId } })).toEqual(before)
    const versions = await g.store.workbench({ type: 'listStoryboardCellVersions', input: f.target })
    expect(versions).toHaveLength(4)
    for (const [i, content] of f.originals.entries()) {
      expect(versions.find(v => v.versionId === `media-${i}`)?.mediaSource?.contentId).toBe(content.id)
      expect((await g.managed.resolve(content.id)).content.sha256).toBe(content.sha256)
    }
    await g.archive.saveCopy({ operationId: 'copy', projectId: f.projectId, destination: copy.exported })
    await copy.archive.openFile({ operationId: 'open-copy', source: copy.exported })
    const list = await copy.store.workbench({ type: 'listStoryboardBooks', input: {} })
    expect(list.total).toBe(1)
    const newId = list.items[0]!.bookId
    expect(newId).not.toBe(bookId)
    const document = await copy.store.workbench({ type: 'captureStoryboardPortable', input: { bookIds: [newId], includeHistory: true } })
    const mapped = document.books[0]!, cell = mapped.document.cells.find(c => c.value.kind === 'media')!
    expect(cell.cellId).not.toBe(cellId)
    expect(cell.columnId).not.toBe(f.target.columnId)
    expect(cell.rowId).not.toBe(f.target.rowId)
    expect(mapped.versions).toHaveLength(4)
    expect(mapped.versions.every(v => v.cellId === cell.cellId && !versions.some(old => old.versionId === v.versionId))).toBe(true)
    expect(mapped.versions.find(v => v.versionId === cell.currentValueVersionId)?.value).toEqual(cell.value)
    const old = before.cells.find(c => c.cellId === cellId)!.value
    if (cell.value.kind !== 'media' || old.kind !== 'media') throw new Error('Expected media slots')
    const slot = cell.value.slots[0]!
    expect(slot.slotId).not.toBe(old.slots[0]!.slotId)
    expect(mapped.versions.find(v => v.versionId === slot.selectedVersionId)?.mediaSource?.contentId).toBe(f.originals[1]!.id)
    expect(copy.neverExecute).not.toHaveBeenCalled()
  })
  it('v2 keeps a reordered shot shared across boards, remaps scoped snapshot owners once and resumes a lost open receipt', async () => {
    const f = await storyboardMediaFixture(), g = await setup(), copy = await setup()
    const { bookId, rowId, cellId } = f.target
    const second = await f.projects.createTask({ projectId: f.projectId, sessionId: f.sessionId, operationId: 'second', title: 'Other', kind: 'canvas' }) as { workspaceItemId: string }
    const workflows = [f.workflow, await f.workflows.getPrimaryWorkflow(second.workspaceItemId, createCanvasPrimaryWorkflow)]
    await f.projects.commit('link-book', {}, [{ kind: 'link', id: 'book-link', projectId: f.projectId, expectedRevision: 0,
      value: { objectKind: 'storyboard_book', objectId: bookId, relation: 'owned', access: 'write' } }], {})
    await f.store.workbench({ type: 'applyStoryboardCommand', input: { commandId: 'insert', clientId: 'test', bookId,
      guard: { structureRevision: f.book.book.structureRevision }, operation: { kind: 'insertRows', count: 1, afterRowId: rowId } } })
    const current = await f.store.workbench({ type: 'getStoryboardBook', input: { bookId } })
    for (const [i, workflow] of workflows.entries()) {
      const source: WorkflowStoryboardSourceNode = { id: 'source', type: 'storyboard_source', position: { x: 0, y: 0 }, data: { bookId, rowScope: { kind: 'selected', rowIds: [rowId] } } }
      const snapshotId = `shot-${i}`
      const video: WorkflowVideoGenerationNode = { id: 'video', type: 'video_generation', position: { x: 400, y: 0 }, data: {
        label: 'Video', resolution: '720p', ratio: '16:9', duration: 5, generateAudio: false, enableWebSearch: false, watermark: false,
        returnLastFrame: false, generationMode: 'reference', storyboardInput: { bindingPolicyVersion: 1, source: { bookId, rowId }, overrides: {}, retainedSnapshotId: snapshotId },
      } }
      await f.store.workbench({ type: 'putStoryboardShotSnapshot', input: { snapshotId, bookId, rowId, acceptedRevisions: {
        structure: current.book.structureRevision, defaults: current.book.defaultsRevision, [cellId]: 2 }, compilerVersion: 'synthetic/1', semanticHash: 'a'.repeat(64),
        contentIds: [f.originals[0]!.id], snapshot: { canvasOwner: { workflowId: workflow.id, nodeId: video.id }, sourceVersionId: 'media-0' } } })
      await writeFile(getWorkflowFilePath(join(f.profile, 'workflows'), workflow.id), JSON.stringify({ ...workflow, nodes: [source, video], edges: [createStoryboardRowEdge(source, rowId, video.id, 'edge')] }))
    }
    await f.store.workbench({ type: 'applyStoryboardCommand', input: { commandId: 'move', clientId: 'test', bookId,
      guard: { structureRevision: current.book.structureRevision }, operation: { kind: 'moveRows', rowIds: [current.rows[1]!.rowId, rowId] } } })
    await f.save('shared')
    await copyFile(f.exported, g.exported)
    const commit = g.projects.commit.bind(g.projects)
    let fail = true
    g.projects.commit = async (op, ...args) => { if (op === 'open' && fail) { fail = false; throw new Error('Lost final receipt') } return commit(op, ...args) }
    await expect(g.archive.openFile({ operationId: 'open', source: g.exported })).rejects.toThrow('Lost final receipt')
    await g.archive.openFile({ operationId: 'open', source: g.exported })
    const saved = await g.archive.saveCopy({ operationId: 'copy', projectId: f.projectId, destination: copy.exported })
    await copy.archive.openFile({ operationId: 'open-copy', source: copy.exported })
    for (const domain of [g, copy]) {
      const snapshot = await domain.projects.snapshot(domain === g ? f.projectId : saved.projectId)
      const list = await domain.store.workbench({ type: 'listStoryboardBooks', input: {} })
      expect(list.total).toBe(1)
      const id = list.items[0]!.bookId
      expect(snapshot.links.find(l => l.value.objectKind === 'storyboard_book')?.value.objectId).toBe(id)
      const book = await domain.store.workbench({ type: 'getStoryboardBook', input: { bookId: id } })
      const moved = book.rows[1]!.rowId
      expect(id === bookId).toBe(domain === g); expect(moved === rowId).toBe(domain === g)
      expect(snapshot.tasks).toHaveLength(2)
      for (const task of snapshot.tasks) {
        const workflow = await domain.workflows.getWorkflow(createPrimaryWorkflow(task.value.workspaceItemId).id)
        const source = workflow.nodes.find(n => n.type === 'storyboard_source')!, video = workflow.nodes.find(n => n.type === 'video_generation')!
        expect(source.data).toMatchObject({ bookId: id, rowScope: { kind: 'selected', rowIds: [moved] } })
        expect(workflow.edges[0]).toMatchObject({ sourceNodeId: source.id, sourceHandle: `shot:${moved}`, binding: { mode: 'storyboard_row', sourceNodeId: source.id, bookId: id, rowId: moved } })
        expect(video.data.storyboardInput?.source).toEqual({ bookId: id, rowId: moved })
        const shot = await domain.store.workbench({ type: 'getStoryboardShotSnapshot', input: { snapshotId: video.data.storyboardInput!.retainedSnapshotId! } })
        expect(shot).toMatchObject({ bookId: id, rowId: moved, snapshot: { canvasOwner: { workflowId: workflow.id, nodeId: video.id } } })
        expect((shot!.snapshot as { sourceVersionId: string }).sourceVersionId === 'media-0').toBe(domain === g)
      }
      expect(domain.neverExecute).not.toHaveBeenCalled()
    }
  })
  it('v2 refuses a missing historical version, mismatched storyboard original, dangling book and concurrent snapshot without replacing a good checkpoint', async () => {
    const f = await storyboardMediaFixture()
    await f.save('good')
    const good = await readFile(f.exported), collect = f.archive.collect.bind(f.archive)
    const spy = vi.spyOn(f.archive, 'collect')
    spy.mockImplementationOnce(async (...args) => {
      const capture = await collect(...args), { storyboards } = capture.payload
      const book = storyboards.books[0]!
      return { ...capture, payload: { ...capture.payload, storyboards: { ...storyboards,
        books: [{ ...book, versions: book.versions.filter(v => v.versionId !== 'media-0') }],
      } } }
    })
    await expect(f.save('no-version')).rejects.toThrow(/version/i)
    spy.mockImplementationOnce(async (...args) => {
      const capture = await collect(...args), { storyboards } = capture.payload
      return { ...capture, payload: { ...capture.payload, storyboards: { ...storyboards,
        contents: storyboards.contents.map(c => c.kind === 'managed' ? { ...c, sizeBytes: c.sizeBytes + 1 } : c),
      } } }
    })
    await expect(f.save('bad-original')).rejects.toThrow(/unsupported/i)
    spy.mockImplementationOnce(async (...args) => {
      const capture = await collect(...args)
      const { bookId, rowId } = f.target
      await f.store.workbench({ type: 'putStoryboardShotSnapshot', input: { snapshotId: 'late', bookId, rowId, acceptedRevisions: {
        structure: f.book.book.structureRevision, defaults: f.book.book.defaultsRevision }, compilerVersion: 'synthetic/1', semanticHash: 'b'.repeat(64),
        contentIds: [], snapshot: { prompt: 'Concurrent snapshot' } } })
      return capture
    })
    await expect(f.save('late-shot')).rejects.toThrow(/changed/i)
    await f.projects.commit('missing-link', {}, [{ kind: 'link', id: 'missing-link', projectId: f.projectId, expectedRevision: 0,
      value: { objectKind: 'storyboard_book', objectId: 'absent', relation: 'owned', access: 'write' } }], {})
    await expect(f.save('bad-link')).rejects.toThrow(/unsupported/i)
    expect(await readFile(f.exported)).toEqual(good)
  })
  it('creates a v2 checkpoint, moves only the file, preserves identity on reopen and remaps a copy', async () => {
    const f = await projectFixture()
    await f.save('first')
    const graph = { ...f.workflow, nodes: [{ id: 'local-node', type: 'prompt', position: { x: 0, y: 0 }, data: { label: 'Idea', text: 'editable idea' } }] }
    await writeFile(getWorkflowFilePath(join(f.profile, 'workflows'), graph.id), JSON.stringify(graph))
    await f.projects.appendMessage(f.sessionId, { id: 'msg', role: 'assistant', text: 'Readable history', refs: [{ kind: 'canvas_node', id: 'local-node', parentId: graph.id }] }, 'append')
    const original = await f.managed.importText('Private original', 'portable bytes', 'plain')
    await f.projects.commit('original', {}, [{ kind: 'document', id: 'note', projectId: f.projectId, expectedRevision: 0, value: { documentKind: 'brief', contentId: original.id } }], {})
    const saved = await f.save('save')
    expect(await f.save('save')).toEqual(saved)
    const g = await setup(); await copyFile(f.exported, g.exported)
    const opened = await g.archive.openFile({ operationId: 'open', source: g.exported })
    expect(opened).toMatchObject({ projectId: f.projectId, imported: true, taskCount: 1 })
    expect((await g.projects.session(f.sessionId)).value.messages[0]).toMatchObject({ id: 'msg', text: 'Readable history' })
    expect((await g.projects.get('task', f.taskId))?.value).toMatchObject({ workspaceItemId: f.workspaceItemId, sessionId: f.sessionId })
    expect((await g.workflows.getWorkflow(graph.id)).nodes).toMatchObject(graph.nodes)
    expect(await readFile((await g.managed.resolve(original.id)).filePath, 'utf8')).toBe('portable bytes')
    await g.archive.saveFile({ operationId: 'resave', projectId: f.projectId, destination: g.exported })
    const copy = await setup(), receipt = await g.archive.saveCopy({ operationId: 'copy', projectId: f.projectId, destination: copy.exported })
    expect(receipt.projectId).not.toBe(f.projectId)
    expect((await copy.archive.openFile({ operationId: 'copy-open', source: copy.exported })).projectId).toBe(receipt.projectId)
    const snapshot = await copy.projects.snapshot(receipt.projectId), board = snapshot.tasks[0]!, conversation = snapshot.sessions[0]!
    expect(board.value.sessionId).toBe(conversation.id); expect(conversation.id).not.toBe(f.sessionId)
    const copied = await copy.workflows.getWorkflow(createPrimaryWorkflow(board.value.workspaceItemId).id)
    expect(copied.nodes[0]?.id).not.toBe('local-node')
    expect(conversation.value.messages[0]?.refs?.[0]).toMatchObject({ id: copied.nodes[0]?.id, parentId: copied.id })
    expect(g.neverExecute).not.toHaveBeenCalled(); expect(copy.neverExecute).not.toHaveBeenCalled()
  })
  it('keeps identical local node IDs scoped to their own boards when copying a project', async () => {
    const f = await projectFixture(), copy = await setup()
    const second = await f.projects.createTask({ projectId: f.projectId, sessionId: f.sessionId, operationId: 'second-board', title: 'Another', kind: 'canvas' }) as { workspaceItemId: string }
    const workflows = [f.workflow, await f.workflows.getPrimaryWorkflow(second.workspaceItemId, createCanvasPrimaryWorkflow)]
    for (const [index, workflow] of workflows.entries()) {
      const nodes = [{ id: 'same', type: 'prompt', position: { x: 0, y: 0 }, data: { label: 'Idea', text: `Board ${index}` } }]
      await writeFile(getWorkflowFilePath(join(f.profile, 'workflows'), workflow.id), JSON.stringify({ ...workflow, nodes }))
      await f.projects.commit(`link-${index}`, {}, [{ kind: 'link', id: `link-${index}`, projectId: f.projectId, expectedRevision: 0,
        value: { objectKind: 'canvas_node', objectId: 'same', parentId: workflow.id, relation: 'owned', access: 'write' } }], {})
    }
    await f.projects.appendMessage(f.sessionId, { id: 'msg', role: 'user', text: 'same', refs: workflows.map(w => ({ kind: 'canvas_node', id: 'same', parentId: w.id })) }, 'append')
    const saved = await f.archive.saveCopy({ operationId: 'copy', projectId: f.projectId, destination: copy.exported })
    await copy.archive.openFile({ operationId: 'open', source: copy.exported })
    const snapshot = await copy.projects.snapshot(saved.projectId), refs = snapshot.sessions[0]!.value.messages[0]!.refs!
    expect(refs[0]!.id).not.toBe(refs[1]!.id)
    for (const [index, ref] of refs.entries()) {
      const board = await copy.workflows.getWorkflow(ref.parentId!)
      expect(board.nodes[0]).toMatchObject({ id: ref.id, data: { text: `Board ${index}` } })
      expect(snapshot.links.find(link => link.value.parentId === board.id)?.value.objectId).toBe(ref.id)
    }
  })
  it('restores real PNG and H.264 history for two sessions on one board without selection or confirm grants', async () => {
    const f = await projectFixture(), { originals } = await portableProjectTestFixture(f.profile, f.store)
    const second = await f.projects.createSession({ projectId: f.projectId, operationId: 'second', title: 'Second' }) as { sessionId: string }
    const graph = { ...f.workflow, nodes: [
      { id: 'frame', type: 'image_generation', position: { x: 0, y: 0 }, data: { label: 'Frame', prompt: 'A lighthouse', providerProfileId: '', modelConfigId: '', size: '1024x1024', quality: 'high', outputFormat: 'png', count: 1 } },
      { id: 'clip', type: 'video_generation', position: { x: 500, y: 0 }, data: { label: 'Video', prompt: 'Orbit', resolution: '720p', ratio: '16:9', duration: 5, generateAudio: false, enableWebSearch: false, watermark: false, returnLastFrame: false, generationMode: 'reference' } },
    ] }
    await writeFile(getWorkflowFilePath(join(f.profile, 'workflows'), graph.id), JSON.stringify(graph))
    const host = new GenerationRuntimeHost({ dataDirectory: f.profile, store: f.store, getWorkflow: id => f.workflows.getWorkflow(id) })
    cleanup.push(async () => { await host.dispose() })
    for (const kind of ['image','video'] as const) {
      const { content } = originals.find(o => o.content.contentKind === kind)!, nodeId = kind === 'image' ? 'frame' : 'clip'
      const { run } = await host.registerTransferredResult({ commandId: `native-${kind}`, workflowId: graph.id, nodeId, mediaKind: kind,
        inputSnapshot: { prompt: 'Frozen source' }, configurationSnapshot: { count: 1 }, sourceCreatedAt: content.createdAt,
        sourceIdentity: { workspaceItemId: 'synthetic', runId: 'source', artifactId: 'source-output' },
        artifact: { role: 'primary', locator: { kind: 'controlled_local', url: managedContentUrl(content.id) }, contentIdentity: `sha256:${content.sha256}`,
          metadata: { contentId: content.id, sha256: content.sha256, mimeType: content.mimeType, sizeBytes: content.sizeBytes } } })
      const receipt = { projectId: f.projectId, boardId: f.workspaceItemId, sessionId: kind === 'image' ? f.sessionId : second.sessionId, workflowId: graph.id, workflowRevision: graph.revision,
        nodeId, operationId: `intent-${kind}`, kind, prompt: 'Editable', modelLabel: 'Synthetic model', sourceNodeIds: kind === 'video' ? ['frame'] : [], state: 'accepted', runId: run.id, fingerprint: 'do-not-restore' }
      await f.projects.commit(`intent-${kind}`, {}, [{ kind: 'operation', id: `journal-${kind}`, projectId: f.projectId, expectedRevision: 0,
        value: { kind: 'canvas_intent', receipt, commandId: run.commandId, modelConfigId: 'never-copy', requestHash: 'never-copy' } }], {})
    }
    const { payload } = await f.archive.collect(f.projectId, 'validate-scope', true)
    const video = payload.documents.find(d => (d.value.receipt as { kind: string }).kind === 'video')!
    expect(() => validatePortableIntent(video, payload)).not.toThrow()
    for (const mismatch of [{ sessionId: 'missing' }, { workflowId: 'wrong' }, { boardId: 'wrong' }]) {
      const receipt = { ...video.value.receipt as object, ...mismatch }
      expect(() => validatePortableIntent({ ...video, value: { ...video.value, receipt } }, payload)).toThrow(/inconsistent/)
    }
    for (const invalid of [{ projectId: 'other' }, { value: { role: 'worker' } }]) {
      const sessions = payload.sessions.map(s => s.id === second.sessionId ? { ...s, ...invalid } : s) as typeof payload.sessions
      expect(() => validatePortableIntent(video, { ...payload, sessions })).toThrow(/inconsistent/)
    }
    await f.save('with-history')
    const clean = await setup(), copy = await setup()
    await clean.archive.openFile({ operationId: 'clean-open', source: f.exported })
    const saved = await clean.archive.saveCopy({ operationId: 'history-copy', projectId: f.projectId, destination: copy.exported })
    await copy.archive.openFile({ operationId: 'copy-open', source: copy.exported })
    for (const [destination, projectId] of [[clean, f.projectId], [copy, saved.projectId]] as const) {
      expect(await destination.projects.list('operation')).toEqual([])
      const snapshot = await destination.projects.snapshot(projectId), boardId = snapshot.tasks[0]!.value.workspaceItemId
      const projection = await destination.store.readAtomicProjection(createPrimaryWorkflow(boardId).id)
      expect(projection.artifacts).toHaveLength(2); expect(projection.runs).toHaveLength(2)
      await destination.library.sources.sync(true)
      const page = await destination.store.workbench({ type: 'list', input: { scope: { kind: 'local' }, limit: 10 } })
      expect(page.items).toHaveLength(2)
      expect(snapshot.documents).toHaveLength(2)
      const service = new CanvasIntentService({ projects: destination.projects, core: { getVideoToolDataDir: () => destination.profile } as never,
        workflows: { getWorkflowRepository: () => destination.workflows, getGenerationRuntimeHost: () => ({ queries: {
          getRun: async (id: string) => projection.runs.find(run => run.id === id),
          getArtifacts: async (id: string) => projection.artifacts.filter(a => a.runId === id),
        } }) } as never, canvas: { application: { preflight: destination.neverExecute, start: destination.neverExecute } } })
      const task = snapshot.tasks[0]!, other = snapshot.sessions.find(s => s.id !== task.value.sessionId)!
      const scope = { type: 'canvasIntent' as const, projectId, boardId, sessionId: other.id }
      await expect(service.execute({ ...scope, action: 'list' })).rejects.toThrow()
      const { selectionRevision } = await service.execute({ ...scope, action: 'select', taskId: task.id, taskRevision: task.revision, selectionRevision: 0 })
      const owner = await service.execute({ ...scope, sessionId: task.value.sessionId!, action: 'list' })
      const guest = await service.execute({ ...scope, selectionRevision, action: 'list' })
      expect(owner.receipts).toMatchObject([{ state: 'succeeded', kind: 'image', sessionId: task.value.sessionId }])
      expect(guest.receipts).toMatchObject([{ state: 'succeeded', kind: 'video', sessionId: other.id }])
      expect(guest.receipts[0]!.outputRefs).toHaveLength(1)
      await expect(service.execute({ ...scope, selectionRevision, action: 'confirm', operationId: guest.receipts[0]!.operationId, fingerprint: 'a'.repeat(64) })).rejects.toThrow()
      for (const doc of snapshot.documents) {
        const r = doc.value.receipt as { runId: string; nodeId: string }
        expect(doc.value).toMatchObject({ documentKind: 'canvas_intent_history', executable: false, receipt: { boardId, projectId, state: 'succeeded' } })
        expect(JSON.stringify(doc)).not.toMatch(/never-copy|do-not-restore|fingerprint|previewUrl/)
        expect(projection.runs.find(run => run.id === r.runId)).toMatchObject({ nodeId: r.nodeId, purpose: 'result_transfer' })
      }
      for (const artifact of projection.artifacts) {
        const original = originals.find(o => o.content.contentKind === artifact.mediaKind)!
        const restored = await destination.managed.resolve(original.content.id)
        expect(await readFile(restored.filePath)).toEqual(await readFile(original.filePath))
      }
      expect(destination.neverExecute).not.toHaveBeenCalled()
    }
  }, 30000)
  it('interrupts a restore before its root transaction, retries in a clean profile and keeps unknown actions inert', async () => {
    const f = await projectFixture(), failed = await setup(), clean = await setup()
    const receipt = { projectId: f.projectId, boardId: f.workspaceItemId, sessionId: f.sessionId, workflowId: f.workflow.id, workflowRevision: f.workflow.revision,
      nodeId: 'old-node', operationId: 'uncertain', kind: 'image', prompt: 'Uncertain', modelLabel: 'Synthetic', sourceNodeIds: [], state: 'unknown', fingerprint: 'sensitive-confirmation' }
    await f.projects.commit('uncertain', {}, [{ kind: 'operation', id: 'journal-unknown', projectId: f.projectId, expectedRevision: 0,
      value: { kind: 'canvas_intent', receipt, commandId: 'never-replay', modelConfigId: 'private-binding', requestHash: 'never-copy' } }], {})
    await f.save('unknown-save')
    const commit = failed.projects.commit.bind(failed.projects)
    failed.projects.commit = async (op, ...args) => { if (op === 'restore') throw new Error('Simulated power interruption'); return commit(op, ...args) }
    const input = { operationId: 'restore', source: f.exported }
    await expect(failed.archive.openFile(input)).rejects.toThrow('power interruption')
    expect(await failed.projects.list('project')).toEqual([]); expect(await failed.projects.list('session')).toEqual([])
    failed.projects.commit = commit
    await expect(failed.archive.openFile({ ...input, operationId: 'different' })).rejects.toThrow()
    await failed.archive.openFile(input)
    expect((await failed.dataStore.read()).workspaceItems).toHaveLength(1)
    expect(await failed.projects.list('project')).toHaveLength(1)
    const result = await clean.archive.openFile(input)
    expect(await clean.archive.openFile(input)).toEqual(result)
    expect(await clean.projects.list('operation')).toEqual([])
    expect(await clean.projects.list('document')).toMatchObject([{ value: { executable: false, receipt: { state: 'unknown', outputRefs: [] } } }])
    expect(JSON.stringify(await clean.projects.snapshot(result.projectId))).not.toMatch(/sensitive-confirmation|never-replay|private-binding|never-copy/)
    expect(clean.neverExecute).not.toHaveBeenCalled()
  })
  it('retains the whole private local library, empty folders and exact selections, and detects edits during capture', async () => {
    const f = await projectFixture(), clean = await setup()
    const folderId = (await f.store.workbench({ type: 'mutate', input: { type: 'create_folder', operationId: 'folder', name: 'Local folder', scope: { kind: 'local' }, parentId: null } })).folderId!
    const entry = await f.library.createText({ operationId: 'text', title: 'Reference', content: 'Selected text', format: 'plain', folderId })
    await f.store.workbench({ type: 'mutate', input: { type: 'create_folder', operationId: 'nested', name: 'Empty', scope: { kind: 'local' }, parentId: folderId } })
    await f.library.createText({ operationId: 'unused', title: 'Unused root', content: 'Independent text', format: 'plain', folderId: null })
    await f.store.workbench({ type: 'mutate', input: { type: 'rename_entry', operationId: 'rename', entryId: entry.id, expectedRevision: entry.revision, title: 'Selected' } })
    const current = await f.library.sources.requireEntry(entry.id), placement = current.placements[0]!
    await f.projects.saveDraft({ operationId: 'draft', sessionId: f.sessionId, expectedRevision: 1, draft: 'My draft', context: [{ kind: 'library_entry', id: entry.id, placementId: placement.id, revision: current.entry.revision, placementRevision: placement.revision }] })
    await f.save('save-draft')
    const collect = f.archive.collect.bind(f.archive)
    vi.spyOn(f.archive, 'collect').mockImplementationOnce(async (...args) => {
      const frozen = await collect(...args)
      await f.projects.appendMessage(f.sessionId, { id: 'changed', role: 'user', text: 'Not saved' }, 'change')
      return frozen
    })
    await expect(f.save('save-race')).rejects.toThrow(/changed/)
    vi.spyOn(f.archive, 'collect').mockImplementationOnce(async (...args) => {
      const frozen = await collect(...args)
      await f.library.createText({ operationId: 'race', title: 'Later', content: 'Not saved', format: 'plain', folderId: null })
      return frozen
    })
    await expect(f.save('library-race')).rejects.toThrow(/changed/)
    await clean.archive.openFile({ operationId: 'read-draft', source: f.exported })
    const session = await clean.projects.session(f.sessionId), context = session.value.draftContext![0]!
    expect(session.value.messages).toHaveLength(0)
    const page = await clean.store.workbench({ type: 'list', input: { scope: { kind: 'local' }, limit: 10 } })
    expect(page.folders).toHaveLength(2); expect(page.items).toHaveLength(2)
    const parent = page.folders.find(folder => folder.name === 'Local folder')!
    expect(page.folders.find(folder => folder.name === 'Empty')?.parentId).toBe(parent.id)
    const selected = page.items.find(row => row.entry.title === 'Selected')!, unused = page.items.find(row => row.entry.title === 'Unused root')!
    expect(selected.placement.folderId).toBe(parent.id); expect(unused.placement.folderId).toBeNull()
    const local = await clean.library.sources.resolveLocal(unused.entry)
    expect('filePath' in local && await readFile(local.filePath, 'utf8')).toBe('Independent text')
    expect(context).toMatchObject({ id: selected.entry.id, placementId: selected.placement.id, revision: selected.entry.revision })
    const resolved = await clean.library.sources.resolveSelection(context.id, context.placementId!, context.revision!, context.placementRevision!)
    expect('filePath' in resolved && await readFile(resolved.filePath, 'utf8')).toBe('Selected text')
    const copy = await setup()
    const saved = await clean.archive.saveCopy({ projectId: f.projectId, operationId: 'copy-library', destination: copy.exported })
    await copy.archive.openFile({ operationId: 'open-copy', source: copy.exported })
    const copied = await copy.store.workbench({ type: 'list', input: { scope: { kind: 'local' }, limit: 10 } })
    expect(copied.folders).toHaveLength(2); expect(copied.items).toHaveLength(2)
    const ref = (await copy.projects.snapshot(saved.projectId)).sessions[0]!.value.draftContext![0]!
    expect(ref.id).not.toBe(context.id)
    expect(ref.id).toBe(copied.items.find(row => row.entry.title === 'Selected')?.entry.id)
  })
  it('shares only explicitly picked normalized example pixels as independent library items', async () => {
    const f=await projectFixture(), g=await setup(), host=join(f.root,'host')
    await mkdir(host)
    const source=join(f.root,'PRIVATE_FILENAME.jpg'), protectedFile=join(host,'protected.jpg')
    await sharp({create:{width:96,height:64,channels:3,background:'#025aa8'}}).withMetadata().jpeg().toFile(source)
    await copyFile(source,protectedFile)
    const dialog={showSaveDialog:vi.fn(async()=>({canceled:false,filePath:g.exported})),
      showOpenDialog:vi.fn(async()=>({canceled:false,filePaths:[source]}))}
    const library=new ProjectTemplateLibrary({host,projectId:f.projectId,directory:f.profile,dialog:dialog as never,archive:f.archive,launch:vi.fn()})
    const request={type:'projectTemplate',action:'save',chooseExamples:true,title:'Public',operationId:'sample-images'} as const
    dialog.showOpenDialog.mockResolvedValueOnce({canceled:true,filePaths:[]})
    expect(await library.execute(request)).toEqual({cancelled:true,templates:[]})
    for(const filePaths of [[protectedFile],[source,source]]) {
      dialog.showOpenDialog.mockResolvedValueOnce({canceled:false,filePaths})
      await expect(library.execute(request)).rejects.toThrow()
    }
    const {templates:[template]}=await library.execute(request)
    expect(template!.examples).toBe(1)
    await library.execute({type:'projectTemplate',action:'instantiate',operationId:'copy-public',id:template!.id})
    await writeFile(source,'not the original')
    const {projectId}=await g.archive.openFile({operationId:'open-public',source:g.exported})
    const {payload}=await g.archive.templateCapture(projectId)
    expect(payload.library!.entries).toMatchObject([{title:'Example 1.png',contentKind:'image'}])
    expect(JSON.stringify(payload)).not.toContain('PRIVATE_FILENAME')
    const {filePath}=await g.managed.resolve(payload.originals[0]!.contentId)
    const meta=await sharp(filePath).metadata()
    expect(meta).toMatchObject({format:'png',width:96,height:64})
    expect(meta.exif).toBeUndefined()
    expect(g.neverExecute).not.toHaveBeenCalled()
  })
  it('keeps intentional template slots across offline reopen, without masking missing project files', async () => {
    const f = await projectFixture(), clean = await setup(), reopened = await setup()
    const { originals } = await portableProjectTestFixture(f.profile, f.store)
    const image = originals.find(o=>o.content.contentKind==='image')!.content
    const path=getWorkflowFilePath(join(f.profile,'workflows'),f.workflow.id)
    const graph = (assetUrl:string) => ({...f.workflow, nodes:[
      {id:'asset',type:'image_asset',position:{x:0,y:0},data:{assetId:'real-source',assetUrl,name:'SECRET_IMAGE',status:'Active',namespace:'public'}},
      {id:'frame',type:'image_generation',position:{x:500,y:0},data:{label:'Frame',prompt:'SECRET_PROMPT',providerProfileId:'',modelConfigId:'',size:'1024x1024',quality:'high',outputFormat:'png',count:1}}
    ]})
    await writeFile(path,JSON.stringify(graph(managedContentUrl(image.id))))
    const host=join(f.root,'host');await mkdir(host)
    const dialog={showSaveDialog:vi.fn(async()=>({canceled:false,filePath:clean.exported}))}
    const library=new ProjectTemplateLibrary({host,projectId:f.projectId,directory:f.profile,dialog:dialog as never,archive:f.archive,launch:vi.fn()})
    const type='projectTemplate' as const
    const {templates:[template]}=await library.execute({type,action:'save',operationId:'save-slot',title:'Slot'})
    expect(template!.missing.length).toBeGreaterThanOrEqual(2)
    await library.execute({type,action:'instantiate',id:template!.id,operationId:'clone-slot'})
    const opened=await clean.archive.openFile({operationId:'open-slot',source:clean.exported})
    await clean.archive.saveFile({operationId:'resave-slot',projectId:opened.projectId,destination:clean.exported})
    await reopened.archive.openFile({operationId:'reopen-slot',source:clean.exported})
    const [task]=await reopened.projects.list('task')
    const board=await reopened.workflows.getWorkflow(createPrimaryWorkflow(String(task!.value.workspaceItemId)).id)
    expect(board.nodes).toMatchObject([{type:'image_asset',data:{assetUrl:expect.stringMatching(/^hoodmagic-project:\/\/missing\//u),status:'Unknown'}},{type:'image_generation',data:{prompt:''}}])
    expect(JSON.stringify(board)).not.toMatch(/SECRET_IMAGE|SECRET_PROMPT|real-source/)
    expect(JSON.stringify(board)).not.toContain(image.id)
    await writeFile(path,JSON.stringify(graph('hoodmagic-project://missing/wrong-id')))
    await expect(f.save('reject-missing')).rejects.toThrow()
  })
  it('shares an immutable project template without transcripts, grants or jobs and forks two independently editable domains', async () => {
    const f=await projectFixture(), left=await setup(), right=await setup(), foreign=await setup()
    const host=join(f.root,'host'), nextHost=join(foreign.root,'host');await mkdir(host);await mkdir(nextHost)
    const session=await f.projects.session(f.sessionId)
    await f.projects.saveDraft({operationId:'draft',sessionId:f.sessionId,expectedRevision:session.revision,draft:'PRIVATE_TRANSCRIPT'})
    await f.projects.createSession({operationId:'second',projectId:f.projectId,title:'Second conversation'})
    await f.projects.commit('grant',{},[{id:'private_grant',kind:'lease',projectId:f.projectId,expectedRevision:0,value:{targetId:'PRIVATE_LEASE',active:true}}],null)
    const animation=await f.animation.create({operationId:'title',template:'remotion-title',title:'Title'})
    await attachSource({type:'canvasPlugin',action:'attach',operationId:'binding',pluginId:'animation',id:animation.id,boardId:f.workspaceItemId,
      expectedRevision:1,expectedGraphRevision:f.workflow.revision},{id:animation.id,title:'Title',pluginId:'animation',revision:1,attachable:true},f.workspaceItemId,f.workflows)
    const editor = new EditProjectService(f.profile,f.workflows)
    await editor.create({operationId:'standalone-edit',name:'Sequence'})
    await f.store.workbench({type:'createStoryboardBook',input:{commandId:'template-book',title:'Shots'}})
    let i=0;await f.store.workbench({type:'createDirectorScene',input:{operationId:'scene',sceneId:'original-scene',content:createDirectorSceneContent('Preview',()=>`obj-${++i}`)}})
    const file=join(f.root,'sample.hoodtemplate'), launch=vi.fn(async (_path:string)=>{})
    const dialog={showSaveDialog:vi.fn(async()=>({canceled:false,filePath:file})),showOpenDialog:vi.fn(async()=>({canceled:false,filePaths:[file]}))}
    const library=new ProjectTemplateLibrary({host,projectId:f.projectId,directory:f.profile,dialog:dialog as never,archive:f.archive,launch})
    const type='projectTemplate' as const
    const saved=await library.execute({type,action:'save',operationId:'save-template',title:'Repeatable'})
    expect(saved.templates).toMatchObject([{title:'Repeatable',boards:1,documents:4}])
    const id=saved.templates[0]!.id
    await library.execute({type,action:'export',operationId:'export-template',id})
    const staged=await stageProjectContainer(file,join(f.root,'check'))
    try {
      const contents=await Promise.all([...staged.files.values()].map(row=>readFile(row.filePath,'utf8')))
      expect(contents.join('')).not.toMatch(/PRIVATE_TRANSCRIPT|PRIVATE_LEASE|original-scene|runtimeSessionId|canvas-worker|credentialBindingId/)
      expect(contents.join('')).not.toContain(animation.id)
      expect(contents.join('')).not.toContain(f.projectId)
    } finally {await staged.dispose()}
    const other=new ProjectTemplateLibrary({host:nextHost,directory:foreign.profile,archive:foreign.archive,dialog:dialog as never,launch})
    expect((await other.execute({type,action:'import',operationId:'import-template'})).templates).toEqual(saved.templates)
    await expect(other.execute({type,action:'save',title:'Foreign',operationId:'denied'})).rejects.toThrow()
    await expect(other.execute({type,action:'instantiate',id:'../outside',operationId:'path'})).rejects.toThrow()
    const identities=new Set<string>()
    for(const [index,g] of [left,right].entries()){
      dialog.showSaveDialog.mockResolvedValueOnce({filePath:g.exported,canceled:false})
      expect((await other.execute({type,action:'instantiate',operationId:`clone-${index}`,id})).launched).toBe(true)
      expect(launch).toHaveBeenLastCalledWith(g.exported)
      const opened=await g.archive.openFile({operationId:'open',source:g.exported})
      expect((await g.projects.list('session'))).toHaveLength(2)
      expect((await g.projects.list('lease'))).toHaveLength(0)
      expect((await g.projects.list('work'))).toHaveLength(0)
      const [task]=await g.projects.list('task'), [doc]=await g.animation.list()
      const board=await g.workflows.getWorkflow(createPrimaryWorkflow(String(task!.value.workspaceItemId)).id)
      expect(board.nodes).toMatchObject([{type:'animation_source',data:{documentId:doc!.id}}])
      expect(doc!.content.title).toBe('Title')
      for(const identity of [opened.projectId,task!.id,doc!.id,board.nodes[0]!.id]){expect(identities.has(identity)).toBe(false);identities.add(identity)}
      await g.animation.save({animationId:doc!.id,operationId:'changed',expectedRevision:1,content:{...doc!.content,title:`Edited ${index}`}})
      await g.archive.saveFile({projectId:opened.projectId,operationId:'save',destination:g.exported})
      expect(g.neverExecute).not.toHaveBeenCalled()
    }
    expect((await f.animation.get(animation.id)).content.title).toBe('Title')
    expect((await f.projects.session(f.sessionId)).value.draft).toBe('PRIVATE_TRANSCRIPT')
    expect((await library.execute({type,action:'list'})).templates).toEqual(saved.templates)
  },30000)
  it('preserves shared director sources and revisions across cold import and independent copy', async () => {
    const f = await projectFixture(), clean = await setup(), copy = await setup()
    let count = 0
    const content = createDirectorSceneContent('Before', () => `camera-${++count}`)
    const scene = await f.store.workbench({type:'createDirectorScene', input:{sceneId:'scene-A', operationId:'start', content}})
    const doc = {id:scene.id,pluginId:'director' as const,title:content.title,revision:scene.revision,attachable:true}
    let revision = f.workflow.revision
    for (const operationId of ['first', 'second']) {
      revision = (await attachSource({type:'canvasPlugin',action:'attach',pluginId:'director',id:doc.id,operationId,boardId:f.workspaceItemId,
        expectedRevision:doc.revision,expectedGraphRevision:revision},doc,f.workspaceItemId,f.workflows)).graphRevision
    }
    const saved = await f.store.workbench({type:'saveDirectorScene',input:{operationId:'changed',sceneId:scene.id,expectedRevision:1,content:{...content,title:'After'}}})
    await f.save('director-save')
    await clean.archive.openFile({operationId:'director-open',source:f.exported})
    expect(await clean.store.workbench({type:'getDirectorScene',input:{sceneId:doc.id}})).toEqual(saved)
    await clean.archive.saveCopy({projectId:f.projectId,operationId:'director-copy',destination:copy.exported})
    await copy.archive.openFile({operationId:'director-copy-open',source:copy.exported})
    const {items} = await copy.store.workbench({type:'listDirectorScenes',input:{}})
    expect(items).toHaveLength(1); expect(items[0]).toMatchObject({title:'After',revision:2,id:expect.not.stringMatching(/^scene-A$/)})
    const [task] = await copy.projects.list('task')
    const graph = await copy.workflows.getWorkflow(createCanvasPrimaryWorkflow(String(task!.value.workspaceItemId)).id)
    expect(graph.nodes).toMatchObject([1,2].map(()=>({type:'director_stage',data:{documentId:items[0]!.id,sourceRevision:1}})))
    expect(copy.neverExecute).not.toHaveBeenCalled()
  })
  it('preserves two animation nodes sharing one original, versions and a separate remapped copy', async()=>{
    const f = await projectFixture(), clean = await setup(), copy = await setup()
    const animation = await f.animation.create({operationId:'title',template:'remotion-title',title:'Animation'})
    const doc = {id:animation.id,pluginId:'animation' as const,title:'Animation',revision:animation.revision,attachable:true}
    let revision = f.workflow.revision
    for(const operationId of ['one','two']) {
      revision = (await attachSource({type:'canvasPlugin',action:'attach',pluginId:'animation',id:doc.id,operationId,boardId:f.workspaceItemId,
        expectedRevision:doc.revision,expectedGraphRevision:revision},doc,f.workspaceItemId,f.workflows)).graphRevision
    }
    const changed = await f.animation.save({animationId:doc.id,operationId:'save',expectedRevision:doc.revision,content:{...animation.content,title:'After'}})
    await f.save('animation-save')
    await clean.archive.openFile({operationId:'animation-open',source:f.exported})
    expect(await clean.animation.get(doc.id)).toEqual(changed)
    expect(await clean.animation.versions(doc.id)).toEqual(await f.animation.versions(doc.id))
    await clean.archive.saveCopy({projectId:f.projectId,operationId:'animation-copy',destination:copy.exported})
    await copy.archive.openFile({operationId:'animation-copy-open',source:copy.exported})
    const works=await copy.animation.list(); expect(works).toHaveLength(1); expect(works[0]!.id).not.toBe(doc.id)
    const [task] = await copy.projects.list('task')
    const graph = await copy.workflows.getWorkflow(createCanvasPrimaryWorkflow(String(task!.value.workspaceItemId)).id)
    expect(graph.nodes).toMatchObject([1,2].map(()=>({type:'animation_source',data:{documentId:works[0]!.id,sourceRevision:1}})))
    expect(copy.neverExecute).not.toHaveBeenCalled()
  })
  it('reattaches a native edit exactly once, retains the timeline and remaps the link on copy', async () => {
    const f = await projectFixture(), clean = await setup(), copy = await setup()
    const service = new EditProjectService(f.profile,f.workflows)
    const edit = await service.create({operationId:'edit',name:'Project cut'})
    const request = {type:'canvasPlugin',action:'attach',pluginId:'editing',id:edit.id,operationId:'link',boardId:f.workspaceItemId,expectedGraphRevision:f.workflow.revision,expectedRevision:0} as const
    const link = await attachEdit(request, f.workspaceItemId, service, f.workflows)
    expect(await attachEdit(request,f.workspaceItemId, service,f.workflows)).toEqual(link)
    await expect(attachEdit({...request,operationId:'new'},f.workspaceItemId,service,f.workflows)).rejects.toThrow()
    expect((await f.workflows.getWorkflow(link.workflowId)).nodes).toHaveLength(1)
    const {project} = await service.apply({type:'timeline',editProjectId:edit.id,expectedRevision:0,operationId:'captions',edit:{kind:'track',trackKind:'subtitle',trackId:'cc'}})
    await f.save('saved-edit')
    await clean.archive.openFile({operationId:'open-linked',source:f.exported})
    const restored = await new EditProjectService(clean.profile,clean.workflows).get(edit.id)
    expect(restored).toEqual(project)
    await clean.archive.saveCopy({projectId:f.projectId,operationId:'clone-linked',destination:copy.exported})
    await copy.archive.openFile({operationId:'read-copy',source:copy.exported})
    const [clone] = await new EditProjectService(copy.profile,copy.workflows).list()
    expect(clone?.id).not.toBe(edit.id); expect(clone?.canvas?.nodeId).not.toBe(link.nodeId)
    expect(clone?.sequence.tracks.map(t=>t.kind)).toEqual(project.sequence.tracks.map(t=>t.kind))
    expect((await copy.workflows.getWorkflow(clone!.canvas!.workflowId)).nodes).toMatchObject([{id:clone!.canvas!.nodeId,data:{editProjectId:clone!.id}}])
    expect(copy.neverExecute).not.toHaveBeenCalled()
  })
  it('reopens independent native edits and gives copies new document identities', async () => {
    const f = await projectFixture(), clean = await setup(), copy = await setup()
    const edit = await new EditProjectService(f.profile,f.workflows).create({operationId:'editing',name:'Independent'})
    await f.save('with-edits')
    await clean.archive.openFile({operationId:'open-edits',source:f.exported})
    expect(await new EditProjectService(clean.profile,clean.workflows).get(edit.id)).toEqual(edit)
    const destination = join(f.root, 'edit-copy.hoodcreative')
    await f.archive.saveCopy({projectId:f.projectId,operationId:'copy-edits',destination})
    await copy.archive.openFile({operationId:'open-edit-copy',source:destination})
    const works = await new EditProjectService(copy.profile,copy.workflows).list()
    expect(works).toHaveLength(1);expect(works[0]?.id).not.toBe(edit.id);expect(works[0]?.name).toBe(edit.name)
    expect(f.neverExecute).not.toHaveBeenCalled()
  })
  it.each(['trash', 'cloud', 'disconnected cloud folder', 'malformed standalone edit'])('rejects %s outside the board without replacing the last checkpoint', async kind => {
    const f = await projectFixture()
    await f.save('good'); const good = await readFile(f.exported)
    const cloud = { kind: 'cloud' as const, connectionId: 'synthetic-cloud' }
    if (kind === 'malformed standalone edit') {
      await new EditProjectService(f.profile, f.workflows).create({ operationId: 'edit', name: 'Independent' })
      const path = join(f.profile, 'edit-projects', 'projects.json')
      const data = JSON.parse(await readFile(path,'utf8'));data.projects[0].pendingCanvasLink = true
      await writeFile(path, JSON.stringify(data))
    } else if (kind === 'disconnected cloud folder') {
      await f.store.workbench({ type: 'mutate', input: { type: 'create_folder', operationId: 'cloud-root', scope: cloud, parentId: null, name: 'Empty' } })
    } else if (kind === 'cloud') {
      vi.spyOn(f.library.dependencies, 'listCloudConnections').mockResolvedValue([{ connectionId: cloud.connectionId }] as never)
      const original = await f.managed.importText('Cloud', 'A', 'plain')
      await f.store.workbench({ type: 'syncSources', input: { sources: [{ source: { kind: 'managed_file', fileId: original.id }, title: 'Cloud', contentKind: 'text', createdAt: original.createdAt, metadata: { availability: 'available' }, placements: [{ scope: cloud, folderId: null }] }] } })
    } else {
      const entry = await f.library.createText({ operationId: 'text', title: 'Trash', content: 'Trash', format: 'plain', folderId: null })
      const placement = (await f.library.sources.requireEntry(entry.id)).placements[0]!
      await f.store.workbench({ type: 'mutate', input: { type: 'trash_placements', operationId: 'trash', placementIds: [placement.id], expectedRevisions: [placement.revision] } })
    }
    await expect(f.save('blocked')).rejects.toThrow(/unsupported/i)
    await expect(f.archive.saveCopy({ projectId: f.projectId, operationId: 'blocked-copy', destination: join(f.root, 'copy.hoodcreative') })).rejects.toThrow(/unsupported/i)
    expect(await readFile(f.exported)).toEqual(good); expect(f.neverExecute).not.toHaveBeenCalled()
  })
  it('segments a transcript larger than the 8 MiB JSON limit and reassembles it in order', async () => {
    const f = await projectFixture(), g = await setup(), session = await f.projects.session(f.sessionId)
    const messages = Array.from({ length: 100 }, (_, i) => ({ id: `message-${i}`, role: 'user', text: `${i}:` + '画'.repeat(30000), createdAt: new Date(1000 + i).toISOString() }))
    await f.projects.commit('long', {}, [{ kind: 'session', id: session.id, projectId: f.projectId, expectedRevision: session.revision, value: { ...session.value, messages } }], {})
    await f.save('paged')
    const staged = await stageProjectContainer(f.exported, join(f.profile, 'inspect'))
    try { expect([...staged.files.keys()].filter(path => path.startsWith('sessions/'))).toHaveLength(3) } finally { await staged.dispose() }
    await g.archive.openFile({ operationId: 'long-open', source: f.exported })
    const restored = await g.projects.session(f.sessionId)
    expect(restored.value.messages).toEqual(messages)
  }, 30000)
  it('recovers only the exact published checkpoint and copy after a lost SQLite receipt', async () => {
    const f = await projectFixture(), copy = await setup()
    await f.save('first')
    const commit = f.projects.commit.bind(f.projects)
    const fail = new Set(['second', 'lost-copy'])
    f.projects.commit = async (op, ...args) => {
      if (fail.delete(op)) throw new Error('Lost final receipt')
      return commit(op, ...args)
    }
    await expect(f.save('second')).rejects.toThrow('Lost final receipt')
    const published = await readFile(f.exported), local = new ProjectFileStore(f.projects, f.profile)
    await writeFile(f.exported, 'external change')
    await expect(local.verifyLocal(f.projectId, f.exported)).rejects.toThrow(/changed/)
    await writeFile(f.exported, published)
    await local.verifyLocal(f.projectId, f.exported)
    expect(await f.save('second')).toMatchObject({ projectId: f.projectId })
    expect(await readFile(f.exported)).toEqual(published)
    const request = { projectId: f.projectId, operationId: 'lost-copy', destination: copy.exported }
    await expect(f.archive.saveCopy(request)).rejects.toThrow('Lost final receipt')
    const bytes = await readFile(copy.exported)
    const saved = await f.archive.saveCopy(request)
    expect(await readFile(copy.exported)).toEqual(bytes)
    expect(saved.projectId).not.toBe(f.projectId)
    await local.verifyLocal(f.projectId, f.exported)
    await expect(local.verifyLocal(f.projectId, copy.exported)).rejects.toThrow(/changed/)
    await f.save('third')
    expect(await copy.archive.openFile({ operationId: 'copy', source: copy.exported })).toMatchObject({ projectId: saved.projectId })
  })
  it('refuses unknown closures, interrupted saves, existing destinations and externally modified checkpoints', async () => {
    const f = await projectFixture(), g = await projectFixture()
    await f.save('checkpoint'); const good = await readFile(f.exported)
    const local = new ProjectFileStore(f.projects, f.profile)
    await local.verifyLocal(f.projectId, f.exported)
    await expect(local.verifyLocal(g.projectId, f.exported)).rejects.toThrow(/changed/)
    const moved = join(f.root, 'elsewhere.hoodcreative'); await copyFile(f.exported, moved)
    await expect(local.verifyLocal(f.projectId, moved)).rejects.toThrow(/changed/)
    await expect(g.archive.saveFile({ operationId: 'overwrite', projectId: g.projectId, destination: f.exported })).rejects.toThrow()
    const resolve = vi.spyOn(f.archive, 'collect').mockRejectedValueOnce(new Error('ENOSPC'))
    await expect(f.save('failure')).rejects.toThrow('ENOSPC'); resolve.mockRestore()
    await f.projects.createTask({ operationId: 'unsupported', projectId: f.projectId, kind: 'chat', title: 'Unsupported chat' })
    await expect(f.save('unsupported-save')).rejects.toThrow(/unsupported/i)
    expect(await readFile(f.exported)).toEqual(good)
    await g.save('independent'); await writeFile(g.exported, good)
    await expect(new ProjectFileStore(g.projects, g.profile).verifyLocal(g.projectId, g.exported)).rejects.toThrow(/changed/)
    await expect(g.save('conflict')).rejects.toThrow(/changed|conflict/i)
    expect(await readFile(g.exported)).toEqual(good)
    const clean = await setup(); await clean.archive.openFile({ operationId: 'recover', source: f.exported })
    expect((await clean.projects.list('task'))).toHaveLength(1)
    await expect(clean.archive.openFile({ operationId: 'second-open', source: f.exported })).rejects.toThrow()
  })
  it('keeps same-name projects and shared originals isolated by placement, not entry or parent directory', async () => {
    const f = await setup(), local = { kind: 'local' as const }, cloud = { kind: 'cloud' as const, connectionId: 'synthetic-cloud' }
    vi.spyOn(f.library.dependencies, 'listCloudConnections').mockResolvedValue([{ connectionId: cloud.connectionId }] as never)
    const sides = await Promise.all([local, cloud].map(async (scope, i) => {
      const project = await f.projects.createProject({ operationId: `create-${i}`, title: 'Same name', creationMode: 'canvas' }) as { projectId: string; sessionId: string }
      const task = await f.projects.createTask({ operationId: `board-${i}`, projectId: project.projectId, kind: 'canvas', title: 'Same board' }) as { workspaceItemId: string }
      const workflow = createPrimaryWorkflow(task.workspaceItemId)
      workflow.nodes = [{ id: 'same-node', type: 'text_generation', position: { x: 0, y: 0 }, data: { label: 'Text', prompt: `private-${i}`, providerId: '', model: '', temperature: 0.4, maxTokens: 1000 } }]
      const path = getWorkflowFilePath(join(f.profile, 'workflows'), workflow.id)
      await mkdir(dirname(path), { recursive: true }); await writeFile(path, JSON.stringify(workflow))
      const folder = async (name: string, parentId: string | null) => (await f.store.workbench({ type: 'mutate', input: { type: 'create_folder', operationId: `folder-${name}`, scope, name, parentId } })).folderId!
      const folderId = await folder(`selected-${i}`, await folder(`unselected-${i}`, null))
      await f.projects.commit(`link-${i}`, {}, [{ kind: 'link', id: `folder-link-${i}`, projectId: project.projectId, expectedRevision: 0, value: { objectKind: 'library_folder', objectId: folderId, relation: 'owned', access: 'write' } }], {})
      return { ...project, scope, folderId }
    }))
    const original = await f.managed.importText('Shared bytes', 'one immutable original', 'plain')
    const [registered] = await f.store.workbench({ type: 'syncSources', input: { sources: [{ source: { kind: 'managed_file', fileId: original.id }, title: 'Shared', contentKind: 'text', createdAt: original.createdAt, metadata: { availability: 'available' }, placements: sides.map(({ scope, folderId }) => ({ scope, folderId })) }] } })
    for (const [i, side] of sides.entries()) {
      const { payload, entries } = await f.archive.collect(side.projectId, `capture-${i}`)
      expect(payload.library?.folders).toMatchObject([{ id: side.folderId, parentId: null }])
      expect(payload.library?.placements).toMatchObject([{ folderId: side.folderId }])
      const body = entries.map(e => e.source.kind === 'bytes' ? Buffer.from(e.source.bytes).toString() : '').join('')
      expect(body).toContain(`private-${i}`); expect(body).not.toContain(`private-${1 - i}`)
      expect(body).not.toContain('unselected-'); expect(body).not.toContain(`selected-${1 - i}`)
    }
    const bare = await f.projects.createProject({ operationId: 'bare', title: 'Same name', creationMode: 'canvas' }) as { projectId: string }
    await f.projects.commit('bare-link', {}, [{ kind: 'link', id: 'bare-link', projectId: bare.projectId, expectedRevision: 0, value: { objectKind: 'library_entry', objectId: registered!.entry.id, relation: 'reference', access: 'read' } }], {})
    const { payload } = await f.archive.collect(bare.projectId, 'bare-capture')
    expect(payload.library).toMatchObject({ folders: [], placements: [{ folderId: null, origin: 'local' }] })
    expect(registered!.placements.map(p => p.id)).not.toContain(payload.library!.placements[0]!.id)
  })
  it('round-trips real ZIP, two Canvas sharing one book, native Chat versions/media, animation sources/assets, sessions and idempotent receipt without execution', async () => {
    const f = await setup(), created = await f.projects.createProject({ operationId: 'source-project', title: '完整创作', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    const chat = await f.projects.createTask({ operationId: 'source-chat', projectId: created.projectId, kind: 'chat', title: 'Native copy' }) as { workspaceItemId: string }
    const message = await f.chatText.write({ operationId: 'text-v1', workspaceItemId: chat.workspaceItemId, expectedRevision: 0, role: 'assistant', text: '第一版' })
    await f.chatText.write({ operationId: 'text-v2', workspaceItemId: chat.workspaceItemId, messageId: message.id, expectedRevision: 1, role: 'assistant', text: '人工修订' })
    await f.chatText.saveDraft({ operationId: 'chat-draft', workspaceItemId: chat.workspaceItemId, expectedRevision: 0, text: '下一条草稿', modelConfigId: null })
    const book = await f.store.workbench({ type: 'createStoryboardBook', input: { commandId: 'source-book', title: 'Shared book' } })
    for (let index = 0; index < 2; index++) {
      const task = await f.projects.createTask({ operationId: `source-canvas-${index}`, projectId: created.projectId, kind: 'canvas', title: `Canvas ${index}` }) as { workspaceItemId: string }
      const ownerId = index === 0 ? 'legacy-archive-owner' : task.workspaceItemId
      if (index === 0) await f.dataStore.transact(data => ({ ...data, workspaceItems: data.workspaceItems.map(item => item.id === task.workspaceItemId && item.kind === 'canvas' ? { ...item, workflowOwnerId: ownerId } : item) }))
      const workflow = createPrimaryWorkflow(ownerId); workflow.nodes = [{ id: `node-${index}`, type: 'storyboard_source', position: { x: 0, y: 0 }, data: { bookId: book.book.bookId, rowScope: { kind: 'all' } } }]
      const path = getWorkflowFilePath(join(f.profile, 'workflows'), workflow.id); await mkdir(dirname(path), { recursive: true }); await writeFile(path, JSON.stringify(workflow))
      await f.projects.commit(`source-graph-link-${index}`, {}, [{ kind: 'link', id: `source-graph-link-${index}`, projectId: created.projectId, expectedRevision: 0, value: { objectKind: 'workflow', objectId: workflow.id, relation: 'owned', access: 'write' } }, { kind: 'link', id: `source-node-link-${index}`, projectId: created.projectId, expectedRevision: 0, value: { objectKind: 'canvas_node', objectId: `node-${index}`, parentId: workflow.id, relation: 'owned', access: 'write' } }], null)
    }
    const originalPath = join(f.root, 'asset.png'); await writeFile(originalPath, await sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } }).png().toBuffer())
    const original = (await f.managed.importFile(originalPath)).content
    const source = createAnimationContent('Animation editable', 'product', key => `source-${key}`), animation = await f.store.workbench({ type: 'animationCall', input: { type: 'create', input: { operationId: 'source-animation', animationId: 'source-animation', content: { ...source, assets: [{ id: 'source-asset', contentId: original.id, sha256: original.sha256, mimeType: original.mimeType, name: original.originalName }] } } } }) as { id: string }
    const sourceEntries = await f.store.workbench({ type: 'syncSources', input: { sources: [{ source: { kind: 'managed_file', fileId: original.id }, title: 'Frozen result', contentKind: 'image', createdAt: original.createdAt, metadata: { availability: 'available', mimeType: original.mimeType, sizeBytes: original.sizeBytes }, placements: [{ scope: { kind: 'local' }, folderId: null }] }] } })
    const sourceDocument = await f.animation.get(animation.id)
    await f.store.workbench({ type: 'animationCall', input: { type: 'renderPut', input: { requestFingerprint: 'source-frozen-image', render: { id: 'source-frozen-image', animationId: animation.id, sourceRevision: 1, sourceHash: archiveDigest(Buffer.from(source.source)), environment: 'portable-image-fixture', format: 'png', snapshot: sourceDocument.content, state: 'succeeded', completedFrames: 1, totalFrames: 1, contentId: original.id, entryId: sourceEntries[0]!.entry.id, createdAt: original.createdAt, updatedAt: original.createdAt } } } })
    await f.projects.commit('source-links', {}, [{ kind: 'link', id: 'source-animation-link', projectId: created.projectId, expectedRevision: 0, value: { objectKind: 'animation', objectId: animation.id, relation: 'owned', access: 'write' } }, { kind: 'link', id: 'source-storyboard-link', projectId: created.projectId, expectedRevision: 0, value: { objectKind: 'storyboard_book', objectId: book.book.bookId, relation: 'owned', access: 'write' } }, { kind: 'document', id: 'media-history', projectId: created.projectId, expectedRevision: 0, value: { documentKind: 'imported_chat_history', workspaceItemId: chat.workspaceItemId, entries: [{ id: 'source-image-history', workspaceItemId: chat.workspaceItemId, kind: 'image', prompt: 'Original image', state: 'succeeded', createdAt: new Date().toISOString(), foreignHistory: true, outputs: [{ id: 'source-image-output', mediaKind: 'image', name: 'asset.png', availability: 'available', contentId: original.id, sha256: original.sha256, mimeType: original.mimeType, sizeBytes: original.sizeBytes }] }] } }], {})
    await f.projects.appendMessage(created.sessionId, { id: 'source-assistant-message', role: 'assistant', text: '保留会话正文' }, 'source-session-message')
    const exported = await f.archive.exportProject({ operationId: 'export-one', projectId: created.projectId }); expect(exported).toMatchObject({ taskCount: 3, originalCount: 1 })
    expect((await readFile(f.exported)).subarray(0, 2).toString()).toBe('PK')
    const destination = await setup(); const imported = await destination.archive.importFile('import-one', f.exported); expect(imported).toMatchObject({ taskCount: 3, imported: true }); if (!('projectId' in imported)) throw new Error('import canceled')
    expect(imported.projectId).not.toBe(created.projectId)
    const snapshot = await destination.projects.snapshot(imported.projectId), importedChat = snapshot.tasks.find(task => task.value.taskKind === 'chat')!
    const text = await destination.chatText.messages({ workspaceItemId: importedChat.value.workspaceItemId }); expect(text.items[0]?.text).toBe('人工修订'); expect(text.items[0]?.id).not.toBe(message.id)
    expect(await destination.chatText.versions({ workspaceItemId: importedChat.value.workspaceItemId, messageId: text.items[0]!.id })).toHaveLength(2)
    const media = await destination.archive.listImportedChatHistory(importedChat.value.workspaceItemId); expect(media[0]?.outputs[0]).toMatchObject({ availability: 'available', contentId: original.id }); expect(media[0]?.id).not.toBe('source-image-history')
    const canvasBooks = []; for (const task of snapshot.tasks.filter(task => task.value.taskKind === 'canvas')) { const workflow = await destination.workflows.getWorkflow(createPrimaryWorkflow(task.value.workspaceItemId).id); const node = workflow.nodes[0]!; if (node.type !== 'storyboard_source') throw new Error('Wrong Canvas node'); canvasBooks.push(node.data.bookId) }
    expect(new Set(canvasBooks).size).toBe(1); expect(canvasBooks[0]).not.toBe(book.book.bookId)
    const graphLinks = snapshot.links.filter(link => link.value.objectKind === 'workflow'), nodeLinks = snapshot.links.filter(link => link.value.objectKind === 'canvas_node')
    expect(graphLinks).toHaveLength(2); expect(nodeLinks).toHaveLength(2)
    for (const link of graphLinks) {
      const workflow = await destination.workflows.getWorkflow(String(link.value.objectId))
      const nativeId = await destination.projects.canvasWorkspaceItemId(workflow.projectId)
      expect(snapshot.tasks.some(task => task.value.workspaceItemId === nativeId)).toBe(true)
      const nodeLink = nodeLinks.find(node => node.value.parentId === workflow.id)!
      expect(nodeLink).toBeDefined(); expect(workflow.nodes.some(node => node.id === nodeLink.value.objectId)).toBe(true)
    }
    expect((await f.dataStore.read()).workspaceItems.some(item => item.kind === 'canvas' && item.id !== item.workflowOwnerId && item.workflowOwnerId === 'legacy-archive-owner')).toBe(true)
    expect(await destination.store.workbench({ type: 'getStoryboardBook', input: { bookId: canvasBooks[0]! } })).toBeDefined()
    const importedAnimationId = String(snapshot.links.find(link => link.value.objectKind === 'animation')!.value.objectId), importedAnimation = await destination.animation.get(importedAnimationId)
    expect(importedAnimationId).not.toBe(animation.id); expect(importedAnimation.content.source).toBe(source.source); expect(importedAnimation.content.assets[0]?.contentId).toBe(original.id); expect(importedAnimation.content.assets[0]?.id).not.toBe('source-asset')
    const importedRender = (await destination.animation.renders(importedAnimationId))[0]!
    expect(importedRender).toMatchObject({ state: 'succeeded', contentId: original.id, sourceRevision: 1 }); expect(importedRender.id).not.toBe('source-frozen-image'); expect(await destination.store.workbench({ type: 'getManagedRoot', input: { ownerKind: 'library', ownerId: importedRender.entryId!, referenceId: 'retained-original' } })).toMatchObject({ id: original.id, sha256: original.sha256 }); expect(await destination.library.sources.resolveLocal((await destination.library.sources.requireEntry(importedRender.entryId!)).entry)).toMatchObject({ mimeType: original.mimeType, sizeBytes: original.sizeBytes })
    expect(snapshot.sessions[0]?.value.messages[0]?.text).toBe('保留会话正文')
    const replay = await destination.archive.importFile('import-one', f.exported); expect(replay).toEqual(imported); expect((await destination.projects.snapshot(imported.projectId)).tasks).toHaveLength(3)
    expect(destination.neverExecute).not.toHaveBeenCalled()
    const output = resolve('../../output/creative-harness/archive'); await mkdir(output, { recursive: true }); await writeFile(join(output, 'archive-acceptance.json'), JSON.stringify({ status: 'Passed', realZip: true, emptyDestinationProfile: true, sqlite: true, sharedStoryboard: true, chatVersions: 2, tasks: 3, mediaOriginals: 1, codeOrSupplierExecutions: 0, receipt: imported }, null, 2))
  }, 30000)

  it('exports every persisted primary message beyond the bounded UI snapshot page', async () => {
    const f=await setup(),created=await f.projects.createProject({operationId:'long-project',title:'Long history',creationMode:'mixed'}) as {projectId:string;sessionId:string}
    const session=await f.projects.session(created.sessionId),messages=Array.from({length:230},(_,i)=>({id:`history-${i}`,role:'user' as const,text:`Message ${i}`,createdAt:new Date(1000+i).toISOString()}))
    await f.projects.commit('long-session',{},[{kind:'session',id:session.id,projectId:created.projectId,expectedRevision:session.revision,value:{...session.value,messages}}],null)
    expect((await f.projects.snapshot()).sessions[0]!.value.messages).toHaveLength(100)
    const captured=await f.archive.collect(created.projectId,'long-export')
    expect(captured.payload.sessions[0]!.value.messages).toEqual(messages)
    await f.archive.exportProject({operationId:'long-export-file',projectId:created.projectId})
    const destination=await setup(),receipt=await destination.archive.importFile('long-import',f.exported)
    expect('projectId' in receipt).toBe(true)
    const restored=await destination.projects.list('session','projectId' in receipt?receipt.projectId:'')
    expect(restored[0]!.value.messages).toHaveLength(230)
    expect((restored[0]!.value.messages as {text:string}[]).map(message=>message.text)).toEqual(messages.map(message=>message.text))
  })
  it('restores owned folder subtrees, reference selections, all originals and native placement identities into an empty profile without upgrading access', async () => {
    const f = await setup(), project = await f.projects.createProject({ operationId: 'library-project', title: 'Library closure', creationMode: 'mixed' }) as { projectId: string }
    const folder = async (name: string, parentId: string | null = null) => (await f.store.workbench({ type: 'mutate', input: { type: 'create_folder', operationId: `folder-${name}`, scope: { kind: 'local' }, parentId, name } })).folderId!
    const root = await folder('Product'), child = await folder('Detail', root), empty = await folder('Empty', child), unrelated = await folder('Private unrelated')
    const original = await f.managed.importText('Shared original', '真实原件 / editable text\n', 'markdown')
    const [owned, reference, trashed, privateEntry] = await f.store.workbench({ type: 'syncSources', input: { sources: ['owned', 'reference', 'trashed', 'private'].map((id, index) => ({ source: { kind: 'text_item' as const, textItemId: `source-${id}` }, title: `Title ${id}`, contentKind: 'text' as const, createdAt: original.createdAt, metadata: { availability: 'available' as const, mimeType: original.mimeType, sizeBytes: original.sizeBytes }, placements: [{ scope: { kind: 'local' as const }, folderId: index === 0 ? child : index === 2 ? root : index === 3 ? unrelated : null }] })) } })
    for (const entry of [owned!, reference!, trashed!, privateEntry!]) await f.store.workbench({ type: 'retainContentRoot', input: { ownerKind: 'library', ownerId: entry.entry.id, referenceId: 'retained-original', contentId: original.id } })
    await f.store.workbench({ type: 'mutate', input: { type: 'set_entry_category', operationId: 'source-portrait', entryId: owned!.entry.id, expectedRevision: 1, category: 'portrait', included: true } })
    await f.store.workbench({ type: 'mutate', input: { type: 'trash_placements', operationId: 'source-trash', placementIds: [trashed!.placements[0]!.id], expectedRevisions: [1] } })
    const selected = reference!.placements[0]!
    await f.projects.commit('library-links', {}, [
      { kind: 'link', id: 'folder-link', projectId: project.projectId, expectedRevision: 0, value: { objectKind: 'library_folder', objectId: root, relation: 'owned', access: 'write', revision: 1 } },
      { kind: 'link', id: 'reference-link', projectId: project.projectId, expectedRevision: 0, value: { objectKind: 'library_entry', objectId: reference!.entry.id, relation: 'reference', access: 'read', revision: 1 } },
      { kind: 'document', id: 'selected-original', projectId: project.projectId, expectedRevision: 0, value: { documentKind: 'brief', title: 'Precise selection', selection: { entryId: reference!.entry.id, placementId: selected.id, expectedEntryRevision: 1, expectedPlacementRevision: 1 }, literal: reference!.entry.id } }
    ], {})
    const capture = await f.archive.collect(project.projectId, 'library-capture')
    expect(capture.payload.library?.folders.map(item => item.id).sort()).toEqual([root, child, empty].sort())
    expect(capture.payload.library?.entries).toHaveLength(3); expect(capture.payload.originals).toHaveLength(1)
    expect(JSON.stringify(capture.payload)).not.toMatch(/Private unrelated|source-private|connectionId|filePath|relativePath|cloudObject/u)
    await f.archive.exportProject({ operationId: 'library-export', projectId: project.projectId })
    const destination = await setup(), result = await destination.archive.importFile('library-import', f.exported), snapshot = await destination.projects.snapshot(result.projectId)
    const importedRoot = String(snapshot.links.find(item => item.value.objectKind === 'library_folder')!.value.objectId), referenceLink = snapshot.links.find(item => item.value.objectKind === 'library_entry')!
    expect(importedRoot).not.toBe(root); expect(referenceLink.value).toMatchObject({ relation: 'reference', access: 'read' }); expect(referenceLink.value.objectId).not.toBe(reference!.entry.id)
    const page = await destination.store.workbench({ type: 'list', input: { scope: { kind: 'local' }, limit: 100 } }), trash = await destination.store.workbench({ type: 'list', input: { scope: { kind: 'local' }, trash: true, limit: 100 } })
    expect(page.folders).toHaveLength(3); expect(page.folders.find(item => item.name === 'Detail')?.parentId).toBe(importedRoot); expect(page.folders.find(item => item.name === 'Empty')?.parentId).toBe(page.folders.find(item => item.name === 'Detail')?.id)
    expect(page.items).toHaveLength(2); expect(trash.items).toHaveLength(1); expect(page.items.find(item => item.entry.title === 'Title owned')?.entry.categories).toEqual(['portrait'])
    const document = snapshot.documents.find(item => item.value.documentKind === 'brief')!, selection = document.value.selection as { entryId: string; placementId: string; expectedEntryRevision: number; expectedPlacementRevision: number }
    expect(selection.entryId).toBe(referenceLink.value.objectId); expect(selection.placementId).not.toBe(selected.id); expect(document.value.literal).toBe(reference!.entry.id)
    const resolved = await destination.library.sources.resolveSelection(selection.entryId, selection.placementId, selection.expectedEntryRevision, selection.expectedPlacementRevision)
    expect('filePath' in resolved && await readFile(resolved.filePath, 'utf8')).toBe('真实原件 / editable text\n')
    expect(await destination.archive.importFile('library-import', f.exported)).toEqual(result)
    const secondCapture = await destination.archive.collect(result.projectId, 'library-re-export'); expect(secondCapture.payload.library?.entries).toHaveLength(3); expect(secondCapture.payload.originals).toHaveLength(1)
    expect(destination.neverExecute).not.toHaveBeenCalled()
    await mkdir(resolve('../../output/creative-harness/archive'), { recursive: true }); await writeFile(resolve('../../output/creative-harness/archive/library-closure-proof.json'), JSON.stringify({ status: 'Passed', emptyDestinationProfile: true, folders: 3, activePlacements: 2, trashedPlacements: 1, deduplicatedOriginals: 1, exactSelectionResolved: true, referenceAccessPreserved: true, repeatedImportStable: true, reExport: true, networkCalls: 0, receipt: result }, null, 2))
  }, 30000)
  it('materializes local and cloud selections as independent native copies, preserves provenance, and resumes after a lost final publication receipt', async () => {
    const f = await setup(), project = await f.projects.createProject({ operationId: 'multi-scope-project', title: 'Multi scope originals', creationMode: 'chat' }) as { projectId: string }
    const original = await f.managed.importText('Shared bytes', 'one immutable original', 'plain'), cloud = { kind: 'cloud' as const, connectionId: 'private-cloud-binding' }
    vi.spyOn(f.library.dependencies, 'listCloudConnections').mockResolvedValue([{ connectionId: cloud.connectionId }] as never)
    const localRoot = (await f.store.workbench({ type: 'mutate', input: { type: 'create_folder', operationId: 'local-root', scope: { kind: 'local' }, parentId: null, name: 'Same name' } })).folderId!, cloudRoot = (await f.store.workbench({ type: 'mutate', input: { type: 'create_folder', operationId: 'cloud-root', scope: cloud, parentId: null, name: 'Same name' } })).folderId!
    const [registered] = await f.store.workbench({ type: 'syncSources', input: { sources: [{ source: { kind: 'managed_file', fileId: original.id }, title: 'Shared in two scopes', contentKind: 'text', createdAt: original.createdAt, metadata: { availability: 'available' }, placements: [{ scope: { kind: 'local' }, folderId: localRoot }, { scope: cloud, folderId: cloudRoot, cloudObject: { connectionId: cloud.connectionId, vendor: 's3', bucket: 'private-bucket', key: 'private-key', publicUrl: 'https://private-cloud.example/private-key', contentHash: original.sha256 } }] }] } })
    const cloudPlacement = registered!.placements.find(item => item.scope.kind === 'cloud')!, localPlacement = registered!.placements.find(item => item.scope.kind === 'local')!
    await f.projects.commit('multi-scope-links', {}, [
      ...[localRoot, cloudRoot].map((id, index) => ({ kind: 'link' as const, id: `scope-folder-${index}`, projectId: project.projectId, expectedRevision: 0, value: { objectKind: 'library_folder', objectId: id, relation: 'owned', access: 'write' } })),
      { kind: 'document', id: 'scope-selections', projectId: project.projectId, expectedRevision: 0, value: { documentKind: 'brief', title: 'Both selections', selections: [localPlacement, cloudPlacement].map(placement => ({ entryId: registered!.entry.id, placementId: placement.id, expectedEntryRevision: 1, expectedPlacementRevision: 1 })) } }
    ], {})
    const capture = await f.archive.collect(project.projectId, 'multi-scope-capture')
    expect(capture.payload.library?.entries).toHaveLength(1); expect(capture.payload.library?.placements).toHaveLength(2)
    expect(JSON.stringify(capture.payload)).not.toMatch(/private-cloud-binding|private-bucket|private-key|private-cloud\.example|connectionId|cloudObject/u)
    await f.archive.exportProject({ operationId: 'multi-scope-export', projectId: project.projectId })
    const destination = await setup(), existing = await destination.library.createText({ operationId: 'preexisting-original', title: 'Human original', content: 'one immutable original', format: 'plain', folderId: null }), commit = destination.projects.commit.bind(destination.projects); let fail = true
    destination.projects.commit = async (op, ...args) => { if (op === 'multi-scope-import' && fail) { fail = false; throw new Error('Lost final library publication acknowledgement') } return commit(op, ...args) }
    await expect(destination.archive.importFile('multi-scope-import', f.exported)).rejects.toThrow('Lost final library')
    const before = await destination.store.workbench({ type: 'list', input: { scope: { kind: 'local' }, limit: 100 } }), result = await destination.archive.importFile('multi-scope-import', f.exported), after = await destination.store.workbench({ type: 'list', input: { scope: { kind: 'local' }, limit: 100 } })
    expect(after.items.map(item => item.entry.id).sort()).toEqual(before.items.map(item => item.entry.id).sort()); expect(after.folders.map(item => item.id).sort()).toEqual(before.folders.map(item => item.id).sort()); expect(after.items).toHaveLength(3)
    const snapshot = await destination.projects.snapshot(result.projectId), selections = snapshot.documents.find(item => item.value.documentKind === 'brief')!.value.selections as { entryId: string; placementId: string; expectedEntryRevision: number; expectedPlacementRevision: number }[]
    expect(new Set(selections.map(item => item.entryId)).size).toBe(2); expect(new Set(selections.map(item => item.placementId)).size).toBe(2); expect(selections.every(item => item.entryId !== existing.id)).toBe(true)
    for (const selection of selections) expect(await destination.library.sources.resolveSelection(selection.entryId, selection.placementId, selection.expectedEntryRevision, selection.expectedPlacementRevision)).toMatchObject({ mimeType: 'text/plain' })
    expect(after.folders.map(item => item.name)).toHaveLength(2); expect(new Set(after.folders.map(item => item.name)).size).toBe(2)
    expect(snapshot.documents.find(item => item.value.documentKind === 'imported_library_provenance')?.value).toMatchObject({ foreignHistory: true, executable: false, source: { placements: expect.arrayContaining([expect.objectContaining({ origin: 'cloud' })]) } })
    expect((await destination.library.sources.requireEntry(existing.id)).entry.title).toBe('Human original'); expect(destination.neverExecute).not.toHaveBeenCalled()
  }, 30000)
  it('rejects a declared but incomplete native library closure before any destination parent or library mutation', async () => {
    const f = await setup(), project = await f.projects.createProject({ operationId: 'broken-source', title: 'Broken closure', creationMode: 'chat' }) as { projectId: string }
    const capture = await f.archive.collect(project.projectId, 'broken-capture'), payload = { ...capture.payload, links: [{ kind: 'link', id: 'missing-entry-link', projectId: project.projectId, revision: 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), value: { objectKind: 'library_entry', objectId: 'unrecorded-entry', relation: 'owned', access: 'write' } }] }
    const metadata = archiveJsonBytes(payload), files = capture.entries.filter(entry => !['manifest.json', 'project.json'].includes(entry.path)), projectEntry = { path: 'project.json', sizeBytes: metadata.length, sha256: archiveDigest(metadata), source: { kind: 'bytes' as const, bytes: metadata } }; files.push(projectEntry)
    const manifest = archiveJsonBytes({ format: 'hoodmagic-creative', version: 1, packageId: 'broken-library', createdAt: new Date().toISOString(), files: files.map(({ path, sha256, sizeBytes }) => ({ path, sha256, sizeBytes })) }); files.push({ path: 'manifest.json', sizeBytes: manifest.length, sha256: archiveDigest(manifest), source: { kind: 'bytes', bytes: manifest } })
    const path = join(f.root, 'broken.hoodcreative'); await writeProjectContainer({ destination: path, format: 'zip', entries: files, protectedDataDirectory: f.profile })
    const destination = await setup(); await expect(destination.archive.importFile('broken-library-import', path)).rejects.toThrow('library link closure'); expect(await destination.projects.list('project')).toHaveLength(0); expect((await destination.store.workbench({ type: 'list', input: { scope: { kind: 'local' }, limit: 100 } })).items).toHaveLength(0); expect(destination.neverExecute).not.toHaveBeenCalled()
  })
  it('rejects a tampered package before creating any parent project', async () => {
    const f = await setup(), created = await f.projects.createProject({ operationId: 'source-project', title: 'Tamper source', creationMode: 'mixed' }) as { projectId: string }
    const captured = await f.archive.collect(created.projectId, 'capture-tamper'), entries = captured.entries.map(entry => entry.path === 'project.json' ? { ...entry, source: { kind: 'bytes' as const, bytes: archiveJsonBytes({ changed: true }) }, sizeBytes: archiveJsonBytes({ changed: true }).length, sha256: archiveDigest(archiveJsonBytes({ changed: true })) } : entry)
    const corrupt = join(f.root, 'tampered.hoodcreative'); await writeProjectContainer({ destination: corrupt, format: 'zip', entries, protectedDataDirectory: f.profile })
    await expect(f.archive.importFile('import-tampered', corrupt)).rejects.toThrow('hash mismatch'); expect(await f.projects.list('project')).toHaveLength(1); expect(f.neverExecute).not.toHaveBeenCalled()
  })

  it('resumes interrupted cross-storage publication with the same native child/message/session identities', async () => {
    const source = await setup(), parent = await source.projects.createProject({ operationId: 'recover-source', title: 'Recoverable project', creationMode: 'chat' }) as { projectId: string }
    const chat = await source.projects.createTask({ operationId: 'recover-chat', projectId: parent.projectId, title: 'Chat recoverable', kind: 'chat' }) as { workspaceItemId: string }
    await source.chatText.write({ operationId: 'recover-text', workspaceItemId: chat.workspaceItemId, expectedRevision: 0, role: 'assistant', text: '只写入一次' })
    await source.archive.exportProject({ operationId: 'export-recover', projectId: parent.projectId })
    const destination = await setup(), commit = destination.projects.commit.bind(destination.projects); let lost = false
    destination.projects.commit = async (operationId, ...args) => { if (operationId === 'import-recover' && !lost) { lost = true; throw new Error('Injected termination before final import receipt') } return commit(operationId, ...args) }
    await expect(destination.archive.importFile('import-recover', source.exported)).rejects.toThrow('Injected termination')
    const before = await destination.projects.list('task'), sessionsBefore = await destination.projects.list('session')
    const result = await destination.archive.importFile('import-recover', source.exported)
    expect(result).toMatchObject({ imported: true, taskCount: 1 }); expect(await destination.projects.list('project')).toHaveLength(1); expect((await destination.projects.list('task')).map(task => task.id)).toEqual(before.map(task => task.id)); expect((await destination.projects.list('session')).map(session => session.id)).toEqual(sessionsBefore.map(session => session.id))
    expect((await destination.chatText.messages({ workspaceItemId: String(before[0]!.value.workspaceItemId) })).items).toHaveLength(1)
  })
})

describe('creative archive trust and typed identities', () => {
  it('omits configuration, absolute locators and credentials while preserving prose/code; remaps identity slots only', () => {
    const source = { id: 'old', text: 'old is ordinary text', source: 'function render(){ return "old" }', apiKey: 'secret', endpoint: 'https://private.example', filePath: 'C:/private/a.png', nested: { runtimeSessionId: 'remote', contentId: 'hash.png', token: 'secret', id: 'old' } }
    const portable = creativePortableValue(source)
    expect(JSON.stringify(portable)).not.toMatch(/secret|private\.example|private\/|runtimeSessionId/u)
    expect(remapCreativeIdentities(portable, { old: 'new' })).toEqual({ id: 'new', text: source.text, source: source.source, nested: { contentId: 'hash.png', id: 'new' } })
    expect(() => parseCreativeManifest({ format: 'hoodmagic-creative', version: 1, packageId: 'x', createdAt: new Date().toISOString(), files: [{ path: 'canvases/a/../escape', sha256: 'a'.repeat(64), sizeBytes: 1 }] })).toThrow()
    expect(() => parseCreativePayload({ version: 1, project: { title: 'x', brief: '', sourceId: 'old', creationMode: 'mixed' }, tasks: [], sessions: [], documents: [], links: [], directors: [], animations: [], originals: [], workHistory: [], storyboards: { version: 1, scope: 'history', books: [], contents: [] }, settings: { apiKey: 'secret' } })).toThrow('private runtime')
  })
})

describe('animation adoption uses production native business writes', () => {
  it('adopts one immutable original into Canvas and exact Storyboard cell, rejecting Chat; recovers a lost graph acknowledgement once', async () => {
    const f = await setup(), network = vi.fn(async () => { throw new Error('No network is authorized.') })
    const library = new WorkbenchLibraryService({ dataDirectory: f.profile, store: f.store, readData: f.dataStore.read, transactData: f.dataStore.transact, listCloudConnections: async () => [], listControlledArtifacts: async () => [], getTextItem: async () => undefined, cloud: { uploadFile: network, headObject: network }, dialog: { showOpenDialog: network, showSaveDialog: network, showMessageBox: network }, fetchImpl: network }); cleanup.push(() => library.dispose()); await library.initialize()
    const sourcePath = join(f.root, 'completed.png'); await sharp({ create: { width: 320, height: 180, channels: 3, background: 'steelblue' } }).png().toFile(sourcePath)
    const original = (await library.managed.importFile(sourcePath)).content, entries = await f.store.workbench({ type: 'syncSources', input: { sources: [{ source: { kind: 'managed_file', fileId: original.id }, title: 'Completed animation', contentKind: 'image', createdAt: original.createdAt, metadata: { availability: 'available', mimeType: original.mimeType, sizeBytes: original.sizeBytes, width: 320, height: 180 }, placements: [{ scope: { kind: 'local' }, folderId: null }] }] } })
    const content = { ...createAnimationContent('Completed animation', 'title', key => `adopt-source-${key}`), width: 320, height: 180 }, document = await f.store.workbench({ type: 'animationCall', input: { type: 'create', input: { operationId: 'adopt-source', animationId: 'adopt-source', content } } }) as { id: string }
    const render: AnimationRender = { id: 'completed-render', animationId: document.id, sourceRevision: 1, sourceHash: archiveDigest(Buffer.from(content.source)), environment: 'native-fixture', format: 'png', snapshot: content, state: 'succeeded', completedFrames: 1, totalFrames: 1, contentId: original.id, entryId: entries[0]!.entry.id, createdAt: original.createdAt, updatedAt: original.createdAt }
    await f.store.workbench({ type: 'animationCall', input: { type: 'renderPut', input: { requestFingerprint: 'adopt-fixture', render } } })
    const project = await f.projects.createProject({ operationId: 'adoption-project', title: 'Adoption destinations', creationMode: 'mixed' }) as { projectId: string }
    const canvas = await f.projects.createTask({ operationId: 'adoption-canvas', projectId: project.projectId, kind: 'canvas', title: 'Destination Canvas' }) as { workspaceItemId: string }, chat = await f.projects.createTask({ operationId: 'adoption-chat', projectId: project.projectId, kind: 'chat', title: 'Destination Chat' }) as { workspaceItemId: string }
    const workflow = await f.workflows.getPrimaryWorkflow(canvas.workspaceItemId), media = new StoryboardMediaService(f.store, library, () => {}), book = await f.store.workbench({ type: 'createStoryboardBook', input: { commandId: 'adoption-book', title: 'Destination Storyboard' } }), imageColumn = book.columns.find(column => column.kind === 'image')!, cell = book.cells.find(cell => cell.columnId === imageColumn.columnId)!
    const core = { getWorkbenchLibraryService: () => library, readVideoToolData: f.dataStore.read, getStoryboardRuntime: () => ({ api: { attachStoryboardLibrarySelection: media.attachLibrary } }) }
    const service = new AnimationAdoptionService({ core: core as never, projects: f.projects, workflows: { getWorkflowRepository: () => f.workflows } as never })
    const commit = f.projects.commit.bind(f.projects); let fail = true
    f.projects.commit = async (op, ...args) => { if (op === 'adopt-canvas' && fail) { fail = false; throw new Error('Lost graph acknowledgement before final receipt') } return commit(op, ...args) }
    const canvasRequest = { operationId: 'adopt-canvas', renderId: render.id, target: { kind: 'canvas' as const, workspaceItemId: canvas.workspaceItemId, expectedGraphRevision: workflow.revision } }
    await expect(service.adopt(canvasRequest)).rejects.toThrow('Lost graph')
    const adoptedCanvas = await service.adopt(canvasRequest); expect(adoptedCanvas.nodeId).toBeDefined(); const current = await f.workflows.getWorkflow(workflow.id); expect(current.nodes).toHaveLength(workflow.nodes.length + 1); expect(current.nodes.find(node => node.id === adoptedCanvas.nodeId)).toMatchObject({ type: 'image_asset' })
    expect(await service.adopt(canvasRequest)).toEqual(adoptedCanvas); await expect(service.adopt({ ...canvasRequest, target: { kind: 'chat', workspaceItemId: chat.workspaceItemId } })).rejects.toThrow('Canvas or Storyboard')
    const undo = {type:'undoPluginAdoption',pluginId:'animation',request:canvasRequest} as const
    await expect(undoPluginAdoption({...undo,request:{...canvasRequest,renderId:'foreign'}},f.projects,f.workflows)).rejects.toThrow()
    const removed = await undoPluginAdoption(undo,f.projects,f.workflows)
    expect(removed.nodeId).toBe(adoptedCanvas.nodeId)
    expect(await undoPluginAdoption(undo,f.projects,f.workflows)).toEqual(removed)
    expect((await f.workflows.getWorkflow(workflow.id)).nodes).toEqual(workflow.nodes)
    expect(await service.adopt(canvasRequest)).toEqual(adoptedCanvas)
    expect((await f.workflows.getWorkflow(workflow.id)).nodes).toEqual(workflow.nodes)
    await expect(service.adopt({ operationId: 'adopt-chat', renderId: render.id, target: { kind: 'chat', workspaceItemId: chat.workspaceItemId } })).rejects.toThrow('Canvas or Storyboard')
    expect(await f.archive.listImportedChatHistory(chat.workspaceItemId)).toEqual([])
    const target = { bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }, adoptedCell = await service.adopt({ operationId: 'adopt-storyboard', renderId: render.id, target: { kind: 'storyboard', target, expectedValueRevision: cell.valueRevision, role: 'reference_image' } }); expect(adoptedCell.cellId).toBe(cell.cellId)
    const savedCell = await f.store.workbench({ type: 'getStoryboardCell', input: { target } }); expect(savedCell.valueRevision).toBeGreaterThan(cell.valueRevision); const versions = await f.store.workbench({ type: 'listStoryboardCellVersions', input: target }); expect(versions.some(version => version.mediaSource?.contentId === original.id)).toBe(true)
    expect(await f.projects.list('task', project.projectId)).toHaveLength(2); expect(network).not.toHaveBeenCalled(); expect(f.neverExecute).not.toHaveBeenCalled()
    const output = resolve('../../output/creative-harness/animation'); await mkdir(output, { recursive: true }); await writeFile(join(output, 'adoption-acceptance.json'), JSON.stringify({ status: 'Passed', targets: ['Canvas permanent asset node', 'Chat adoption refused', 'Storyboard exact cell'], lostGraphAcknowledgementRecovered: true, originalHash: original.sha256, supplierCalls: 0, receipts: [adoptedCanvas, adoptedCell] }, null, 2))
  }, 30000)
})


it('cold opens both offline project copies, keeps historical candidates and never replays the old ledger', async () => {
  const source = await createLegacyProjectFixture()
  const root = await mkdtemp(join(dirname(source.profile), 'migration-'))
  const migration = await LegacyMigration.open(root)
  try {
    for (const original of [source.a, source.b]) {
      const before = await captureLegacySource(source, original.projectId)
      const { destination, receipt } = await migration.copy(source, original.projectId)
      expect(receipt.pending).toEqual(before.pending)
      const f = await setup()
      await f.archive.openFile({ operationId: 'cold', source: destination })
      const tasks = await f.projects.list('task', receipt.projectId)
      expect(tasks).toHaveLength(original === source.a ? 2 : 1)
      expect(tasks.every(t => t.value.taskKind === 'canvas')).toBe(true)
      const records = await f.projects.list('document', receipt.projectId)
      expect(records.every(r => r.value.documentKind === 'legacy_project_history')).toBe(true)
      expect(JSON.stringify(records)).not.toMatch(/remote-only|local-only|providerTaskId|private-run-/u)
      expect(JSON.stringify(records)).toContain(original === source.a ? 'reconcile-original' : 'unknown-no-retry')
      expect(JSON.stringify(records).includes('private-a-draft')).toBe(original === source.a)
      expect(JSON.stringify(records).includes('private-a-message')).toBe(original === source.a)
      const doc = records[0]!
      await expect(f.projects.commit('overwrite', {}, [{ kind: 'document', id: doc.id, projectId: receipt.projectId,
        expectedRevision: doc.revision, value: { text: 'changed' } }], {})).rejects.toThrow(/history/i)
      for (const board of [original.main, ...(original.other ? [original.other] : [])]) {
        const next = await f.workflows.getWorkflow(receipt.idMap[`workflow:${board.graph.id}`]!)
        expect(next.projectId).toBe(receipt.idMap[`board:${board.id}`])
        expect(next.nodes.map(n => n.id)).toEqual(board.graph.nodes.map(n => n.id))
        expect(next.edges).toEqual(board.graph.edges)
        const originalNode = next.nodes[0]
        expect(originalNode?.type).toBe('compatibility')
        if (originalNode?.type !== 'compatibility') throw new Error('Expected a non-executable historical node')
        expect(originalNode.data.archive.originalType).toBe('video_generation')
        expect(originalNode.data.archive.payload.data).toMatchObject({ generationMode: board === original.main ? 'first_last_frame' : 'extend',
          prompt: original === source.a ? 'private-a' : 'private-b' })
        expect((await f.store.readAtomicProjection(next.id)).runs).toHaveLength(0)
      }
      if (original === source.a) {
        const book = await f.store.workbench({ type: 'getStoryboardBook', input: { bookId: source.sharedBook } })
        expect(book.book.bookId).toBe(source.sharedBook)
        for (const asset of source.data.imageArtifacts) {
          const item = await f.managed.resolve(receipt.idMap[`candidate:${asset.id}`]!)
          expect(await readFile(item.filePath)).toEqual(await readFile(asset.filePath))
        }
      }
      expect(f.neverExecute).not.toHaveBeenCalled()
      const saved = await f.archive.saveFile({ projectId: receipt.projectId, operationId: 'resave', destination })
      expect(saved.originalCount).toBe(original === source.a ? 2 : 0)
      const edited = await readFile(destination)
      expect((await migration.returnToOriginal(source, original.projectId)).phase).toBe('original')
      await expect(migration.copy(source, original.projectId)).rejects.toThrow(/changed/)
      expect(await readFile(destination)).toEqual(edited)
      expect(await captureLegacySource(source, original.projectId)).toEqual(before)
    }
  } finally { migration.close() }
}, 30000)
