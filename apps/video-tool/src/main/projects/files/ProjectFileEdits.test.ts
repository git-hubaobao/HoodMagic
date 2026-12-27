import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createCanvasPrimaryWorkflow, type WorkflowDocument, type WorkflowEditSequenceNode } from '@hoodmagic/video-core'
import { expect, it } from 'vitest'
import { PORTABLE_CANVAS_SCHEMA, PORTABLE_PROJECT_DOCUMENTS, type PortableProjectBundle } from '../../../shared/workbench/portableProject'
import { EditProjectService } from '../../editProjects/EditProjectService'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { allocateProjectIdentities, remapPortableProject } from '../../workbench/projects/PortableProjectIdentityMap'
import { assemblePortableProject } from '../../workbench/projects/PortableProjectAssembly'
import { bindProjectFileEditBoard, collectProjectFileEdits, projectFileEditsRevision, remapProjectFileEdits,
  restoreProjectFileEdits, validateProjectFileEdits, withProjectFileEditCapture } from './ProjectFileEdits'

const empty = (id: string): WorkflowEditSequenceNode => ({ id, type: 'edit_sequence', position: { x: 2, y: 1 }, data: {
  name: 'Recovery', sequence: { id: `legacy-${id}`, revision: 0, tracks: [{ id: 'picture', kind: 'video', clips: [] }] },
} })
async function domain() {
  const tmp = resolve('../../tmp'); await mkdir(tmp, { recursive: true })
  const directory = await mkdtemp(join(tmp, 'c1-file-edits-'))
  const graph = new WorkflowRepository({ dataDirectory: directory })
  const service = new EditProjectService(directory, graph, undefined, undefined, { resolveForClip: async asset => asset })
  return { directory, graph, service }
}
async function native(service: EditProjectService, op = 'standalone') {
  const p = await service.create({ name: 'Native', operationId: op })
  const command = { editProjectId: p.id, expectedRevision: 0, operationId: 'add-captions', type: 'timeline',
    edit: { kind: 'track', trackKind: 'subtitle', trackId: 'cc' } } as const
  await service.apply(command)
  return service.apply({ ...command, operationId: 'first-cue', expectedRevision: 1,
    edit: { kind: 'cue', trackId: 'cc', cueId: 'cue', cue: { startMs: 0, endMs: 1500, text: 'cc' } } })
}
const bundle = (w: WorkflowDocument): PortableProjectBundle => ({
  manifest: { format: 'hoodmagic-project', formatVersion: 1, packageId: 'synthetic', title: 'Board', createdAt: w.createdAt,
    producerVersion: 'test', canvasSchema: PORTABLE_CANVAS_SCHEMA, documents: PORTABLE_PROJECT_DOCUMENTS,
    files: [], externalDependencies: [], runtimeBindingHints: [] },
  canvas: { schema: PORTABLE_CANVAS_SCHEMA, name: w.name, viewport: w.viewport, nodes: w.nodes, edges: w.edges, groups: [] },
  inputs: [], results: [], materials: [],
})

it('round-trips native v2 with backup, exact receipts and undo/redo; replay never overwrites a newer domain', async () => {
  const f = await domain(), out = await domain()
  const before = await projectFileEditsRevision(f.directory)
  const { project, receipt } = await native(f.service)
  const undo = await f.service.apply({ type: 'undo', operationId: 'undo', editProjectId: project.id, expectedRevision: 2 })
  expect(await projectFileEditsRevision(f.directory)).not.toBe(before)
  const capture = await collectProjectFileEdits(f.directory, [])
  const edits = validateProjectFileEdits(JSON.parse(JSON.stringify(capture)), new Map())
  expect(edits.backups[0]?.revision).toBe(0)
  await restoreProjectFileEdits(out.directory, edits, false)
  await restoreProjectFileEdits(out.directory, edits, true)
  await expect(restoreProjectFileEdits(out.directory, edits, false)).rejects.toThrow()
  const cold = new EditProjectService(out.directory, out.graph)
  expect(await cold.get(project.id)).toEqual(undo.project)
  expect(await cold.getOperation({ editProjectId: project.id, operationId: receipt.operationId })).toEqual(receipt)
  const redo = await cold.apply({ type: 'redo', operationId: 'redo', editProjectId: project.id, expectedRevision: 3 })
  expect(redo.project.sequence.tracks).toEqual(project.sequence.tracks)
  await expect(restoreProjectFileEdits(out.directory, edits, true)).rejects.toThrow()
  expect(await cold.get(project.id)).toEqual(redo.project)
})

