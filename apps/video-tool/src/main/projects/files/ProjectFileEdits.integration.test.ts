import { attachEdit } from '../../plugins/AttachEdit'
import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createDefaultVideoToolData } from '@hoodmagic/storage'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import sharp from 'sharp'
import { afterEach, expect, it, vi } from 'vitest'
import { CreativeProjectArchive } from '../../creative/CreativeProjectArchive'
import { CreativeProjectService } from '../../creative/CreativeProjectService'
import { EditProjectAssets } from '../../editProjects/EditProjectAssets'
import { EditProjectService } from '../../editProjects/EditProjectService'
import { generationStoragePaths } from '../../features/generation/sqlite/GenerationStoragePaths'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { WorkbenchLibraryService } from '../../workbench/library/WorkbenchLibraryService'
import { createWorkbenchProjectRuntime } from '../../workbench/projects/WorkbenchProjectRuntime'
import { WorkflowRepository } from '../../workflows/workflowRepository'

const close: (() => Promise<void>)[] = []
afterEach(async () => { for (const dispose of close.splice(0).reverse()) await dispose() })

// Real file, managed content, SQLite and workflow paths; no providers or user profile.
async function isolatedProfile() {
  const tmp = resolve('../../tmp'); await mkdir(tmp, { recursive: true })
  const root = await mkdtemp(join(tmp, 'c1-edits-archive-')), directory = join(root, 'profile')
  const storage = generationStoragePaths(directory); await mkdir(storage.storageRoot, { recursive: true })
  const store = new SqliteGenerationRepository(storage.databasePath); close.push(() => store.close())
  let data = createDefaultVideoToolData()
  const dataStore = { read: async () => data, transact: async (update: (value: typeof data) => typeof data) => { data = update(data); return data } }
  const projects = new CreativeProjectService(store, dataStore), graph = new WorkflowRepository({ dataDirectory: directory })
  const denied = vi.fn(async (): Promise<never> => { throw new Error('unexpected external operation') })
  const dialog = { showOpenDialog: denied, showSaveDialog: denied, showMessageBox: denied }
  const common = { dataDirectory: directory, store, readData: dataStore.read, transactData: dataStore.transact, dialog }
  const library = new WorkbenchLibraryService({ ...common, listCloudConnections: async () => [], listControlledArtifacts: async () => [],
    getTextItem: async () => undefined, cloud: { uploadFile: denied, headObject: denied }, fetchImpl: denied })
  close.push(() => library.dispose())
  const assets = new EditProjectAssets({ directory, library: async () => library, chooseFiles: denied })
  const edits = new EditProjectService(directory, graph, undefined, undefined, assets)
  const runtime = createWorkbenchProjectRuntime({ ...common, managed: library.managed, getWorkflow: id => graph.getWorkflow(id),
    snapshotEditProjects: (workflow, node) => edits.forCanvasCapture(workflow, node), getProjection: id => store.readAtomicProjection(id),
    applyCommand: denied, documents: {} as never, annotations: {} as never })
  close.push(() => runtime.dispose())
  const core = { getGenerationStorageRuntime: () => ({ readModel: store }), getVideoToolDataDir: () => directory,
    readVideoToolData: dataStore.read, getVideoToolDataStore: () => dataStore, getWorkbenchLibraryService: () => library,
    getWorkbenchProjectRuntime: () => runtime, getVideoAnnotationService: () => ({}) }
  const archive = new CreativeProjectArchive({ core: core as never, workflows: { getWorkflowRepository: () => graph } as never,
    projects, dialog, animation: { list: async () => [] } as never, chatText: {} as never })
  return { archive, projects, edits, graph, root, assets, denied }
}

it('round-trips a trashed, restored and purged standalone edit across successive saves', async () => {
  const f = await isolatedProfile()
  const parent = await f.projects.createProject({ operationId: 'new', title: 'Synthetic', creationMode: 'canvas' }) as { projectId: string; sessionId: string }
  const { projectId } = parent
  const task = await f.projects.createTask({ ...parent, operationId: 'board', title: 'Board', kind: 'canvas' }) as { workspaceItemId: string }
  await f.graph.getPrimaryWorkflow(task.workspaceItemId, createCanvasPrimaryWorkflow)
  const edit = await f.edits.create({ operationId: 'create', name: 'Standalone' })
  let expectedRevision = edit.revision
  for (const action of ['trash', 'restore', 'trash', 'purge'] as const) {
    const operationId = action + expectedRevision
    await f.edits.lifecycle({ action, editProjectId: edit.id, expectedRevision, operationId })
    const destination = join(f.root, 'standalone.hoodcreative')
    await f.archive.saveFile({ projectId, operationId: 'save-' + operationId, destination })
    const reopened = await isolatedProfile()
    await reopened.archive.openFile({ operationId: 'open', source: destination })
    expect(await reopened.edits.list(true)).toEqual(await f.edits.list(true))
    expect(await reopened.edits.list()).toHaveLength(action === 'restore' ? 1 : 0)
    expect(await reopened.edits.list(true)).toHaveLength(action === 'purge' ? 0 : 1)
    expectedRevision++
  }
}, 15000)

