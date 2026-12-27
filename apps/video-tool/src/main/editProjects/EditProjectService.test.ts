import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createCanvasPrimaryWorkflow, type WorkflowEditSequenceNode, type WorkflowVideoAssetNode } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { EditProjectService } from './EditProjectService'

const asset = (id: string): WorkflowVideoAssetNode => ({ id, type: 'video_asset', position: { x: 0, y: 0 }, data: {
  assetId: `asset-${id}`, assetUrl: `hoodmagic-test://videos/${id}`, name: id, status: 'Active', namespace: 'hoodmagic',
} })
const sources = [asset('one'), asset('two')]
const clips = sources.map((node, index) => ({ id: `clip-${node.id}`, startMs: index * 900, inMs: 100, outMs: index ? 1500 : 1000, muted: Boolean(index),
  source: { nodeId: node.id, assetId: node.data.assetId, contentHash: (index ? 'b' : 'a').repeat(64), durationMs: 2000 } }))
const timeline: WorkflowEditSequenceNode = { id: 'timeline', type: 'edit_sequence', position: { x: 200, y: 0 }, data: {
  name: 'Opening', sequence: { id: 'legacy-sequence', revision: 4, tracks: [{ id: 'picture', kind: 'video', clips }] },
} }
const edges = sources.map((node, order) => ({ id: `edge-${node.id}`, sourceNodeId: node.id, sourceHandle: 'video' as const,
  targetNodeId: timeline.id, targetHandle: 'sequenceMedia' as const, order }))
const getTimeline = (nodes: readonly unknown[]) => nodes.find(node => (node as WorkflowEditSequenceNode).id === timeline.id) as WorkflowEditSequenceNode

async function fixture(node = timeline) {
  const temp = resolve('../../tmp')
  await mkdir(temp, { recursive: true })
  const directory = await mkdtemp(join(temp, 'edit-projects-'))
  const graph = new WorkflowRepository({ dataDirectory: directory })
  const workflow = await graph.getPrimaryWorkflow('existing-canvas', (ownerId, now) => ({
    ...createCanvasPrimaryWorkflow(ownerId, now), nodes: [...sources, node], edges,
  }))
  return { directory, graph, workflow, service: new EditProjectService(directory, graph),
    adopt: { workflowId: workflow.id, nodeId: node.id, expectedGraphRevision: workflow.revision } }
}