it('attaches the same native document, preserves a second adopted document and rebinds both after portable copy/import', async () => {
  const f = await domain(), out = await domain()
  const w = await f.graph.getPrimaryWorkflow('board', (owner, now) => ({ ...createCanvasPrimaryWorkflow(owner, now), nodes: [empty('a'), empty('b')] }))
  const { project } = await native(f.service)
  const req = { workflowId: w.id, expectedGraphRevision: 0, nodeId: 'a', editProjectId: project.id, expectedRevision: 2 }
  await expect(f.service.attachToCanvas({ ...req, expectedRevision: 0 })).rejects.toThrow('revision_conflict')
  await expect(f.service.attachToCanvas({ ...req, expectedGraphRevision: 9 })).rejects.toThrow()
  const linked = await f.service.attachToCanvas(req)
  expect(linked).toEqual({ ...project, canvas: { workflowId: w.id, workflowOwnerId: w.projectId, nodeId: 'a', legacySequenceRevision: 0 } })
  expect(await f.service.attachToCanvas(req)).toEqual(linked)
  expect(await f.service.adoptCanvas({ workflowId: w.id, nodeId: 'a', expectedGraphRevision: 1 })).toEqual(linked)
  await expect(f.service.attachToCanvas({ ...req, nodeId: 'b', expectedGraphRevision: 1 })).rejects.toThrow('link_conflict')
  const second = await f.service.adoptCanvas({ workflowId: w.id, nodeId: 'b', expectedGraphRevision: 1 })
  const raw = await f.graph.getWorkflow(w.id)
  const privateWorkflow = await withProjectFileEditCapture(() => f.service.forCanvasCapture(raw))
  await expect(f.service.forCanvasCapture(raw)).rejects.toMatchObject({ code: 'edit_project_capture_requires_v2_writer' })
  const board = assemblePortableProject(bundle(privateWorkflow), []).bundle
  const captured = await collectProjectFileEdits(f.directory, [raw])
  expect(captured.projects.map(p => p.id)).toEqual([project.id, second.id])
  const edits = validateProjectFileEdits(captured, new Map([[w.projectId, board]]))
  const ids = allocateProjectIdentities(board), copy = remapProjectFileEdits(edits, new Map([[w.id, ids]]))
  const bound = bindProjectFileEditBoard(remapPortableProject(board, ids), ids.workspaceItemId, copy)
  const copied = assemblePortableProject(bound, []).bundle
  validateProjectFileEdits(copy, new Map([[ids.workspaceItemId, copied]]))
  expect(copy.projects[0]!.id).not.toBe(project.id)
  expect(copy.projects[0]!.sequence.tracks[1]?.cues?.[0]?.text).toBe('cc')
  expect(copy.projects[0]!.sequence.tracks[1]?.id).not.toBe('cc')
  // The normal portable import remapper intentionally strips writable aliases.
  const stripped = remapPortableProject(copied, { ...ids, nodes: Object.fromEntries(copied.canvas.nodes.map(n => [n.id, n.id])) })
  await out.graph.getPrimaryWorkflow(ids.workspaceItemId, (owner, now) => ({ ...createCanvasPrimaryWorkflow(owner, now), nodes: [...stripped.canvas.nodes] }))
  await restoreProjectFileEdits(out.directory, copy, false, out.graph)
  await restoreProjectFileEdits(out.directory, copy, true, out.graph)
  const restored = await out.graph.getWorkflow(ids.workflowId)
  expect(restored.nodes.map(n => n.type === 'edit_sequence' && n.data.editProjectId)).toEqual(copy.projects.map(p => p.id))
  expect((await collectProjectFileEdits(out.directory, [restored])).projects).toEqual(copy.projects)
  const p = copy.projects[0]!
  const adopted = await out.service.adoptCanvas({ workflowId: restored.id, nodeId: p.canvas!.nodeId, expectedGraphRevision: restored.revision })
  expect(adopted.sequence).toEqual(p.sequence)
  const undone = await out.service.apply({ expectedRevision: 2, editProjectId: p.id, operationId: 'new-command', type: 'undo' })
  expect(undone.project.sequence.tracks[1]?.cues ?? []).toHaveLength(0)
})

