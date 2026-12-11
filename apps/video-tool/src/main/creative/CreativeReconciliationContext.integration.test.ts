import { afterEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { CreativeEffectGateView } from '../../shared/creative/effects'
import type { CreativeReadiness } from '../../shared/creative/contracts'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeExtensions } from './CreativeExtensions'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
async function setup() {
  const parent = path.resolve('../../tmp/creative-assistant-ux-2026-11-09/reconciliation-context'); await mkdir(parent, { recursive: true })
  const root = await mkdtemp(path.join(parent, 'profile-')), repository = new SqliteGenerationRepository(path.join(root, 'generation.sqlite'))
  cleanup.push(() => repository.close())
  const projects = new CreativeProjectService(repository, new VideoToolDataStore(path.join(root, 'data.json')))
  const created = await projects.createProject({ operationId: 'create-project', title: 'Reconciliation regression', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const sibling = await projects.createSession({ operationId: 'create-sibling', projectId: created.projectId, title: 'Sibling session' }) as { sessionId: string }
  const service = new CreativeHarnessService({ projects, directory: root, ports: {}, animation: {} as AnimationApi,
    extensions: new CreativeExtensions({ projects, root: path.join(root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
    runtimeExecutable: async () => { throw new Error('This SQLite regression must never launch a runtime') }, runtimeCheck: async () => ({ state: 'ready', installed: true, version: '1.19.5' }),
    resolveModel: async () => ({ binding: { providerId: 'local-fixture', modelId: 'local-fixture', protocol: 'chat_completions', toolCallingVerified: true, contextTokens: 32000, maxOutputTokens: 4096 }, transport: async () => { throw new Error('No network is authorized') } }),
  })
  cleanup.push(() => service.close()); await service.initialize()
  const gates = async (sessionId = created.sessionId, includeResolved = false) => (await service.request({ type: 'effectGates', projectId: created.projectId, sessionId, includeResolved })).result as readonly CreativeEffectGateView[]
  const unknown = async (operationId: string, sessionId = created.sessionId) => {
    await projects.commit(`seed-${operationId}`, {}, [{ kind: 'operation', id: operationId, projectId: created.projectId, expectedRevision: 0, value: { sessionId, inputId: `input-${operationId}`, phase: 'reconciliation_required', text: 'Preserve this original request; never replay' } }], null)
    await service.gates.recordUnknown({ scope: { projectId: created.projectId, sessionId, operationId }, tool: 'primary_input', reason: 'response_lost' })
  }
  const release = async (operationId: string, sessionId = created.sessionId) => {
    const [gate] = await gates(sessionId)
    return service.request({ type: 'resolveEffectGate', operationId, projectId: created.projectId, gateId: gate!.id, expectedRevision: gate!.revision, reason: 'Reviewed the original; permit future work only.' })
  }
  const readiness = async (sessionId = created.sessionId) => (await service.request({ type: 'readiness', sessionId })).result as CreativeReadiness
  return { root, repository, projects, service, created, sibling, gates, unknown, release, readiness }
}

describe('production Main reconciliation projection and historical human releases', () => {
  it('returns only current-session Main-owned gate identities and never raw operation/runtime payloads', async () => {
    const f = await setup(), projectId = f.created.projectId
    await f.unknown('unknown-a'); await f.unknown('unknown-b', f.sibling.sessionId)
    await f.projects.commit('seed-worker', {}, [{ kind: 'work', id: 'worker-a', projectId, expectedRevision: 0, value: { sessionId: f.created.sessionId, state: 'outcome_unknown' } }], null)
    await f.service.gates.recordUnknown({ scope: { projectId, sessionId: f.created.sessionId, workItemId: 'worker-a', operationId: 'worker-effect' }, tool: 'canvas_apply', reason: 'response_lost' })
    const sessionGate = (await f.service.gates.list(projectId)).find(gate => gate.value.targetId === f.created.sessionId)!
    await f.projects.commit('inject-non-public-metadata', {}, [{ kind: 'operation', id: sessionGate.id, projectId, expectedRevision: sessionGate.revision, value: { ...sessionGate.value, rawRuntimePayload: { credential: 'PRIVATE_SENTINEL' }, unknownEffects: sessionGate.value.unknownEffects.map(effect => ({ ...effect, args: { privateBody: 'PRIVATE_SENTINEL' } })) } }], null)
    const before = await f.projects.list('operation', projectId), visible = await f.gates()
    expect(visible.map(gate => gate.value.targetId).sort()).toEqual([f.created.sessionId, 'worker-a'].sort())
    expect(visible.every(gate => gate.value.sessionId === f.created.sessionId)).toBe(true)
    expect(JSON.stringify(visible)).not.toContain('PRIVATE_SENTINEL')
    expect((await f.gates(f.sibling.sessionId)).map(gate => gate.value.targetId)).toEqual([f.sibling.sessionId])
    const foreign = await f.projects.createProject({ operationId: 'foreign', title: 'Foreign project', creationMode: 'mixed' }) as { sessionId: string }
    await expect(f.gates(foreign.sessionId)).rejects.toThrow('outside the project')
    expect(await f.projects.list('operation', projectId)).toEqual(before)
  })

  it('recovers an acknowledged-lost human release by exact read identity without replaying the original effect', async () => {
    const f = await setup(); await f.unknown('lost-release-original')
    const original = await f.projects.get('operation', 'lost-release-original'), [gate] = await f.gates()
    const request = { type: 'resolveEffectGate' as const, operationId: 'human-release-lost-ack', projectId: f.created.projectId, gateId: gate!.id, expectedRevision: gate!.revision, reason: 'Private human finding must stay out of the public/runtime state' }
    const commit = f.projects.commit.bind(f.projects)
    f.projects.commit = async (...args) => { const result = await commit(...args); if (args[0] === request.operationId) throw new Error('IPC acknowledgement lost after durable commit'); return result }
    await expect(f.service.request(request)).rejects.toThrow('acknowledgement lost')
    f.projects.commit = commit
    expect(await f.gates()).toEqual([])
    expect((await f.gates(f.created.sessionId, true))[0]).toMatchObject({ id: request.gateId, revision: request.expectedRevision + 1, value: { active: false, lastRelease: { operationId: request.operationId, effectOperationIds: ['lost-release-original'] } } })
    expect(JSON.stringify(await f.gates(f.created.sessionId, true))).not.toContain(request.reason)
    expect((await f.service.request(request)).result).toMatchObject({ resumedByHuman: true, revision: request.expectedRevision + 1 })
    await expect(f.service.request({ ...request, operationId: 'new-release-id-must-not-bypass-cas' })).rejects.toThrow('changed')
    expect(await f.projects.get('operation', 'lost-release-original')).toEqual(original)
    expect((await f.projects.snapshot(f.created.projectId)).events.filter(event => event.type === 'effect_reconciliation_released_by_human')).toHaveLength(1)
  })

  it('retains every earlier release after a second unknown effect and restart without rewriting either original receipt', async () => {
    const f = await setup(); await f.unknown('original-unknown-one'); await f.release('human-release-one')
    await f.unknown('original-unknown-two'); await f.release('human-release-two')
    const originals = await Promise.all(['original-unknown-one', 'original-unknown-two'].map(id => f.projects.get('operation', id)))
    const before = await f.projects.list('operation', f.created.projectId)
    expect(await f.readiness()).toMatchObject({ canSubmit: true, run: { state: 'idle' } })
    const context = await f.service.gates.modelContext(f.created)
    expect(context).toMatchObject({ authority: 'Main', automaticWritesBlocked: false, activeGateCount: 0, humanReleasedOperationCount: 2, humanReleasedOperationIds: ['original-unknown-one', 'original-unknown-two'] })
    expect(await f.projects.list('operation', f.created.projectId)).toEqual(before)
    await f.service.close(); await f.repository.close()
    const reopened = new SqliteGenerationRepository(path.join(f.root, 'generation.sqlite')); cleanup.push(() => reopened.close())
    const restoredProjects = new CreativeProjectService(reopened, new VideoToolDataStore(path.join(f.root, 'data.json')))
    const restored = new CreativeHarnessService({ ...f.service.d, projects: restoredProjects,
      extensions: new CreativeExtensions({ projects: restoredProjects, root: path.join(f.root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
    }); cleanup.push(() => restored.close()); await restored.initialize()
    expect(await restored.gates.list(f.created.projectId)).toEqual([])
    expect(((await restored.request({ type: 'readiness', sessionId: f.created.sessionId })).result as CreativeReadiness).canSubmit).toBe(true)
    expect(await Promise.all(originals.map(original => restoredProjects.get('operation', original!.id)))).toEqual(originals)
  })

  it('reads the exact earlier human receipt after another release and a new active unknown effect without relying on the current gate revision', async () => {
    const f = await setup(); await f.unknown('first-effect')
    const [firstGate] = await f.gates(), first = { type: 'resolveEffectGate' as const, operationId: 'exact-first-release', projectId: f.created.projectId, gateId: firstGate!.id, expectedRevision: firstGate!.revision, reason: 'Private finding for only the first effect' }
    await f.service.request(first)
    await f.unknown('second-effect'); await f.release('second-release'); await f.unknown('third-active-effect')
    const before = await f.projects.list('operation', f.created.projectId), events = (await f.projects.snapshot(f.created.projectId)).events
    const read = (await f.service.request({ ...first, type: 'readEffectGateRelease' })).result
    expect(read).toMatchObject({ state: 'applied', receipt: { gateId: first.gateId, revision: first.expectedRevision + 1, resumedByHuman: true }, gate: { revision: first.expectedRevision + 4, value: { active: true, lastRelease: { operationId: 'second-release' }, unknownEffects: [{ operationId: 'third-active-effect' }] } } })
    expect(JSON.stringify(read)).not.toContain(first.reason)
    expect((await f.readiness()).canSubmit).toBe(false)
    expect(await f.projects.list('operation', f.created.projectId)).toEqual(before)
    expect((await f.projects.snapshot(f.created.projectId)).events).toEqual(events)
  })

  it('reports an unrecorded attempt read-only while a newer active revision still requires a fresh explicit human review', async () => {
    const f = await setup(); await f.unknown('before-revision-change')
    const [gate] = await f.gates(), attempt = { type: 'resolveEffectGate' as const, operationId: 'not-yet-recorded-release', projectId: f.created.projectId, gateId: gate!.id, expectedRevision: gate!.revision, reason: 'Only reviewed the old revision' }
    await f.unknown('new-effect-during-review')
    const before = await f.projects.list('operation', f.created.projectId)
    expect((await f.service.request({ ...attempt, type: 'readEffectGateRelease' })).result).toMatchObject({ state: 'not_recorded', gate: { revision: gate!.revision + 1, value: { active: true } } })
    expect(await f.projects.list('operation', f.created.projectId)).toEqual(before)
    await expect(f.service.request(attempt)).rejects.toThrow('changed')
    expect((await f.service.request({ ...attempt, type: 'readEffectGateRelease' })).result).toMatchObject({ state: 'not_recorded' })
    expect((await f.readiness()).canSubmit).toBe(false)
    await f.service.request({ ...attempt, operationId: 'fresh-review-of-new-revision', expectedRevision: gate!.revision + 1, reason: 'Reviewed both exact effects in the new revision' })
    expect(await f.gates()).toEqual([])
    expect((await f.readiness()).canSubmit).toBe(true)
  })

  it('rejects foreign gates and altered original command fingerprints instead of treating another receipt as this human confirmation', async () => {
    const f = await setup(); await f.unknown('fingerprint-original')
    const [gate] = await f.gates(), attempt = { type: 'resolveEffectGate' as const, operationId: 'fingerprinted-release', projectId: f.created.projectId, gateId: gate!.id, expectedRevision: gate!.revision, reason: 'Exact original review finding' }
    await f.service.request(attempt)
    await expect(f.service.request({ ...attempt, type: 'readEffectGateRelease', reason: 'Different finding' })).rejects.toThrow('different input')
    const foreign = await f.projects.createProject({ operationId: 'foreign-receipt-project', title: 'Foreign receipt project', creationMode: 'mixed' }) as { projectId: string }
    await expect(f.service.request({ ...attempt, type: 'readEffectGateRelease', projectId: foreign.projectId })).rejects.toThrow('outside this project')
    await expect(f.service.request({ ...attempt, type: 'readEffectGateRelease', expectedRevision: 0 })).rejects.toThrow('Invalid human reconciliation')
    expect((await f.service.request({ ...attempt, type: 'readEffectGateRelease' })).result).toMatchObject({ state: 'applied', receipt: { revision: attempt.expectedRevision + 1 } })
  })

  it('requires another human reconciliation for a new effect while allowing unrelated sessions and never treating old release as blanket authorization', async () => {
    const f = await setup(); await f.unknown('released-original'); await f.release('reviewed-release')
    await f.unknown('new-unknown')
    expect(await f.readiness()).toMatchObject({ canSubmit: false, run: { state: 'reconciliation_required', turnId: 'new-unknown' } })
    expect((await f.readiness(f.sibling.sessionId)).canSubmit).toBe(true)
    const context = await f.service.gates.modelContext(f.created)
    expect(context).toMatchObject({ automaticWritesBlocked: true, activeGateCount: 1, humanReleasedOperationIds: ['released-original'], activeGates: [{ effectOperationIds: ['new-unknown'] }] })
    await expect(f.service.request({ type: 'send', operationId: 'must-not-send', sessionId: f.created.sessionId, text: 'Do not submit through this gate' })).rejects.toThrow('unknown outcome')
    expect(await f.projects.get('operation', 'must-not-send')).toBeUndefined()
  })
})
