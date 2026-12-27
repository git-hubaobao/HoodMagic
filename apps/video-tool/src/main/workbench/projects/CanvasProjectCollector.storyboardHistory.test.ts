import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import type { GenerationRun } from '@hoodmagic/generation-core'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import type { AtomicGenerationRuntimeProjection } from '../../features/generation/GenerationRuntimeReadModel'
import { registerPortableTransferredHistory } from '../../features/generation/GenerationRuntimeHostPortableTransferredHistory'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { assembleCheckpoint, boardIdentities, jsonEntry, verifyProject, type ProjectCapture } from '../../projects/files/ProjectFileModel'
import { ManagedContentStore } from '../library/ManagedContentStore'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import { CanvasProjectCollector } from './CanvasProjectCollector'
import { allocateProjectIdentities, remapPortableProject } from './PortableProjectIdentityMap'
import { portableCanvasAsWorkflow } from './PortableProjectValidation'
import { validatePortableTransferredHistories } from './PortableTransferredHistory'
import { stageProjectContainer } from './ProjectContainerReader'
import { writeProjectContainer } from './ProjectContainerWriter'

const now = '2026-12-15T01:00:00.000Z'
const nodeId = 'same-video-node'
const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
async function domain(directory: string) {
  await mkdir(directory, { recursive: true })
  const store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
  const managed = new ManagedContentStore(directory, store)
  let closed = false
  const close = async () => { if (!closed) await store.close(); closed = true }
  cleanup.push(close)
  return { directory, store, managed, close }
}

type Domain = Awaited<ReturnType<typeof domain>>
function collect(d: Domain, workflow: WorkflowDocument, projection?: AtomicGenerationRuntimeProjection, video?: string) {
  const data = createDefaultVideoToolData(), workspaceItemId = workflow.projectId
  data.workspaceItems = [{ id: workspaceItemId, workflowOwnerId: workspaceItemId, kind: 'canvas', title: 'Board',
    sortOrder: 0, createdAt: now, updatedAt: now }]
  const unexpected = async (): Promise<never> => { throw new Error('No editor attachment or remote lookup expected') }
  return new CanvasProjectCollector({ dataDirectory: d.directory, store: d.store, managed: d.managed,
    readData: async () => data, getWorkflow: async () => workflow,
    getProjection: async () => projection ?? d.store.readAtomicProjection(workflow.id),
    resolveArtifact: async () => video ? { kind: 'file', filePath: video, name: 'Result.mp4' } : unexpected(),
    resolveImageArtifact: unexpected, resolveVideoTask: unexpected, captureInput: unexpected,
  }).collect({ workspaceItemId, operationId: randomUUID(), expectedRevision: workflow.revision })
}

