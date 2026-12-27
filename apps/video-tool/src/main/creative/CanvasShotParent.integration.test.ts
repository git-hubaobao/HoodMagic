import { openCanvasAgent } from '../workflows/openCanvasAgent'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import { afterEach, expect, it, vi } from 'vitest'
import type { AnimationApi } from '../../shared/animation/contracts'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import type { StoryboardShotPlanPorts } from '../plugins/StoryboardShotPlan'
import { VideoToolDataStore } from '../videoToolDataStore'
import { WorkflowRepository } from '../workflows/workflowRepository'
import type { ShotDelegation } from './CanvasShotDelegation'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectAdmissionBarrier } from './CreativeProjectAdmissionBarrier'
import { CreativeProjectService } from './CreativeProjectService'
import type { CreativeHarnessRuntimeAdapter, RuntimeToolPort } from './runtime/contracts'
import { CreativeCanvasHistoryService } from './tools/CreativeCanvasHistoryService'
import { createProductionCreativeDeliveryVerifier } from './tools/createProductionCreativeDeliveryVerifier'

vi.mock('../features/generation/GenerationCatalogCapabilityResolver', () => ({
  resolveGenerationCatalogCapabilityForIdentity: () => ({
    videoProductPolicy: { imageMax: 9, videoMax: 1 }, videoOperations: { reference: 'ready' },
  }),
}))

const cleanup: Array<() => Promise<void>> = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
const denied = { code: 'canvas_worker_scope_invalid', outcome: 'not_executed' }

// Only the runtime and provider catalog are synthetic. Hold each model send open
// so controls and tool invocations hit an actual live parent/child, not a stub grant.
async function open(directory: string, existing?: { projectId: string; sessionId: string }) {
  const db = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
  const data = new VideoToolDataStore(join(directory, 'data.json'))
  const projects = new CreativeProjectService(db, data, undefined, true)
  const repository = new WorkflowRepository({ dataDirectory: directory, assertProjectExists: id => data.assertExistingWorkflowOwner(id) })
  const history = new CreativeCanvasHistoryService({ projects, repository })
  const pending = new Map<string, () => void>()
  let service: CreativeHarnessService, closed = false
  const close = async () => {
    if (closed) return
    closed = true
    for (const release of pending.values()) release()
    try { await service?.close() } finally { await db.close() }
  }
  cleanup.push(close)
  if (!existing) await data.transact(current => current)
  const { projectId, sessionId } = existing ?? await projects.createProject({ operationId: 'project', title: 'Studio', creationMode: 'canvas' }) as
    { projectId: string; sessionId: string }
  const getBook = (bookId: string) => db.workbench({ type: 'getStoryboardBook', input: { bookId } })
  const core = {
    getStoryboardRuntime: () => ({ documents: { get: getBook } }),
    getMediaConfigurationV5Service: () => ({ listRuntimeCatalog: async () => ({
      mediaModelConfigs: [{ mediaKind: 'video', id: 'video-config', upstreamModel: 'demo', providerConnectionId: 'connection' }],
      providerConnections: [{ id: 'connection', providerProfileId: 'fixture' }],
    }) }),
  } as unknown as StoryboardShotPlanPorts['core']
  const host = { queries: { getSelection: async () => undefined, listNodeRuns: async () => ({ items: [] }) } } as unknown as StoryboardShotPlanPorts['host']
  const stop = vi.fn(async (_id: string) => {})
  let count = 0, tools: RuntimeToolPort
  const createSession = vi.fn<CreativeHarnessRuntimeAdapter['createSession']>(async ({ parentId }) =>
    `${existing ? 'new-' : ''}${parentId ? 'child' : 'primary'}-${++count}`)
  const send = vi.fn<CreativeHarnessRuntimeAdapter['send']>(async (_session, _text, inputId) => {
    if (!closed) await new Promise<void>(release => pending.set(inputId!, release))
    return [{ id: inputId!, role: 'user', parts: [] }, { id: `answer-${inputId}`, role: 'assistant', completed: true,
      parentId: inputId!, parts: [{ type: 'text', text: 'Local draft only' }] }]
  })
  const animation = {} as AnimationApi
  const admission = new CreativeProjectAdmissionBarrier({ resolveGenerationProjects: () => [] })
  service = new CreativeHarnessService({ projects, directory, animation, admission,
    shotPorts: { projectId, core, projects, host, workflows: repository },
    deliveryVerifier: createProductionCreativeDeliveryVerifier({ projects, workflows: { getWorkflowRepository: () => repository } as never,
      core: core as never, chatText: {} as never, animation }),
    ports: { getWorkflow: id => repository.getWorkflow(id),
      applyCanvasCommand: ({ scope, ...command }, authorize) => history.applyIntent(command, scope, authorize!),
      undoCanvasCommand: (command, authorize) => history.reverse(command, 'undo', authorize) },
    extensions: new CreativeExtensions({ projects, root: join(directory, 'extensions'),
      credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
    runtimeFactory: options => {
      tools = options.tools
      return { start: async () => {}, health: async () => ({ healthy: true, version: 'fixture' }), createSession,
        listSessions: async () => [], messages: async () => [], send, stop, close: async () => {},
        async *events(signal) { if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true })) },
        selectNativeModules: () => [], nativeToolSelection: () => undefined }
    },
    resolveModel: async () => ({ binding: { providerId: 'fixture', modelId: 'text', protocol: 'chat_completions',
      toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 32000 }, transport: async () => { throw new Error('No network') } }),
    runtimeExecutable: async () => { throw new Error('No executable') }, runtimeCheck: async () => ({ installed: true, state: 'ready' }),
  })
  await service.initialize()
  if (!existing) {
    const settings = await service.settings()
    await service.request({ type: 'saveSettings', operationId: 'settings', expectedRevision: settings.revision,
      settings: { ...settings.settings, modelId: 'text' } })
  }
  const turn = async (index: number) => {
    await vi.waitFor(() => expect(send.mock.calls.length).toBeGreaterThan(index), { timeout: 2500 })
    const [runtime, text, inputId] = send.mock.calls[index]!
    const call = (toolName: string, args: unknown, input = inputId!) => tools.execute({ sessionId: runtime, inputId: input,
      toolName, args, messageId: `message-${index}`, callId: `call-${++count}` }, new AbortController().signal)
    return { runtime, text, inputId: inputId!, call, allowed: () => tools.fixedToolNames?.(runtime), finish: () => pending.get(inputId!)!() }
  }
  return { service, db, projects, repository, getBook, projectId, sessionId, send, stop, createSession, turn, close }
}