describe('independent edit projects', () => {
  it('persists trash, protects linked timelines and rejects stale purge after restore', async () => {
    const f = await fixture()
    const p = await f.service.create({operationId:'independent',name:'Work'})
    const change = (action:'trash'|'restore'|'purge',expectedRevision:number,editProjectId=p.id) =>
      f.service.lifecycle({action,editProjectId,expectedRevision,operationId:action+'-'+expectedRevision})
    await expect(change('purge',0)).rejects.toThrow()
    await change('trash',0)
    await change('trash',0)
    const reopened = new EditProjectService(f.directory,f.graph)
    expect(await reopened.list()).toHaveLength(0)
    expect((await reopened.list(true))[0]?.deletedAt).toBeTruthy()
    await expect(reopened.get(p.id)).rejects.toThrow()
    await change('restore',1)
    await expect(change('purge',1)).rejects.toThrow()
    expect((await reopened.get(p.id)).revision).toBe(2)
    await change('trash',2)
    await change('purge',3)
    expect(await reopened.list(true)).toHaveLength(0)
    const linked = await f.service.adoptCanvas(f.adopt)
    await expect(change('trash',linked.revision,linked.id)).rejects.toThrow('linked')
  })
  it('creates a project without a Canvas and reopens it in another service; creation identity cannot be reused for a different name', async () => {
    const f = await fixture()
    const created = await f.service.create({ operationId: 'create-empty', name: '  Interview  ' })
    const cold = new EditProjectService(f.directory, new WorkflowRepository({ dataDirectory: f.directory }))
    expect(created).toMatchObject({ name: 'Interview', revision: 0, sequence: { id: created.id, revision: 0, tracks: [{ kind: 'video', clips: [] }] } })
    expect(created.canvas).toBeUndefined()
    expect(await cold.list()).toEqual([created])
    expect(await cold.create({ operationId: 'create-empty', name: 'Interview' })).toEqual(created)
    await expect(cold.create({ operationId: 'create-empty', name: 'Different' })).rejects.toThrow('identity_conflict')
  })

  it('cold reopens an adopted graph and independently persisted edit; never rewrites old sequence or edges', async () => {
    const f = await fixture()
    const notices: number[] = []
    f.service.observe(project => notices.push(project.revision))
    const [a, b] = await Promise.all([f.service.adoptCanvas(f.adopt), f.service.adoptCanvas(f.adopt)])
    expect(a).toEqual(b)
    expect(a.sequence.tracks).toEqual(timeline.data.sequence.tracks)
    const coldGraph = new WorkflowRepository({ dataDirectory: f.directory })
    const linked = await coldGraph.getWorkflow(f.workflow.id)
    expect(linked.revision).toBe(f.workflow.revision + 1)
    expect(linked.edges).toEqual(f.workflow.edges)
    expect(getTimeline(linked.nodes).data).toEqual({ ...timeline.data, editProjectId: a.id })
    const request = { editProjectId: a.id, operationId: 'swap', expectedRevision: a.revision,
      type: 'reorder', clipIds: ['clip-two', 'clip-one'] } as const
    const result = await f.service.apply(request)
    expect(result.project.sequence.tracks[0]!.clips).toEqual([{ ...clips[1], startMs: 0 }, { ...clips[0], startMs: 1400 }])
    const cold = new EditProjectService(f.directory, coldGraph)
    expect(await cold.adoptCanvas(f.adopt)).toEqual(result.project)
    expect(await cold.getOperation({ editProjectId: a.id, operationId: request.operationId })).toEqual(result.receipt)
    expect(notices).toEqual([a.revision, result.project.revision])
  })

  it('recovers both interruption windows without creating a second project', async () => {
    const f = await fixture()
    const recordNames = async () => (JSON.parse(await readFile(join(f.directory, 'edit-projects', 'projects.json'), 'utf8')) as { projects: { id: string }[] }).projects.map(item => item.id)
    const beforeGraphCommit = new EditProjectService(f.directory, {
      getWorkflow: f.graph.getWorkflow.bind(f.graph),
      adoptEditProject: (_request, prepare) => f.graph.adoptEditProject(f.adopt, async (workflow, node) => {
        await prepare(workflow, node)
        throw new Error('simulated interruption before linking')
      }),
    })
    await expect(beforeGraphCommit.adoptCanvas(f.adopt)).rejects.toThrow('before linking')
    const pendingIds = await recordNames()
    expect(pendingIds).toHaveLength(1)
    expect(await f.service.list()).toEqual([])
    expect(getTimeline((await f.graph.getWorkflow(f.workflow.id)).nodes).data).toEqual(timeline.data)
    const afterGraphCommit = new EditProjectService(f.directory, {
      getWorkflow: f.graph.getWorkflow.bind(f.graph),
      adoptEditProject: async (request, prepare) => {
        await f.graph.adoptEditProject(request, prepare)
        throw new Error('simulated interruption after linking')
      },
    })
    await expect(afterGraphCommit.adoptCanvas(f.adopt)).rejects.toThrow('after linking')
    const cold = new EditProjectService(f.directory, new WorkflowRepository({ dataDirectory: f.directory }))
    expect((await cold.list()).map(project => project.id)).toEqual(pendingIds)
    expect((await cold.adoptCanvas(f.adopt)).id).toBe(pendingIds[0])
    expect(await recordNames()).toEqual(pendingIds)
  })

  it('checks revision conflicts and operation replays; blocks legacy writes and preserves sequence when a node is removed', async () => {
    const f = await fixture()
    await expect(f.service.adoptCanvas({ ...f.adopt, expectedGraphRevision: f.adopt.expectedGraphRevision + 1 })).rejects.toMatchObject({ name: 'StaleWorkflowRevisionError' })
    const project = await f.service.adoptCanvas(f.adopt)
    const identity = { editProjectId: project.id, operationId: 'trim' }
    const trim = { ...identity, expectedRevision: project.revision, type: 'patch', edits: [{ clipId: 'clip-two', outMs: 1300 }] } as const
    const first = await f.service.apply(trim)
    await expect(f.service.apply({ ...trim, operationId: 'stale' })).rejects.toThrow('revision_conflict')
    await expect(f.service.apply({ ...trim, edits: [{ clipId: 'clip-two', outMs: 1200 }] })).rejects.toThrow('identity_conflict')
    const undo = await f.service.apply({ ...identity, operationId: 'undo', expectedRevision: first.project.revision, type: 'undo' })
    expect(undo.project.sequence.tracks).toEqual(project.sequence.tracks)
    const redo = await f.service.apply({ ...identity, operationId: 'redo', expectedRevision: undo.project.revision, type: 'redo' })
    expect(redo.project.sequence.tracks).toEqual(first.project.sequence.tracks)
    expect(await f.service.apply(trim)).toEqual({ project: redo.project, receipt: first.receipt, duplicate: true })
    expect(await f.service.getOperation(identity)).toEqual(first.receipt)
    expect(await f.service.getOperation({ ...identity, operationId: 'stale' })).toBeUndefined()
    const linked = await f.graph.getWorkflow(f.workflow.id)
    const graphCommand = { workflowId: linked.id, expectedGraphRevision: linked.revision }
    await expect(f.graph.applyCanvasCommand({ ...graphCommand, commandId: 'legacy-overwrite', operations: [{
      type: 'sequence_patch', nodeId: timeline.id, expectedSequenceRevision: timeline.data.sequence.revision, edits: trim.edits,
    }] })).rejects.toThrow()
    await expect(f.graph.saveWorkflow({ expectedRevision: linked.revision, workflow: { ...linked, nodes: [...sources, timeline] } })).rejects.toThrow()
    await f.graph.applyCanvasCommand({ ...graphCommand, commandId: 'remove-timeline', operations: [{ type: 'remove_nodes', nodeIds: [timeline.id] }] })
    const { canvas: _old, ...detached } = redo.project
    expect(await f.service.get(project.id)).toEqual(detached)
    expect(await f.service.list()).toEqual([detached])
  })

  it('keeps connected source adoption explicit and binds the exact graph revision', async () => {
    const f = await fixture()
    const service = new EditProjectService(f.directory, f.graph, undefined, async (assetId, sourceNodeId) => ({ kind: 'video',
      source: { ...clips.find(clip => clip.source.assetId === assetId)!.source, nodeId: sourceNodeId! } }))
    const project = await service.adoptCanvas(f.adopt)
    const workflow = await f.graph.getWorkflow(f.workflow.id)
    const command = { editProjectId: project.id, expectedRevision: project.revision, operationId: 'adopt-connected', type: 'appendCanvasSource',
      workflowId: workflow.id, sourceNodeId: 'two', expectedGraphRevision: workflow.revision } as const
    await expect(service.apply({ ...command, sourceNodeId: 'unknown' })).rejects.toThrow('source_not_connected')
    await expect(service.apply({ ...command, expectedGraphRevision: workflow.revision - 1 })).rejects.toThrow('source_graph_revision_conflict')
    const result = await service.apply(command)
    const edited = result.project.sequence.tracks[0]!.clips
    expect(edited.slice(0, 2)).toEqual(clips)
    expect(edited[2]).toMatchObject({ source: clips[1]!.source, startMs: 2300, inMs: 0, outMs: 2000 })
    expect((await service.apply(command)).receipt).toEqual(result.receipt)
    expect((await f.graph.getWorkflow(workflow.id)).edges).toEqual(workflow.edges)
  })

  it('preserves text and missing-source references and refuses unsafe reorder and forged media', async () => {
    const captions = { id: 'cc', kind: 'subtitle', clips: [], cues: [{ id: 'first-cue', startMs: 100, endMs: 600, text: '测试' }] } as const
    const f = await fixture({ ...timeline, data: { ...timeline.data, sequence: { ...timeline.data.sequence, tracks: [...timeline.data.sequence.tracks, captions] } } })
    const project = await f.service.adoptCanvas(f.adopt)
    expect(project.sequence.tracks).toEqual([...timeline.data.sequence.tracks, captions])
    const command = { editProjectId: project.id, operationId: 'unsaved', expectedRevision: project.revision }
    await expect(f.service.apply({ ...command, type: 'reorder', clipIds: ['clip-two', 'clip-one'] })).rejects.toThrow('simple_picture_track')
    await expect(f.service.apply({ ...command, type: 'patch', edits: [{ trackId: 'picture', trackKind: 'video', insertClip: clips[0]! }] })).rejects.toThrow('patch_invalid')
    expect(await f.service.get(project.id)).toEqual(project)
  })
})


