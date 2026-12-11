import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeEffectGateService } from './CreativeEffectGate'
import { settleCreativeWorkerInput } from './CreativeWorkerInputSettlement'
import type { HarnessWork } from './runtime/HarnessScheduler'
import type { RuntimeMessage } from './runtime/contracts'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
const runtimeKey = 'original-runtime-epoch'
const messages: readonly RuntimeMessage[] = [
  { id: 'original-worker-input', role: 'user', parts: [{ type: 'text', text: 'Generate once, then continue with the original' }] },
  { id: 'original-worker-final', role: 'assistant', parentId: 'original-worker-input', parts: [{ type: 'text', text: 'The original task was accepted; its follow-up is saved.' }], completed: true },
]

async function fixture() {
  const parent = resolve('../../tmp/autonomy-r2-validation/worker-input-settlement'); await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'profile-'))
  const repository = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
  cleanup.push(() => repository.close())
  const projects = new CreativeProjectService(repository, new VideoToolDataStore(join(directory, 'data.json')))
  const created = await projects.createProject({ operationId: 'settlement-project', title: 'Original worker input settlement', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const work: HarnessWork = { id: 'original-work', ...created, runtimeSessionId: 'original-runtime-session', inputId: 'original-worker-input', state: 'waiting_generation', role: 'worker', objective: 'Generate one native original', dependsOn: [], targetRefs: [], readVersions: {}, attempt: 1, deliveries: [] }
  const inputId = `delegate-turn:${work.id}`
  await projects.commit('seed-original-input-and-waiting-native', {}, [
    { kind: 'work', id: work.id, projectId: created.projectId, expectedRevision: 0, value: { ...work } },
    { kind: 'operation', id: inputId, projectId: created.projectId, expectedRevision: 0, value: { phase: 'running', sessionId: work.sessionId, workItemId: work.id, inputId: work.inputId, runtimeSessionId: work.runtimeSessionId!, runtimeKey } },
    { kind: 'continuation', id: 'original-media-continuation', projectId: created.projectId, expectedRevision: 0, value: { state: 'waiting_native', sessionId: work.sessionId, workItemId: work.id, sourceOperationId: 'original-native-effect' } },
  ], null)
  let mutation = 0
  const patch = async (kind: 'operation' | 'work' | 'session', id: string, changes: Record<string, unknown>) => {
    const row = (await projects.get(kind, id))!
    await projects.commit(`concurrent-change-${++mutation}`, {}, [{ kind, id, projectId: created.projectId, expectedRevision: row.revision, value: { ...row.value, ...changes } }], null)
  }
  return { directory, projects, created, work, inputId, patch,
    settle: (candidate = messages) => settleCreativeWorkerInput(projects, { projectId: created.projectId, runtimeKey, work, messages: candidate }),
    input: () => projects.get('operation', inputId),
  }
}

describe('production Main exact worker input settlement through disk SQLite/CAS', () => {
  it('persists the completed planning input while preserving native wait, continuation, unknown gate and subsequent FIFO', async () => {
    const f = await fixture(), gates = new CreativeEffectGateService(f.projects)
    await gates.recordUnknown({ scope: { ...f.created, operationId: 'original-native-effect' }, tool: 'canvas_generate', reason: 'response_lost' })
    await f.projects.commit('seed-next-FIFO', {}, [{ kind: 'operation', id: 'next-FIFO', projectId: f.created.projectId, expectedRevision: 0, value: { phase: 'queued', sessionId: f.work.sessionId, inputId: 'next-input' } }], null)
    const beforeWork = await f.projects.get('work', f.work.id), beforeContinuation = await f.projects.get('continuation', 'original-media-continuation'), beforeGate = await gates.list(f.created.projectId), beforeQueue = await f.projects.get('operation', 'next-FIFO')
    await f.settle()
    expect((await f.input())!.value).toMatchObject({ phase: 'completed', inputId: f.work.inputId, inputCompletedAt: expect.any(String) })
    expect(await f.projects.get('work', f.work.id)).toEqual(beforeWork)
    expect(await f.projects.get('continuation', 'original-media-continuation')).toEqual(beforeContinuation)
    expect(await gates.list(f.created.projectId)).toEqual(beforeGate)
    expect(await f.projects.get('operation', 'next-FIFO')).toEqual(beforeQueue)
    const terminal = await f.input(); await f.settle(); expect(await f.input()).toEqual(terminal)
  })

  it.each(['missing-user', 'unfinished-final', 'model-error', 'later-input-final', 'wrong-runtime', 'wrong-assistant-parent', 'stop-requested', 'paused-session', 'archived-session', 'work-paused', 'work-input-changed', 'work-session-changed'] as const)('does not settle a changed or unobserved original input: %s', async fault => {
    const f = await fixture(); let candidate = messages
    if (fault === 'missing-user') candidate = messages.slice(1)
    if (fault === 'unfinished-final') candidate = [messages[0]!, { ...messages[1]!, completed: false }]
    if (fault === 'model-error') candidate = [messages[0]!, { ...messages[1]!, error: { code: 'provider_failed', message: 'No confirmed final input result' } }]
    if (fault === 'later-input-final') candidate = [messages[0]!, { ...messages[1]!, completed: false }, { ...messages[0]!, id: 'different-input' }, { ...messages[1]!, id: 'different-final' }]
    if (fault === 'wrong-assistant-parent') candidate = [messages[0]!, { ...messages[1]!, parentId: 'different-worker-input' }]
    if (fault === 'wrong-runtime') await f.patch('operation', f.inputId, { runtimeKey: 'new-runtime-epoch' })
    if (fault === 'stop-requested') await f.patch('operation', f.inputId, { stopRequested: true })
    if (fault === 'paused-session') await f.patch('session', f.work.sessionId, { paused: true })
    if (fault === 'archived-session') await f.patch('session', f.work.sessionId, { lifecycle: 'archived' })
    if (fault === 'work-paused') await f.patch('work', f.work.id, { state: 'paused' })
    if (fault === 'work-input-changed') await f.patch('work', f.work.id, { inputId: 'later-worker-input' })
    if (fault === 'work-session-changed') await f.patch('work', f.work.id, { sessionId: 'different-user-session' })
    const before = await f.input(); await f.settle(candidate)
    expect(await f.input()).toEqual(before)
    expect((await f.input())!.value.phase).toBe('running')
  })

  it.each(['stop-requested', 'session-paused', 'later-work-input'] as const)('rereads authority after the actual SQLite CAS loses a race: %s', async fault => {
    const f = await fixture(), commit = f.projects.commit.bind(f.projects); let injected = false
    vi.spyOn(f.projects, 'commit').mockImplementation(async (...args) => {
      if (args[0].includes(':input-settled:') && !injected) {
        injected = true
        if (fault === 'stop-requested') await f.patch('operation', f.inputId, { stopRequested: true })
        if (fault === 'session-paused') await f.patch('session', f.work.sessionId, { paused: true })
        if (fault === 'later-work-input') await f.patch('work', f.work.id, { inputId: 'later-worker-input' })
      }
      return commit(...args)
    })
    await f.settle()
    expect(injected).toBe(true)
    expect((await f.input())!.value.phase).toBe('running')
    if (fault === 'stop-requested') expect((await f.input())!.value.stopRequested).toBe(true)
    if (fault === 'session-paused') expect((await f.projects.session(f.work.sessionId)).value.paused).toBe(true)
    if (fault === 'later-work-input') expect((await f.projects.get('work', f.work.id))!.value.inputId).toBe('later-worker-input')
  })
})