async function fixture() {
  const tmp = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../../tmp')
  await mkdir(tmp, { recursive: true })
  const directory = await mkdtemp(join(tmp, 'shot-parent-'))
  cleanup.push(async () => {
    if (dirname(resolve(directory)) !== tmp) throw new Error('Unexpected test profile location')
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  const f = await open(directory)
  const { projectId, sessionId, projects, db, repository } = f
  const { workspaceItemId: boardId } = await projects.createTask({ projectId, sessionId, operationId: 'board', kind: 'canvas', title: 'Board' }) as { workspaceItemId: string }
  const initial = await repository.getPrimaryWorkflow(await projects.canvasWorkflowOwnerId(boardId), createCanvasPrimaryWorkflow)
  const book = await db.workbench({ type: 'createStoryboardBook', input: { commandId: 'book', title: 'Local book' } })
  const { bookId } = book.book
  await db.workbench({ type: 'applyStoryboardCommand', input: { commandId: 'rows', clientId: 'test', bookId,
    guard: { structureRevision: book.book.structureRevision }, operation: { kind: 'insertRows', count: 2, afterRowId: book.rows[0]!.rowId } } })
  const rows = await f.getBook(bookId)
  const column = rows.columns.find(c => c.binding.kind === 'prompt' && c.kind === 'text')!
  for (const cell of rows.cells.filter(c => c.columnId === column.columnId)) {
    await db.workbench({ type: 'applyStoryboardCommand', input: { commandId: `prompt-${cell.rowId}`, clientId: 'test', bookId,
      guard: { cells: [{ cellId: cell.cellId, expectedValueRevision: cell.valueRevision }] },
      operation: { kind: 'setCellValue', cellId: cell.cellId, value: { kind: 'text', text: 'Private storyboard text' } } } })
  }
  const current = await f.getBook(bookId)
  const { workflow: graph, nodeIdentityAssignments } = await repository.applyCanvasCommand({ workflowId: initial.id,
    commandId: 'source', expectedGraphRevision: initial.revision, operations: [{ type: 'add_nodes', nodes: [
      { id: 'source', type: 'storyboard_source', data: { bookId, rowScope: { kind: 'all' } }, position: { x: 0, y: 0 } },
    ] }] })
  const scope = { projectId, sessionId, boardId, selectionRevision: 0 }
  const request: ShotDelegation = { ...scope, type: 'storyboardPlan', action: 'delegate', language: 'en', command: {
    operationId: 'three-shots', boardId, sourceNodeId: nodeIdentityAssignments[0]!.permanentNodeId, bookId,
    modelConfigId: 'video-config', expectedGraphRevision: graph.revision, expectedBookRevision: current.book.revision,
    shots: current.rows.slice(0, 3).map(({ rowId }) => ({ rowId })),
  } }
  const delegate = { role: 'canvas', targetRefs: [boardId], objective: 'Bind the three approved shots' }
  const bind = { workflowId: graph.id, expectedGraphRevision: graph.revision }
  const list = () => f.service.canvasWorker({ ...scope, type: 'canvasWorker', action: 'list' })
  const start = async () => {
    const receipt = await f.service.delegateStoryboard(request) as { turnId: string; queued: boolean }
    const parent = await f.turn(0)
    return { receipt, parent }
  }
  const child = async () => {
    const started = await start()
    const result = await started.parent.call('harness_delegate', delegate)
    const worker = await f.turn(1)
    return { ...started, worker, workItemId: String(result.workItemId) }
  }
  const reopen = async () => { await f.close(); return open(directory, { projectId, sessionId }) }
  return { ...f, scope, graph, request, delegate, bind, list, start, child, reopen }
}

it('delegates a frozen shot plan from the private board without lending the main chat', async () => {
  const f = await fixture()
  const sessionId = (await openCanvasAgent(f.projects, f.projectId, f.scope.boardId)).value.sessionId!
  expect(sessionId).not.toBe(f.sessionId)
  await expect(f.service.request({type:'send',sessionId,operationId:'unbound',text:'general chat'}))
    .rejects.toMatchObject({code:'creative_object_not_granted'})
  await f.service.delegateStoryboard({ ...f.request, sessionId })
  const parent = await f.turn(0)
  expect(parent.allowed()).toEqual(['harness_delegate'])
  await parent.call('harness_delegate', f.delegate)
  expect((await f.turn(1)).allowed()).toEqual(['canvas_bind_shots'])
  expect((await f.projects.session(f.sessionId)).value.messages).toHaveLength(0)
})

it('restricts the shot parent by role, input and board and admits only one child', async () => {
  const f = await fixture(), { parent, receipt } = await f.start()
  expect(parent.allowed()).toEqual(['harness_delegate'])
  expect(parent.text).not.toContain('Private storyboard text')
  for (const role of ['creative', 'Canvas', 'canvas ', '', undefined]) {
    await expect(parent.call('harness_delegate', { ...f.delegate, role })).rejects.toMatchObject(denied)
  }
  for (const name of ['canvas_bind_shots', 'canvas_apply', 'canvas_generate', 'project_context']) {
    await expect(parent.call(name, f.bind)).rejects.toMatchObject(denied)
  }
  await expect(parent.call('harness_delegate', f.delegate, 'other-input')).rejects.toThrow()
  await expect(parent.call('harness_delegate', { ...f.delegate, targetRefs: ['another-board'] })).rejects.toThrow()
  expect(await f.projects.list('work', f.projectId)).toHaveLength(0)
  const accepted = await parent.call('harness_delegate', f.delegate)
  expect(accepted).toMatchObject({ state: 'queued', workItemId: expect.any(String) })
  const worker = await f.turn(1)
  expect(worker.allowed()).toEqual(['canvas_bind_shots'])
  expect(worker.text).not.toContain('Private storyboard text')
  await expect(worker.call('harness_delegate', f.delegate)).rejects.toThrow()
  await expect(parent.call('harness_delegate', f.delegate)).rejects.toThrow()
  expect((await f.projects.get('operation', `shot-child:${receipt.turnId}`))?.value.childId).toBe(accepted.workItemId)
  expect(await f.projects.list('work', f.projectId)).toHaveLength(1)
  expect(f.createSession).toHaveBeenCalledTimes(2)
  expect((await f.repository.getWorkflow(f.graph.id)).revision).toBe(f.graph.revision)
})

it('stops an active shot parent before it delegates and rejects late calls for that same input', async () => {
  const f = await fixture(), { parent, receipt } = await f.start()
  await f.service.request({ type: 'control', scope: 'session', projectId: f.projectId, sessionId: f.sessionId, operationId: 'cancel', action: 'stop' })
  expect(f.stop).toHaveBeenCalledWith(parent.runtime)
  await expect(parent.call('harness_delegate', f.delegate)).rejects.toThrow()
  expect(await f.projects.get('operation', `shot-child:${receipt.turnId}`)).toBeUndefined()
  expect(await f.projects.list('work', f.projectId)).toHaveLength(0)
})

it('allows withdrawal, not editing, of a queued shot request and never dispatches it on reopen or retry', async () => {
  const f = await fixture()
  await f.service.request({ type: 'send', sessionId: f.sessionId, operationId: 'ordinary', text: 'Keep this conversation busy' })
  const ordinary = await f.turn(0)
  const receipt = await f.service.delegateStoryboard(f.request) as { turnId: string; queued: boolean }
  expect(receipt.queued).toBe(true)
  const queued = (await f.projects.get('operation', receipt.turnId))!
  expect(queued.value).toMatchObject({ phase: 'queued', shotBatch: { command: f.request.command } })
  const change = { type: 'updateQueuedInput' as const, sessionId: f.sessionId, inputOperationId: receipt.turnId, expectedRevision: queued.revision }
  await expect(f.service.request({ ...change, operationId: 'change', text: 'Delegate a different task' })).rejects.toMatchObject(denied)
  await expect(f.service.request({ ...change, operationId: 'withdraw', remove: true })).resolves.toMatchObject({ result: { state: 'withdrawn' } })
  ordinary.finish()
  await vi.waitFor(async () => expect((await f.projects.get('operation', 'ordinary'))?.value.phase).toBe('completed'))
  expect(f.send).toHaveBeenCalledTimes(1)
  const next = await f.reopen()
  await expect(next.service.delegateStoryboard(f.request)).resolves.toEqual(receipt)
  expect((await next.projects.get('operation', receipt.turnId))?.value).toMatchObject({ phase: 'cancelled', withdrawnBeforeStart: true })
  expect(await next.projects.list('work', f.projectId)).toHaveLength(0)
  expect(next.send).not.toHaveBeenCalled()
  expect(next.createSession).not.toHaveBeenCalled()
})

it('blocks new parent admission during takeover and blocks a pending parent from delegating after takeover', async () => {
  const f = await fixture()
  const control = (action: 'takeover' | 'release', operationId: string) => f.service.canvasWorker({ ...f.scope, type: 'canvasWorker', action, operationId })
  expect((await control('takeover', 'take-first')).takenOver).toBe(true)
  await expect(f.service.delegateStoryboard(f.request)).rejects.toMatchObject(denied)
  expect(f.send).not.toHaveBeenCalled()
  await control('release', 'release')
  const { parent } = await f.start()
  await control('takeover', 'take-again')
  await expect(parent.call('harness_delegate', f.delegate)).rejects.toThrow()
  expect((await f.list()).workers).toHaveLength(0)
  expect(f.send).toHaveBeenCalledTimes(1)
})

it.each(['stop', 'takeover'] as const)('denies the live child and a replacement child after %s', async action => {
  const f = await fixture(), { parent, worker, workItemId } = await f.child()
  const base = { ...f.scope, type: 'canvasWorker' as const, operationId: 'control' }
  if (action === 'stop') {
    const request = { ...base, action, workItemId }
    await f.service.canvasWorker(request)
    await f.service.canvasWorker(request)
  } else {
    const taken = await f.service.canvasWorker({ ...base, action })
    expect(taken.workers).toMatchObject([{ workItemId, state: 'waiting_user' }])
    await expect(worker.call('canvas_bind_shots', f.bind)).rejects.toThrow()
    await f.service.canvasWorker({ ...base, action: 'release', operationId: 'release' })
  }
  expect(f.stop).toHaveBeenCalledExactlyOnceWith(worker.runtime)
  await expect(worker.call('canvas_bind_shots', f.bind)).rejects.toThrow()
  await expect(parent.call('harness_delegate', f.delegate)).rejects.toThrow()
  expect(await f.projects.list('work', f.projectId)).toHaveLength(1)
  expect(f.send).toHaveBeenCalledTimes(2)
  expect(await f.repository.getWorkflow(f.graph.id)).toEqual(f.graph)
})

it('serializes competing child claims without blocking the winning worker', async () => {
  const f = await fixture(), { parent } = await f.start()
  const claims = await Promise.allSettled([parent.call('harness_delegate', f.delegate), parent.call('harness_delegate', f.delegate)])
  expect(claims.filter(c => c.status === 'fulfilled')).toHaveLength(1)
  expect(await f.projects.list('work', f.projectId)).toHaveLength(1)
  const gates = await f.service.request({ type: 'effectGates', projectId: f.projectId, sessionId: f.sessionId })
  expect(gates.result).toEqual([])
  await vi.waitFor(async () => {
    const result = await f.list()
    expect(result.workers).toMatchObject([{ state: 'running' }])
    expect(f.send).toHaveBeenCalledTimes(2)
  })
})

it('accepts one real three-shot publication across retries and cold reopen', async () => {
  const f = await fixture(), { receipt, parent, worker } = await f.child()
  await expect(worker.call('canvas_bind_shots', f.bind, 'other-input')).rejects.toThrow()
  await expect(worker.call('canvas_bind_shots', f.bind)).resolves.toMatchObject({ state: 'completed' })
  await expect(worker.call('canvas_bind_shots', f.bind)).rejects.toThrow()
  worker.finish()
  await vi.waitFor(async () => expect((await f.list()).workers).toMatchObject([{ state: 'succeeded' }]))
  await expect(parent.call('harness_delegate', f.delegate)).rejects.toThrow()
  parent.finish()
  await vi.waitFor(async () => expect((await f.projects.get('operation', receipt.turnId))?.value.phase).toBe('completed'))
  const saved = await f.repository.getWorkflow(f.graph.id)
  expect(saved.revision).toBe(f.graph.revision + 1)
  expect(saved.nodes.filter(n => n.type === 'video_generation')).toHaveLength(3)
  expect(saved.edges.map(e => e.binding)).toEqual(f.request.command.shots.map(({ rowId }) => expect.objectContaining({ mode: 'storyboard_row', rowId })))
  const next = await f.reopen()
  await expect(next.service.delegateStoryboard(f.request)).resolves.toEqual(receipt)
  await expect(next.service.delegateStoryboard({ ...f.request, command: { ...f.request.command, shots: [...f.request.command.shots].reverse() } })).rejects.toThrow()
  const work = await next.projects.list('work', f.projectId)
  expect(work).toHaveLength(1)
  expect((await next.projects.get('operation', `shot-child:${receipt.turnId}`))?.value.childId).toBe(work[0]!.id)
  expect(await next.repository.getWorkflow(f.graph.id)).toEqual(saved)
  expect(next.send).not.toHaveBeenCalled()
  expect(next.createSession).not.toHaveBeenCalled()
})

it.each(['same service', 'cold reopen'])('denies late shot-parent input during a later ordinary turn: %s', async mode => {
  const f = await fixture(), { parent, receipt } = await f.start()
  parent.finish()
  await vi.waitFor(async () => expect((await f.projects.get('operation', receipt.turnId))?.value.phase).toBe('completed'))
  const current = mode === 'cold reopen' ? await f.reopen() : f
  await current.service.request({ type: 'send', operationId: 'next-turn', sessionId: f.sessionId, text: 'Discuss the plan only' })
  const next = await current.turn(mode === 'cold reopen' ? 0 : 1)
  expect(next.runtime).toBe(parent.runtime)
  expect(next.inputId).not.toBe(parent.inputId)
  expect(next.allowed()).toBeUndefined()
  const late = next.call('harness_delegate', { role: 'creative', objective: 'Unapproved general work' }, parent.inputId)
  await expect(late).rejects.toThrow()
  expect(await current.projects.list('work', f.projectId)).toHaveLength(0)
})
