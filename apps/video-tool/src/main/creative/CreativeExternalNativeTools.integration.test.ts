import type { CanvasCommandResult } from '@hoodmagic/video-core'
import { createNativeTextVideoAudioChainFixture } from './tools/NativeTextVideoAudioChainFixture'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { CreativeToolApproval } from '../../shared/creative/contracts'
import type { CreativeToolReceipt, CreativeToolScope } from '../../shared/creative/tools'
import type { NativeMcpClientBinding, NativeMcpClientCreated, NativeMcpStatus } from '../../shared/nativeTools/mcp'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { createCreativeProjectAdmissionBarrier } from './CreativeProjectAdmissionBarrier'
import { CreativeProjectService } from './CreativeProjectService'
import { creativeFingerprint } from './CreativeStore'
import { LocalNativeMcpService } from '../mcp/LocalNativeMcpService'
import type { RuntimeToolInvocation, RuntimeToolReceipt } from './runtime/contracts'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
async function until(condition: () => Promise<boolean>) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await condition()) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('external_native_fixture_timeout')
}
async function fixture() {
  const parent = path.resolve('../../tmp/creative-native-tools-2026-11-12/external-main')
  await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(path.join(parent, 'profile-'))
  const repository = new SqliteGenerationRepository(path.join(directory, 'generation.sqlite'))
  cleanup.push(() => repository.close())
  const data = new VideoToolDataStore(path.join(directory, 'data.json'))
  const projects = new CreativeProjectService(repository, data)
  const created = await projects.createProject({ operationId: 'project', title: 'Native external parity', creationMode: 'canvas' }) as { projectId: string; sessionId: string }
  const second = await projects.createSession({ operationId: 'second', projectId: created.projectId, title: 'Independent external client' }) as { sessionId: string }
  const binding = (sessionId = created.sessionId): NativeMcpClientBinding => ({ clientId: `client-${sessionId}`, projectId: created.projectId, sessionId, revision: 1 })
  for (const sessionId of [created.sessionId, second.sessionId]) {
    const client = binding(sessionId)
    await projects.commit(`grant-${sessionId}`, {}, [{ kind: 'operation', id: client.clientId, projectId: created.projectId, expectedRevision: 0, value: { kind: 'native_mcp_client', name: `Explicit client ${sessionId}`, projectId: created.projectId, sessionId, credentialId: `fixture-local-only-${sessionId}`, revoked: false } }], null)
  }
  const runtimeExecutable = vi.fn(async () => { throw new Error('External native tools must not start an embedded agent') })
  const resolveModel = vi.fn(async () => { throw new Error('External native tools must not resolve an Agent model') })
  let loseAcknowledgement = false
  const createTask = vi.fn(async (input: { scope: CreativeToolScope; operationId: string; kind: 'canvas'; title: string }) => {
    const result = await projects.createTask({ operationId: `${input.operationId}:native`, projectId: input.scope.projectId, sessionId: input.scope.sessionId, kind: input.kind, title: input.title })
    if (loseAcknowledgement) throw new Error('Fixture acknowledgement lost after the native task was committed')
    return result
  })
  const makeService = () => {
    const service = new CreativeHarnessService({ projects, directory,
      admission: createCreativeProjectAdmissionBarrier({ resolveGenerationProjects: async () => [] }),
      ports: { createTask }, animation: {} as AnimationApi,
      extensions: new CreativeExtensions({ projects, root: path.join(directory, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
      runtimeExecutable, resolveModel, runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }),
    })
    cleanup.push(() => service.close())
    return service
  }
  const service = makeService()
  const call = (operationId: string, args: unknown, sessionId = created.sessionId) => service.executeExternalTool(binding(sessionId), { operationId, name: 'project_create_task', args }) as Promise<CreativeToolReceipt>
  return { directory, repository, data, projects, created, second, binding, runtimeExecutable, resolveModel, createTask, service, makeService, call, loseAck: () => { loseAcknowledgement = true } }
}

describe('production external native Main execution', () => {
  it.each(['canvas'] as const)('constructs the same default %s from equivalent fresh state through business and real MCP, rejecting injected scope without effects', async kind => {
    const direct = await fixture(), external = await fixture()
    const credentials = new Map<string, string>()
    const mcp = new LocalNativeMcpService({ projects: external.projects, credentials: {
      get: async id => credentials.get(id), set: async (id, value) => { credentials.set(id, value) }, delete: async id => { credentials.delete(id) },
    }, port: {
      catalog: () => external.service.nativeCatalog(), execute: (binding, input) => external.service.executeExternalTool(binding, input), inspect: (binding, operationId) => external.service.inspectExternalOperation(binding, operationId), context: binding => external.service.externalContext(binding),
    } })
    cleanup.push(() => mcp.close())
    const client = new Client({ name: 'A02 native constructor parity', version: '1' }, { capabilities: {} })
    cleanup.push(() => client.close())
    await mcp.initialize()
    const status = await mcp.request({ type: 'localMcpConfigure', operationId: 'parity-enable', enabled: true, expectedRevision: 0, port: 0 }) as NativeMcpStatus
    const grant = await mcp.request({ type: 'localMcpCreateClient', operationId: 'parity-client', name: 'A02 independent native client', projectId: external.created.projectId }) as NativeMcpClientCreated
    // Match the logical session count/roles before either native constructor.
    const owner = await direct.projects.createSession({ operationId: 'parity-owner', projectId: direct.created.projectId, title: 'A02 independent native client' }) as { sessionId: string }
    expect((await direct.data.readStrict()).workspaceItems).toEqual([])
    expect((await external.data.readStrict()).workspaceItems).toEqual([])
    expect((await direct.projects.list('session', direct.created.projectId)).map(item => item.value.role).sort()).toEqual((await external.projects.list('session', external.created.projectId)).map(item => item.value.role).sort())
    await client.connect(new StreamableHTTPClientTransport(new URL(status.endpoint!), { requestInit: { headers: { Authorization: `Bearer ${grant.token}` } } }))
    const args = { kind, title: 'Same editable native object' }
    const directReceipt = await direct.service.business.execute('project_create_task', args, { projectId: direct.created.projectId, sessionId: owner.sessionId, operationId: 'parity-direct-native' })
    const rpc = await client.callTool({ name: 'project_create_task', arguments: args, _meta: { 'hoodmagic/operationToken': `parity-${kind}-native-001` } })
    expect(rpc.isError).not.toBe(true)
    const externalReceipt = rpc.structuredContent as CreativeToolReceipt
    const normalize = async (f: Awaited<ReturnType<typeof fixture>>, receipt: CreativeToolReceipt, sessionId: string) => {
      const result = receipt.result as { taskId: string; workspaceItemId: string }
      const task = (await f.projects.get('task', result.taskId))!
      const workspace = (await f.data.readStrict()).workspaceItems.find(item => item.id === result.workspaceItemId)!
      expect(task.projectId).toBe(f.created.projectId)
      expect(task.value.sessionId).toBe(sessionId)
      expect(receipt.projectId).toBe(f.created.projectId); expect(receipt.sessionId).toBe(sessionId)
      const identities = new Map([[f.created.projectId, '<project>'], [sessionId, '<owning-session>'], [result.taskId, '<task>'], [result.workspaceItemId, '<workspace>'], [receipt.operationId, '<operation>'], [`${receipt.operationId}:native`, '<native-operation>']])
      const replace = (raw: unknown, key?: string): unknown => {
        if (typeof raw === 'string') return identities.get(raw) ?? (['createdAt', 'updatedAt'].includes(key ?? '') ? '<timestamp>' : raw)
        if (key === 'sortOrder' && typeof raw === 'number' && raw > 1000000000000) return '<clock-order>'
        if (Array.isArray(raw)) return raw.map(value => replace(value))
        if (raw && typeof raw === 'object') return Object.fromEntries(Object.entries(raw).map(([name, value]) => [name, replace(value, name)]))
        return raw
      }
      return { receipt: replace(receipt), task: { revision: task.revision, value: replace(task.value) }, workspace: replace(workspace) }
    }
    const normalizedDirect = await normalize(direct, directReceipt, owner.sessionId), normalizedExternal = await normalize(external, externalReceipt, grant.client.sessionId)
    expect(normalizedExternal).toEqual(normalizedDirect)
    expect(await client.callTool({ name: 'project_create_task', arguments: args, _meta: { 'hoodmagic/operationToken': `parity-${kind}-native-001` } })).toMatchObject({ structuredContent: externalReceipt })
    const bad = { ...args, projectId: 'untrusted-other-project', sessionId: 'untrusted-other-conversation' }
    await expect(direct.service.business.execute('project_create_task', bad, { projectId: direct.created.projectId, sessionId: owner.sessionId, operationId: 'parity-rejected-direct' })).rejects.toMatchObject({ outcome: 'not_executed', diagnostics: expect.arrayContaining([expect.objectContaining({ path: 'projectId', effect: 'none' })]) })
    const rejected = await client.callTool({ name: 'project_create_task', arguments: bad, _meta: { 'hoodmagic/operationToken': `parity-${kind}-rejected-001` } })
    expect(rejected).toMatchObject({ isError: true, structuredContent: { effect: 'none', execution: 'rejected', diagnostics: expect.arrayContaining([expect.objectContaining({ path: 'projectId', effect: 'none' })]) } })
    for (const f of [direct, external]) {
      expect(await f.projects.list('task', f.created.projectId)).toHaveLength(1)
      expect(f.createTask).toHaveBeenCalledTimes(1)
      expect(await f.service.gates.list(f.created.projectId)).toEqual([])
      expect(f.runtimeExecutable).not.toHaveBeenCalled(); expect(f.resolveModel).not.toHaveBeenCalled()
    }
    const evidence = path.resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/mcp')
    await mkdir(evidence, { recursive: true })
    await writeFile(path.join(evidence, `a02-${kind}-constructor-parity.json`), JSON.stringify({ status: 'Passed', boundary: 'Equivalent fresh logical Main state; actual SQLite/native constructor via business versus official SDK/loopback MCP. No model planning, media generation, supplier defaults or complete deliverable claim.', normalizedDirect, normalizedExternal, scopeInjectionRejected: true, replayedWithoutNativeWork: true, modelRequests: 0, supplierRequests: 0 }, null, 2))
  }, 20000)

  it('rejects an injected legacy task or generation before any native effect', async () => {
    const f = await fixture()
    await expect(f.call('old-task', { kind: 'chat', title: 'Retired' })).rejects.toMatchObject({ outcome: 'not_executed' })
    for (const name of ['chat_text_write', 'chat_image_generate', 'chat_audio_generate', 'chat_video_generate', 'chat_video_recover']) {
      await expect(f.service.executeExternalTool(f.binding(), { operationId: 'retired-' + name, name, args: {} }))
        .rejects.toMatchObject({ code: 'native_tool_unsupported' })
    }
    expect(f.createTask).not.toHaveBeenCalled()
    expect((await f.data.readStrict()).workspaceItems.some(item => item.kind === 'chat')).toBe(false)
  })

  it('shares the executable registry and native constructor with built-in business calls, while Main freezes identity and owner', async () => {
    const f = await fixture(), args = { kind: 'canvas', title: 'Editable native Canvas' }
    const descriptor = f.service.nativeCatalog().find(tool => tool.name === 'project_create_task')!
    expect(descriptor).toMatchObject({ access: 'write', mayCharge: false, idempotency: 'operation_receipt' })
    expect(descriptor.inputSchema).toMatchObject({ additionalProperties: false, required: ['kind', 'title'] })
    expect(descriptor.outputSchema).toBeDefined()
    const direct = await f.service.business.execute('project_create_task', args, { ...f.created, operationId: 'builtin-native' })
    const external = await f.call('external-native', args, f.second.sessionId)
    for (const receipt of [direct, external]) {
      expect(receipt).toMatchObject({ phase: 'completed', effect: 'committed', execution: 'succeeded', projectId: f.created.projectId, tool: 'project_create_task' })
      const result = receipt.result as { taskId: string; workspaceItemId: string }
      const task = await f.projects.get('task', result.taskId)
      expect(task!.value).toMatchObject({ taskKind: 'canvas', phase: 'committed', workspaceItemId: result.workspaceItemId, sessionId: receipt.sessionId })
      expect((await f.data.read()).workspaceItems.some(item => item.id === result.workspaceItemId && item.kind === 'canvas')).toBe(true)
    }
    expect(f.createTask.mock.calls.map(([input]) => input.operationId)).toEqual(['builtin-native', 'external-native'])
    expect(await f.call('external-native', args, f.second.sessionId)).toEqual(external)
    expect(f.createTask).toHaveBeenCalledTimes(2)
    await expect(f.call('external-native', { ...args, title: 'Changed under same identity' }, f.second.sessionId)).rejects.toThrow('different arguments')
    await expect(f.call('bad-parameter', { ...args, operationId: 'model-supplied-id' })).rejects.toMatchObject({ outcome: 'not_executed', diagnostics: [expect.objectContaining({ path: 'operationId', effect: 'none' })] })
    expect(await f.projects.get('operation', 'bad-parameter')).toBeUndefined()
    expect(await f.service.gates.list(f.created.projectId)).toEqual([])
    expect(f.runtimeExecutable).not.toHaveBeenCalled(); expect(f.resolveModel).not.toHaveBeenCalled()
  })

  it('keeps external manual approvals in their owning conversations and stops one client without admitting its write', async () => {
    const f = await fixture(), settings = await f.service.settings()
    await f.service.request({ type: 'saveSettings', operationId: 'manual', expectedRevision: settings.revision, settings: { ...settings.settings, reviewPolicy: 'manual' } })
    const a = f.call('client-a-write', { kind: 'canvas', title: 'Client A' }).catch(error => error)
    const b = f.call('client-b-write', { kind: 'canvas', title: 'Client B' }, f.second.sessionId)
    const pending = async (sessionId: string) => (await f.service.request({ type: 'toolApprovals', projectId: f.created.projectId, sessionId })).result as CreativeToolApproval[]
    await until(async () => (await pending(f.created.sessionId)).length === 1 && (await pending(f.second.sessionId)).length === 1)
    expect(f.createTask).not.toHaveBeenCalled()
    const [aReview] = await pending(f.created.sessionId), [bReview] = await pending(f.second.sessionId)
    await expect(f.service.request({ type: 'resolveToolApproval', operationId: 'wrong-client', projectId: f.created.projectId, sessionId: f.created.sessionId, approvalId: bReview!.id, expectedRevision: bReview!.revision, decision: 'approve' })).rejects.toMatchObject({ code: 'tool_approval_scope_invalid' })
    await f.service.request({ type: 'control', operationId: 'stop-client-a', projectId: f.created.projectId, sessionId: f.created.sessionId, scope: 'session', action: 'stop' })
    expect(await a).toMatchObject({ code: 'tool_approval_interrupted', outcome: 'not_executed' })
    expect((await pending(f.created.sessionId))).toEqual([])
    expect((await pending(f.second.sessionId))[0]!.id).toBe(bReview!.id)
    await f.service.request({ type: 'resolveToolApproval', operationId: 'approve-b', projectId: f.created.projectId, sessionId: f.second.sessionId, approvalId: bReview!.id, expectedRevision: bReview!.revision, decision: 'approve' })
    const receipt = await b
    expect(receipt.sessionId).toBe(f.second.sessionId)
    expect(f.createTask).toHaveBeenCalledTimes(1)
    await expect(f.service.request({ type: 'resolveToolApproval', operationId: 'late-a', projectId: f.created.projectId, sessionId: f.created.sessionId, approvalId: aReview!.id, expectedRevision: aReview!.revision, decision: 'approve' })).rejects.toMatchObject({ code: 'tool_approval_interrupted' })
    expect(await f.service.gates.list(f.created.projectId)).toEqual([])
    expect(f.runtimeExecutable).not.toHaveBeenCalled(); expect(f.resolveModel).not.toHaveBeenCalled()
  })

  it('preserves an unknown native commit under its original identity across restart and blocks new-identity bypass', async () => {
    const f = await fixture(); f.loseAck()
    await expect(f.call('lost-original', { kind: 'canvas', title: 'Committed before lost acknowledgement' })).rejects.toThrow('acknowledgement lost')
    expect(await f.projects.list('task', f.created.projectId)).toHaveLength(1)
    expect(await f.service.inspectExternalOperation(f.binding(), 'lost-original')).toMatchObject({ operationId: 'lost-original', state: 'reconciliation_required', receipt: null })
    await expect(f.service.inspectExternalOperation(f.binding(f.second.sessionId), 'lost-original')).rejects.toMatchObject({ code: 'mcp_operation_scope_invalid' })
    await expect(f.call('lost-original', { kind: 'canvas', title: 'Committed before lost acknowledgement' })).rejects.toMatchObject({ code: 'creative_effect_reconciliation_required' })
    await expect(f.call('replacement-id', { kind: 'canvas', title: 'Attempted replacement' })).rejects.toMatchObject({ code: 'creative_effect_reconciliation_required' })
    await f.service.close()
    const restored = f.makeService(); await restored.initialize()
    expect(await restored.inspectExternalOperation(f.binding(), 'lost-original')).toMatchObject({ operationId: 'lost-original', state: 'reconciliation_required', receipt: null })
    await expect(restored.executeExternalTool(f.binding(), { operationId: 'post-restart-replacement', name: 'project_create_task', args: { kind: 'canvas', title: 'Blocked replacement' } })).rejects.toMatchObject({ code: 'creative_effect_reconciliation_required' })
    expect(await f.projects.list('task', f.created.projectId)).toHaveLength(1)
    expect(f.createTask).toHaveBeenCalledTimes(1)
    expect((await restored.gates.list(f.created.projectId))[0]!.value.unknownEffects.map(effect => effect.operationId)).toEqual(['lost-original'])
    expect(f.runtimeExecutable).not.toHaveBeenCalled(); expect(f.resolveModel).not.toHaveBeenCalled()
  })

  it('projects only the bound conversation private context and never returns another client decision', async () => {
    const f = await fixture()
    await f.projects.appendMessage(f.created.sessionId, { id: 'a-message', role: 'user', text: 'Client A private brief' }, 'a-message-op')
    await f.projects.appendMessage(f.second.sessionId, { id: 'b-message', role: 'user', text: 'Client B private brief' }, 'b-message-op')
    const question = await f.service.decisions.request({ projectId: f.created.projectId, sessionId: f.second.sessionId, operationId: 'b-private-decision' }, { question: 'Client B private decision', choices: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] })
    const continuations = [f.created.sessionId, f.second.sessionId].map(sessionId => {
      const id = `continuation-${creativeFingerprint([f.created.projectId, sessionId, 'source-native-operation', 'adopt'])}`
      return { id, sessionId, runtimeInputOperationId: `continue-${id}` }
    })
    await f.projects.commit('seed-private-continuations', {}, continuations.map(({ id, sessionId, runtimeInputOperationId }) => ({ kind: 'continuation' as const, id, projectId: f.created.projectId, expectedRevision: 0, value: { sessionId, turnId: 'original-turn', sourceOperationId: 'source-native-operation', stepId: 'adopt', objective: 'Adopt the native original', state: 'waiting_native', frozenInput: { settings: { runtimeExecutable: 'C:/private/runtime/never-project.exe', modelId: 'private-frozen-model' }, goal: 'private frozen runtime input' }, runtimeInputOperationId, observations: 0, scope: { projectId: f.created.projectId, sessionId, operationId: 'continuation-register' } } })), null)
    const context = await f.service.externalContext(f.binding()) as { snapshot: { sessions: { id: string }[]; documents: { id: string }[] } }
    expect(context.snapshot.sessions.map(session => session.id)).toEqual([f.created.sessionId])
    expect(context.snapshot.documents.some(document => document.id === question.decisionId)).toBe(false)
    expect(JSON.stringify(context)).not.toContain('Client B private')
    type PublicContinuation = { id: string; value: { sessionId: string; runtimeInputOperationId: string } }
    for (const own of continuations) {
      const other = continuations.find(item => item.sessionId !== own.sessionId)!
      const expected = { id: own.id, value: { sessionId: own.sessionId, runtimeInputOperationId: own.runtimeInputOperationId } }
      const projected = await f.service.externalContext(f.binding(own.sessionId)) as { continuations: PublicContinuation[] }
      expect(projected.continuations).toHaveLength(1)
      expect(projected.continuations[0]).toMatchObject(expected)
      expect(JSON.stringify(projected.continuations)).not.toContain(other.sessionId)
      expect(JSON.stringify(projected)).not.toContain(other.runtimeInputOperationId)
      expect(JSON.stringify(projected)).not.toMatch(/frozenInput|runtimeExecutable|never-project\.exe|private-frozen-model|private frozen runtime input|credentialId|fixture-local-only/)
      const uiProjection = (await f.service.request({ type: 'nativeContinuations', projectId: f.created.projectId, sessionId: own.sessionId })).result as PublicContinuation[]
      expect(uiProjection).toHaveLength(1)
      expect(uiProjection[0]).toMatchObject(expected)
      expect(JSON.stringify(uiProjection)).not.toContain(other.sessionId)
      expect(JSON.stringify(uiProjection)).not.toContain(other.runtimeInputOperationId)
      expect(JSON.stringify(uiProjection)).not.toMatch(/frozenInput|runtimeExecutable|never-project\.exe|private-frozen-model|private frozen runtime input|credentialId|fixture-local-only/)
    }
    expect(f.runtimeExecutable).not.toHaveBeenCalled(); expect(f.resolveModel).not.toHaveBeenCalled()
  })

  it.each(['automatic', 'manual'] as const)('keeps an external semantic question durable without duplicate tool review in %s mode', async policy => {
    const f = await fixture()
    const settings = await f.service.settings()
    await f.service.request({ type: 'saveSettings', operationId: 'decision-policy', expectedRevision: settings.revision, settings: { ...settings.settings, reviewPolicy: policy } })
    // The fixture seeds the production LocalNativeMcpService record shape;
    // no nested binding may hide accidental built-in-runtime continuation.
    const receipt = await f.service.executeExternalTool(f.binding(), { operationId: 'external-question', name: 'request_decision', args: { question: '请填写实际作品名称 / Name this work', choices: [], answerType: 'text', maxLength: 80 } }) as CreativeToolReceipt
    const decision = receipt.result as { decisionId: string; revision: number; state: string }
    expect(decision).toMatchObject({ state: 'waiting_user', revision: 1 })
    expect((await f.service.request({ type: 'toolApprovals', projectId: f.created.projectId, sessionId: f.created.sessionId })).result).toEqual([])
    await expect(f.call('premature-write', { kind: 'canvas', title: 'Wait for the person' })).rejects.toMatchObject({ code: 'human_decision_required' })
    const read = await f.service.executeExternalTool(f.binding(), { operationId: 'question-read', name: 'read_decision', args: { decisionId: decision.decisionId } }) as CreativeToolReceipt
    expect(read.result).toMatchObject({ decisionId: decision.decisionId, state: 'waiting_user' })
    await expect(f.service.executeExternalTool(f.binding(f.second.sessionId), { operationId: 'cross-client-decision', name: 'read_decision', args: { decisionId: decision.decisionId } })).rejects.toMatchObject({ code: 'creative_decision_scope_invalid' })
    const answered = await f.service.request({ type: 'answerDecision', operationId: 'human-external-answer', projectId: f.created.projectId, decisionId: decision.decisionId, expectedRevision: decision.revision, answer: '原生可续改作品 / Editable native work' })
    expect(answered.result).toMatchObject({ state: 'answered', answer: '原生可续改作品 / Editable native work' })
    const after = await f.service.executeExternalTool(f.binding(), { operationId: 'question-read-after', name: 'read_decision', args: { decisionId: decision.decisionId } }) as CreativeToolReceipt
    expect(after.result).toMatchObject({ state: 'answered', answer: '原生可续改作品 / Editable native work' })
    const continuation = f.call('after-human-answer', { kind: 'canvas', title: 'Human answered; external client continues' })
    if (policy === 'manual') {
      await until(async () => ((await f.service.request({ type: 'toolApprovals', projectId: f.created.projectId, sessionId: f.created.sessionId })).result as CreativeToolApproval[]).length === 1)
      const review = ((await f.service.request({ type: 'toolApprovals', projectId: f.created.projectId, sessionId: f.created.sessionId })).result as CreativeToolApproval[])[0]!
      await f.service.request({ type: 'resolveToolApproval', operationId: 'approve-external-continuation', projectId: f.created.projectId, sessionId: f.created.sessionId, approvalId: review.id, expectedRevision: review.revision, decision: 'approve' })
    }
    expect((await continuation).phase).toBe('completed')
    expect(f.runtimeExecutable).not.toHaveBeenCalled(); expect(f.resolveModel).not.toHaveBeenCalled()
  })

  it('reads the same completed external receipt after manual policy, pause and a later unknown gate without new approval or native work', async () => {
    const f = await fixture(), args = { kind: 'canvas', title: 'Original completed work' }
    const receipt = await f.call('completed-original', args)
    const settings = await f.service.settings()
    await f.service.request({ type: 'saveSettings', operationId: 'later-manual', expectedRevision: settings.revision, settings: { ...settings.settings, reviewPolicy: 'manual' } })
    await f.service.request({ type: 'control', operationId: 'pause-original-session', projectId: f.created.projectId, sessionId: f.created.sessionId, scope: 'session', action: 'pause' })
    await f.service.gates.recordUnknown({ scope: { ...f.created, operationId: 'later-unknown' }, tool: 'canvas_apply', reason: 'response_lost' })
    expect(await f.call('completed-original', args)).toEqual(receipt)
    expect(await f.service.inspectExternalOperation(f.binding(), 'completed-original')).toMatchObject({ operationId: 'completed-original', state: 'completed', receipt })
    await expect(f.call('completed-original', { ...args, title: 'Changed after stop' })).rejects.toMatchObject({ code: 'operation_identity_conflict', outcome: 'not_executed' })
    expect((await f.service.request({ type: 'toolApprovals', projectId: f.created.projectId, sessionId: f.created.sessionId })).result).toEqual([])
    expect(f.createTask).toHaveBeenCalledTimes(1)
    expect(f.runtimeExecutable).not.toHaveBeenCalled(); expect(f.resolveModel).not.toHaveBeenCalled()
  })

  it.each(['builtin', 'external'] as const)('shares one project generation budget when %s admits the first media operation', async first => {
    const f = await createNativeTextVideoAudioChainFixture()
    cleanup.push(() => f.close())
    const service = f.harness, settings = await service.settings()
    const client = { ...f.created, clientId: 'budget-client', revision: 1 }
    await f.projects.commit('grant-budget-client', {}, [{ kind: 'operation', id: client.clientId, projectId: client.projectId, expectedRevision: 0,
      value: { kind: 'native_mcp_client', projectId: client.projectId, sessionId: client.sessionId, revoked: false } }], null)
    await service.request({ type: 'saveSettings', operationId: 'one-project-budget', expectedRevision: settings.revision, settings: { ...settings.settings, generationBudget: 1, mediaConcurrency: 1 } })
    const graph = await f.getWorkflow(f.canvas.workflowId)
    const created = (await f.execute('canvas_create_nodes', { workflowId: graph.id, expectedGraphRevision: graph.revision,
      nodes: [{ key: 'budget', kind: 'video', position: { x: 0, y: 0 }, prompt: 'Budget admission' }] }, 'budget-node')).result as CanvasCommandResult
    const session = await f.projects.session(f.created.sessionId), runtimeSessionId = 'fixture-builtin-session'
    await f.projects.commit('bind-budget-runtime', {}, [{ kind: 'session', id: session.id, projectId: session.projectId, expectedRevision: session.revision, value: { ...session.value, runtimeSessionId } }], null)
    const context = { projectId: f.created.projectId, ownerSessionId: session.id, scheduler: { snapshot: () => ({ works: [], budgets: {}, paused: false }) } }
    const args = { workflowId: graph.id, nodeId: created.nodeIdentityAssignments[0]!.permanentNodeId, expectedWorkflowRevision: created.graphRevision }
    const builtin = () => (service as unknown as { execute(projectId: string, context: unknown, invocation: RuntimeToolInvocation, signal: AbortSignal): Promise<RuntimeToolReceipt> }).execute(f.created.projectId, context, { sessionId: runtimeSessionId, messageId: 'budget-message', callId: 'budget-builtin-call', toolName: 'canvas_generate', args }, new AbortController().signal)
    const external = () => service.executeExternalTool(client, { operationId: 'budget-external-call', name: 'canvas_generate', args })
    await (first === 'builtin' ? builtin() : external())
    await expect(first === 'builtin' ? external() : builtin()).rejects.toMatchObject({ outcome: 'not_executed' })
    await f.host.waitForIdle()
    expect(f.videoRequests.filter(request => request.method === 'POST')).toHaveLength(1)
    await vi.waitFor(async () => expect((await service.nativeScheduler.snapshot(f.created.projectId))?.budgets.media.completed).toHaveLength(1), { timeout: 4000 })
    const snapshot = await service.nativeScheduler.snapshot(f.created.projectId)
    expect(snapshot!.budgets.media.completed).toHaveLength(1)
    expect(snapshot!.budgets.media.reservations).toEqual([])
    expect(await service.gates.list(f.created.projectId)).toEqual([])
  })

  it('rechecks a live client grant after manual review so revocation cannot admit a delayed native write', async () => {
    const f = await fixture(), settings = await f.service.settings()
    await f.service.request({ type: 'saveSettings', operationId: 'revoke-manual', expectedRevision: settings.revision, settings: { ...settings.settings, reviewPolicy: 'manual' } })
    const pending = f.call('review-before-revocation', { kind: 'canvas', title: 'Must remain uncreated after revoke' }).catch(error => error)
    const reviews = async () => (await f.service.request({ type: 'toolApprovals', projectId: f.created.projectId, sessionId: f.created.sessionId })).result as CreativeToolApproval[]
    await until(async () => (await reviews()).length === 1)
    const review = (await reviews())[0]!, binding = f.binding(), grant = (await f.projects.get('operation', binding.clientId))!
    await f.projects.commit('revoke-explicit-client', {}, [{ kind: 'operation', id: grant.id, projectId: grant.projectId, expectedRevision: grant.revision, value: { ...grant.value, revoked: true } }], null)
    await f.service.request({ type: 'resolveToolApproval', operationId: 'approve-after-client-revoked', projectId: f.created.projectId, sessionId: f.created.sessionId, approvalId: review.id, expectedRevision: review.revision, decision: 'approve' })
    expect(await pending).toMatchObject({ code: 'mcp_scope_invalid', outcome: 'not_executed' })
    expect(f.createTask).not.toHaveBeenCalled()
    expect((await f.projects.get('operation', 'review-before-revocation'))?.value).toMatchObject({ phase: 'rejected', tool: 'project_create_task', rejectionCode: 'mcp_scope_invalid', outcome: 'not_executed', scope: { operationId: 'review-before-revocation', projectId: f.created.projectId, sessionId: f.created.sessionId } })
    expect(await f.service.gates.list(f.created.projectId)).toEqual([])
    await expect(f.service.externalContext(binding)).rejects.toMatchObject({ code: 'mcp_scope_invalid' })
    expect(f.runtimeExecutable).not.toHaveBeenCalled(); expect(f.resolveModel).not.toHaveBeenCalled()
  })

  it('recovers an interrupted worker input into only that worker gate without blocking its primary or another conversation', async () => {
    const f = await fixture(), workItemId = 'worker-interrupted-native'
    await f.projects.commit('seed-interrupted-worker', {}, [
      { kind: 'work', id: workItemId, projectId: f.created.projectId, expectedRevision: 0, value: { sessionId: f.created.sessionId, state: 'running', runtimeSessionId: 'worker-runtime', inputId: 'worker-original-input', objective: 'Inspect original native delivery' } },
      { kind: 'operation', id: 'worker-input-original', projectId: f.created.projectId, expectedRevision: 0, value: { phase: 'running', sessionId: f.created.sessionId, workItemId, inputId: 'worker-original-input', continuationId: 'worker-continuation' } },
    ], null)
    await f.service.initialize()
    expect((await f.projects.get('operation', 'worker-input-original'))!.value.phase).toBe('reconciliation_required')
    const gates = await f.service.gates.list(f.created.projectId)
    expect(gates).toHaveLength(1)
    expect(gates[0]!.value).toMatchObject({ level: 'work', targetId: workItemId, unknownEffects: [{ operationId: 'worker-input-original', tool: 'worker_input' }] })
    await expect(f.service.gates.assertAllowed({ ...f.created, workItemId, operationId: 'worker-next-action' }, 'write')).rejects.toMatchObject({ code: 'creative_effect_reconciliation_required' })
    await expect(f.service.gates.assertAllowed({ ...f.created, operationId: 'primary-next-action' }, 'write')).resolves.toBeUndefined()
    await expect(f.service.gates.assertAllowed({ projectId: f.created.projectId, sessionId: f.second.sessionId, operationId: 'other-client-action' }, 'write')).resolves.toBeUndefined()
    expect(f.runtimeExecutable).not.toHaveBeenCalled(); expect(f.resolveModel).not.toHaveBeenCalled()
  })
})