it('migrates once with a backup, keeps the same Canvas link, blocks old writers, and reopens exact receipts', async () => {
  const f = await fixture()
  const first = await f.service.adoptCanvas(f.adopt)
  const command = { editProjectId: first.id, operationId: 'v2-track', expectedRevision: first.revision, type: 'timeline',
    edit: { kind: 'track', trackId: 'b-roll', trackKind: 'video' } } as const
  const result = await f.service.apply(command)
  expect(result.project.sequence.version).toBe(2)
  const backup = JSON.parse(await readFile(join(f.directory, 'edit-projects', 'legacy-backups', `${first.id}-r${first.revision}.json`), 'utf8'))
  expect(backup.sequence).toEqual(first.sequence)
  const graph = await f.graph.getWorkflow(f.workflow.id)
  expect(getTimeline(graph.nodes).data).toMatchObject({ editProjectId: first.id, sequence: timeline.data.sequence })
  await expect(f.service.forCanvasCapture(graph)).rejects.toMatchObject({ code: 'edit_project_capture_requires_v2_writer' })
  const cold = new EditProjectService(f.directory, new WorkflowRepository({ dataDirectory: f.directory }))
  expect(await cold.get(first.id)).toEqual(result.project)
  expect(await cold.apply(command)).toMatchObject({ duplicate: true, receipt: result.receipt })
  await expect(cold.apply({ ...command, operationId: 'stale' })).rejects.toThrow('revision_conflict')
  const undo = await cold.apply({ editProjectId: first.id, expectedRevision: result.project.revision, operationId: 'v2-undo', type: 'undo' })
  expect(undo.project.sequence).toMatchObject({ version: 2, tracks: first.sequence.tracks })
  const redo = await cold.apply({ editProjectId: first.id, expectedRevision: undo.project.revision, operationId: 'v2-redo', type: 'redo' })
  expect(redo.project.sequence.tracks).toEqual(result.project.sequence.tracks)
})

