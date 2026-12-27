import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAcceptedGenerationRun, type GenerationExecutor, type StartGenerationCommand } from '@hoodmagic/generation-core'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { CreativeToolScope } from '../../shared/creative/tools'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import { GenerationRuntimeHost } from '../features/generation/GenerationRuntimeHost'
import type { GenerationStore } from '../features/generation/GenerationStore'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { DirectorSceneService } from '../workbench/director/DirectorSceneService'
import { DirectorExportCoordinator } from '../workbench/director/DirectorExportCoordinator'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import { HarnessScheduler, type HarnessSchedulerSnapshot, type HarnessWork } from './runtime/HarnessScheduler'
import type { CreativeRuntimeAdapter } from './runtime/contracts'
import { createProductionBusinessPorts } from './tools/createProductionBusinessPorts'

const cleanup: (() => Promise<unknown> | void)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); vi.restoreAllMocks() })

type Canvas = { workspaceItemId: string; workflowId: string }
const nodeOperation = () => [{ type: 'add_nodes', nodes: [{ id: 'agent-draft', type: 'prompt', position: { x: 30, y: 40 }, data: { label: 'Authority proof', text: 'Persisted original' } }] }]

/** Real SQLite, JSON task index, WorkflowRepository, native ports and cancellers.
 * The worker-grant snapshot is explicitly nonexecuting: no embedded agent/model calls.
 */
