import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import type { AnimationApi } from '../../shared/animation/contracts'
import { CREATIVE_CHANNEL, type CreativeRequest } from '../../shared/creative/contracts'
import { readCreativeBridgeError } from '../../shared/creative/errorBridge'
import { createCreativeApi } from '../../preload/creativeApi'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { classifyAssistantError } from './CreativeAssistantErrors'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'

const cleanup: (() => Promise<unknown> | void)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })

/** Actual Main service, queue controls, Preload envelope and SQLite. Runtime and
 * scheduler methods are nonexecuting observation doubles, never model calls. */
async function setup() {
  const root = path.resolve('../../tmp/creative-assistant-ux-2026-11-09/control-scope-tests')
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(path.join(root, 'profile-')), repo = new SqliteGenerationRepository(path.join(directory, 'generation.sqlite'))
  cleanup.push(() => repo.close())
  const projects = new CreativeProjectService(repo, new VideoToolDataStore(path.join(directory, 'data.json')))
  const created = await projects.createProject({ operationId: 'create-owned', title: 'Scope proof', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const other = await projects.createSession({ operationId: 'create-sibling', projectId: created.projectId, title: 'Independent sibling' }) as { sessionId: string }
  const foreign = await projects.createProject({ operationId: 'create-foreign', title: 'Foreign project', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const notCalled = vi.fn(async (): Promise<never> => { throw new Error('No runtime or model call is authorized by this fixture.') })
  const service = new CreativeHarnessService({ projects, directory, ports: {}, animation: {} as AnimationApi,
    extensions: new CreativeExtensions({ projects, root: path.join(directory, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
    resolveModel: notCalled, runtimeExecutable: notCalled, runtimeCheck: notCalled,
  })
  const contexts = (service as unknown as { runtimes: Map<string, Promise<unknown>> }).runtimes
  cleanup.push(() => service.close()); cleanup.push(() => contexts.clear())
  const make = async (sessionId: string, suffix: string) => {
    const session = await projects.session(sessionId), runtimeKey = `runtime-${suffix}`, workId = `work-${suffix}`, documentId = `document-${suffix}`, queueId = `queue-${suffix}`
    const work = { id: workId, projectId: created.projectId, sessionId, state: 'running', targetRefs: [documentId] }
    await projects.commit(`seed-${suffix}`, {}, [
      { kind: 'session', id: session.id, projectId: created.projectId, expectedRevision: session.revision, value: { ...session.value, paused: false, runtimeBinding: runtimeKey, runtimeSessionId: `ses-${suffix}`, messages: [{ id: `user-${queueId}`, turnId: queueId, role: 'user', text: `Queued ${suffix}` }] } },
      { kind: 'operation', id: queueId, projectId: created.projectId, expectedRevision: 0, value: { phase: 'queued', sessionId, inputId: `input-${suffix}`, text: `Queued ${suffix}`, context: [] } },
      { kind: 'work', id: workId, projectId: created.projectId, expectedRevision: 0, value: work },
      { kind: 'document', id: documentId, projectId: created.projectId, expectedRevision: 0, value: { title: `Document ${suffix}`, text: `Original ${suffix}` } },
    ], null)
    const scheduler = { snapshot: () => ({ works: [work] }), pause: vi.fn(async () => {}), resume: vi.fn(async () => {}), cancel: vi.fn(async () => {}), takeoverTargets: vi.fn(async () => {}), releaseTargets: vi.fn(async () => {}) }
    const runtime = { stop: vi.fn(async () => {}), close: vi.fn(async () => {}) }
    contexts.set(runtimeKey, Promise.resolve({ projectId: created.projectId, ownerSessionId: sessionId, runtimeKey, storeId: runtimeKey, scheduler, runtime, extensionFingerprint: '' }))
    return { sessionId, workId, documentId, queueId, scheduler, runtime }
  }
  const a = await make(created.sessionId, 'a'), b = await make(other.sessionId, 'b')
  const calls = () => [a, b].flatMap(value => [value.runtime.stop, value.scheduler.pause, value.scheduler.resume, value.scheduler.cancel, value.scheduler.takeoverTargets, value.scheduler.releaseTargets].map(fn => fn.mock.calls.length))
  const state = () => projects.snapshot(created.projectId)
  return { projects, service, created, foreign, a, b, calls, state, notCalled }
}
const request = (projectId: string, fields: Record<string, unknown>, operationId = 'invalid-control'): CreativeRequest => ({ type: 'control', operationId, projectId, ...fields }) as CreativeRequest

describe('Main control scope cannot broaden when an identity is absent or mixed', () => {
  it('rejects malformed explicit and legacy controls before any queue, session, scheduler, runtime or receipt mutation', async () => {
    const f = await setup(), before = await f.state()
    const cases: Record<string, unknown>[] = [
      { scope: 'work', action: 'stop' }, { scope: 'work', action: 'pause' }, { scope: 'work', action: 'resume', sessionId: f.a.sessionId },
      { scope: 'session', action: 'stop' }, { scope: 'session', action: 'pause', workItemId: f.a.workId },
      { scope: 'object', action: 'takeover' }, { scope: 'object', action: 'release' },
      { scope: 'project', action: 'stop', sessionId: f.a.sessionId }, { scope: 'project', action: 'pause', workItemId: f.a.workId }, { scope: 'project', action: 'resume', targetId: f.a.documentId },
      { scope: 'session', action: 'stop', sessionId: f.a.sessionId, workItemId: f.a.workId }, { scope: 'session', action: 'pause', sessionId: f.a.sessionId, targetId: f.a.documentId },
      { scope: 'work', action: 'stop', workItemId: f.a.workId, targetId: f.a.documentId },
      { scope: 'object', action: 'stop', targetId: f.a.documentId }, { scope: 'object', action: 'pause', targetId: f.a.documentId }, { scope: 'object', action: 'resume', targetId: f.a.documentId },
      { scope: 'work', action: 'takeover', workItemId: f.a.workId }, { scope: 'session', action: 'release', sessionId: f.a.sessionId },
      { scope: 'project', action: 'unknown' }, { scope: 'invalid', action: 'stop' }, { scope: null, action: 'stop' }, { scope: '', action: 'stop' },
      { scope: 'work', action: 'stop', workItemId: '' }, { scope: 'session', action: 'pause', sessionId: ' ' }, { scope: 'object', action: 'takeover', targetId: 42 },
      { action: 'takeover' }, { action: 'stop', targetId: f.a.documentId }, { action: 'pause', sessionId: null },
      { scope: 'project', action: 'stop', sessionID: f.a.sessionId },
    ]
    for (const [index, fields] of cases.entries()) {
      const input = request(f.created.projectId, fields, `invalid-control-${index}`)
      await expect(f.service.request(input)).rejects.toMatchObject({ detail: { code: 'creative_control_scope_invalid', scope: 'permission', retryable: false } })
      expect(await f.projects.replay(`invalid-control-${index}`, input)).toBeUndefined()
      expect(await f.state()).toEqual(before)
      expect(f.calls()).toEqual(Array(12).fill(0))
    }
    expect(f.notCalled).not.toHaveBeenCalled()
  })

  it('rejects foreign, inconsistent and non-primary work owners without changing either conversation', async () => {
    const f = await setup()
    const primary = await f.projects.session(f.a.sessionId)
    await f.projects.commit('invalid-work-owner', {}, [
      { kind: 'work', id: 'ownerless-work', projectId: f.created.projectId, expectedRevision: 0, value: { state: 'running' } },
      { kind: 'work', id: 'foreign-owner-work', projectId: f.created.projectId, expectedRevision: 0, value: { sessionId: f.foreign.sessionId, state: 'running' } },
      { kind: 'session', id: 'worker-session', projectId: f.created.projectId, expectedRevision: 0, value: { ...primary.value, role: 'worker' } },
      { kind: 'work', id: 'worker-owned-work', projectId: f.created.projectId, expectedRevision: 0, value: { sessionId: 'worker-session', state: 'running' } },
    ], null)
    const before = await f.state()
    const cases = [
      { scope: 'session', action: 'stop', sessionId: f.foreign.sessionId }, { scope: 'session', action: 'pause', sessionId: 'worker-session' },
      { scope: 'work', action: 'stop', workItemId: f.a.workId, sessionId: f.b.sessionId },
      ...['missing-work', 'ownerless-work', 'foreign-owner-work', 'worker-owned-work'].map(workItemId => ({ scope: 'work', action: 'stop', workItemId })),
    ]
    for (const [index, fields] of cases.entries()) await expect(f.service.request(request(f.created.projectId, fields, `foreign-control-${index}`))).rejects.toMatchObject({ detail: { code: 'creative_control_scope_invalid' } })
    expect(await f.state()).toEqual(before); expect(f.calls()).toEqual(Array(12).fill(0)); expect(f.notCalled).not.toHaveBeenCalled()
  })

  it('keeps the bilingual Main scope rejection through Preload without accepting the operation or stopping a sibling', async () => {
    const f = await setup(), before = await f.state(), input = request(f.created.projectId, { scope: 'work', action: 'stop' }, 'preload-invalid-work')
    const invoke = vi.fn(async (channel: string, value: unknown) => {
      expect(channel).toBe(CREATIVE_CHANNEL)
      try { return await f.service.request(value as CreativeRequest) } catch (error) { return { error: classifyAssistantError(error) } }
    })
    const api = createCreativeApi({ invoke }), error = await api.creative(input).catch(error => error) as Error
    expect(readCreativeBridgeError(new Error(error.message))).toMatchObject({ code: 'creative_control_scope_invalid', scope: 'permission', retryable: false, messageZh: expect.stringContaining('控制范围'), messageEn: expect.stringContaining('control scope') })
    expect(invoke).toHaveBeenCalledExactlyOnceWith(CREATIVE_CHANNEL, input)
    expect(await f.state()).toEqual(before); expect(f.calls()).toEqual(Array(12).fill(0))
  })

  it('accepts explicit and legacy work controls without pausing queues or touching the sibling runtime', async () => {
    const f = await setup(), beforeA = await f.projects.session(f.a.sessionId), beforeB = await f.projects.session(f.b.sessionId)
    await f.service.request(request(f.created.projectId, { scope: 'work', workItemId: f.a.workId, sessionId: f.a.sessionId, action: 'pause' }, 'pause-exact-work'))
    expect(f.a.scheduler.pause).toHaveBeenCalledExactlyOnceWith(f.a.workId); expect(f.b.scheduler.pause).not.toHaveBeenCalled()
    await f.service.request(request(f.created.projectId, { workItemId: f.a.workId, action: 'stop' }, 'legacy-stop-exact-work'))
    expect(f.a.scheduler.cancel).toHaveBeenCalledExactlyOnceWith(f.a.workId); expect(f.b.scheduler.cancel).not.toHaveBeenCalled()
    expect(await f.projects.session(f.a.sessionId)).toEqual(beforeA); expect(await f.projects.session(f.b.sessionId)).toEqual(beforeB)
    expect((await f.projects.get('operation', f.a.queueId))!.value.phase).toBe('queued'); expect((await f.projects.get('operation', f.b.queueId))!.value.phase).toBe('queued')
    expect(f.a.runtime.stop).not.toHaveBeenCalled(); expect(f.b.runtime.stop).not.toHaveBeenCalled(); expect(f.notCalled).not.toHaveBeenCalled()
  })

  it.each([true, false])('accepts session stop (explicit scope: %s), withdraws only its own queue and leaves B byte-for-byte intact', async explicit => {
    const f = await setup(), sibling = await f.projects.session(f.b.sessionId), siblingQueue = await f.projects.get('operation', f.b.queueId)
    await f.service.request(request(f.created.projectId, { ...(explicit ? { scope: 'session' } : {}), sessionId: f.a.sessionId, action: 'stop' }, 'stop-exact-session'))
    expect((await f.projects.session(f.a.sessionId)).value.paused).toBe(true); expect((await f.projects.get('operation', f.a.queueId))!.value.phase).toBe('cancelled')
    expect(f.a.runtime.stop).toHaveBeenCalledExactlyOnceWith('ses-a'); expect(f.a.scheduler.cancel).toHaveBeenCalledExactlyOnceWith(f.a.workId)
    expect(await f.projects.session(f.b.sessionId)).toEqual(sibling); expect(await f.projects.get('operation', f.b.queueId)).toEqual(siblingQueue)
    expect(f.b.runtime.stop).not.toHaveBeenCalled(); expect(f.b.scheduler.cancel).not.toHaveBeenCalled(); expect(f.notCalled).not.toHaveBeenCalled()
  })

  it.each([true, false])('accepts project pause (explicit scope: %s) only when no narrower identity is present', async explicit => {
    const f = await setup(), foreign = await f.projects.session(f.foreign.sessionId)
    await f.service.request(request(f.created.projectId, { ...(explicit ? { scope: 'project' } : {}), action: 'pause' }, 'pause-explicit-project'))
    for (const value of [f.a, f.b]) { expect((await f.projects.session(value.sessionId)).value.paused).toBe(true); expect(value.scheduler.pause).toHaveBeenCalledExactlyOnceWith(value.workId); expect(value.runtime.stop).toHaveBeenCalledOnce() }
    expect(await f.projects.session(f.foreign.sessionId)).toEqual(foreign); expect(f.notCalled).not.toHaveBeenCalled()
  })

  it('validates object identity and optional work qualifiers before creating a lease, while keeping legacy takeover/release compatible', async () => {
    const f = await setup(), before = await f.state()
    for (const [index, fields] of [
      { scope: 'object', targetId: 'missing-object', action: 'takeover' },
      { scope: 'object', targetId: f.b.documentId, workItemId: f.a.workId, action: 'takeover' },
      { scope: 'object', targetId: f.a.documentId, sessionId: f.b.sessionId, workItemId: f.a.workId, action: 'release' },
    ].entries()) await expect(f.service.request(request(f.created.projectId, fields, `invalid-object-${index}`))).rejects.toMatchObject({ detail: { code: 'creative_control_scope_invalid' } })
    expect(await f.state()).toEqual(before); expect(f.calls()).toEqual(Array(12).fill(0))
    await f.service.request(request(f.created.projectId, { scope: 'object', targetId: f.a.documentId, workItemId: f.a.workId, sessionId: f.a.sessionId, action: 'takeover' }, 'takeover-exact-object'))
    expect((await f.projects.list('lease', f.created.projectId)).map(value => value.value)).toEqual([{ targetId: f.a.documentId, active: true, actor: 'human' }])
    expect(f.a.scheduler.takeoverTargets).toHaveBeenCalledExactlyOnceWith([f.a.documentId]); expect(f.b.scheduler.takeoverTargets).not.toHaveBeenCalled()
    await f.service.request(request(f.created.projectId, { targetId: f.a.documentId, action: 'release' }, 'legacy-release-exact-object'))
    expect((await f.projects.list('lease', f.created.projectId))[0]!.value.active).toBe(false)
    expect(f.a.runtime.stop).not.toHaveBeenCalled(); expect(f.b.runtime.stop).not.toHaveBeenCalled(); expect(f.notCalled).not.toHaveBeenCalled()
  })
})
