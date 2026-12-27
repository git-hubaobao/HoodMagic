import { projectAgentSession, visibleSnapshot } from '../../creative/HomeToolAgent'
import { creativeIdentityReferences, creativePortableValue, remapCreativeIdentities, type CreativeArchivePayload } from '../../creative/CreativeArchiveModel'
import { creativeMutations } from './ProjectFileModel'
import { captureWorkerHistory, projectWorkerHistoryLinks, validateWorkerHistory } from './ProjectFileWorkerHistory'
import { dirname, join } from 'node:path'
import { CreativeProjectArchive } from '../../creative/CreativeProjectArchive'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { generationStoragePaths } from '../../features/generation/sqlite/GenerationStoragePaths'
import { creativeFingerprint } from '../../creative/CreativeStore'
import type { CanvasCommandResult } from '@hoodmagic/video-core'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import { afterEach, expect, it, vi } from 'vitest'
import type { AnimationApi } from '../../../shared/animation/contracts'
import { templateServiceTestFixture } from '../../workbench/templates/templateServiceTestFixture'
import { CreativeExtensions } from '../../creative/CreativeExtensions'
import { CreativeHarnessService } from '../../creative/CreativeHarnessService'
import { CreativeProjectService } from '../../creative/CreativeProjectService'
import { CreativeCanvasHistoryService } from '../../creative/tools/CreativeCanvasHistoryService'
import type { RuntimeToolPort } from '../../creative/runtime/contracts'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0)) await close() })

// Real project store, scheduler, delegation, native command and receipts; no model or network.
async function completed(primary = false, insert = false) {
  const f = await profile()
  const projects = new CreativeProjectService(f.store, f.data)
  const { projectId, sessionId } = await projects.createProject({ operationId: 'project', title: 'Fixture', creationMode: 'canvas' }) as { projectId: string; sessionId: string }
  const { workspaceItemId: boardId } = await projects.createTask({ operationId: 'board', projectId, sessionId, kind: 'canvas', title: 'Board' }) as { workspaceItemId: string }
  const initial = await f.repository.getPrimaryWorkflow(await projects.canvasWorkflowOwnerId(boardId), createCanvasPrimaryWorkflow)
  const { workflow } = await f.repository.applyCanvasCommand({ commandId: 'seed', workflowId: initial.id, expectedGraphRevision: initial.revision,
    operations: [{ type: 'add_nodes', nodes: [{ id: 'prompt', type: 'prompt', position: { x: 0, y: 0 }, data: { label: 'Draft', text: 'Not in history' } }] }] })
  const nodeId = workflow.nodes[0]!.id, workflowId = workflow.id
  const history = new CreativeCanvasHistoryService({ projects, repository: f.repository })
  const objective = 'Move the prompt'
  const unavailable = async (): Promise<never> => { throw new Error('No network or executable') }
  let tools: RuntimeToolPort
  const harness = new CreativeHarnessService({ projects, directory: f.dataDirectory, animation: {} as AnimationApi,
    ports: { getWorkflow: id => f.repository.getWorkflow(id), applyCanvasCommand: ({ scope, ...command }, authorize) => history.applyIntent(command, scope, authorize!),
      undoCanvasCommand: (command, authorize) => history.reverse(command, 'undo', authorize) },
    extensions: new CreativeExtensions({ projects, root: join(f.dataDirectory, 'extensions'), credentials: { get: async () => undefined, set: unavailable, delete: unavailable } }),
    resolveCanvasSelection: async (_project, _session, reference) => ({ reference }),
    runtimeFactory: options => {
      tools = options.tools
      return { start: async () => {}, health: async () => ({ healthy: true, version: 'fixture' }),
        createSession: async ({ parentId }) => parentId ? 'child-runtime-secret' : 'parent-runtime-secret',
        listSessions: async () => [], messages: async () => [], stop: async () => {}, close: async () => {},
        async send(session, _text, inputId) {
          const parent = session === 'parent-runtime-secret'
          const position = insert ? ((await tools.execute({ sessionId: session, inputId: inputId!, messageId: 'message', callId: 'read',
            toolName: 'canvas_read', args: { workflowId } }, new AbortController().signal)).result as { insertAt: { x: number; y: number } }).insertAt : undefined
          await tools.execute({ sessionId: session, inputId: inputId!, messageId: 'message', callId: 'call',
            toolName: parent ? 'harness_delegate' : 'canvas_apply', args: parent ? { role: 'canvas', targetRefs: [boardId], objective } : {
              workflowId, expectedGraphRevision: workflow.revision, operations: position ? [{ type: 'add_nodes', nodes: [
                { id: 'draft', type: 'prompt', position, data: { label: 'Draft', text: 'Temporary payload' } },
              ] }] : [{ type: 'move_nodes', positions: { [nodeId]: { x: 40, y: 40 } } }],
            } }, new AbortController().signal)
          return [{ id: inputId!, role: 'user', parts: [] }, { id: `answer-${inputId}`, role: 'assistant', completed: true, parentId: inputId!, parts: [{ type: 'text', text: 'Moved' }] }]
        },
        async *events(signal) { if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true })) },
        selectNativeModules: () => [], nativeToolSelection: () => undefined }
    }, resolveModel: async () => ({ binding: { providerId: 'fixture', modelId: 'text', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 32000 }, transport: unavailable }),
    runtimeExecutable: unavailable, runtimeCheck: async () => ({ installed: true, state: 'ready' }),
  })
  cleanup.push(async () => { await harness.close(); await f.close() })
  await harness.initialize()
  const settings = await harness.settings()
  await harness.request({ type: 'saveSettings', operationId: 'settings', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'text' } })
  if (primary) await harness.request({ type: 'send', operationId: 'parent-turn', sessionId, text: 'private parent context', context: [{
    kind: 'canvas_selection', schemaVersion: 1, id: 'attached', projectId, sessionId, workItemId: boardId, workflowId, nodeId, sourceGraphRevision: workflow.revision, target: { type: 'node' },
  }] })
  else await harness.canvasWorker({ type: 'canvasWorker', projectId, sessionId, boardId, selectionRevision: 0, action: 'delegate', operationId: 'delegate',
    objective, expectedWorkflowRevision: workflow.revision, selectedNodeIds: insert ? [] : [nodeId] })
  await vi.waitFor(async () => {
    expect((await projects.list('work', projectId))[0]?.value.state).toBe('succeeded')
    if (primary) expect((await projects.get('operation', 'parent-turn'))?.value.phase).toBe('completed')
  }, { timeout: 4000 })
  const operations = await projects.list('operation', projectId), snapshot = await projects.snapshot(projectId)
  async function rollback() {
    const scope = { type: 'canvasWorker' as const, projectId, sessionId, boardId, selectionRevision: 0 }
    const worker = (await harness.canvasWorker({ ...scope, action: 'list' })).workers[0]!
    const result = await harness.canvasWorker({ ...scope, action: 'rollback', operationId: 'undo', workItemId: worker.workItemId,
      sourceOperationId: worker.batch!.operationId, expectedWorkflowRevision: worker.batch!.workflowRevision })
    expect(result.workers[0]!.batch?.rolledBack).toBe(true)
    return projects.list('operation', projectId)
  }
  return { projectId, sessionId, boardId, workflowId, nodeId, operations, snapshot, projects, rollback, f }
}

