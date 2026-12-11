import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { RuntimeEvent, RuntimeMessage } from './runtime/contracts'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeExtensions } from './CreativeExtensions'

const fixture = vi.hoisted(() => ({ instances: [] as { inputId: string; messages: RuntimeMessage[]; sends: number; finish(messages: RuntimeMessage[]): void; fail(): void }[] }))
vi.mock('./runtime/OpenCodeRuntimeAdapter', () => ({ OpenCodeRuntimeAdapter: class {
  inputId = ''; messagesValue: RuntimeMessage[] = []; sends = 0; resolve?: (messages: RuntimeMessage[]) => void; reject?: (error: Error) => void
  constructor() { const instance = this; fixture.instances.push({ get inputId() { return instance.inputId }, get messages() { return instance.messagesValue }, set messages(value) { instance.messagesValue = value }, get sends() { return instance.sends }, finish: messages => { this.messagesValue = messages; this.resolve?.(messages) }, fail: () => this.reject?.(new Error('The original prompt HTTP response was lost; do not replay.')) }) }
  async start() {} async close() {} async listSessions() { return [] }
  async createSession() { return 'ses_internal_summary_test' }
  async messages() { return this.messagesValue }
  nativeToolSelection(_sessionId: string): undefined { return undefined }
  async send(_sessionId: string, _text: string, inputId: string) { this.inputId = inputId; this.sends++; return new Promise<RuntimeMessage[]>((resolve, reject) => { this.resolve = resolve; this.reject = reject }) }
  async *events(signal: AbortSignal) { await new Promise<void>(resolve => { if (signal.aborted) resolve(); else signal.addEventListener('abort', () => resolve(), { once: true }) }) }
} }))

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); fixture.instances.splice(0) })
async function wait(test: () => boolean | Promise<boolean>) { for (let attempt = 0; attempt < 150; attempt++) { if (await test()) return; await new Promise(resolve => setTimeout(resolve, 10)) } throw new Error('internal_summary_fixture_timeout') }
async function setup() {
  const root = path.resolve('../../tmp/creative-runtime/internal-summary-final8'); await mkdir(root, { recursive: true })
  const directory = await mkdtemp(path.join(root, 'profile-')), repo = new SqliteGenerationRepository(path.join(directory, 'generation.sqlite'))
  cleanup.push(() => repo.close())
  const projects = new CreativeProjectService(repo, new VideoToolDataStore(path.join(directory, 'data.json')))
  const created = await projects.createProject({ operationId: 'project', title: 'Internal summary isolation', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const extensions = new CreativeExtensions({ projects, root: path.join(directory, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } })
  const service = new CreativeHarnessService({ projects, extensions, directory, ports: {}, animation: {} as AnimationApi, runtimeCheck: async () => ({ version: '1.19.5', installed: true, state: 'ready' }), runtimeExecutable: async () => 'local-fixture.exe', resolveModel: async settings => {
    requireFixtureAgentModel(settings.modelId)
    return { binding: { providerId: 'local', modelId: 'local-model', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 32000 }, transport: async () => { throw new Error('No provider transport is authorized by this Main/SQLite test.') } }
  } })
  cleanup.push(() => service.close()); await service.initialize(); await selectFixtureAgentModel(service)
  const sessionId = created.sessionId, operationId = 'visible_turn'
  await service.request({ type: 'send', operationId, sessionId, text: 'Summarize this document for me.' })
  await wait(() => fixture.instances.length === 1 && !!fixture.instances[0]!.inputId)
  return { projects, service, created, sessionId, operationId, native: fixture.instances[0]! }
}
async function events(f: Awaited<ReturnType<typeof setup>>) {
  return (await f.service.request({ type: 'conversationEvents', sessionId: f.sessionId, afterSequence: 0 })).result as { events: { type: string; messageId?: string; text?: string }[] }
}
type PrivateHarness = { runtimes: Map<string, Promise<{ runtimeKey: string; projectId: string }>>; reconcileRuntimeConversation(context: unknown): Promise<void>; acceptRuntimeConversationEvent(context: unknown, event: RuntimeEvent, reconnected: boolean): Promise<void> }

describe('Main internal runtime summaries are excluded from public conversation records', () => {
  it('persists only public assistant replies, assigns artifacts to the last public answer, and preserves existing history', async () => {
    const f = await setup()
    await f.projects.appendMessage(f.sessionId, { id: 'historical_summary', role: 'assistant', text: 'Previously saved conversation remains unchanged.' }, 'history')
    const op = (await f.projects.get('operation', f.operationId))!
    await f.projects.commit('record-delivery', { id: op.id }, [{ kind: 'operation', id: op.id, projectId: op.projectId, expectedRevision: op.revision, value: { ...op.value, artifactRefs: [{ kind: 'document', id: 'real_document', revision: 3 }] } }], null)
    f.native.finish([
      { id: f.native.inputId, role: 'user', parts: [] },
      { id: 'internal_summary', role: 'assistant', summary: true, parts: [{ type: 'text', text: 'PRIVATE RUNTIME SUMMARY' }], completed: true },
      { id: 'public_answer', role: 'assistant', agent: 'hoodmagic', mode: 'hoodmagic', parts: [{ type: 'text', text: 'A compaction summary of your document, as requested.' }], completed: true },
      { id: 'internal_mode', role: 'assistant', mode: 'compaction', parts: [{ type: 'text', text: 'PRIVATE MODE SUMMARY' }], completed: true },
      { id: 'internal_agent', role: 'assistant', agent: 'compaction', parts: [{ type: 'text', text: 'PRIVATE AGENT SUMMARY' }], completed: true },
    ])
    await wait(async () => (await f.projects.get('operation', f.operationId))?.value.phase === 'completed')
    const answers = (await f.projects.session(f.sessionId)).value.messages.filter(message => message.role === 'assistant')
    // The unowned legacy row was appended after this turn's admitted user. Do
    // not guess its turn; the owned public answer stays with the actual user.
    expect(answers.map(message => message.id)).toEqual(['public_answer', 'historical_summary'])
    expect(answers.find(message => message.id === 'historical_summary')!.text).toBe('Previously saved conversation remains unchanged.')
    expect(answers.find(message => message.id === 'public_answer')).toMatchObject({ turnId: f.operationId, text: 'A compaction summary of your document, as requested.', refs: [{ kind: 'document', id: 'real_document', revision: 3 }] })
    const visible = (await events(f)).events.filter(event => event.type === 'assistant_text')
    expect(visible.map(event => event.messageId)).toEqual(['public_answer'])
    expect(JSON.stringify(visible)).not.toMatch(/PRIVATE|internal_summary|internal_mode|internal_agent/)
  })

  it('filters Main reconnect snapshots and early streamed summaries while publishing the normal continuation', async () => {
    const f = await setup(), harness = f.service as unknown as PrivateHarness
    const context = await [...harness.runtimes.values()][0]!
    const event = (eventId: string, type: string, properties: Record<string, unknown>): RuntimeEvent => ({ type, sessionId: 'ses_internal_summary_test', payload: { id: eventId, type, properties }, reconciliationRequired: false })
    await harness.acceptRuntimeConversationEvent(context, event('early-summary', 'session.next.text.ended', { assistantMessageID: 'internal_stream', textID: 'internal_part', text: 'PRIVATE STREAM SUMMARY' }), false)
    await harness.acceptRuntimeConversationEvent(context, event('summary-info', 'message.updated', { info: { id: 'internal_stream', role: 'assistant', summary: true, mode: 'compaction', agent: 'compaction' } }), false)
    f.native.messages = [
      { id: f.native.inputId, role: 'user', parts: [] },
      { id: 'internal_snapshot', role: 'assistant', summary: true, parts: [{ type: 'text', text: 'PRIVATE SNAPSHOT SUMMARY' }], completed: true },
      { id: 'public_continuation', parentId: f.native.inputId, role: 'assistant', summary: false, parts: [{ type: 'text', text: 'The ordinary response after runtime compaction.' }], completed: true },
    ]
    await harness.reconcileRuntimeConversation(context)
    await harness.acceptRuntimeConversationEvent(context, event('replayed-summary', 'session.next.text.ended', { assistantMessageID: 'internal_snapshot', textID: 'snapshot_part', text: 'PRIVATE SNAPSHOT SUMMARY' }), true)
    f.native.finish(f.native.messages)
    await wait(async () => (await f.projects.get('operation', f.operationId))?.value.phase === 'completed')
    const visible = (await events(f)).events.filter(event => event.type === 'assistant_text')
    expect(visible.length).toBeGreaterThan(0)
    expect(visible.every(event => event.messageId === 'public_continuation')).toBe(true)
    expect(visible.at(-1)!.text).toBe('The ordinary response after runtime compaction.')
    expect((await f.projects.session(f.sessionId)).value.messages.filter(message => message.role === 'assistant').map(message => message.id)).toEqual(['public_continuation'])
  })
  it('owns the first unfinished post-compaction reply on reconnect and persists its completed GET after losing the original send response', async () => {
    const f = await setup(), harness = f.service as unknown as PrivateHarness, context = await [...harness.runtimes.values()][0]!
    f.native.messages = [
      { id: f.native.inputId, role: 'user', agent: 'hoodmagic', parts: [{ type: 'text', text: 'Original admitted input' }] },
      { id: 'auto_compact', role: 'user', agent: 'hoodmagic', parts: [{ type: 'compaction', auto: true, overflow: true }] },
      { id: 'private_compact_summary', parentId: 'auto_compact', role: 'assistant', summary: true, mode: 'compaction', agent: 'compaction', completed: true, parts: [{ type: 'text', text: 'PRIVATE COMPACTION CONTEXT' }] },
      { id: 'actual_runtime_clone', role: 'user', agent: 'hoodmagic', parts: [{ type: 'text', text: 'Runtime continuation uses its own actual ID' }] },
      { id: 'first_unfinished_reply', parentId: 'actual_runtime_clone', role: 'assistant', agent: 'hoodmagic', mode: 'hoodmagic', completed: false, parts: [{ id: 'first_text', type: 'text', text: 'Recovered prefix' }] },
    ]
    f.native.fail()
    await wait(async () => (await f.projects.get('operation', f.operationId))?.value.phase === 'reconciliation_required')
    const original = (await f.projects.get('operation', f.operationId))!, gateBefore = await f.service.gates.list(f.created.projectId)
    const event = (eventId: string, type: string, properties: Record<string, unknown>): RuntimeEvent => ({ type, sessionId: 'ses_internal_summary_test', payload: { id: eventId, type, properties }, reconciliationRequired: false })
    await harness.acceptRuntimeConversationEvent(context, event('reconnected-first-info', 'message.updated', { info: { id: 'first_unfinished_reply', role: 'assistant', agent: 'hoodmagic', mode: 'hoodmagic', parentID: 'actual_runtime_clone' } }), true)
    expect((await events(f)).events.find(value => value.messageId === 'first_unfinished_reply')).toMatchObject({ turnId: f.operationId, text: 'Recovered prefix', final: false })
    expect((await f.projects.session(f.sessionId)).value.messages.some(message => message.id === 'first_unfinished_reply')).toBe(false)
    f.native.messages = f.native.messages.map(message => message.id === 'first_unfinished_reply' ? { ...message, completed: true, parts: [{ id: 'first_text', type: 'text', text: 'Recovered prefix with the exact completed answer.' }] } : message)
    await harness.reconcileRuntimeConversation(context)
    await harness.reconcileRuntimeConversation(context)
    const visible = (await events(f)).events.filter(value => value.type === 'assistant_text')
    expect(visible.every(value => value.messageId === 'first_unfinished_reply' && (value as { turnId?: string }).turnId === f.operationId)).toBe(true)
    expect(visible.filter(value => (value as { final?: boolean }).final)).toHaveLength(1)
    expect(visible.at(-1)!.text).toBe('Recovered prefix with the exact completed answer.')
    const answers = (await f.projects.session(f.sessionId)).value.messages.filter(message => message.role === 'assistant')
    expect(answers).toHaveLength(1); expect(answers[0]).toMatchObject({ id: 'first_unfinished_reply', turnId: f.operationId, text: 'Recovered prefix with the exact completed answer.' })
    expect((await f.projects.get('operation', f.operationId))!.value).toEqual(original.value)
    expect(await f.service.gates.list(f.created.projectId)).toEqual(gateBefore)
    expect(f.native.sends).toBe(1)
    expect(JSON.stringify(visible)).not.toContain('PRIVATE COMPACTION CONTEXT')
  })
  it('calibrates mixed step/text parts once after a lost response without adding structural newlines or resolving unknown effects', async () => {
    const f = await setup(), harness = f.service as unknown as PrivateHarness, context = await [...harness.runtimes.values()][0]!
    const answer = '已返回正式对象与原件的 Main 回执。\n请在成果卡打开对应作品继续编辑。'
    f.native.messages = [
      { id: f.native.inputId, role: 'user', agent: 'hoodmagic', parts: [{ type: 'text', text: 'Original admitted input' }] },
      { id: 'mixed_auto_compact', role: 'user', agent: 'hoodmagic', parts: [{ type: 'compaction', auto: true, overflow: true }] },
      { id: 'mixed_private_summary', parentId: 'mixed_auto_compact', role: 'assistant', summary: true, mode: 'compaction', agent: 'compaction', completed: true, parts: [{ type: 'text', text: 'PRIVATE MIXED COMPACTION SUMMARY' }] },
      { id: 'mixed_runtime_clone', role: 'user', agent: 'hoodmagic', parts: [{ type: 'text', text: 'Runtime-owned continuation' }] },
      { id: 'mixed_reply', parentId: 'mixed_runtime_clone', role: 'assistant', agent: 'hoodmagic', mode: 'hoodmagic', completed: false, parts: [{ id: 'mixed_start', type: 'step-start' }, { id: 'mixed_text', type: 'text', text: '已返回正式对象' }] },
    ]
    f.native.fail()
    await wait(async () => (await f.projects.get('operation', f.operationId))?.value.phase === 'reconciliation_required')
    const unknown = (await f.projects.get('operation', f.operationId))!, gates = await f.service.gates.list(f.created.projectId)
    expect(gates.length).toBeGreaterThan(0)
    const event: RuntimeEvent = { type: 'message.updated', sessionId: 'ses_internal_summary_test', payload: { id: 'mixed_reconnect_identity', type: 'message.updated', properties: { info: { id: 'mixed_reply', role: 'assistant', agent: 'hoodmagic', mode: 'hoodmagic', parentID: 'mixed_runtime_clone' } } }, reconciliationRequired: false }
    await harness.acceptRuntimeConversationEvent(context, event, true)
    expect((await events(f)).events.find(value => value.messageId === 'mixed_reply')).toMatchObject({ turnId: f.operationId, text: '已返回正式对象', final: false })
    expect((await f.projects.session(f.sessionId)).value.messages.some(message => message.id === 'mixed_reply')).toBe(false)
    f.native.messages = f.native.messages.map(message => message.id === 'mixed_reply' ? { ...message, completed: true, parts: [
      { id: 'mixed_start', type: 'step-start' },
      { id: 'mixed_text', type: 'text', text: answer },
      { id: 'mixed_finish', type: 'step-finish', reason: 'stop', cost: 0, tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } } },
    ] } : message)
    await Promise.all([harness.reconcileRuntimeConversation(context), harness.reconcileRuntimeConversation(context)])
    await harness.reconcileRuntimeConversation(context)
    const visible = (await events(f)).events.filter(value => value.type === 'assistant_text')
    const finals = visible.filter(value => (value as { final?: boolean }).final)
    expect(finals).toHaveLength(1)
    expect(finals[0]).toMatchObject({ messageId: 'mixed_reply', turnId: f.operationId, sessionId: f.sessionId, text: answer, final: true })
    const persisted = (await f.projects.session(f.sessionId)).value.messages.filter(message => message.role === 'assistant')
    expect(persisted).toHaveLength(1)
    expect(persisted[0]).toMatchObject({ id: 'mixed_reply', turnId: f.operationId, text: answer, status: 'completed', parts: [{ type: 'text', text: answer }] })
    expect((await f.projects.get('operation', f.operationId))!.value).toEqual(unknown.value)
    expect(await f.service.gates.list(f.created.projectId)).toEqual(gates)
    expect(f.native.sends).toBe(1)
    expect(JSON.stringify(visible)).not.toContain('PRIVATE MIXED COMPACTION SUMMARY')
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