it('rejects unclaimed nodes, dangling links, unknown fields, corrupt history and missing backups without recovering on capture', async () => {
  const f = await domain(), { project } = await native(f.service)
  const raw = { ...createCanvasPrimaryWorkflow('board'), nodes: [empty('node')] }
  await expect(collectProjectFileEdits(f.directory, [raw])).rejects.toThrow()
  expect(() => validateProjectFileEdits(undefined, new Map([['board', bundle(raw)]]))).toThrow()
  expect(validateProjectFileEdits(undefined, new Map()).projects).toEqual([])
  const doc = await collectProjectFileEdits(f.directory, [])
  const p = doc.projects[0]!
  for (const bad of [{ ...doc, version: 3 }, { ...doc, backups: [] }, { ...doc, projects: [p, p] },
    ...[{ path: 'private' }, { undo: [{ type: 'patch', edits: [{ clipId: 'missing', inMs: 10 }] }] },
      { operations: [] }, { canvas: { workflowOwnerId: 'board', workflowId: raw.id, nodeId: 'node', legacySequenceRevision: 0 } },
      { sequence: { ...project.sequence, id: 'other' } }].map(extra => ({ ...doc, projects: [{ ...p, ...extra }] }))])
    expect(() => validateProjectFileEdits(bad, new Map())).toThrow()
  const file = join(f.directory, 'edit-projects', 'projects.json')
  const pending = JSON.stringify({ version: 1, projects: [{ ...p, pendingCanvasLink: true }] })
  await writeFile(file, pending)
  await expect(collectProjectFileEdits(f.directory, [])).rejects.toThrow()
  expect(await readFile(file, 'utf8')).toBe(pending)
})

it('includes content-addressed originals in history and rejects missing or mismatched hashes', async () => {
  const f = await domain(), p = await f.service.create({ name: 'Mock', operationId: 'create' })
  const hash = 'a'.repeat(64), assetId = `${hash}.png`
  const source = { assetId, nodeId: `edit-asset-${createHash('sha256').update(assetId).digest('hex')}`, contentHash: hash, durationMs: 86400000 }
  const request = { editProjectId: p.id, expectedRevision: 0, operationId: 'assets' }
  await f.service.mutateAssets(request, { ...request, type: 'importAssets' }, () => {}, async () => ({ add: [{ id: assetId, name: 'test.png', kind: 'image', source }] }))
  await f.service.apply({ ...request, operationId: 'place', expectedRevision: 1, type: 'timeline', edit: { kind: 'place', assetId,
    trackId: p.sequence.tracks[0]!.id, startMs: 0, mode: 'move' } })
  await f.service.apply({ ...request, operationId: 'undo-clip', expectedRevision: 2, type: 'undo' })
  await f.service.apply({ ...request, operationId: 'undo-assets', expectedRevision: 3, type: 'undo' })
  const edits = await collectProjectFileEdits(f.directory, [])
  expect(edits.projects[0]?.assets).toEqual([])
  expect(edits.originals).toEqual([{ contentId: assetId }])
  const copy = remapProjectFileEdits(edits, new Map())
  expect(() => validateProjectFileEdits(copy, new Map())).toThrow()
  expect(() => validateProjectFileEdits(copy, new Map(), [{ contentId: assetId, sha256: 'b'.repeat(64), sizeBytes: 1 }])).toThrow()
  validateProjectFileEdits(copy, new Map(), [{ contentId: assetId, sha256: hash, sizeBytes: 1 }])
})