it.each([false,true])('projects native canvas work; primary=%s', async primary => {
  const f = await completed(primary)
  const documents = captureWorkerHistory(f.projectId, f.snapshot.work, f.operations)
  const payload = { project: { sourceId: f.projectId, title: 'Fixture', brief: '', creationMode: 'canvas' as const }, sessions: f.snapshot.sessions,
    tasks: [{ id: 'task', workspaceItemId: f.boardId, kind: 'canvas' as const, title: 'Canvas', sortOrder: 1, sourceWorkflowId: f.workflowId }], documents }
  validateWorkerHistory(payload)
  expect(documents).toMatchObject([{ kind: 'document', value: { state: 'succeeded', answer: 'Moved', replayable: false, foreignHistory: true,
    parentKind: primary ? 'conversation' : 'canvas', workspaceItemId: f.boardId, sessionId: f.sessionId, workflowId: f.workflowId,
    result: { graphRevision: 2, nodes: [{ id: f.nodeId, parentId: f.workflowId }] } } }])
  expect(JSON.stringify(documents)).not.toMatch(/runtime|grant|command|inputId|budget|private parent context|Not in history|fingerprint/i)
})

it('rejects unresolved, foreign, orphaned and contradictory work even if the worker answered', async () => {
  const f = await completed()
  const row = f.snapshot.work[0]!
  const capture = (change: Record<string, unknown>, operations = f.operations) => captureWorkerHistory(f.projectId, [{ ...row, value: { ...row.value, ...change } }], operations)
  for (const change of [{ role: 'writer' }, { state: 'running' }, { state: 'unknown' }, { state: 'queued' }, { reviewRequired: true },
    { error: 'effect_unknown' }, { deliveries: [] }, { targetRefs: ['foreign'] }, { objective: 'forged' }]) expect(() => capture(change)).toThrow()
  expect(() => captureWorkerHistory(f.projectId, [], f.operations)).toThrow()
  for (const op of f.operations.filter(o => o.value.kind === 'canvas_worker' || o.value.kind === 'canvas_parent_request' || o.value.tool === 'canvas_apply' || o.value.kind === 'canvas_semantic_history')) {
    expect(() => capture({}, f.operations.filter(o => o !== op))).toThrow()
    expect(() => capture({}, f.operations.map(o => o === op ? { ...o, value: { ...o.value, phase: 'reconciliation_required' } } : o))).toThrow()
  }
  const ops = f.operations.filter(o => !o.id.startsWith('scheduler-'))
  const failed = capture({ state: 'failed', error: 'delivery_check_failed' }, ops.map(o => o.value.kind === 'canvas_worker'
    ? { ...o, value: { ...o.value, canvasAnswer: 'Authorization: Bearer hidden-key password=private' } } : o))
  expect(failed[0]!.value).toMatchObject({ state: 'failed', reason: 'delivery_check_failed', result: { graphRevision: 2 } })
  expect(JSON.stringify(failed)).not.toMatch(/hidden-key|private/)
  const before = ops.filter(o => o.value.tool !== 'canvas_apply' && o.value.kind !== 'canvas_semantic_history').map(o => {
    if (o.value.kind !== 'canvas_worker') return o
    const { kind, turnId, sessionId, workItemId, grantHash } = o.value
    return { ...o, value: { kind, turnId, sessionId, workItemId, grantHash, phase: 'prepared' } }
  })
  const cancelled = capture({ state: 'cancelled', error: 'cancelled_before_submission', runtimeSessionId: undefined,
    startedAt: undefined, finishedAt: undefined, deliveries: [] }, before)
  expect(cancelled[0]!.value.state).toBe('cancelled')
  expect(cancelled[0]!.value.result).toBeUndefined()
})