it('saves, copies and reopens an attached native timeline with its real synthetic original and a working undo stack', async () => {
  const f = await isolatedProfile()
  const parent = await f.projects.createProject({ operationId: 'new', title: 'Synthetic', creationMode: 'canvas' }) as { projectId: string; sessionId: string }
  const task = await f.projects.createTask({ ...parent, operationId: 'board', title: 'Board', kind: 'canvas' }) as { workspaceItemId: string }
  const workflow = await f.graph.getPrimaryWorkflow(task.workspaceItemId, (owner, now) => ({ ...createCanvasPrimaryWorkflow(owner, now), nodes: [{
    type: 'edit_sequence', id: 'cut', position: { x: 10, y: 20 }, data: { name: 'Recovery', sequence: {
      id: 'legacy', revision: 0, tracks: [{ id: 'picture', kind: 'video', clips: [] }],
    } },
  }] }))
  const png = join(f.root, 'synthetic.png')
  await sharp({ create: { width: 12, height: 8, channels: 3, background: 'blue' } }).png().toFile(png)
  const created = await f.edits.create({ name: 'Native', operationId: 'create' })
  const request = { editProjectId: created.id, operationId: 'import', expectedRevision: 0 }
  const add = (await f.assets.importFiles({ files: [png] }))!
  await f.edits.mutateAssets(request, { ...request, type: 'importAssets' }, () => {}, async () => ({ add }))
  await f.edits.apply({ ...request, operationId: 'place', expectedRevision: 1, type: 'timeline', edit: { kind: 'place',
    assetId: add[0]!.id, trackId: created.sequence.tracks[0]!.id, mode: 'move', startMs: 250 } })
  const live = await f.edits.attachToCanvas({ editProjectId: created.id, expectedRevision: 2, workflowId: workflow.id, nodeId: 'cut', expectedGraphRevision: 0 })
  for (const copy of [false, true]) {
    const out = await isolatedProfile(), destination = join(f.root, copy ? 'copy.hoodcreative' : 'project.hoodcreative')
    const input = { projectId: parent.projectId, operationId: copy ? 'copy' : 'save', destination }
    if (copy) await f.archive.saveCopy(input); else await f.archive.saveFile(input)
    await out.archive.openFile({ operationId: 'open', source: destination })
    const [restored] = await out.edits.list()
    expect(restored).toBeDefined()
    if (copy) {
      expect(restored!.id).not.toBe(live.id)
      expect(restored!.canvas!.workflowId).not.toBe(workflow.id)
    } else expect(restored).toEqual(live)
    const board = await out.graph.getWorkflow(restored!.canvas!.workflowId)
    expect(board.nodes[0]).toMatchObject({ id: restored!.canvas!.nodeId, data: { editProjectId: restored!.id, sequence: { revision: 0 } } })
    const clip = restored!.sequence.tracks[0]!.clips[0]!
    expect(clip).toMatchObject({ startMs: 250, source: add[0]!.source })
    const original = await out.assets.resolveOriginal(clip.source)
    expect(await readFile(original!.filePath)).toEqual(await readFile(png))
    const undo = await out.edits.apply({ type: 'undo', operationId: 'undo', editProjectId: restored!.id, expectedRevision: 2 })
    expect(undo.project.sequence.tracks[0]!.clips).toEqual([])
    expect(out.denied).not.toHaveBeenCalled()
  }
  expect(f.denied).not.toHaveBeenCalled()
}, 15000)

