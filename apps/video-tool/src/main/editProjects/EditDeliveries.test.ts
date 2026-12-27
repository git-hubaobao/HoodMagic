import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rmdir, stat, symlink, unlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createCanvasPrimaryWorkflow, type WorkflowEditSequenceNode } from '@hoodmagic/video-core'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { CanvasPlanResult } from '../../shared/creative/canvasPlan'
import { inspectMp4Video } from '../assets/VideoInputMediaFacts'
import { CreativeProjectService } from '../creative/CreativeProjectService'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { bundledVideoTranscoder } from '../videos/videoPreviewProxy'
import { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { resolveCanvasIntentScope } from '../workflows/CanvasIntentScope'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { boardDeliveries, checkDeliveries, projectPublisher, readDeliveries, saveDeliveries } from './EditDeliveries'
import { EditProjectMedia } from './EditProjectMedia'
import { EditProjectService } from './EditProjectService'

const tmp = resolve('../../tmp')
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const cleanup: Array<() => Promise<void>> = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
let video: Buffer, other: Buffer

async function fixture() {
  const directory = await mkdtemp(join(tmp, 'edit-deliveries-'))
  const store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
  cleanup.push(() => store.close())
  const data = new VideoToolDataStore(join(directory, 'data.json'))
  await data.transact(current => current)
  const forbidden = async (): Promise<never> => { throw new Error('No external services or dialogs') }
  const library = new WorkbenchLibraryService({ dataDirectory: directory, store, readData: () => data.readStrict(),
    transactData: update => data.transact(update), getTextItem: async () => undefined, listCloudConnections: async () => [],
    listControlledArtifacts: async () => [], cloud: { uploadFile: forbidden, headObject: forbidden }, fetchImpl: forbidden,
    dialog: { showOpenDialog: forbidden, showSaveDialog: forbidden, showMessageBox: forbidden } })
  cleanup.push(() => library.dispose())
  await library.initialize()
  const repository = new WorkflowRepository({ dataDirectory: directory })
  const edits = new EditProjectService(directory, repository, undefined, async id => ({ kind: 'video',
    source: { assetId: id, nodeId: id, contentHash: hash(video), durationMs: 1000 } }))
  const node: WorkflowEditSequenceNode = { id: 'timeline', type: 'edit_sequence', position: { x: 0, y: 0 },
    data: { name: 'Opening', sequence: { id: 'legacy', revision: 0, tracks: [{ id: 'picture', kind: 'video', clips: [] }] } } }
  const projects = new CreativeProjectService(store, data)
  const { projectId, sessionId } = await projects.createProject({ operationId: 'project', title: 'Studio', creationMode: 'canvas' }) as
    { projectId: string; sessionId: string }
  const { workspaceItemId: boardId } = await projects.createTask({ operationId: 'board', projectId, sessionId,
    kind: 'canvas', title: 'Cuts' }) as { workspaceItemId: string }
  const workflow = await repository.getPrimaryWorkflow(await projects.canvasWorkflowOwnerId(boardId), (owner, now) => ({
    ...createCanvasPrimaryWorkflow(owner, now), nodes: [node],
  }))
  const adopted = await edits.adoptCanvas({ workflowId: workflow.id, nodeId: node.id, expectedGraphRevision: workflow.revision })
  const { project } = await edits.apply({ type: 'appendAsset', editProjectId: adopted.id, expectedRevision: adopted.revision,
    operationId: 'insert', assetId: 'source' })
  const scope = { projectId, boardId, sessionId, selectionRevision: 0 }
  const graph = await resolveCanvasIntentScope(projects, repository, scope)
  const result: CanvasPlanResult = { ...scope, workflowId: graph.id, workflowRevision: graph.revision, plans: [] }
  const render = join(directory, 'edit-projects', 'render')
  await mkdir(render, { recursive: true })
  const stage = join(await mkdtemp(join(render, 'local-video-')), 'sequence.mp4')
  await writeFile(stage, video)
  const digest = hash(video), contentId = `${digest}.mp4`
  const item = { editProjectId: project.id, revision: project.revision, contentId }
  const publish = projectPublisher(directory, library, store)
  const list = () => boardDeliveries(directory, result, graph, edits, library)
  const index = join(directory, 'edit-projects', 'deliveries.json')
  return { directory, store, library, edits, projects, repository, project, graph, result, render, stage, digest, item, publish, list, index }
}

describe.skipIf(process.platform !== 'win32')('native edit deliveries', () => {
  beforeAll(async () => {
    await mkdir(tmp, { recursive: true })
    const root = await mkdtemp(join(tmp, 'edit-delivery-media-'))
    const generate = async (color: string) => {
      const path = join(root, `${color}.mp4`)
      execFileSync(bundledVideoTranscoder(), ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i',
        `color=${color}:s=64x36:d=1:r=30`, '-c:v', 'libx264', path], { windowsHide: true })
      return readFile(path)
    }
    video = await generate('red'); other = await generate('blue')
  })

  it('publishes the native job from staging and reopens the managed original without the destination', async () => {
    const f = await fixture(), destination = join(f.directory, 'export.mp4')
    const media = new EditProjectMedia(f.edits, f.render, async () => ({ filePath: f.stage }), async () => destination)
    media.bindProjectPublisher(f.publish)
    const job = await media.startExport({ editProjectId: f.project.id, expectedRevision: f.project.revision,
      width: 64, height: 36, frameRate: { numerator: 30, denominator: 1 } })
    if (job.cancelled) throw new Error('Unexpected cancellation')
    await expect.poll(async () => (await media.exportStatus({ editProjectId: f.project.id, jobId: job.job.id })).status,
      { timeout: 15000 }).toBe('complete')
    const bytes = await readFile(destination), contentId = `${hash(bytes)}.mp4`
    await unlink(destination)
    const edits = new EditProjectService(f.directory, new WorkflowRepository({ dataDirectory: f.directory }))
    expect(await boardDeliveries(f.directory, f.result, f.graph, edits, f.library)).toEqual([
      { ...f.item, contentId, name: f.project.name, nodeId: 'timeline', current: true },
    ])
    const original = await f.library.managed.resolve(contentId)
    expect(inspectMp4Video(await readFile(original.filePath))).toMatchObject({ frameCount: 30 })
    const entry = await f.store.workbench({ type: 'findSource', input: { source: { kind: 'managed_file', fileId: contentId } } })
    expect(entry?.placements).toMatchObject([{ scope: { kind: 'local' } }])
  }, 20000)

  it('rejects foreign projects, changed bindings and unowned paths before importing any bytes', async () => {
    const f = await fixture(), imported = vi.spyOn(f.library.managed, 'importFile')
    const dataDirectory = await mkdtemp(join(tmp, 'edit-foreign-'))
    const outside = join(dataDirectory, 'sequence.mp4')
    await writeFile(outside, video)
    const foreign = new EditProjectService(dataDirectory, new WorkflowRepository({ dataDirectory }))
    const otherProject = await foreign.create({ operationId: 'foreign', name: f.project.name })
    await expect(f.publish(otherProject, f.stage, f.digest)).rejects.toThrow()
    await expect(f.publish({ ...f.project, canvas: { ...f.project.canvas!, nodeId: 'foreign' } }, f.stage, f.digest)).rejects.toThrow()
    await expect(f.publish(f.project, outside, f.digest)).rejects.toThrow()
    const junction = join(f.render, 'local-video-escape')
    await symlink(dataDirectory, junction, 'junction')
    try { await expect(f.publish(f.project, join(junction, 'sequence.mp4'), f.digest)).rejects.toThrow() }
    finally { await rmdir(junction) }
    expect(imported).not.toHaveBeenCalled()
    expect(await readDeliveries(f.directory)).toEqual([])
  })

  it('does not register a changed or missing staging file, even as an orphaned managed blob', async () => {
    const f = await fixture()
    await writeFile(f.stage, other)
    await expect(f.publish(f.project, f.stage, f.digest)).rejects.toThrow()
    await unlink(f.stage)
    await expect(f.publish(f.project, f.stage, f.digest)).rejects.toThrow()
    expect(await f.store.workbench({ type: 'getManagedContent', input: { id: `${hash(other)}.mp4` } })).toBeUndefined()
    expect(await readDeliveries(f.directory)).toEqual([])
  })

  it('rejects mismatched session, board, project and managed library domains for same-named projects', async () => {
    const a = await fixture(), b = await fixture()
    await a.publish(a.project, a.stage, a.digest)
    await b.publish(b.project, b.stage, b.digest)
    for (const scope of [{ ...a.result, projectId: b.result.projectId }, { ...a.result, sessionId: b.result.sessionId },
      { ...a.result, boardId: b.result.boardId }, { ...a.result, selectionRevision: 1 }]) {
      await expect(resolveCanvasIntentScope(a.projects, a.repository, scope)).rejects.toThrow()
    }
    expect(await boardDeliveries(a.directory, a.result, a.graph, a.edits, b.library)).toEqual([])
    expect(await boardDeliveries(a.directory, a.result, a.graph, b.edits, a.library)).toEqual([])
    await expect(projectPublisher(a.directory, a.library, b.store)(a.project, a.stage, a.digest)).rejects.toThrow()
    expect(await a.list()).toMatchObject([a.item])
    expect(await b.list()).toMatchObject([b.item])
  })

  it('scopes reads to the exact workflow, owner, edit node and legacy revision before resolving media', async () => {
    const f = await fixture()
    await f.publish(f.project, f.stage, f.digest)
    const resolveOriginal = vi.spyOn(f.library.managed, 'resolve')
    const node = f.graph.nodes[0] as WorkflowEditSequenceNode
    for (const graph of [{ ...f.graph, id: 'other' }, { ...f.graph, revision: f.graph.revision + 1 },
      { ...f.graph, projectId: 'other' }, { ...f.graph, nodes: [{ ...node, id: 'other' }] },
      { ...f.graph, nodes: [{ ...node, data: { ...node.data, sequence: { ...node.data.sequence, revision: 9 } } }] }]) {
      expect(await boardDeliveries(f.directory, f.result, graph, f.edits, f.library)).toEqual([])
    }
    expect(resolveOriginal).not.toHaveBeenCalled()
    expect(await f.list()).toHaveLength(1)
  })

  it('hides same-size tampering after a warm read and never falls back to the stage on loss', async () => {
    const f = await fixture()
    await f.publish(f.project, f.stage, f.digest)
    const { filePath } = await f.library.managed.resolve(f.item.contentId)
    expect(await f.list()).toHaveLength(1)
    const corrupt = Buffer.from(video); corrupt[0] = 255
    await writeFile(filePath, corrupt)
    expect(await f.list()).toEqual([])
    await unlink(filePath)
    expect(await f.list()).toEqual([])
    expect(await readDeliveries(f.directory)).toEqual([f.item])
  })

  it('can re-publish missing bytes from a verified new stage, but never repairs on a read', async () => {
    const f = await fixture()
    await f.publish(f.project, f.stage, f.digest)
    const { filePath } = await f.library.managed.resolve(f.item.contentId)
    await unlink(filePath)
    expect(await f.list()).toEqual([])
    await expect(readFile(filePath)).rejects.toMatchObject({ code: 'ENOENT' })
    const replacement = join(await mkdtemp(join(f.render, 'local-video-')), 'sequence.mp4')
    await writeFile(replacement, video)
    await f.publish(f.project, replacement, f.digest)
    expect(await f.list()).toMatchObject([{ ...f.item, current: true }])
    expect(hash(await readFile(filePath))).toBe(f.digest)
  })

  it('keeps old versions labelled, never regresses a newer export and allows different output specs', async () => {
    const f = await fixture()
    const { project } = await f.edits.apply({ type: 'patch', operationId: 'trim', expectedRevision: f.project.revision,
      editProjectId: f.project.id, edits: [{ clipId: f.project.sequence.tracks[0]!.clips[0]!.id, outMs: 500 }] })
    await f.publish(f.project, f.stage, f.digest)
    expect(await f.list()).toMatchObject([{ ...f.item, current: false }])
    await f.publish(project, f.stage, f.digest)
    const stage = join(await mkdtemp(join(f.render, 'local-video-')), 'sequence.mp4')
    await writeFile(stage, other)
    await f.publish(project, stage, hash(other))
    await f.publish(f.project, f.stage, f.digest)
    expect(await f.list()).toMatchObject([{ revision: project.revision, contentId: `${hash(other)}.mp4`, current: true }])
  })

  it('serializes duplicate callbacks across publishers without reimport, notification or index churn', async () => {
    const f = await fixture(), notify = vi.spyOn(f.library, 'notifyContentPublished'), imported = vi.spyOn(f.library.managed, 'importFile')
    const retry = projectPublisher(f.directory, f.library, f.store)
    await Promise.all([f.publish(f.project, f.stage, f.digest), retry(f.project, f.stage, f.digest)])
    const before = await stat(f.index, { bigint: true })
    await unlink(f.stage)
    await retry(f.project, f.stage, f.digest)
    expect(await stat(f.index, { bigint: true })).toMatchObject({ ino: before.ino, mtimeNs: before.mtimeNs })
    expect(imported).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledTimes(1)
    expect(await readDeliveries(f.directory)).toEqual([f.item])
  })

  it('rejects conflicting restores, duplicate rows, future revisions and extra index fields', async () => {
    const f = await fixture()
    await f.publish(f.project, f.stage, f.digest)
    await saveDeliveries(f.directory, [f.item], true)
    const future = { ...f.item, revision: f.item.revision + 1 }
    await expect(saveDeliveries(f.directory, [future], true)).rejects.toThrow()
    expect(() => checkDeliveries([future], [f.project])).toThrow()
    expect(await readDeliveries(f.directory)).toEqual([f.item])
    await writeFile(f.index, JSON.stringify([future]))
    expect(await f.list()).toEqual([])
    await writeFile(f.index, JSON.stringify([f.item, f.item]))
    await expect(readDeliveries(f.directory)).rejects.toThrow()
    expect(await f.list()).toEqual([])
    const tampered = JSON.stringify([{ ...f.item, path: f.stage }])
    await writeFile(f.index, tampered)
    await expect(readDeliveries(f.directory)).rejects.toThrow()
    expect(await f.list()).toEqual([])
    await expect(f.publish(f.project, f.stage, f.digest)).rejects.toThrow()
    expect(await readFile(f.index, 'utf8')).toBe(tampered)
  })
})

it('merges concurrent receipts by edit identity, even when their originals are shared', async () => {
  await mkdir(tmp, { recursive: true })
  const directory = await mkdtemp(join(tmp, 'edit-delivery-index-'))
  await mkdir(join(directory, 'edit-projects'))
  const first = { editProjectId: `edit-${'a'.repeat(64)}`, revision: 3, contentId: `${'c'.repeat(64)}.mp4` }
  const second = { ...first, editProjectId: `edit-${'b'.repeat(64)}`, revision: 0 }
  await Promise.all([saveDeliveries(directory, [first]), saveDeliveries(directory, [second])])
  await saveDeliveries(directory, [{ ...first, revision: 2 }])
  expect(await readDeliveries(directory)).toEqual([first, second])
  await expect(saveDeliveries(directory, [first], true)).rejects.toThrow()
  await saveDeliveries(directory, [first, second], true)
  expect(await readDeliveries(directory)).toEqual([first, second])
})