it('round-trips inert documents through the portable scrubber, copy and two new SQLite domains', async () => {
  const f = await completed(true)
  const documents = captureWorkerHistory(f.projectId, f.snapshot.work, f.operations)
  const source: CreativeArchivePayload = { version: 1, project: { sourceId: f.projectId, title: 'Fixture', brief: '', creationMode: 'canvas' },
    tasks: [{ id: 'task', workspaceItemId: f.boardId, kind: 'canvas', title: 'Canvas', sortOrder: 1, sourceWorkflowId: f.workflowId }],
    sessions: f.snapshot.sessions, documents, workHistory: [], originals: [], links: [], directors: [], animations: [],
    storyboards: { version: 1, scope: 'history', books: [], contents: [] } }
  const ids = Object.fromEntries([...creativeIdentityReferences(source)].map((id, i) => [id, `copy-${i}`]))
  let p = remapCreativeIdentities(creativePortableValue(source), ids) as CreativeArchivePayload
  validateWorkerHistory(p)
  expect(p.documents[0]!.value).toMatchObject({ workItemId: ids[documents[0]!.value.workItemId], parentId: ids['parent-turn'],
    messageId: ids['user-parent-turn'], workspaceItemId: ids[f.boardId], result: { nodes: [{ id: ids[f.nodeId], parentId: ids[f.workflowId] }] } })
  expect(() => validateWorkerHistory({ ...p, tasks: [] })).toThrow()
  expect(() => validateWorkerHistory({ ...p, documents: [...p.documents, ...p.documents] })).toThrow()
  for (const change of [{ runtimeSessionId: 'forged' }, { replayable: true }, { result: undefined }, { messageId: 'foreign' }]) {
    const d = p.documents[0]!
    expect(() => validateWorkerHistory({ ...p, documents: [{ ...d, value: { ...d.value, ...change } }] })).toThrow()
  }
  for (let i = 0; i < 2; i++) {
    const target = await templateServiceTestFixture()
    cleanup.push(() => target.close())
    const projects = new CreativeProjectService(target.store, target.data)
    await projects.commit('restore', p, creativeMutations(p, {}, new Map()), null)
    const restored = await projects.snapshot(p.project.sourceId)
    expect(restored.work).toHaveLength(0)
    const extra = captureWorkerHistory(p.project.sourceId, restored.work, await projects.list('operation', p.project.sourceId))
    expect(extra).toHaveLength(0)
    expect(restored.documents.map(d => d.value)).toEqual(p.documents.map(d => d.value))
    p = { ...p, sessions: restored.sessions, documents: restored.documents }
    validateWorkerHistory(p)
  }
})