it('detaches on deletion, saves before any editor read, then reattaches and archives an undone shell without a second alias', async () => {
  const f = await isolatedProfile()
  const parent = await f.projects.createProject({ operationId: 'new', title: 'Synthetic', creationMode: 'canvas' }) as { projectId: string; sessionId: string }
  const board = async (name: string) => {
    const task = await f.projects.createTask({ ...parent, operationId: name, title: name, kind: 'canvas' }) as { workspaceItemId: string }
    return f.graph.getPrimaryWorkflow(task.workspaceItemId, createCanvasPrimaryWorkflow)
  }
  const a = await board('first'), b = await board('second')
  const added = await f.graph.applyCanvasCommand({ workflowId: a.id, expectedGraphRevision: 0, commandId: 'add', operations: [
    { type: 'add_nodes', nodes: [{ type: 'edit_sequence', id: 'cut', position: { x: 10, y: 20 }, data: { name: 'Legacy', sequence: {
      id: 'legacy', revision: 4, tracks: [{ id: 'picture', kind: 'video', clips: [] }],
    } } }] },
  ] })
  const nodeId = added.nodeIdentityAssignments[0]!.permanentNodeId
  const project = await f.edits.adoptCanvas({ nodeId, workflowId: a.id, expectedGraphRevision: added.graphRevision })
  const editProjectId = project.id
  const upgraded = await f.edits.apply({ type: 'timeline', editProjectId, expectedRevision: 4, operationId: 'upgrade',
    edit: { kind: 'track', trackKind: 'subtitle', trackId: 'cc' } })
  const graph = await f.graph.getWorkflow(a.id), old = graph.nodes.find(n => n.id === nodeId)!
  const command = { workflowId: a.id, expectedGraphRevision: graph.revision, commandId: 'delete', operations: [{ type: 'remove_nodes', nodeIds: [nodeId] }] } as const
  const deleted = await f.graph.applyCanvasCommand(command)
  const destination = join(f.root, 'detached.hoodcreative')
  await f.archive.saveFile({ projectId: parent.projectId, operationId: 'save', destination })
  const out = await isolatedProfile()
  await out.archive.openFile({ operationId: 'open', source: destination })
  const { canvas: _canvas, ...standalone } = upgraded.project
  expect(await out.edits.list()).toEqual([standalone])
  const edit = { type: 'timeline', editProjectId, expectedRevision: 5, operationId: 'caption',
    edit: { kind: 'cue', trackId: 'cc', cueId: 'cue', cue: { startMs: 0, endMs: 1500, text: 'Still here' } } } as const
  expect((await out.edits.apply(edit)).project.revision).toBe(6)
  const current = (await f.edits.apply(edit)).project
  const req = { type: 'canvasPlugin', action: 'attach', pluginId: 'editing', operationId: 'attach-second', id: editProjectId,
    boardId: b.projectId, expectedRevision: current.revision, expectedGraphRevision: b.revision } as const
  const linked = await attachEdit(req, b.projectId, f.edits, f.graph)
  expect(await attachEdit(req, b.projectId, f.edits, f.graph)).toEqual(linked)
  const undone = await f.graph.applyCanvasCommand({ workflowId: a.id, expectedGraphRevision: deleted.graphRevision, commandId: 'undo-remove',
    operations: [{ type: 'restore_nodes', nodes: [old] }] })
  expect(undone.workflow.nodes.find(n => n.id === nodeId)?.data).not.toHaveProperty('editProjectId')
  await expect(f.edits.adoptCanvas({ nodeId, workflowId: a.id, expectedGraphRevision: undone.graphRevision })).rejects.toThrow('link_conflict')
  expect((await f.graph.applyCanvasCommand(command)).duplicate).toBe(true)
  expect(await f.edits.get(editProjectId)).toMatchObject({ canvas: { nodeId: linked.nodeId, workflowId: b.id }, sequence: current.sequence })
  const copy = join(f.root, 'rebound.hoodcreative')
  await f.archive.saveCopy({ projectId: parent.projectId, operationId: 'copy', destination: copy })
  const copied = await isolatedProfile()
  const opened = await copied.archive.openFile({ operationId: 'open-copy', source: copy })
  const docs = await copied.edits.list()
  expect(docs).toHaveLength(1)
  expect(docs[0]!.id).not.toBe(editProjectId)
  expect(docs[0]!.sequence.tracks[1]!.cues![0]!.text).toBe('Still here')
  const boards = await Promise.all((await copied.projects.list('task', opened.projectId)).map(t =>
    copied.graph.getWorkflow(createCanvasPrimaryWorkflow(String(t.value.workspaceItemId)).id)))
  const nodes = boards.flatMap(w => w.nodes).filter(n => n.type === 'edit_sequence')
  expect(nodes).toHaveLength(2)
  expect(nodes.filter(n => n.data.editProjectId)).toMatchObject([{ id: docs[0]!.canvas!.nodeId, data: { editProjectId: docs[0]!.id } }])
  const undo = await copied.edits.apply({ type: 'undo', editProjectId: docs[0]!.id, expectedRevision: 6, operationId: 'undo-edit' })
  expect(undo.project.sequence.tracks[1]?.cues ?? []).toEqual([])
  expect(f.denied).not.toHaveBeenCalled()
}, 20000)