it('upgrades on a standalone trim and retains V2, the legacy backup, and receipts across undo and restart', async () => {
  const f = await fixture()
  const first = await f.service.adoptCanvas(f.adopt)
  const command = { editProjectId: first.id, operationId: 'workspace-trim', expectedRevision: first.revision, type: 'patch',
    upgradeSequence: true, edits: [{ clipId: 'clip-two', outMs: 1300 }] } as const
  const backupPath = join(f.directory, 'edit-projects', 'legacy-backups', `${first.id}-r${first.revision}.json`)
  await expect(f.service.apply({ ...command, edits: [{ clipId: 'clip-two', outMs: 90 }] })).rejects.toThrow()
  expect(await f.service.get(first.id)).toEqual(first)
  await expect(readFile(backupPath)).rejects.toMatchObject({ code: 'ENOENT' })
  const trimmed = await f.service.apply(command)
  expect(trimmed.project.sequence.version).toBe(2)
  expect(trimmed.project.sequence.tracks[0]!.clips[1]!.outMs).toBe(1300)
  expect(JSON.parse(await readFile(backupPath, 'utf8')).sequence).toEqual(first.sequence)
  const cold = new EditProjectService(f.directory, new WorkflowRepository({ dataDirectory: f.directory }))
  const undo = await cold.apply({ editProjectId: first.id, operationId: 'workspace-undo', expectedRevision: trimmed.project.revision, type: 'undo' })
  expect(undo.project.sequence.version).toBe(2)
  expect(undo.project.sequence.tracks).toEqual(first.sequence.tracks)
  expect(await cold.apply(command)).toEqual({ project: undo.project, receipt: trimmed.receipt, duplicate: true })
})