async function fixture(foreign = false) {
  const base = resolve('../../tmp/detached-shot-history')
  await mkdir(base, { recursive: true })
  const root = await mkdtemp(join(base, 'case-')), d = await domain(join(root, 'source'))
  const image = join(root, 'frame.png'), video = join(root, 'result.mp4')
  await writeFile(image, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'))
  // Container header fixture; tests byte preservation, not playback.
  await writeFile(video, Buffer.from('000000186674797069736f6d0000000069736f6d69736f32000000086d646174', 'hex'))
  const { content } = await d.managed.importFile(image), result = await d.managed.importFile(video)
  const workflow = createPrimaryWorkflow('source-board'), workflowId = workflow.id
  workflow.edges = []
  workflow.nodes = [{ id: nodeId, type: 'video_generation', position: { x: 0, y: 0 }, data: { label: 'Video', prompt: 'New draft',
    generationMode: 'reference', resolution: '720p', ratio: '16:9', duration: 5, generateAudio: false,
    enableWebSearch: false, watermark: false, returnLastFrame: false } }]
  const create = (title: string) => d.store.workbench({ type: 'createStoryboardBook', input: { commandId: title, title } })
  const { book, rows } = await create('Retained')
  await create('Unrelated')
  const bookId = book.bookId, rowId = rows[0]!.rowId, snapshotId = 'frozen-shot', semanticHash = 'd'.repeat(64)
  const source = { kind: 'workbench_content', contentId: content.id, bookId, rowId, snapshotId, ownerNodeId: nodeId }
  const facts = { origin: 'storyboard', contentIdentity: `sha256:${content.sha256}`, contentHash: content.sha256,
    mediaKind: 'image', role: 'reference_image', order: 0 }
  const ref = { ...source, ...facts }
  const graph = { workflowId, targetNodeId: nodeId, storyboard: { bookId, rowId, snapshotId, semanticHash },
    references: [{ ...facts, sourceNodeId: 'removed-source', source }], prompt: { text: 'Old prompt', sourceNodeId: 'removed-source' } }
  await d.store.workbench({ type: 'putStoryboardShotSnapshot', input: { snapshotId, bookId, rowId, semanticHash,
    acceptedRevisions: { structure: book.structureRevision, defaults: book.defaultsRevision }, compilerVersion: 'storyboard-shot/1',
    contentIds: [content.id], snapshot: { canvasOwner: { workflowId: foreign ? 'other-workflow' : workflowId, nodeId }, graph } } })
  const owner = { kind: 'canvas' as const, workspaceItemId: workflow.projectId, workflowId, nodeId }
  const run: GenerationRun = { id: 'success', commandId: 'submit', commandFingerprint: 'fingerprint', workflowId, nodeId,
    owner, submittedBy: 'user', mediaKind: 'video', status: 'succeeded', artifactIds: ['clip'], revision: 1,
    expectedNodeRevision: 0, submissionSequence: 1, acceptedAt: now, updatedAt: now, graphSnapshot: graph,
    inputSnapshot: { prompt: 'Old prompt', references: [ref] }, configurationSnapshot: {} }
  const unknown: GenerationRun = { ...run, id: 'unknown', commandId: 'timeout', submissionSequence: 2,
    status: 'submission_unknown', artifactIds: [], inputSnapshot: {}, configurationSnapshot: { nested: [[ref]] } }
  const projection: AtomicGenerationRuntimeProjection = { watermark: 1, runs: [run, unknown], selections: [{
    id: 'selected', workflowId, nodeId, policy: 'pinned', availability: 'available', revision: 1, hasNewerVersion: false,
    runId: run.id, artifactId: 'clip', submissionSequence: 1, acceptedAt: now, updatedAt: now }],
    artifacts: [{ id: 'clip', workflowId, nodeId, runId: run.id, availability: 'available', mediaKind: 'video',
      role: 'primary', isPrimary: true, outputIndex: 0, contentIdentity: `sha256:${result.content.sha256}`, metadata: {},
      locator: { kind: 'controlled_local', url: 'hoodmagic-media://artifact/clip' }, createdAt: now }] }
  return { root, d, content, video, workflow, projection, ref, run, unknown, owner, graph }
}

it.each([false, true])('round trips a detached history through a verified project, fresh SQLite, restart and recapture (copy=%s)', async copy => {
  const f = await fixture(), item = f.workflow.projectId
  const board = await collect(f.d, f.workflow, f.projection, f.video)
  expect(board.bundle.storyboards?.books.map(b => b.document.book.title)).toEqual(['Retained'])
  expect(board.bundle.inputs).toMatchObject([{ kind: 'transfer_original', inputId: f.content.id }])
  const original = board.entries.find(entry => entry.path === `blobs/${f.content.id}`)!
  const capture: ProjectCapture = { boards: new Map([[item, board]]), entries: [original], payload: {
    version: 1, project: { title: 'Project', sourceId: 'project', creationMode: 'canvas', brief: '' },
    tasks: [{ id: 'task', workspaceItemId: item, sourceWorkflowId: f.workflow.id, kind: 'canvas', title: 'Board', sortOrder: 0, canvasPath: 'canvases/canvas-0' }],
    sessions: [{ id: 'session', projectId: 'project', kind: 'session', revision: 1, createdAt: now, updatedAt: now,
      value: { title: 'Main', workspaceId: 'workspace', role: 'primary', messages: [], draft: '' } }],
    library: { folders: [], entries: [], placements: [] }, directors: [], animations: [], documents: [], links: [], workHistory: [],
    storyboards: board.bundle.storyboards!, originals: [{ contentId: f.content.id, path: original.path, sha256: original.sha256,
      mimeType: f.content.mimeType, name: f.content.originalName, sizeBytes: original.sizeBytes }],
  } }
  const { payload, entries } = await assembleCheckpoint(capture, copy, id => f.d.managed.resolve(id))
  const manifest = { format: 'hoodmagic-creative', version: 2, projectSchema: 1, projectId: payload.project.sourceId,
    generation: 1, fileId: randomUUID(), packageId: randomUUID(), createdAt: now,
    files: entries.map(({ path, sizeBytes, sha256 }) => ({ path, sizeBytes, sha256 })) }
  const destination = join(f.root, 'archive.hoodcreative')
  await writeProjectContainer({ destination, format: 'zip', entries: [...entries, jsonEntry('manifest.json', manifest)], protectedDataDirectory: f.d.directory })
  await f.d.close()
  const staged = await stageProjectContainer(destination, join(f.root, 'staging'))
  cleanup.push(() => staged.dispose())
  const verified = await verifyProject(staged), task = verified.payload.tasks[0]!, workspaceItemId = task.workspaceItemId
  const bundle = verified.boards.get(workspaceItemId)!, ids = boardIdentities(bundle, workspaceItemId)
  const mapped = remapPortableProject(bundle, ids), workflow = portableCanvasAsWorkflow(mapped.canvas, ids, now)
  const next = await domain(join(f.root, 'destination'))
  for (const [path, file] of staged.files) if (path.startsWith('canvases/canvas-0/blobs/')) await next.managed.importFile(file.filePath)
  await next.store.workbench({ type: 'importStoryboardPortable', input: { operationId: 'books', document: verified.payload.storyboards } })
  const op = await next.store.workbench({ type: 'beginOperation', input: { id: 'install', kind: 'project_import',
    state: 'allocating', fingerprint: workbenchFingerprint('install'), privateData: {}, publicResult: {} } })
  await next.store.workbench({ type: 'putImportedSnapshots', input: { operationId: op.id, snapshots: mapped.results } })
  const publishing = await next.store.workbench({ type: 'updateOperation', input: { id: op.id, expectedRevision: op.revision,
    state: 'publishing', privateData: {}, publicResult: {} } })
  await next.store.workbench({ type: 'commitImportedPublication', input: { operationId: op.id, expectedRevision: publishing.revision,
    publicResult: { workspaceItemId, workflowId: ids.workflowId } } })
  await registerPortableTransferredHistory({ commandId: 'restore', workflow, workspaceItemId, results: mapped.results,
    histories: mapped.transferredHistories! }, { store: next.store, assertAccepting() {}, notifyRunUpdated() {},
    getWorkflow: async () => workflow, ids: { nextId: () => randomUUID() }, clock: { now: () => now } })
  await next.close()
  const cold = await domain(next.directory)
  const saved = await collect(cold, workflow)
  expect(saved.bundle.canvas.nodes).toHaveLength(1)
  expect(saved.bundle.canvas.nodes[0]!.data).not.toHaveProperty('storyboardInput')
  expect(saved.bundle.transferredHistories).toEqual(mapped.transferredHistories)
  expect(saved.bundle.storyboards).toEqual(verified.payload.storyboards)
  const frozen = saved.bundle.storyboards!.books[0]!.snapshots[0]!
  expect(frozen.snapshot.canvasOwner).toEqual({ nodeId: workflow.nodes[0]!.id, workflowId: workflow.id })
  expect(frozen.snapshotId === f.ref.snapshotId).toBe(!copy)
  expect(workflow.id === f.workflow.id).toBe(!copy)
  expect(saved.bundle.transferredHistories![0]).toMatchObject({ selection: { policy: 'pinned' },
    versions: [{ submissionSequence: 1, inputSnapshot: { prompt: 'Old prompt', references: [{ snapshotId: frozen.snapshotId }] } }],
    archivedAttempts: [{ originalStatus: 'submission_unknown', configurationSnapshot: { nested: [[{ snapshotId: frozen.snapshotId }]] } }] })
  const output = saved.bundle.results[0]!.outputs[0]!.content
  if (output.kind !== 'managed') throw new Error('Expected an original')
  expect(await readFile((await cold.managed.resolve(output.contentId)).filePath)).toEqual(await readFile(f.video))
  expect((await cold.store.readAtomicProjection(workflow.id)).runs.every(run => run.purpose === 'result_transfer' && !run.providerBinding)).toBe(true)
})

it('discovers a book from a nested archived configuration alone and rekeys the detached standalone Canvas', async () => {
  const f = await fixture()
  const { bundle } = await collect(f.d, f.workflow, { watermark: 1, runs: [f.unknown], artifacts: [], selections: [] })
  const mapped = remapPortableProject(bundle, allocateProjectIdentities(bundle))
  expect(mapped.transferredHistories![0]).toMatchObject({ versions: [], archivedAttempts: [{
    configurationSnapshot: { nested: [[{ ownerNodeId: mapped.canvas.nodes[0]!.id, snapshotId: mapped.storyboards!.books[0]!.snapshots[0]!.snapshotId }]] },
  }] })
  expect(() => validatePortableTransferredHistories(mapped)).not.toThrow()
})

it.each(['snapshot', 'workspace', 'run', 'accepted graph', 'owner'])('rejects a foreign %s with the same node ID before resolving history bytes', async kind => {
  const f = await fixture(kind === 'snapshot'), resolveOriginal = vi.spyOn(f.d.managed, 'resolve')
  const run = { ...f.unknown }
  if (kind === 'workspace') run.owner = { ...f.owner, workspaceItemId: 'foreign' }
  if (kind === 'run') run.workflowId = 'foreign'
  if (kind === 'accepted graph') run.graphSnapshot = { ...f.graph, workflowId: 'foreign' }
  if (kind === 'owner') run.owner = { ...f.owner, nodeId: 'foreign' }
  await expect(collect(f.d, f.workflow, { watermark: 1, runs: [run], artifacts: [], selections: [] }))
    .rejects.toMatchObject({ code: 'project_history_owner_invalid' })
  expect(resolveOriginal).not.toHaveBeenCalled()
})