async function fixture() {
  const f = await templateServiceTestFixture(); cleanup.push(f.close)
  const projects = new CreativeProjectService(f.store, f.data), scenes = new DirectorSceneService(f.store, () => {})
  const created = await projects.createProject({ operationId: 'authority-parent', title: 'Main owner authority', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const chatText = new ChatTextService({ store: f.store, chatExists: async id => (await f.data.read()).workspaceItems.some(item => item.kind === 'chat' && item.id === id) })
  const database = f.database as unknown as GenerationStore
  const hostStore = new Proxy(database, { get(target, key) { if (key === 'close') return undefined; const value = Reflect.get(target, key); return typeof value === 'function' ? value.bind(target) : value } })
  const host = new GenerationRuntimeHost({ dataDirectory: f.dataDirectory, store: hostStore, getWorkflow: id => f.repository.getWorkflow(id) }); cleanup.push(() => host.dispose())
  host.registerExecutor({ mediaKind: 'text', capabilities: { mediaKind: 'text', asynchronous: false, supportsCancellation: true, supportsReconciliation: false, supportsMultipleOutputs: false, supportsIdempotencyKey: false, maxOutputs: 1, acceptedInputMedia: [] },
    prepare: f.notCalled, submit: f.notCalled, reconcile: f.notCalled, materialize: f.notCalled, cancel: async () => ({ disposition: 'cancelled' }),
  } as GenerationExecutor<unknown>)
  const exports = new DirectorExportCoordinator({ dataDirectory: f.dataDirectory, store: f.store, managed: f.library.managed,
    render: async (_snapshot, _directory, signal) => new Promise((_resolve, reject) => { if (signal.aborted) reject(new Error('Local render cancelled')); else signal.addEventListener('abort', () => reject(new Error('Local render cancelled')), { once: true }) }),
    verifyTextures: async () => {}, changed: () => {}, libraryChanged: () => {},
  }); cleanup.push(() => exports.dispose())
  const core = { readVideoToolData: () => f.data.read(), getWorkbenchProjectRuntime: () => f.projects,
    getDirectorRuntime: () => ({ scenes, api: { createDirectorScene: scenes.create.bind(scenes), getDirectorScene: scenes.get.bind(scenes), saveDirectorScene: scenes.save.bind(scenes), getDirectorExport: (id: string) => exports.get(id), cancelDirectorExport: (id: string) => exports.cancel(id) } }),
  } as unknown as MainCoreRuntime
  const workflows = { getWorkflowRepository: () => f.repository, getGenerationRuntimeHost: () => host } as unknown as MainWorkflowRuntime
  const ports = createProductionBusinessPorts({ core, workflows, projects, chatText })
  const service = new CreativeHarnessService({ projects, ports, directory: resolve(f.root, 'creative'), animation: {} as AnimationApi,
    extensions: new CreativeExtensions({ projects, root: resolve(f.root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
    resolveModel: f.notCalled, runtimeExecutable: f.notCalled, runtimeCheck: f.notCalled,
  }); cleanup.push(() => service.close())
  const contexts = (service as unknown as { runtimes: Map<string, Promise<unknown>> }).runtimes
  cleanup.push(() => contexts.clear())
  let sequence = 0
  const scope = (label: string, workItemId?: string): CreativeToolScope => ({ ...created, operationId: `${label}-${++sequence}`, ...(workItemId ? { workItemId } : {}) })
  const work = (id: string, targetRefs: string[]): HarnessWork => ({ id, ...created, role: 'local-authority-fixture', objective: 'Verify native authorization without executing a model', dependsOn: [], targetRefs, readVersions: {}, state: 'paused', attempt: 0, inputId: `input-${id}`, deliveries: [] })
  const snapshot = (works: HarnessWork[], paused = false): HarnessSchedulerSnapshot => ({ projectId: created.projectId, revision: 1, paused, works, takenOverTargets: [], maxAgents: 2, budgets: { media: { limit: 4, reservations: [], completed: [] }, render: { limit: 2, reservations: [], completed: [] } } })
  const grant = async (targetRefs: string[]) => {
    const granted = work('restricted-worker', targetRefs), prior = await projects.get('work', granted.id)
    await projects.commit(`worker-grant-${++sequence}`, { targetRefs }, [{ kind: 'work', id: granted.id, projectId: created.projectId, expectedRevision: prior?.revision ?? 0, value: granted }], null)
    contexts.set(created.projectId, Promise.resolve({projectId:created.projectId,ownerSessionId:created.sessionId,runtimeKey:created.projectId,storeId:`scheduler-${created.projectId}`,scheduler: { snapshot: () => snapshot([granted]) } }))
    return granted.id
  }
  const canvas = async (label: string): Promise<Canvas> => (await service.business.execute('project_create_task', { kind: 'canvas', title: label }, scope(`create-${label}`))).result as Canvas
  const lease = async (targetId: string, active: boolean) => {
    const identity = `fixture-lease-${targetId}`, prior = await projects.get('lease', identity)
    await projects.commit(`lease-change-${++sequence}`, { targetId, active }, [{ kind: 'lease', id: identity, projectId: created.projectId, expectedRevision: prior?.revision ?? 0, value: { targetId, active, actor: 'human' } }], null)
  }
  const link = async (kind: string, id: string, parentId?: string) => projects.commit(`link-${++sequence}`, { kind, id, parentId }, [{ kind: 'link', id: `fixture-link-${id}`, projectId: created.projectId, expectedRevision: 0, value: { objectKind: kind, objectId: id, parentId, relation: 'owned', access: 'write' } }], null)
  const acceptedRun = async (owner: Canvas) => {
    const command: StartGenerationCommand = { type: 'start_generation', commandId: `accepted-command-${++sequence}`, workflowId: owner.workflowId, nodeId: 'native-generation-slot', owner: { kind: 'canvas', workspaceItemId: owner.workspaceItemId, workflowId: owner.workflowId, nodeId: 'native-generation-slot' }, mediaKind: 'text', submittedBy: 'user', expectedNodeRevision: 0, inputSnapshot: { prompt: 'No supplier execution' }, configurationSnapshot: { modelConfigId: 'local-owner-history' } }
    const run = createAcceptedGenerationRun(command, 1, { clock: { now: () => '2026-11-07T00:00:00.000Z' }, ids: { nextId: () => `authority-run-${sequence}` } })
    await database.transact(run.workflowId, async unit => { await unit.claimCommand({ commandId: run.commandId, fingerprint: run.commandFingerprint, runId: run.id, claimedAt: '2026-11-07T00:00:00.000Z' }); await unit.insertRun(run) })
    await link('generation_run', run.id)
    return run
  }
  const directorJob = async () => {
    const scene = (await service.business.execute('director_create', { title: 'Native protected scene' }, scope('create-scene'))).result as Awaited<ReturnType<DirectorSceneService['create']>>
    const job = await exports.start({ operationId: `native-director-${++sequence}`, sceneId: scene.id, expectedRevision: scene.revision, shotId: scene.content.activeShotId, spec: { resolution: '720p', aspect: '16:9', fps: 24 }, kind: 'image', imageFrame: 0 })
    await link('director_export', job.id)
    return { scene, job }
  }
  return { f, projects, created, service, ports, scenes, host, exports, contexts, scope, work, snapshot, grant, canvas, lease, link, acceptedRun, directorJob }
}

describe('Main native owner, Canvas aliases and human leases', () => {
  it.each(['workspaceItemId', 'workflowId'] as const)('permits a %s-only worker on its real Canvas and refuses a sibling Canvas before native mutation', async grantKind => {
    const a = await fixture(), own = await a.canvas('own'), sibling = await a.canvas('sibling'), worker = await a.grant([own[grantKind]])
    const nativeApply = vi.spyOn(a.f.repository, 'applyCanvasCommand'), nativeExport = vi.spyOn(a.f.projects.transfers, 'prepareExport')
    const read = await a.service.business.execute('canvas_read', { workflowId: own.workflowId }, a.scope('read-own', worker))
    expect(read.result).toMatchObject({ id: own.workflowId, projectId: own.workspaceItemId, revision: 0 })
    const applied = await a.service.business.execute('canvas_apply', { workflowId: own.workflowId, expectedGraphRevision: 0, operations: nodeOperation() }, a.scope('apply-own', worker))
    expect(applied.result).toMatchObject({ graphRevision: 1, workflow: { projectId: own.workspaceItemId, nodes: [{ data: { text: 'Persisted original' } }] } })
    // This tool names only workspaceItemId; workflow-only authority must resolve
    // back to that task using the real WorkflowRepository relationship.
    await a.service.business.execute('project_canvas_export_prepare', { workspaceItemId: own.workspaceItemId, expectedRevision: 1, format: 'zip' }, a.scope('prepare-own', worker))
    expect(nativeApply).toHaveBeenCalledOnce(); expect(nativeExport).toHaveBeenCalledOnce()
    const before = await a.f.repository.getWorkflow(own.workflowId), siblingBefore = await a.f.repository.getWorkflow(sibling.workflowId)
    for (const [tool, input] of [
      ['canvas_apply', { workflowId: sibling.workflowId, expectedGraphRevision: 0, operations: nodeOperation() }],
      ['project_canvas_export_prepare', { workspaceItemId: sibling.workspaceItemId, expectedRevision: 0, format: 'zip' }],
    ] as const) {
      const scope = a.scope('refuse-sibling', worker)
      await expect(a.service.business.execute(tool, input, scope)).rejects.toThrow('granted targets')
      expect(await a.projects.get('operation', scope.operationId)).toBeUndefined()
    }
    expect(nativeApply).toHaveBeenCalledOnce(); expect(nativeExport).toHaveBeenCalledOnce()
    expect(await a.f.repository.getWorkflow(own.workflowId)).toEqual(before)
    expect(await a.f.repository.getWorkflow(sibling.workflowId)).toEqual(siblingBefore)
    expect(a.f.notCalled).not.toHaveBeenCalled()
  })

  it.each(['workspaceItemId', 'workflowId'] as const)('rejects writes through the opposite Canvas alias while %s is leased', async leaseKind => {
    const a = await fixture(), own = await a.canvas('leased'), worker = await a.grant([own[leaseKind]])
    const before = await a.f.repository.getWorkflow(own.workflowId), apply = vi.spyOn(a.f.repository, 'applyCanvasCommand'), prepare = vi.spyOn(a.f.projects.transfers, 'prepareExport')
    await a.lease(own[leaseKind], true)
    const scope = a.scope('opposite-alias-write', worker)
    const tool = leaseKind === 'workspaceItemId' ? 'canvas_apply' : 'project_canvas_export_prepare'
    const input = leaseKind === 'workspaceItemId' ? { workflowId: own.workflowId, expectedGraphRevision: before.revision, operations: nodeOperation() } : { workspaceItemId: own.workspaceItemId, expectedRevision: before.revision, format: 'zip' }
    await expect(a.service.business.execute(tool, input, scope)).rejects.toThrow('manual editing')
    expect(apply).not.toHaveBeenCalled(); expect(prepare).not.toHaveBeenCalled()
    expect(await a.projects.get('operation', scope.operationId)).toBeUndefined()
    expect(await a.f.repository.getWorkflow(own.workflowId)).toEqual(before)
    // Reads still allow the human to inspect the exact protected revision.
    expect((await a.service.business.execute('canvas_read', { workflowId: own.workflowId }, a.scope('read-leased', worker))).result).toEqual(before)
    expect(a.f.notCalled).not.toHaveBeenCalled()
  })

  it('does not accept a project link parentId as proof that two unrelated native Canvas identities are aliases', async () => {
    const a = await fixture(), own = await a.canvas('own'), other = await a.canvas('other')
    await a.link('canvas_node', 'fabricated-alias', own.workspaceItemId)
    const worker = await a.grant(['fabricated-alias']), native = vi.spyOn(a.f.repository, 'applyCanvasCommand'), before = await a.f.repository.getWorkflow(other.workflowId)
    await expect(a.service.business.execute('canvas_apply', { workflowId: other.workflowId, expectedGraphRevision: before.revision, operations: nodeOperation() }, a.scope('forged-alias', worker))).rejects.toThrow('granted targets')
    expect(native).not.toHaveBeenCalled(); expect(await a.f.repository.getWorkflow(other.workflowId)).toEqual(before)
  })

  it.each(['workspaceItemId', 'workflowId'] as const)('requires the real Canvas owner for generation cancellation and protects a %s owner lease', async ownerGrant => {
    const a = await fixture(), own = await a.canvas('generation-owner'), other = await a.canvas('unrelated'), run = await a.acceptedRun(own)
    const before = await a.host.queries.requireRun(run.id), graph = await a.f.repository.getWorkflow(own.workflowId), cancel = vi.spyOn(a.host, 'cancel')
    for (const target of [run.id, other.workspaceItemId]) {
      const worker = await a.grant([target]), scope = a.scope('invalid-run-grant', worker)
      await expect(a.service.business.execute('generation_cancel', { runId: run.id }, scope)).rejects.toThrow('granted targets')
      expect(await a.projects.get('operation', scope.operationId)).toBeUndefined()
      expect(cancel).not.toHaveBeenCalled(); expect(await a.host.queries.requireRun(run.id)).toEqual(before)
    }
    const worker = await a.grant([own[ownerGrant]])
    // Lease the opposite alias from the grant, testing both directions.
    const leaseTarget = own[ownerGrant === 'workspaceItemId' ? 'workflowId' : 'workspaceItemId']
    await a.lease(leaseTarget, true)
    await expect(a.service.business.execute('generation_cancel', { runId: run.id }, a.scope('leased-run-owner', worker))).rejects.toThrow('manual editing')
    expect(cancel).not.toHaveBeenCalled(); expect(await a.host.queries.requireRun(run.id)).toEqual(before)
    await a.lease(leaseTarget, false)
    const receipt = await a.service.business.execute('generation_cancel', { runId: run.id }, a.scope('granted-run-owner', worker))
    expect(receipt.targets).toEqual(expect.arrayContaining([{ kind: 'generation_run', id: run.id }, { kind: 'task', id: own.workspaceItemId }, { kind: 'workflow', id: own.workflowId }]))
    expect(cancel).toHaveBeenCalledOnce(); expect((await a.host.queries.requireRun(run.id)).status).toBe('cancelled')
    expect(await a.f.repository.getWorkflow(own.workflowId)).toEqual(graph)
    expect(a.f.notCalled).not.toHaveBeenCalled()
  })

  it('requires the actual Director scene for export cancellation and preserves its version under rejected requests', async () => {
    const a = await fixture(), { scene, job } = await a.directorJob(), cancel = vi.spyOn(a.exports, 'cancel')
    const worker = await a.grant([job.id]), forbidden = a.scope('export-only-grant', worker)
    await expect(a.service.business.execute('director_render_cancel', { exportId: job.id }, forbidden)).rejects.toThrow('granted targets')
    expect(cancel).not.toHaveBeenCalled(); expect(await a.projects.get('operation', forbidden.operationId)).toBeUndefined()
    expect(await a.scenes.get(scene.id)).toEqual(scene); expect(['queued', 'rendering']).toContain((await a.exports.get(job.id)).state)
    await a.grant([scene.id]); await a.lease(scene.id, true)
    await expect(a.service.business.execute('director_render_cancel', { exportId: job.id }, a.scope('leased-scene', worker))).rejects.toThrow('manual editing')
    expect(cancel).not.toHaveBeenCalled(); expect(await a.scenes.get(scene.id)).toEqual(scene)
    await a.lease(scene.id, false)
    const receipt = await a.service.business.execute('director_render_cancel', { exportId: job.id }, a.scope('granted-scene', worker))
    expect(receipt.targets).toContainEqual({ kind: 'director_scene', id: scene.id })
    expect(cancel).toHaveBeenCalledOnce(); expect((await a.exports.get(job.id)).state).toBe('cancelled')
    expect(await a.scenes.get(scene.id)).toEqual(scene); expect(a.f.notCalled).not.toHaveBeenCalled()
  })

  it.each(['generation_cancel', 'director_render_cancel'] as const)('refuses %s if a faulty port resolver omits its native business owner', async tool => {
    const a = await fixture(), canvas = await a.canvas('missing-owner'), graph = await a.f.repository.getWorkflow(canvas.workflowId)
    const run = tool === 'generation_cancel' ? await a.acceptedRun(canvas) : undefined
    const director = tool === 'director_render_cancel' ? await a.directorJob() : undefined
    const cancel = tool === 'generation_cancel' ? vi.spyOn(a.host, 'cancel') : vi.spyOn(a.exports, 'cancel')
    // This deliberately incomplete resolver is a negative fixture, not the
    // production resolver exercised by the normal owner tests above.
    a.ports.resolveBusinessToolTargets = async () => []
    const scope = a.scope('missing-native-owner'), input = run ? { runId: run.id } : { exportId: director!.job.id }
    await expect(a.service.business.execute(tool, input, scope)).rejects.toThrow('actual business owner')
    expect(cancel).not.toHaveBeenCalled(); expect(await a.projects.get('operation', scope.operationId)).toBeUndefined()
    expect(await a.f.repository.getWorkflow(canvas.workflowId)).toEqual(graph)
    if (run) expect(await a.host.queries.requireRun(run.id)).toEqual(run)
    if (director) { expect(await a.scenes.get(director.scene.id)).toEqual(director.scene); expect(['queued', 'rendering']).toContain((await a.exports.get(director.job.id)).state) }
  })

  it.each(['workspaceItemId', 'workflowId'] as const)('pauses both Canvas aliases atomically and preserves the second lease when %s is released first', async releaseFirst => {
    const a = await fixture(), own = await a.canvas('controlled'), unrelated = await a.canvas('unrelated')
    const works = [a.work('task-worker', [own.workspaceItemId]), a.work('workflow-worker', [own.workflowId]), a.work('unrelated-worker', [unrelated.workflowId])]
    const seeded = a.snapshot(works, true), id = 'authority-scheduler'
    await a.projects.commit('seed-authority-scheduler', seeded, [
      { kind: 'settings', id, projectId: a.created.projectId, expectedRevision: 0, value: seeded },
      ...works.map(work => ({ kind: 'work' as const, id: work.id, projectId: a.created.projectId, expectedRevision: 0, value: work })),
    ], null)
    const runtime = { start: a.f.notCalled, createSession: a.f.notCalled, send: a.f.notCalled, stop: vi.fn(async () => {}), close: vi.fn(async () => {}) } as unknown as CreativeRuntimeAdapter
    const scheduler = new HarnessScheduler({ projectId: a.created.projectId, runtime, verifyDelivery: async () => false, store: {
      load: async () => (await a.projects.get<HarnessSchedulerSnapshot>('settings', id))?.value,
      save: async (snapshot, expectedRevision) => { await a.projects.commit(`authority-scheduler-${snapshot.revision}`, snapshot, [{ kind: 'settings', id, projectId: a.created.projectId, expectedRevision, value: snapshot }], null) },
    } })
    await scheduler.initialize()
    a.contexts.set(a.created.projectId, Promise.resolve({ projectId:a.created.projectId,ownerSessionId:a.created.sessionId,runtimeKey:a.created.projectId,storeId:id,scheduler,runtime,extensionFingerprint:'' }))
    const control = (action: 'takeover' | 'release', targetId: string) => a.service.request({ type: 'control', projectId: a.created.projectId, operationId: a.scope(`human-${action}`).operationId, action, targetId })
    await control('takeover', own.workspaceItemId)
    expect(scheduler.snapshot()).toMatchObject({ paused: true, takenOverTargets: expect.arrayContaining([own.workspaceItemId, own.workflowId]), works: [{ id: 'task-worker', state: 'waiting_user' }, { id: 'workflow-worker', state: 'waiting_user' }, { id: 'unrelated-worker', state: 'paused' }] })
    await control('takeover', own.workflowId)
    await control('release', own[releaseFirst])
    expect(scheduler.snapshot().works.map(work => work.state)).toEqual(['waiting_user', 'waiting_user', 'paused'])
    expect(scheduler.snapshot().takenOverTargets).toEqual(expect.arrayContaining([own.workspaceItemId, own.workflowId]))
    expect((await a.projects.list('lease', a.created.projectId)).filter(lease => lease.value.active)).toHaveLength(1)
    await control('release', own[releaseFirst === 'workspaceItemId' ? 'workflowId' : 'workspaceItemId'])
    expect(scheduler.snapshot()).toMatchObject({ paused: true, takenOverTargets: [], works: [{ id: 'task-worker', state: 'queued' }, { id: 'workflow-worker', state: 'queued' }, { id: 'unrelated-worker', state: 'paused' }] })
    expect((await a.projects.list('lease', a.created.projectId)).every(lease => !lease.value.active)).toBe(true)
    expect((await a.projects.get<HarnessSchedulerSnapshot>('settings', id))!.value).toEqual(scheduler.snapshot())
    expect((await a.f.repository.getWorkflow(own.workflowId)).revision).toBe(0)
    expect((await a.f.repository.getWorkflow(unrelated.workflowId)).revision).toBe(0)
    expect(a.f.notCalled).not.toHaveBeenCalled(); expect(runtime.stop).not.toHaveBeenCalled()
  })

  it('rebuilds persisted takeover aliases from authoritative leases after restart without resuming stale waiting work', async () => {
    const a = await fixture(), stale = await a.canvas('released-before-crash'), active = await a.canvas('newly-leased')
    const works: HarnessWork[] = [{ ...a.work('stale-waiting-worker', [stale.workflowId]), state: 'waiting_user' }, a.work('newly-protected-worker', [active.workflowId])]
    const seeded: HarnessSchedulerSnapshot = { ...a.snapshot(works), takenOverTargets: [stale.workspaceItemId, stale.workflowId] }, id = 'restart-authority-scheduler'
    await a.projects.commit('seed-restart-authority', seeded, [
      { kind: 'settings', id, projectId: a.created.projectId, expectedRevision: 0, value: seeded },
      ...works.map(work => ({ kind: 'work' as const, id: work.id, projectId: a.created.projectId, expectedRevision: 0, value: work })),
    ], null)
    // The lease transaction was durably released before the simulated crash;
    // the scheduler snapshot still has the old task/workflow flags.
    await a.lease(stale.workspaceItemId, false)
    expect((await a.projects.list('lease', a.created.projectId)).filter(lease => lease.value.active)).toEqual([])
    const runtime = { createSession: a.f.notCalled, send: a.f.notCalled, stop: vi.fn(async () => {}) } as unknown as CreativeRuntimeAdapter
    const makeScheduler = () => new HarnessScheduler({ projectId: a.created.projectId, runtime, verifyDelivery: async () => false, store: {
      load: async () => (await a.projects.get<HarnessSchedulerSnapshot>('settings', id))?.value,
      save: async (snapshot, expectedRevision) => { await a.projects.commit(`restart-authority-${snapshot.revision}`, snapshot, [{ kind: 'settings', id, projectId: a.created.projectId, expectedRevision, value: snapshot }], null) },
    } })
    const restarted = makeScheduler(); await restarted.initialize()
    expect(restarted.snapshot().takenOverTargets).toEqual(seeded.takenOverTargets)
    await restarted.takeoverTargets([], { replace: true })
    expect(restarted.snapshot()).toMatchObject({ takenOverTargets: [], works: [{ id: 'stale-waiting-worker', state: 'waiting_user' }, { id: 'newly-protected-worker', state: 'paused' }] })
    expect((await a.projects.get<HarnessSchedulerSnapshot>('settings', id))!.value).toEqual(restarted.snapshot())
    const reloaded = makeScheduler(); await reloaded.initialize()
    expect(reloaded.snapshot().takenOverTargets).toEqual([])
    await a.lease(active.workspaceItemId, true)
    // Main resolves this alias from the current native repository, rather than
    // restoring the obsolete flags or trusting model-supplied parent fields.
    const currentWorkflow = await a.f.repository.getWorkflow(active.workflowId)
    expect(currentWorkflow.projectId).toBe(active.workspaceItemId)
    await reloaded.takeoverTargets([active.workspaceItemId, currentWorkflow.id], { replace: true })
    expect(reloaded.snapshot()).toMatchObject({ takenOverTargets: [active.workspaceItemId, active.workflowId], works: [{ id: 'stale-waiting-worker', state: 'waiting_user' }, { id: 'newly-protected-worker', state: 'waiting_user' }] })
    expect((await a.projects.get<HarnessSchedulerSnapshot>('settings', id))!.value).toEqual(reloaded.snapshot())
    expect(a.f.notCalled).not.toHaveBeenCalled(); expect(runtime.stop).not.toHaveBeenCalled()
    expect((await a.f.repository.getWorkflow(stale.workflowId)).revision).toBe(0)
    expect((await a.f.repository.getWorkflow(active.workflowId)).revision).toBe(0)
  })
})