it('recovers an interrupted attachment on either side of the graph write without losing the standalone document', async () => {
  const f = await domain(), { project } = await native(f.service)
  const w = await f.graph.getPrimaryWorkflow('board', (owner, now) => ({ ...createCanvasPrimaryWorkflow(owner, now), nodes: [empty('n')] }))
  const request = { workflowId: w.id, nodeId: 'n', expectedGraphRevision: 0, editProjectId: project.id, expectedRevision: 2 }
  for (const afterWrite of [false, true]) {
    const broken = new EditProjectService(f.directory, {
      getWorkflow: f.graph.getWorkflow.bind(f.graph),
      adoptEditProject: async (req, prepare) => {
        await f.graph.adoptEditProject(req, async (workflow, node) => {
          const id = await prepare(workflow, node)
          if (!afterWrite) throw new Error('interrupted')
          return id
        })
        throw new Error('interrupted')
      },
    })
    await expect(broken.attachToCanvas(request)).rejects.toThrow('interrupted')
    const workflow = await f.graph.getWorkflow(w.id)
    await expect(collectProjectFileEdits(f.directory, [workflow])).rejects.toThrow()
    const cold = new EditProjectService(f.directory, f.graph)
    const recovered = await cold.get(project.id)
    expect(recovered.canvas?.nodeId).toBe(afterWrite ? 'n' : undefined)
    expect(recovered.sequence).toEqual(project.sequence)
    expect(await cold.list()).toEqual([recovered])
  }
})

it('keeps authoritative trims and history bound to the exact connected board material, not the old snapshot', async () => {
  const f = await domain(), timeline = empty('cut'), hash = 'a'.repeat(64)
  const source = { nodeId: 'video', assetId: 'material', contentHash: hash, durationMs: 2000 }
  timeline.data.sequence = { id: 'legacy', revision: 4, tracks: [{ id: 'picture', kind: 'video', clips: [
    { id: 'clip', source, startMs: 0, inMs: 0, outMs: 1500, muted: false },
  ] }] }
  const w = await f.graph.getPrimaryWorkflow('board', (owner, now) => ({ ...createCanvasPrimaryWorkflow(owner, now),
    nodes: [timeline, { id: 'video', type: 'video_asset', position: { x: 0, y: 0 }, data: {
      assetId: 'material', assetUrl: 'hoodmagic-test://video', name: 'sample', status: 'Active', namespace: 'hoodmagic',
    } }], edges: [{ id: 'edge', sourceNodeId: 'video', sourceHandle: 'video', targetNodeId: 'cut', targetHandle: 'sequenceMedia', order: 0 }] }))
  const req = { workflowId: w.id, nodeId: 'cut', expectedGraphRevision: 0 }
  const standalone = await f.service.create({ operationId: 'new', name: 'Standalone' })
  await expect(f.service.attachToCanvas({ ...req, editProjectId: standalone.id, expectedRevision: 0 })).rejects.toThrow('empty_node')
  const project = await f.service.adoptCanvas(req)
  await f.service.apply({ editProjectId: project.id, operationId: 'trim', type: 'patch', expectedRevision: 4, edits: [{ clipId: 'clip', inMs: 100 }] })
  const raw = await f.graph.getWorkflow(w.id), doc = await collectProjectFileEdits(f.directory, [raw])
  const content = { kind: 'managed', contentId: `${hash}.mp4`, sha256: hash, mimeType: 'video/mp4', sizeBytes: 100 } as const
  const b: PortableProjectBundle = { ...bundle(raw), materials: [{ id: 'material', name: 'sample', mediaKind: 'video', content }] }
  validateProjectFileEdits(doc, new Map([['board', b]]))
  const ids = allocateProjectIdentities(b), copy = remapProjectFileEdits(doc, new Map([[w.id, ids]]))
  const copied = bindProjectFileEditBoard(remapPortableProject(b, ids), ids.workspaceItemId, copy)
  validateProjectFileEdits(copy, new Map([[ids.workspaceItemId, copied]]))
  expect(copy.projects[1]?.sequence.tracks[0]?.clips[0]).toMatchObject({ inMs: 100, source: { nodeId: ids.nodes.video, assetId: ids.materials.material } })
  const wrong = { ...b, materials: [{ ...b.materials[0]!, content: { ...content, sha256: 'b'.repeat(64) } }] }
  expect(() => validateProjectFileEdits(doc, new Map([['board', wrong]]))).toThrow()
  await expect(collectProjectFileEdits(f.directory, [{ ...raw, edges: [] }])).rejects.toThrow()
})
