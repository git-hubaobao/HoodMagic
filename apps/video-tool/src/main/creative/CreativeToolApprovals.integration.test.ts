import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { CreativeToolApproval, CreativeReviewPolicy } from '../../shared/creative/contracts'
import type { CreativeToolScope } from '../../shared/creative/tools'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeToolApprovals } from './CreativeToolApprovals'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeExtensions } from './CreativeExtensions'
import { createCreativeProjectAdmissionBarrier } from './CreativeProjectAdmissionBarrier'
import { classifyAssistantError } from './CreativeAssistantErrors'
import type { RuntimeToolInvocation, RuntimeToolReceipt } from './runtime/contracts'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
const wait = async (condition: () => Promise<boolean>) => { for (let n = 0; n < 150; n++) { if (await condition()) return; await new Promise(resolve => setTimeout(resolve, 10)) } throw new Error('approval_fixture_timeout') }
async function fixture(policy: CreativeReviewPolicy = 'manual') {
  const parent = path.resolve('../../tmp/creative-assistant-feedback-2026-11-10/approval-tests'); await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(path.join(parent, 'profile-')), repository = new SqliteGenerationRepository(path.join(directory, 'generation.sqlite'))
  cleanup.push(() => repository.close())
  const projects = new CreativeProjectService(repository, new VideoToolDataStore(path.join(directory, 'data.json')))
  const created = await projects.createProject({ operationId: 'project', title: 'Human review', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const second = await projects.createSession({ operationId: 'second', projectId: created.projectId, title: 'Independent conversation' }) as { sessionId: string }
  const changed = vi.fn(), approvals = new CreativeToolApprovals(projects, changed)
  cleanup.push(() => approvals.close())
  const scope: CreativeToolScope = { ...created, operationId: 'fixed-call-a' }
  const input = { scope, toolName: 'project_document', args: { title: 'private title', text: 'private tool payload', expectedRevision: 0 }, summary: { zh: '保存本次作品', en: 'Save this work once' }, turnId: 'owning-turn' }
  const admission = createCreativeProjectAdmissionBarrier({ resolveGenerationProjects: async () => [] })
  const createTask = vi.fn(async (request: { scope: CreativeToolScope; operationId: string; kind: 'canvas' | 'chat'; title: string }) => projects.createTask({ operationId: request.operationId, projectId: request.scope.projectId, sessionId: request.scope.sessionId, kind: request.kind, title: request.title }))
  const service = new CreativeHarnessService({ projects, directory, admission, ports: { createTask }, animation: {} as AnimationApi,
    extensions: new CreativeExtensions({ projects, root: path.join(directory, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
    runtimeExecutable: async () => 'unused-fixture.exe', runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }),
    resolveModel: async () => ({ binding: { providerId: 'fixture', modelId: 'local-model', protocol: 'chat_completions', toolCallingVerified: true, contextTokens: 32000, maxOutputTokens: 4096 }, transport: async () => { throw new Error('No provider calls in local authority fixture') } }), onConversationChanged: changed,
  })
  cleanup.push(() => service.close())
  const contexts = new Map<string, unknown>()
  for (const sessionId of [created.sessionId, second.sessionId]) {
    const session = (await projects.get('session', sessionId))!, runtimeSessionId = `runtime-${sessionId}`
    await projects.commit(`bind-${sessionId}`, {}, [{ kind: 'session', id: sessionId, projectId: created.projectId, expectedRevision: session.revision, value: { ...session.value, runtimeSessionId, runtimeBinding: sessionId } }], null)
    const context = { projectId: created.projectId, ownerSessionId: sessionId, runtimeKey: sessionId, storeId: `scheduler-${sessionId}`, extensionFingerprint: '', runtime: { stop: vi.fn(async () => {}), close: async () => {} }, scheduler: { shutdown: async () => {}, waitForIdle: async () => {}, snapshot: () => ({ works: [], budgets: {}, paused: false }), cancel: async () => {}, pause: async () => {} } }
    contexts.set(sessionId, context)
    ;(service as unknown as { runtimes: Map<string, Promise<unknown>> }).runtimes.set(sessionId, Promise.resolve(context))
  }
  await service.request({ type: 'saveSettings', operationId: 'settings', expectedRevision: 0, settings: { ...(await service.settings()).settings, reviewPolicy: policy } })
  const invoke = (sessionId: string, toolName: string, args: Record<string, unknown>, callId = 'call', signal = new AbortController().signal) => {
    const invocation: RuntimeToolInvocation = { sessionId: `runtime-${sessionId}`, messageId: 'runtime-message', callId, toolName, args }
    return (service as unknown as { execute(projectId: string, context: unknown, invocation: RuntimeToolInvocation, signal: AbortSignal): Promise<RuntimeToolReceipt> }).execute(created.projectId, contexts.get(sessionId), invocation, signal)
  }
  const pending = async (sessionId = created.sessionId) => (await service.request({ type: 'toolApprovals', projectId: created.projectId, sessionId })).result as CreativeToolApproval[]
  const answer = (approval: CreativeToolApproval, decision: 'approve' | 'reject', operationId = `human-${approval.id}`) => service.request({ type: 'resolveToolApproval', operationId, projectId: created.projectId, sessionId: approval.sessionId, approvalId: approval.id, expectedRevision: approval.revision, decision })
  return { directory, repository, projects, created, second, changed, approvals, scope, input, service, invoke, pending, answer, admission, createTask }
}

describe('durable Main tool review authority', () => {
  it('projects safe session/turn review data without persisting raw arguments and deduplicates a fixed invocation', async () => {
    const f = await fixture(), controller = new AbortController()
    const first = f.approvals.wait(f.input, controller.signal), duplicate = f.approvals.wait(f.input, controller.signal)
    expect(first).toBe(duplicate)
    await wait(async () => (await f.approvals.list(f.scope.projectId, f.scope.sessionId)).length === 1)
    const [approval] = await f.approvals.list(f.scope.projectId, f.scope.sessionId)
    expect(approval).toMatchObject({ sessionId: f.scope.sessionId, turnId: 'owning-turn', toolName: 'project_document', status: 'pending', revision: 1 })
    expect(JSON.stringify(await f.projects.get('operation', approval!.id))).not.toContain('private tool payload')
    expect(JSON.stringify(approval)).not.toContain('private title')
    expect(await f.approvals.list(f.scope.projectId, f.second.sessionId)).toEqual([])
    const resolution = { operationId: 'approve-first', projectId: f.scope.projectId, sessionId: f.scope.sessionId, approvalId: approval!.id, expectedRevision: 1, decision: 'approve' as const }
    const [result, concurrent] = await Promise.all([f.approvals.resolve(resolution), f.approvals.resolve(resolution)]); await first
    expect(concurrent).toEqual(result)
    expect(result).toMatchObject({ id: approval!.id, revision: 2, status: 'approved' })
    expect(await f.approvals.resolve(resolution)).toEqual(result)
    expect(await f.approvals.list(f.scope.projectId, f.scope.sessionId)).toEqual([])
  })
  it('rejects wrong-session, stale revision and changed arguments before any approval or execution', async () => {
    const f = await fixture(), execution = f.approvals.wait(f.input, new AbortController().signal).catch(error => error)
    await wait(async () => (await f.approvals.list(f.scope.projectId, f.scope.sessionId)).length === 1)
    const [approval] = await f.approvals.list(f.scope.projectId, f.scope.sessionId)
    const response = { operationId: 'wrong-session', projectId: f.scope.projectId, sessionId: f.second.sessionId, approvalId: approval!.id, expectedRevision: 1, decision: 'approve' as const }
    await expect(f.approvals.resolve(response)).rejects.toMatchObject({ code: 'tool_approval_scope_invalid' })
    await expect(f.approvals.resolve({ ...response, operationId: 'stale', sessionId: f.scope.sessionId, expectedRevision: 2 })).rejects.toThrow('changed')
    await expect(f.approvals.wait({ ...f.input, args: { text: 'different' } }, new AbortController().signal)).rejects.toMatchObject({ code: 'tool_approval_identity_changed' })
    await f.approvals.resolve({ ...response, operationId: 'reject', sessionId: f.scope.sessionId, decision: 'reject' })
    expect(await execution).toMatchObject({ code: 'tool_approval_rejected', outcome: 'not_executed' })
    expect(await f.service.gates.list(f.scope.projectId)).toEqual([])
  })
  it('interrupts pending reviews on restart and never consumes an approved receipt in a reconstructed service', async () => {
    const f = await fixture(), execution = f.approvals.wait(f.input, new AbortController().signal).catch(error => error)
    await wait(async () => (await f.approvals.list(f.scope.projectId, f.scope.sessionId)).length === 1)
    const [approval] = await f.approvals.list(f.scope.projectId, f.scope.sessionId)
    const restored = new CreativeToolApprovals(f.projects)
    await restored.interrupt()
    expect((await restored.list(f.scope.projectId, f.scope.sessionId, true))[0]!.status).toBe('interrupted')
    await expect(restored.resolve({ operationId: 'late-approve', projectId: f.scope.projectId, sessionId: f.scope.sessionId, approvalId: approval!.id, expectedRevision: 1, decision: 'approve' })).rejects.toMatchObject({ code: 'tool_approval_interrupted' })
    await expect(restored.wait(f.input, new AbortController().signal)).rejects.toMatchObject({ code: 'tool_approval_interrupted' })
    await f.approvals.interrupt(); expect(await execution).toMatchObject({ code: 'tool_approval_interrupted' })
    const nextInput = { ...f.input, scope: { ...f.scope, operationId: 'already-approved' } }, next = f.approvals.wait(nextInput, new AbortController().signal)
    await wait(async () => (await f.approvals.list(f.scope.projectId, f.scope.sessionId)).length === 1)
    const [nextReview] = await f.approvals.list(f.scope.projectId, f.scope.sessionId)
    await f.approvals.resolve({ operationId: 'approve-next', projectId: f.scope.projectId, sessionId: f.scope.sessionId, approvalId: nextReview!.id, expectedRevision: 1, decision: 'approve' }); await next
    await expect(new CreativeToolApprovals(f.projects).wait(nextInput, new AbortController().signal)).rejects.toMatchObject({ code: 'tool_approval_interrupted' })
  })
  it('captures a stop during review persistence and marks it interrupted without creating an unknown effect', async () => {
    const f = await fixture(), original = f.projects.commit.bind(f.projects)
    let release!: () => void, entered = false
    const barrier = new Promise<void>(resolve => { release = resolve })
    vi.spyOn(f.projects, 'commit').mockImplementation(async (...args) => { if (args[0].endsWith(':request')) { entered = true; await barrier } return original(...args) })
    const execution = f.approvals.wait(f.input, new AbortController().signal).catch(error => error)
    await wait(async () => entered)
    await f.approvals.interrupt({ projectId: f.scope.projectId, sessionId: f.scope.sessionId }); release()
    expect(await execution).toMatchObject({ code: 'tool_approval_interrupted' })
    expect((await f.approvals.list(f.scope.projectId, f.scope.sessionId, true))[0]!.status).toBe('interrupted')
    expect(await f.service.gates.list(f.scope.projectId)).toEqual([])
  })
  it('gates the production Main execution before document writes and does not hold the deletion barrier while waiting', async () => {
    const f = await fixture(), execution = f.invoke(f.created.sessionId, 'project_document', { title: 'Saved original', text: 'editable text', expectedRevision: 0 })
    await wait(async () => (await f.pending()).length === 1)
    expect(await f.projects.list('document', f.created.projectId)).toEqual([])
    expect((await f.service.readiness({ sessionId: f.created.sessionId })).run.state).toBe('waiting_user')
    let exclusive = false
    await f.admission.runDeletion(f.created.projectId, async () => { exclusive = true })
    expect(exclusive).toBe(true)
    const [approval] = await f.pending(); await f.answer(approval!, 'approve')
    const receipt = await execution
    expect(receipt.state).toBe('completed')
    expect((await f.projects.list('document', f.created.projectId))[0]!.value.text).toBe('editable text')
    expect(await f.invoke(f.created.sessionId, 'project_document', { title: 'Saved original', text: 'editable text', expectedRevision: 0 })).toEqual(receipt)
    expect(await f.projects.list('document', f.created.projectId)).toHaveLength(1)
  })
  it('reconciles a lost SQLite approval acknowledgement from the same immutable receipt and wakes the original live call once',async()=>{
    const f=await fixture(),execution=f.invoke(f.created.sessionId,'project_document',{title:'Ack proof',text:'only once',expectedRevision:0})
    await wait(async()=>(await f.pending()).length===1)
    const [approval]=await f.pending(),nativeCommit=f.projects.commit.bind(f.projects)
    vi.spyOn(f.projects,'commit').mockImplementation(async(...args)=>{const result=await nativeCommit(...args);if(args[0]==='approval-ack-lost')throw new Error('Fixture local approval acknowledgement lost after commit');return result})
    const response=await f.answer(approval!,'approve','approval-ack-lost')
    expect(response.result).toMatchObject({id:approval!.id,status:'approved',revision:2})
    expect((await execution).state).toBe('completed')
    expect((await f.answer(approval!,'approve','approval-ack-lost')).result).toEqual(response.result)
    expect(await f.projects.list('document',f.created.projectId)).toHaveLength(1)
    expect((await f.projects.snapshot(f.created.projectId)).events.filter(event=>event.type==='tool_approval_resolved')).toHaveLength(1)
    expect(await f.service.gates.list(f.created.projectId)).toEqual([])
  })
  it('stops only session A review while keeping session B pending and independently approvable', async () => {
    const f = await fixture(), args = { title: 'Session work', text: 'retained', expectedRevision: 0 }
    const a = f.invoke(f.created.sessionId, 'project_document', args).catch(error => error), b = f.invoke(f.second.sessionId, 'project_document', args)
    await wait(async () => (await f.pending()).length === 1 && (await f.pending(f.second.sessionId)).length === 1)
    await f.service.request({ type: 'control', operationId: 'stop-a', projectId: f.created.projectId, scope: 'session', sessionId: f.created.sessionId, action: 'stop' })
    expect(await a).toMatchObject({ code: 'tool_approval_interrupted' })
    expect(await f.pending()).toEqual([])
    const [approvalB] = await f.pending(f.second.sessionId); await f.answer(approvalB!, 'approve'); expect((await b).state).toBe('completed')
    expect((await f.projects.list('document', f.created.projectId))[0]!.value.sourceSessionId).toBe(f.second.sessionId)
    expect(await f.service.gates.list(f.created.projectId)).toEqual([])
  })
  it('rechecks human takeover after approval and leaves native objects and unknown gates untouched', async () => {
    const f = await fixture()
    await f.projects.commit('seed-document', {}, [{ kind: 'document', id: 'original', projectId: f.created.projectId, expectedRevision: 0, value: { title: 'Human original', text: 'keep me' } }], null)
    const execution = f.invoke(f.created.sessionId, 'project_document', { documentId: 'original', title: 'Agent edit', text: 'must not save', expectedRevision: 1 }).catch(error => error)
    await wait(async () => (await f.pending()).length === 1)
    await f.projects.commit('human-takeover', {}, [{ kind: 'lease', id: 'lease-original', projectId: f.created.projectId, expectedRevision: 0, value: { targetId: 'original', active: true, actor: 'human' } }], null)
    await f.answer((await f.pending())[0]!, 'approve')
    expect((await execution).message).toContain('manual editing')
    expect((await f.projects.get('document', 'original'))!.value.text).toBe('keep me')
    expect(await f.service.gates.list(f.created.projectId)).toEqual([])
  })
  it('does not auto-approve an existing request when the setting changes and persists review policy with CAS', async () => {
    const f = await fixture(), args = { title: 'Pending', text: 'wait', expectedRevision: 0 }
    const execution = f.invoke(f.created.sessionId, 'project_document', args).catch(error => error)
    await wait(async () => (await f.pending()).length === 1)
    const settings = await f.service.settings()
    await f.service.request({ type: 'saveSettings', operationId: 'automatic', expectedRevision: settings.revision, settings: { ...settings.settings, reviewPolicy: 'automatic' } })
    expect((await f.service.settings()).settings.reviewPolicy).toBe('automatic')
    expect(await f.projects.list('document', f.created.projectId)).toEqual([])
    const duplicate = f.invoke(f.created.sessionId, 'project_document', args).catch(error => error)
    await f.answer((await f.pending())[0]!, 'reject')
    expect(await execution).toMatchObject({ code: 'tool_approval_rejected' }); expect(await duplicate).toMatchObject({ code: 'tool_approval_rejected' })
    expect((await f.invoke(f.created.sessionId, 'project_document', args, 'next-call')).state).toBe('completed')
    await expect(f.service.request({ type: 'saveSettings', operationId: 'bad-policy', expectedRevision: 2, settings: { ...settings.settings, reviewPolicy: 'unsafe' as CreativeReviewPolicy } })).rejects.toThrow('review policy')
  })
  it.each(['automatic', 'manual'] as const)('preserves unknown receipts and never reopens a gate in %s mode', async policy => {
    const f = await fixture(policy)
    await f.projects.commit('seed-unknown', {}, [{ kind: 'operation', id: 'unknown-original', projectId: f.created.projectId, expectedRevision: 0, value: { scope: { ...f.scope, operationId: 'unknown-original' }, tool: 'canvas_apply', phase: 'reconciliation_required' } }], null)
    const original = await f.projects.get('operation', 'unknown-original')
    await f.service.gates.recordUnknown({ scope: { ...f.scope, operationId: 'unknown-original' }, tool: 'canvas_apply', reason: 'response_lost' })
    await expect(f.invoke(f.created.sessionId, 'project_document', { title: 'No bypass', text: 'blocked', expectedRevision: 0 })).rejects.toMatchObject({ code: 'creative_effect_reconciliation_required' })
    expect(await f.projects.get('operation', 'unknown-original')).toEqual(original)
    expect(await f.pending()).toEqual([]); expect(await f.projects.list('document', f.created.projectId)).toEqual([])
  })
  it('keeps ordinary reads and semantic human decisions distinct from tool review', async () => {
    const f = await fixture()
    expect((await f.invoke(f.created.sessionId, 'project_context', {})).state).toBe('read')
    const receipt = await f.invoke(f.created.sessionId, 'request_decision', { question: 'Choose the actual style', choices: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] }, 'decision')
    expect(receipt.state).toBe('waiting_user'); expect(await f.pending()).toEqual([])
    const decision = (await f.projects.list('document', f.created.projectId))[0]!
    expect(decision.value.status).toBe('pending'); expect(decision.value.answer).toBeUndefined()
    expect(await f.service.gates.list(f.created.projectId)).toEqual([])
  })
  it('preserves the requested owning conversation through a reviewed native task creation',async()=>{
    const f=await fixture(),execution=f.invoke(f.second.sessionId,'project_create_task',{kind:'canvas',title:'Reviewed Canvas'})
    await wait(async()=>(await f.pending(f.second.sessionId)).length===1)
    const [review]=await f.pending(f.second.sessionId)
    expect(review!.summary.zh).toBe('创建画板「Reviewed Canvas」。')
    expect(f.createTask).not.toHaveBeenCalled()
    await f.answer(review!,'approve');const receipt=await execution
    const result=receipt.result as {taskId:string}
    expect((await f.projects.get('task',result.taskId))!.value).toMatchObject({sessionId:f.second.sessionId,phase:'committed',title:'Reviewed Canvas'})
    expect(f.createTask).toHaveBeenCalledTimes(1)
  })
  it('uses automatic as the legacy default without granting cloud/extension authority and supplies bilingual review failures', async () => {
    const f = await fixture('automatic')
    const record = (await f.projects.get('settings', 'creative-settings'))!, { reviewPolicy: _policy, ...legacy } = record.value
    await f.projects.commit('legacy-settings', {}, [{ kind: 'settings', id: record.id, expectedRevision: record.revision, value: legacy }], null)
    expect((await f.service.settings()).settings.reviewPolicy).toBe('automatic')
    expect((await f.invoke(f.created.sessionId, 'project_document', { title: 'Automatic', text: 'editable', expectedRevision: 0 })).state).toBe('completed')
    expect(await f.pending()).toEqual([])
    expect(await f.projects.get('settings', `cloud-upload-${f.created.projectId}`)).toBeUndefined()
    expect(await f.projects.list('extension', f.created.projectId)).toEqual([])
    for (const code of ['tool_approval_scope_invalid', 'tool_approval_invalid', 'tool_approval_identity_changed', 'tool_approval_rejected', 'tool_approval_interrupted']) {
      const error = Object.assign(new Error('safe review failure'), { code }), detail = classifyAssistantError(error)
      expect(detail.code).toBe(code); expect(detail.messageZh).toMatch(/[\u4e00-\u9fff]/); expect(detail.messageEn).toMatch(/[A-Za-z]/)
    }
  })
})
