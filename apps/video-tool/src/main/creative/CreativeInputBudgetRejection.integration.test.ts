import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { CreativeReadiness } from '../../shared/creative/contracts'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeExtensions } from './CreativeExtensions'

const native = vi.hoisted(() => ({ mode: 'local' as 'local' | 'supplier' | 'wrong_input' | 'admitted' | 'tool_started' | 'success', sends: 0 }))
vi.mock('./runtime/OpenCodeRuntimeAdapter', () => ({ OpenCodeRuntimeAdapter: class {
  async start() {} async close() {} async listSessions() { return [] } async messages() { return [] }
  // No native module-load tool has run in this budget-outcome fixture.
  nativeToolSelection(_sessionId: string): undefined { return undefined }
  async createSession() { return 'runtime_budget_session' }
  async *events(signal: AbortSignal) { await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true })) }
  async send(sessionId: string, _text: string, inputId: string) {
    native.sends++
    if (native.mode === 'supplier') return [{ id: inputId, role: 'user', parts: [] }, { id: 'supplier_error', role: 'assistant', parts: [], completed: true, error: { name: 'APIError', data: { message: 'agent_input_character_budget_exceeded', statusCode: 400, isRetryable: false, responseBody: '{"error":"agent_input_character_budget_exceeded"}' } } }]
    if (native.mode === 'success') return [{ id: inputId, role: 'user', parts: [] }, { id: 'new_reply', role: 'assistant', parts: [{ type: 'text', text: 'New explicitly sent input completed.' }], completed: true }]
    const { AgentInputRejectedBeforeSubmitError } = await import('./runtime/AgentModelInputOutcome')
    throw new AgentInputRejectedBeforeSubmitError({ sessionId, inputId: native.mode === 'wrong_input' ? 'other_input' : inputId, modelAdmissions: native.mode === 'admitted' ? 1 : 0, toolInvocations: native.mode === 'tool_started' ? 1 : 0, localRejections: ['agent_input_character_budget_exceeded'] })
  }
} }))

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); native.mode = 'local'; native.sends = 0 })
async function setup() {
  const root = path.resolve('../../tmp/creative-runtime/context-budget-main'); await mkdir(root, { recursive: true })
  const directory = await mkdtemp(path.join(root, 'profile-')), repo = new SqliteGenerationRepository(path.join(directory, 'generation.sqlite'))
  cleanup.push(() => repo.close())
  const projects = new CreativeProjectService(repo, new VideoToolDataStore(path.join(directory, 'data.json')))
  const created = await projects.createProject({ operationId: 'project', title: 'Budget rejection', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const extensions = new CreativeExtensions({ projects, root: path.join(directory, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } })
  const service = new CreativeHarnessService({ projects, extensions, directory, ports: {}, animation: {} as AnimationApi, runtimeCheck: async () => ({ version: '1.19.5', installed: true, state: 'ready' }), runtimeExecutable: async () => 'local-fixture.exe', resolveModel: async settings => {
    requireFixtureAgentModel(settings.modelId)
    return { binding: { providerId: 'local', modelId: 'local-model', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 32000 }, transport: async () => { throw new Error('No provider transport is authorized by this Main/SQLite test.') } }
  } })
  cleanup.push(() => service.close()); await service.initialize(); await selectFixtureAgentModel(service)
  return { projects, service, created }
}
async function phase(f: Awaited<ReturnType<typeof setup>>, operationId: string) {
  for (let attempt = 0; attempt < 150; attempt++) {
    const operation = await f.projects.get('operation', operationId)
    if (operation && !['queued', 'running'].includes(String(operation.value.phase))) return operation
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('budget_phase_timeout')
}

describe('Main preserves local budget rejection and unknown submission boundaries', () => {
  it('preserves the rejected draft without an unknown gate and only admits a new identity after an explicit new send', async () => {
    const f = await setup(), sessionId = f.created.sessionId
    await f.service.request({ type: 'send', operationId: 'rejected_input', sessionId, text: 'Keep this exact rejected draft.' })
    const rejected = await phase(f, 'rejected_input')
    expect(rejected.value).toMatchObject({ phase: 'failed_before_submit', error: { code: 'agent_input_character_budget_exceeded', scope: 'input', retryable: false } })
    expect((await f.projects.session(sessionId)).value.draft).toBe('Keep this exact rejected draft.')
    const ready = (await f.service.request({ type: 'readiness', sessionId })).result as CreativeReadiness
    expect(ready.blockers.some(blocker => blocker.code === 'input_reconciliation_required')).toBe(false)
    expect(native.sends).toBe(1)
    native.mode = 'success'
    await f.service.request({ type: 'send', operationId: 'fresh_explicit_input', sessionId, text: 'Shorter newly sent draft.' })
    const completed = await phase(f, 'fresh_explicit_input')
    expect(completed.value.phase).toBe('completed'); expect(completed.value.inputId).not.toBe(rejected.value.inputId)
    expect((await f.projects.get('operation', 'rejected_input'))!.value.phase).toBe('failed_before_submit')
    expect(native.sends).toBe(2)
  })

  it.each(['supplier', 'wrong_input', 'admitted', 'tool_started'] as const)('keeps %s outcome unknown and never clears or replays that original operation', async mode => {
    native.mode = mode
    const f = await setup(), sessionId = f.created.sessionId
    await f.service.request({ type: 'send', operationId: 'protected_unknown', sessionId, text: 'Keep the original unknown identity.' })
    const original = await phase(f, 'protected_unknown')
    expect(original.value.phase).toBe('reconciliation_required')
    const ready = (await f.service.request({ type: 'readiness', sessionId })).result as CreativeReadiness
    expect(ready.blockers.some(blocker => blocker.code === 'input_reconciliation_required')).toBe(true)
    await expect(f.service.request({ type: 'send', operationId: 'blocked_new_input', sessionId, text: 'Do not replay.' })).rejects.toThrow('unknown outcome')
    expect(native.sends).toBe(1)
    expect((await f.projects.get('operation', 'protected_unknown'))!.value.inputId).toBe(original.value.inputId)
    expect((await f.projects.get('operation', 'protected_unknown'))!.value.phase).toBe('reconciliation_required')
  })
})

function requireFixtureAgentModel(modelConfigId: string): void {
  if (modelConfigId !== 'local-model') throw new Error('Select the explicit local fixture Agent model configuration.')
}

async function selectFixtureAgentModel(service: CreativeHarnessService): Promise<void> {
  const current = await service.settings()
  if (current.settings.modelId === 'local-model') return
  if (current.settings.modelId) throw new Error('Unexpected persisted fixture Agent model configuration.')
  await service.request({
    type: 'saveSettings', operationId: 'fixture-agent-model-selection', expectedRevision: current.revision,
    settings: { ...current.settings, modelId: 'local-model' },
  })
  const selected = await service.settings()
  expect(selected.settings).toMatchObject({ modelId: 'local-model', reviewPolicy: current.settings.reviewPolicy })
  expect(selected.revision).toBe(current.revision + 1)
}
