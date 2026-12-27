import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CreativeToolScope } from '../../../shared/creative/tools'
import type { EditProjectCommandResult } from '../../../shared/ipc/editProjects'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { EditProjectService } from '../../editProjects/EditProjectService'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { ChatTextService } from '../../workbench/chatText/ChatTextService'
import { selectCanvasIntentScope } from '../../workflows/CanvasIntentScope'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { CreativeExtensions } from '../CreativeExtensions'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { CreativeProjectService } from '../CreativeProjectService'
import { createProductionBusinessPorts } from './createProductionBusinessPorts'
import { CreativeBusinessTools } from './CreativeBusinessTools'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
const read = 'canvas_edit_project_read', patch = 'canvas_edit_project_patch', operation = 'canvas_edit_project_operation'
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const dispose of cleanups.splice(0).reverse()) await dispose()
})

async function fixture() {
  const tmp = resolve('../../tmp/linked-edit')
  await mkdir(tmp, { recursive: true })
  const root = await mkdtemp(join(tmp, 'case-'))
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  const db = new SqliteGenerationRepository(join(root, 'synthetic.sqlite'))
  cleanups.push(() => db.close())
  const data = new VideoToolDataStore(join(root, 'synthetic.json'))
  await data.read()
  const projects = new CreativeProjectService(db, data)
  const network = vi.fn(async (): Promise<never> => { throw Error('No provider, credentials or runtime allowed') })
  const core = { getVideoToolDataDir: () => root, readVideoToolData: () => data.read() } as unknown as MainCoreRuntime
  const open = async () => {
    const graph = new WorkflowRepository({ dataDirectory: root, assertProjectExists: id => data.assertExistingWorkflowOwner(id) })
    // Only source facts are synthetic. IDs, history, CAS, graph and session journal use production persistence.
    const native = new EditProjectService(root, graph, undefined, async assetId => ({ kind: 'video',
      source: { assetId, nodeId: 'synthetic', contentHash: 'a'.repeat(64), durationMs: 2000 } }))
    const workflows = { getWorkflowRepository: () => graph } as MainWorkflowRuntime
    const ports = createProductionBusinessPorts({ projects, core, workflows, editProjects: native,
      chatText: new ChatTextService({ store: db, chatExists: async () => false }) })
    const harness = new CreativeHarnessService({ projects, ports, directory: join(root, 'creative'), animation: {} as never,
      extensions: new CreativeExtensions({ projects, root: join(root, 'extensions'), credentials: { get: network, set: network, delete: network }, fetchImpl: network }),
      resolveModel: network, runtimeExecutable: network, runtimeCheck: network })
    cleanups.push(() => harness.close())
    await harness.initialize()
    return { graph, native, ports, tools: harness.business, harness }
  }
  const host = await open()
  const owner = await projects.createProject({ operationId: 'owner', title: 'Synthetic', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const scope = (operationId: string): CreativeToolScope => ({ projectId: owner.projectId, sessionId: owner.sessionId, operationId })
  const board = async (name: string) => {
    const { workflowId } = await host.ports.createTask!({ kind: 'canvas', title: name, operationId: name, scope: scope(name) }) as { workflowId: string }
    const saved = await host.graph.applyCanvasCommand({ workflowId, commandId: `${name}-node`, expectedGraphRevision: 0, operations: [{
      type: 'add_nodes', nodes: [{ id: 'timeline', type: 'edit_sequence', position: { x: 0, y: 0 }, data: { name,
        sequence: { id: 'recovery', revision: 0, tracks: [{ id: 'picture', kind: 'video', clips: [] }] } } }],
    }] })
    return { workflowId, nodeId: saved.nodeIdentityAssignments[0]!.permanentNodeId, expectedGraphRevision: saved.graphRevision }
  }
  const select = async (workflowId: string) => {
    const { projectId, sessionId } = owner
    const workspaceItemId = await projects.canvasWorkspaceItemId((await host.graph.getWorkflow(workflowId)).projectId)
    const task = (await projects.list('task', projectId)).find(t => t.value.workspaceItemId === workspaceItemId)!
    const request = { type: 'canvasIntent', projectId, sessionId } as const
    const { selectionRevision } = await selectCanvasIntentScope(projects, host.graph, { ...request, action: 'selection' })
    return selectCanvasIntentScope(projects, host.graph, { ...request, action: 'select', selectionRevision,
      taskId: task.id, boardId: workspaceItemId!, taskRevision: task.revision })
  }
  const shell = await board('first')
  const created = await host.native.create({ operationId: 'standalone', name: 'Independent' })
  const editProjectId = created.id
  await host.native.apply({ editProjectId, operationId: 'append', type: 'appendAsset', expectedRevision: 0, assetId: 'fixture' })
  await host.native.apply({ editProjectId, operationId: 'settings', type: 'timeline', expectedRevision: 1,
    edit: { kind: 'settings', settings: { width: 320, height: 180, frameRate: { numerator: 25, denominator: 1 } } } })
  const project = await host.native.attachToCanvas({ ...shell, editProjectId, expectedRevision: 2 })
  const args = { ...shell, expectedGraphRevision: shell.expectedGraphRevision + 1 }
  const clipId = project.sequence.tracks[0]!.clips[0]!.id
  const change = { ...args, expectedSequenceRevision: project.revision, edits: [{ clipId, muted: true }] }
  const move = () => host.graph.applyCanvasCommand({ workflowId: args.workflowId, expectedGraphRevision: args.expectedGraphRevision, commandId: 'move', operations: [{ type: 'move_nodes', positions: { [args.nodeId]: { x: 50, y: 0 } } }] })
  return { ...host, args, change, project, editProjectId, clipId, projects, scope, network, board, open, move, select }
}

describe('linked native EditProject tools', () => {
  it('uses the same v2 document as the editor and preserves the graph snapshot, observer and native undo stack', async () => {
    const f = await fixture()
    const { tools, project, args, scope, clipId, editProjectId } = f
    const graph = await f.graph.getWorkflow(args.workflowId)
    const observed = vi.fn()
    const stop = f.native.observe(observed)
    try {
      expect((await tools.execute(read, args, scope('read'))).result).toEqual(project)
      const receipt = await tools.execute(patch, f.change, scope('mute'))
      expect(receipt).toMatchObject({ phase: 'completed', effect: 'committed', artifacts: [{ kind: 'edit_project', id: editProjectId, revision: 3 }] })
      expect((receipt.result as EditProjectCommandResult).project).toEqual(await f.native.get(editProjectId))
      expect(await tools.execute(patch, f.change, scope('mute'))).toEqual(receipt)
      expect(observed).toHaveBeenCalledTimes(1)
      await expect(tools.execute(patch, { ...f.change, edits: [{ clipId, outMs: 500 }] }, scope('mute'))).rejects.toMatchObject({ code: 'operation_identity_conflict' })
      const split = await tools.execute(patch, { ...args, expectedSequenceRevision: 3, edits: [{ clipId, splitAtMs: 500, newClipId: 'right' }] }, scope('split'))
      expect(split.result).toMatchObject({ project: { revision: 4 } })
      const subtitles = { subtitleTrackId: 'cc', subtitle: { cues: [{ id: 'cue', text: 'Synthetic', startMs: 100, endMs: 500 }] } }
      await tools.execute(patch, { ...args, expectedSequenceRevision: 4, edits: [subtitles] }, scope('cc'))
      const next = await f.native.get(editProjectId)
      expect(next.sequence.tracks[0]!.clips.map(c => [c.inMs, c.outMs, c.muted])).toEqual([[0, 500, true], [500, 2000, true]])
      expect(next.sequence.tracks[1]!.cues).toEqual(subtitles.subtitle.cues)
      const undo = await f.native.apply({ editProjectId, type: 'undo', expectedRevision: 5, operationId: 'human-undo' })
      expect(undo.project.sequence.tracks).toHaveLength(1)
      expect((await tools.execute(read, args, scope('fresh'))).result).toEqual(undo.project)
      expect(await f.graph.getWorkflow(args.workflowId)).toEqual(graph)
      expect(f.network).not.toHaveBeenCalled()
    } finally { stop() }
  }, 20000)

  it('rejects cross-project and cross-board targets and does not turn colliding native IDs into creative receipts', async () => {
    const f = await fixture()
    const other = await f.board('second')
    const b = await f.native.adoptCanvas(other)
    const second = { ...other, expectedGraphRevision: other.expectedGraphRevision + 1 }
    await expect(f.tools.execute(read, f.args, f.scope('ambiguous'))).rejects.toMatchObject({ code: 'creative_object_not_granted' })
    await f.select(f.args.workflowId)
    const foreign = await f.projects.createProject({ operationId: 'foreign', title: 'Other', creationMode: 'mixed' }) as CreativeToolScope
    await expect(f.tools.execute(read, f.args, { ...foreign, operationId: 'foreign-read' })).rejects.toThrow()
    await expect(f.tools.execute(patch, f.change, { ...foreign, operationId: 'foreign-patch' })).rejects.toThrow()
    await expect(f.ports.readLinkedEditProject!({ ...f.args, scope: { ...f.scope('wrong'), sessionId: foreign.sessionId } }, async () => {})).rejects.toMatchObject({ code: 'creative_object_not_granted' })
    await expect(f.tools.execute(patch, { ...f.change, workflowId: second.workflowId }, f.scope('wrong-board'))).rejects.toThrow()
    await expect(f.tools.execute(read, { ...f.args, editProjectId: b.id }, f.scope('injected'))).rejects.toThrow()
    await expect(f.tools.execute(read, second, f.scope('unselected'))).rejects.toMatchObject({ code: 'creative_object_not_granted' })
    await expect(f.tools.execute(patch, { ...second, expectedSequenceRevision: b.revision,
      edits: [{ subtitleTrackId: 'cc', subtitle: {} }] }, f.scope('unauthorized'))).rejects.toMatchObject({ code: 'creative_object_not_granted' })
    expect(await f.native.get(b.id)).toEqual(b)
    await f.tools.execute(patch, f.change, f.scope('first-patch'))
    await f.select(second.workflowId)
    await expect(f.tools.execute(patch, f.change, f.scope('first-patch'))).rejects.toMatchObject({ code: 'creative_object_not_granted' })
    await f.native.apply({ editProjectId: b.id, operationId: 'first-patch', expectedRevision: b.revision, type: 'patch',
      edits: [{ subtitleTrackId: 'cc', subtitle: {} }] })
    const originalOperationId = 'first-patch'
    expect((await f.tools.execute(operation, { ...second, originalOperationId }, f.scope('other-board'))).result).toBeNull()
    await f.select(f.args.workflowId)
    await expect(f.tools.execute(operation, { ...f.args, originalOperationId }, { ...f.scope('other-work'), workItemId: 'sibling' })).rejects.toMatchObject({ code: 'creative_object_not_granted' })
    const sibling = await f.projects.createSession({ projectId: f.scope('sibling').projectId, operationId: 'sibling-session', title: 'Sibling' }) as { sessionId: string }
    const siblingScope = { ...f.scope('other-session'), sessionId: sibling.sessionId }
    const task = (await f.projects.list('task', siblingScope.projectId)).find(item => item.value.operationId === 'first')!
    await selectCanvasIntentScope(f.projects, f.graph, { type: 'canvasIntent', action: 'select', sessionId: sibling.sessionId,
      projectId: siblingScope.projectId, boardId: String(task.value.workspaceItemId), taskId: task.id, taskRevision: task.revision, selectionRevision: 0 })
    expect((await f.tools.execute(operation, { ...f.args, originalOperationId }, siblingScope)).result).toBeNull()
    expect((await f.tools.execute(operation, { ...f.args, originalOperationId: 'append' }, f.scope('manual'))).result).toBeNull()
    expect((await f.tools.execute(operation, { ...f.args, originalOperationId }, f.scope('right'))).result)
      .toEqual({ operationId: originalOperationId, editProjectId: f.project.id, resultingRevision: 3 })
  }, 20000)

  it('checks graph CAS again after final authorization and serializes native writers by sequence revision', async () => {
    const f = await fixture()
    let calls = 0
    const tools = new CreativeBusinessTools({ ports: f.ports, journal: f.harness.journal, authorize: async () => {
      if (++calls === 3) await f.move()
    } })
    await expect(tools.execute(patch, f.change, f.scope('race'))).rejects.toMatchObject({ code: 'canvas_history_revision_conflict', outcome: 'not_executed' })
    expect(await f.native.get(f.editProjectId)).toEqual(f.project)
    const latest = { ...f.args, expectedGraphRevision: f.args.expectedGraphRevision + 1 }
    const fresh = { ...f.change, ...latest }
    const results = await Promise.allSettled(['left', 'right'].map(id => f.tools.execute(patch, fresh, f.scope(id))))
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.find(r => r.status === 'rejected')).toMatchObject({ reason: { code: 'edit_project_revision_conflict' } })
    expect((await f.native.get(f.editProjectId)).revision).toBe(3)
    expect((await f.tools.execute(operation, { ...latest, originalOperationId: 'race' }, f.scope('query-race'))).result).toBeNull()
  }, 20000)

  it('pins the exact board selection through final authorization, including switch-away-and-back', async () => {
    const f = await fixture()
    const other = await f.board('other')
    await f.select(f.args.workflowId)
    let calls = 0
    const tools = new CreativeBusinessTools({ ports: f.ports, journal: f.harness.journal, authorize: async () => {
      if (++calls !== 3) return
      await f.select(other.workflowId)
      await f.select(f.args.workflowId)
    } })
    await expect(tools.execute(patch, f.change, f.scope('switch'))).rejects.toMatchObject({ code: 'creative_object_not_granted' })
    expect(await f.native.get(f.editProjectId)).toEqual(f.project)
    expect((await f.projects.get('operation', 'switch'))?.value.phase).toBe('rejected')
  }, 20000)

  it('does not carry acknowledgements to a new board when the same native document is detached and relinked', async () => {
    const f = await fixture()
    const originalOperationId = 'before-move'
    await f.tools.execute(patch, f.change, f.scope(originalOperationId))
    const current = await f.native.get(f.editProjectId)
    const { workflowId, expectedGraphRevision, nodeId } = f.args
    await f.graph.applyCanvasCommand({ workflowId, expectedGraphRevision, commandId: 'detach', operations: [{ type: 'remove_nodes', nodeIds: [nodeId] }] })
    expect((await f.native.get(current.id)).canvas).toBeUndefined()
    await expect(f.tools.execute(patch, f.change, f.scope(originalOperationId))).rejects.toMatchObject({ code: 'edit_project_canvas_link_missing' })
    const other = await f.board('replacement')
    const relinked = await f.native.attachToCanvas({ ...other, editProjectId: current.id, expectedRevision: current.revision })
    await f.select(other.workflowId)
    const target = { ...other, expectedGraphRevision: other.expectedGraphRevision + 1 }
    expect((await f.tools.execute(read, target, f.scope('relinked'))).result).toEqual(relinked)
    expect(relinked.sequence).toEqual(current.sequence)
    expect((await f.tools.execute(operation, { ...target, originalOperationId }, f.scope('probe-moved'))).result).toBeNull()
  }, 20000)

  it('rejects source replacement, structural batches, missing admission, UI collisions, no-ops and locked tracks before any change', async () => {
    const f = await fixture()
    const commandId = 'unadmitted', scope = f.scope(commandId)
    const source = f.project.sequence.tracks[0]!.clips[0]!.source
    const clipId = f.clipId
    for (const edits of [
      [{ clipId, source }], [{ clipChanges: [{ clipId, source }] }], [{ trackId: 'picture', removeClipId: clipId }],
      [{ outputAdopt: [{ clipId, operationId: 'foreign' }] }], [{ clipId, joinWithClipId: 'another' }],
      [{ clipId, splitAtMs: 200, newClipId: 'new' }, { clipId: 'other', splitAtMs: 300, newClipId: 'new2' }],
    ]) {
      expect(() => f.tools.fingerprint(patch, { ...f.change, edits }, scope)).toThrow()
      await expect(f.ports.patchLinkedEditProject!({ ...f.change, commandId, scope, edits: edits as never }, async () => {}))
        .rejects.toMatchObject({ code: 'edit_project_patch_invalid' })
    }
    await expect(f.ports.patchLinkedEditProject!({ ...f.change, commandId, scope }, async () => {})).rejects.toMatchObject({ code: 'edit_project_operation_identity_conflict' })
    await expect(f.tools.execute(patch, f.change, f.scope('append'))).rejects.toMatchObject({ code: 'edit_project_operation_identity_conflict' })
    await expect(f.tools.execute(patch, { ...f.change, edits: [{ clipId, muted: false }] }, f.scope('no-op'))).rejects.toMatchObject({ code: 'edit_project_no_change' })
    expect(await f.native.get(f.project.id)).toEqual(f.project)
    const locked = await f.native.apply({ editProjectId: f.project.id, expectedRevision: f.project.revision, operationId: 'lock', type: 'timeline',
      edit: { kind: 'track', trackId: f.project.sequence.tracks[0]!.id, locked: true } })
    await expect(f.tools.execute(patch, { ...f.change, expectedSequenceRevision: locked.project.revision }, f.scope('blocked')))
      .rejects.toMatchObject({ code: 'edit_project_track_locked', outcome: 'not_executed' })
    expect(await f.native.get(f.project.id)).toEqual(locked.project)
  }, 20000)

  it('refuses a manual takeover of the native document, not just a Canvas lease', async () => {
    const f = await fixture()
    await f.projects.commit('takeover', { targetId: f.project.id }, [{ kind: 'lease', id: 'manual', projectId: f.scope('actor').projectId,
      expectedRevision: 0, value: { targetId: f.project.id, active: true } }], null)
    await expect(f.tools.execute(patch, f.change, f.scope('leased'))).rejects.toMatchObject({ code: 'edit_project_manual_takeover', outcome: 'not_executed' })
    expect(await f.native.get(f.editProjectId)).toEqual(f.project)
  }, 20000)

  it('recovers a lost post-commit acknowledgement after restart without replay, even after an unrelated graph edit', async () => {
    const f = await fixture()
    const original = f.projects.commit.bind(f.projects)
    const fail = vi.spyOn(f.projects, 'commit').mockImplementation(async (...args) => {
      if (args[0] === 'lost:receipt') throw Error('synthetic acknowledgement loss')
      return original(...args)
    })
    await expect(f.tools.execute(patch, f.change, f.scope('lost'))).rejects.toThrow('acknowledgement loss')
    fail.mockRestore()
    expect((await f.projects.get('operation', 'lost'))?.value.phase).toBe('reconciliation_required')
    const applied = await f.native.get(f.editProjectId)
    expect(applied.revision).toBe(3)
    await f.move()
    await f.harness.close()
    const cold = await f.open()
    const recovered = await cold.tools.execute(operation, { ...f.args, originalOperationId: 'lost' }, f.scope('recover'))
    expect(recovered).toMatchObject({ effect: 'none', result: { editProjectId: applied.id, resultingRevision: 3, operationId: 'lost' } })
    await expect(cold.tools.execute(patch, f.change, f.scope('lost'))).rejects.toThrow('no_resubmission')
    expect(await cold.native.get(applied.id)).toEqual(applied)
  }, 20000)
})