function profile() {
  return templateServiceTestFixture(path => new SqliteGenerationRepository(generationStoragePaths(dirname(path)).databasePath))
}
function archive(f: Awaited<ReturnType<typeof profile>>, projects: CreativeProjectService) {
  const core = { getVideoToolDataDir: () => f.dataDirectory, getVideoToolDataStore: () => f.data, readVideoToolData: () => f.data.readStrict(),
    getGenerationStorageRuntime: () => ({ readModel: f.database }), getWorkbenchProjectRuntime: () => f.projects,
    getWorkbenchLibraryService: () => f.library, getVideoAnnotationService: () => ({}) }
  return new CreativeProjectArchive({ projects, core: core as never, workflows: { getWorkflowRepository: () => f.repository } as never,
    animation: {} as never, chatText: {} as never, dialog: {} as never })
}

it('retains private board drafts after opening an original and a remapped copy in new SQLite domains',async()=>{
  const f=await completed(false,false)
  const {sessionId}=await projectAgentSession(f.projects,f.projectId,{kind:'canvas',id:f.boardId},'Board agent')
  const session=await f.projects.session(sessionId)
  await f.projects.commit('draft',{sessionId},[{kind:'session',id:sessionId,projectId:f.projectId,
    expectedRevision:session.revision,value:{...session.value,draft:'Keep private'}}],null)
  const original=join(f.f.exportDirectory,'private.hoodcreative'), copy=join(f.f.exportDirectory,'private-copy.hoodcreative')
  await archive(f.f,f.projects).saveFile({operationId:'save',projectId:f.projectId,destination:original})
  for(const path of [original,copy]){
    const g=await profile();cleanup.push(()=>g.close())
    const projects=new CreativeProjectService(g.store,g.data), files=archive(g,projects)
    await files.openFile({operationId:'open',source:path})
    const snapshot=await projects.snapshot()
    const task=snapshot.tasks[0]!
    const scope=await projectAgentSession(projects,task.projectId!,{kind:'canvas',id:task.value.workspaceItemId},'Board agent')
    expect((await projects.session(scope.sessionId)).value.draft).toBe('Keep private')
    expect(visibleSnapshot(snapshot).sessions.some(s=>s.value.draft==='Keep private')).toBe(false)
    if(path===original){
      expect(scope.sessionId).toBe(sessionId)
      await files.saveCopy({operationId:'copy',projectId:task.projectId!,destination:copy})
    }else expect(scope.sessionId).not.toBe(sessionId)
  }
},20000)

it.each([false,true])('persists only the proven inverse and never requires a deleted prompt in an independent copy; added=%s', async insert => {
  const f = await completed(false, insert)
  const ops = await f.rollback()
  const documents = captureWorkerHistory(f.projectId, f.snapshot.work, ops)
  const result = documents[0]!.value.result!
  expect(result.rollback).toMatchObject({ operationId: `canvas-rollback-${creativeFingerprint('undo')}`, graphRevision: 3, removedEdges: [] })
  expect(result.nodes).toHaveLength(insert ? 0 : 1)
  expect(result.rollback!.removedNodes).toHaveLength(insert ? 1 : 0)
  expect(JSON.stringify(documents)).not.toMatch(/Temporary payload|inverse|canvasBatch|canvasRollback|appliedCanvasCommands|runtimeSessionId/)
  const original = join(f.f.exportDirectory, 'original.hoodcreative'), copy = join(f.f.exportDirectory, 'copy.hoodcreative')
  const files = archive(f.f, f.projects)
  const request = { operationId: 'save', projectId: f.projectId, destination: original }
  if (insert) {
    const links = await f.projects.list('link', f.projectId)
    const stale = links.find(l => l.value.objectKind === 'canvas_node')!
    expect(stale.value.objectId).toBe(result.rollback!.removedNodes[0]!.id)
    expect(projectWorkerHistoryLinks(links, documents)).toEqual(links.filter(l => l !== stale))
    for (const patch of [{ revision: 3 }, { parentId: 'other' }, { createdByWorkItemId: 'other' }, { createdBySessionId: 'other' }]) {
      const foreign = { ...stale, value: { ...stale.value, ...patch } }
      expect(projectWorkerHistoryLinks([foreign], documents)).toEqual([foreign])
    }
  }
  await files.saveFile(request)
  for (const path of [original, copy]) {
    const g = await profile(); cleanup.push(() => g.close())
    const projects = new CreativeProjectService(g.store, g.data), files = archive(g, projects)
    await files.openFile({ operationId: 'open', source: path })
    const rows = await projects.list('document'), d = rows.find(r => r.value.documentKind === 'canvas_worker_history')!
    const value = d.value as typeof documents[number]['value']
    expect(value.result!.rollback!.graphRevision).toBe(3)
    expect(await projects.list('work')).toHaveLength(0)
    const board = await g.repository.getWorkflow(value.workflowId)
    expect(board.nodes).toHaveLength(1)
    if (!insert) expect(value.result!.nodes[0]!.id).toBe(board.nodes[0]!.id)
    if (path === original) {
      expect(value).toEqual(documents[0]!.value)
      await files.saveCopy({ operationId: 'copy', projectId: d.projectId!, destination: copy })
    } else {
      expect(value.result!.rollback!.operationId).not.toBe(result.rollback!.operationId)
      if (insert) expect(value.result!.rollback!.removedNodes[0]!.id).not.toBe(result.rollback!.removedNodes[0]!.id)
      await files.saveFile({ operationId: 'resave', projectId: d.projectId!, destination: copy })
    }
    expect(g.notCalled).not.toHaveBeenCalled()
  }
}, 20000)

it('rejects rollback claims without exact applied and native compensation receipts', async () => {
  const f = await completed(false, true), ops = await f.rollback()
  const undo = ops.find(o => o.value.action === 'undo')!, owner = ops.find(o => o.value.kind === 'canvas_worker')!
  const applied = ops.find(o => o.value.action === 'apply' && o.value.kind === 'canvas_semantic_history')!
  const capture = (rows: typeof ops) => captureWorkerHistory(f.projectId, f.snapshot.work, rows)
  expect(() => capture(ops.filter(o => o !== undo))).toThrow()
  const changed = (row: typeof undo, patch: Record<string, unknown>) => ops.map(o => o !== row ? o : { ...o, value: { ...o.value, ...patch } })
  for (const patch of [{ phase: 'canvas_prepared' }, { phase: 'canvas_rejected' }, { dispatchState: 'prepared' }, { sourceOperationId: 'foreign' },
    { before: applied.value.before }, { fingerprint: 'no' }, { payloadFingerprint: 'no' }, { command: applied.value.command }, { scope: applied.value.scope },
    { result: undefined }, { result: applied.value.result }, { canvasWorkItemId: 'other' }, { inverse: [] }]) expect(() => capture(changed(undo, patch))).toThrow()
  for (const canvasRollback of [undefined, 'unknown', owner.value.canvasBatch]) expect(() => capture(changed(owner, { canvasRollback }))).toThrow()
  for (const row of [applied, undo]) {
    const result = row.value.result as CanvasCommandResult, ledger = result.workflow.appliedCanvasCommands!, last = ledger.at(-1)!
    for (const patch of [{ payloadFingerprint: 'wrong' }, { graphRevision: 100 }, { changedNodeIds: [] }, { changedEdgeIds: ['foreign'] }, { commandId: 'foreign' }]) {
      const workflow = { ...result.workflow, appliedCanvasCommands: [...ledger.slice(0,-1), { ...last, ...patch }] }
      expect(() => capture(changed(row, { result: { ...result, workflow } }))).toThrow()
    }
  }
})

it('fails closed after the native undo reached disk but its acknowledgement was lost', async () => {
  const f = await completed(false, true)
  const apply = f.f.repository.applyCanvasCommand.bind(f.f.repository)
  vi.spyOn(f.f.repository, 'applyCanvasCommand').mockImplementationOnce(async command => {
    await apply(command)
    throw new Error('Lost native undo acknowledgement')
  })
  await expect(f.rollback()).rejects.toThrow()
  const graph = await f.f.repository.getWorkflow(f.workflowId)
  expect(graph.revision).toBe(3)
  expect(graph.nodes).toHaveLength(1)
  const ops = await f.projects.list('operation', f.projectId)
  expect(ops.find(o => o.value.action === 'undo')!.value.phase).toBe('canvas_prepared')
  expect(() => captureWorkerHistory(f.projectId, f.snapshot.work, ops)).toThrow()
  await expect(archive(f.f, f.projects).saveFile({ operationId: 'refuse', projectId: f.projectId,
    destination: join(f.f.exportDirectory, 'unknown.hoodcreative') })).rejects.toThrow(/worker history/)
})
