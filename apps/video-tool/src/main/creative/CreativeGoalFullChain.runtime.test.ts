/** E08 integration: actual Main goal/human-control/native Canvas/scheduler/SQLite
 * and embedded agent. Only model decisions use a local protocol fixture. */
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CanvasCommandResult, WorkflowDocument } from '@hoodmagic/video-core'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { GoalProposal, GoalScope } from '../../shared/creative/goals'
import type { CreativeToolApproval } from '../../shared/creative/approvals'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../shared/nativeTools/contracts'
import type { NativeContextEnvelopeV2 } from '../../shared/nativeTools/context'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import { NativeAgentRuntime } from './runtime/NativeAgentRuntime'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import { creativeFingerprint } from './CreativeStore'
import type { GoalEvaluation } from './CreativeGoalTypes'
import { createProductionBusinessPorts } from './tools/createProductionBusinessPorts'
import { createProductionCreativeDeliveryVerifier } from './tools/createProductionCreativeDeliveryVerifier'
import type { AgentModelBinding, AgentModelTransport } from './runtime/contracts'
import { AGENT_CONTEXT_POLICY, AGENT_REQUEST_OUTPUT_TOKEN_BUDGET, assertAgentModelInputBudget } from './runtime/AgentModelPolicy'
// @ts-expect-error Official runtime's reusable local model protocol fixture.
import { startCreativeHarnessFixture } from '../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Test-only model discovery choices follow actual Main receipts.
import { createRuntimeDiscoveryFixture } from '../../../../../scripts/creative-runtime-discovery-fixture.mjs'
// @ts-expect-error Reads actual linked tool results returned by embedded agent.
import { creativeScenarioReplies } from '../../../../../scripts/creative-harness-e2e-scenario.mjs'

type Json = Record<string, unknown>
type Call = { id: string; function: { name: string; arguments: string } }
type Step = { tool: string; args: Json | (() => Json); inspect?(receipt: Json): void | Promise<void> }
type Program = { next: number; steps: Step[]; pending?: { call: Call; step: Step; args: Json } }
type Linked = { inputId: string; turnId: string; workItemId?: string; callId: string; tool: string; args: Json; receipt: Json }
type WireIdentity = { sessionId: string; inputId: string }
type ObservedReceipt = { inputId: string; callId: string; tool: string; receipt: Json; requestIndex: number; conversationHash: string }
const dispose: (() => unknown | Promise<unknown>)[] = []
const repoRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const outputRoot = process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT ? path.resolve(process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT, 'goal-full-chain') : path.join(repoRoot, 'output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/goal-full-chain')
const clone = <T>(value: T): T => structuredClone(value)
const object = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {}
const sha = (text: string) => createHash('sha256').update(text).digest('hex')
afterEach(async () => { for (const close of dispose.splice(0).reverse()) await close() })
function envelopes(body: Json): NativeContextEnvelopeV2[] {
  const messages = (Array.isArray(body.messages) ? body.messages : Array.isArray(body.input) ? body.input : []) as Json[]
  const found: NativeContextEnvelopeV2[] = []
  for (const message of messages) {
    if (message.role !== 'user') continue
    const content = typeof message.content === 'string' ? message.content : Array.isArray(message.content) ? message.content.map(part => String(object(part).text ?? '')).join('\n') : ''
    for (const line of content.split('\n').filter(value => value.startsWith('{"fullManifest":'))) found.push((JSON.parse(line) as { context: NativeContextEnvelopeV2 }).context)
  }
  return found
}
async function poll(read: () => Promise<boolean>, label: string, timeout = 90000) {
  const started = Date.now()
  while (!await read()) {
    if (Date.now() - started > timeout) throw new Error(`goal_full_chain_timeout:${label}`)
    await new Promise(resolve => setTimeout(resolve, 30))
  }
}
const completedReceipt = (receipt: Json) => { expect(receipt.state ?? receipt.phase).toBe('completed'); expect(receipt.code).toBeUndefined() }
const readReceipt = (receipt: Json) => { expect(receipt.state).toBe('read'); expect(receipt.code).toBeUndefined() }

async function setup(createSteps: (context: NativeContextEnvelopeV2) => Step[]) {
  const f = await templateServiceTestFixture(); dispose.push(() => f.close({ preserveFiles: true }))
  const directory = path.join(outputRoot, path.basename(f.root)); await mkdir(directory, { recursive: true })
  const projects = new CreativeProjectService(f.store, f.data)
  const chatText = new ChatTextService({ store: f.store, chatExists: async id => (await f.data.read()).workspaceItems.some(item => item.id === id && item.kind === 'chat') })
  const core = { readVideoToolData: () => f.data.readStrict(), getVideoToolDataStore: () => f.data, getVideoToolDataDir: () => f.dataDirectory, getWorkbenchLibrary: () => f.library, getWorkbenchLibraryService: () => f.library } as unknown as MainCoreRuntime
  const workflows = { getWorkflowRepository: () => f.repository, getGenerationRuntimeHost: f.notCalled } as unknown as MainWorkflowRuntime
  const animation = {} as AnimationApi
  const verifier = createProductionCreativeDeliveryVerifier({ core, workflows, projects, chatText, animation })
  const ports = createProductionBusinessPorts({ core, workflows, projects, chatText, deliveryVerifier: verifier })
  const extensions = new CreativeExtensions({ projects, root: path.join(f.root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } })
  const programs = new Map<string, Program>(), linked: Linked[] = [], requests: Json[] = [], contexts = new Map<string, NativeContextEnvelopeV2>()
  const discover = createRuntimeDiscoveryFixture()
  const wireIdentities = new Map<string, WireIdentity>(), callOwners = new Map<string, { inputId: string; tool: string }>(), observedReceipts = new Map<string, ObservedReceipt>()
  const summaries = new Map<string, string>(), compactions: Json[] = []
  const positions = () => [...programs].map(([inputId, program]) => ({ inputId, next: program.next, pendingCallId: program.pending?.call.id }))
  const observe = (body: Json, requestIndex: number) => {
    const conversationHash = sha(JSON.stringify(body))
    for (const context of envelopes(body)) contexts.set(context.identity.inputId, clone(context))
    for (const [callId, receipt] of creativeScenarioReplies(body) as Map<string, Json>) {
      const owner = callOwners.get(callId)
      if (!owner) continue
      const previous = observedReceipts.get(callId)
      if (previous) expect(sha(JSON.stringify(receipt))).toBe(sha(JSON.stringify(previous.receipt)))
      else observedReceipts.set(callId, { ...owner, callId, receipt: clone(receipt), requestIndex, conversationHash })
    }
    return { conversationHash, runtimeInput: wireIdentities.get(conversationHash) }
  }
  const compact = (body: Json, requestIndex: number, runtimeInput: WireIdentity | undefined, conversationHash: string) => {
    const before = positions()
    // This is a model answer to embedded agent's actual zero-tool compaction request.
    // It summarizes only previously observed wire context/results. It never
    // runs business steps or promotes summary text to an actual tool receipt.
    const summary = JSON.stringify({ purpose: 'actual-conversation-compaction', runtimeInput,
      inputs: [...contexts.values()].filter(context => context.identity.inputId === runtimeInput?.inputId).map(context => ({ identity: context.identity, source: context.admission.source, goalHash: context.admission.goal.hash, goalText: context.admission.goal.text.slice(0, 320), executionObjective: { ...context.admission.executionObjective, text: context.admission.executionObjective.text.slice(0, 320) } })),
      receipts: [...observedReceipts.values()].filter(item => item.inputId === runtimeInput?.inputId).map(item => ({ inputId: item.inputId, callId: item.callId, tool: item.tool, operationId: item.receipt.operationId, state: item.receipt.state ?? item.receipt.phase, resultId: object(item.receipt.result).id, workspaceItemId: object(item.receipt.result).workspaceItemId, workflowId: object(item.receipt.result).workflowId, receiptHash: sha(JSON.stringify(item.receipt)), observedRequestIndex: item.requestIndex, observedConversationHash: item.conversationHash })),
      programPositions: before, sourceConversationHash: conversationHash,
      instruction: 'Continue the current Main input with its original identity and goal. Only exact linked runtime tool outputs are receipts. Summary text is not new tool output or a completed native action.' })
    const bytes = Buffer.byteLength(summary, 'utf8')
    expect(bytes).toBeLessThanOrEqual(12_288)
    const after = positions(); expect(after).toEqual(before)
    summaries.set(conversationHash, summary)
    compactions.push({ requestIndex, runtimeInput, conversationHash, summary, bytes, before, after, actualToolCount: Array.isArray(body.tools) ? body.tools.length : 0 })
  }
  const model = await startCreativeHarnessFixture({ outputDirectory: path.join(directory, 'model-protocol-fixture'), delayMs: 15, scenario: {
    steps: [], finalText: ({ body }: { body: Json }) => summaries.get(sha(JSON.stringify(body))) ?? 'The local deterministic model turn ended. Main must evaluate the actual saved goal and native objects.',
    selectCalls: async ({ body, tools, requestIndex, call }: { body: Json; tools: unknown[]; requestIndex: number; call(name: string, args: Json): Call }) => {
      const { conversationHash, runtimeInput } = observe(body, requestIndex)
      if (tools.length === 0) { compact(body, requestIndex, runtimeInput, conversationHash); return [] }
      if (!runtimeInput) throw new Error('full_chain_actual_runtime_input_missing')
      const inputId = runtimeInput.inputId, context = contexts.get(inputId)
      if (!context) throw new Error(`full_chain_actual_context_missing:${inputId}`)
      let program = programs.get(inputId)
      if (!program) { program = { next: 0, steps: createSteps(context) }; programs.set(inputId, program) }
      if (program.pending) {
        const pending = program.pending, observed = observedReceipts.get(pending.call.id), receipt = observed?.inputId === inputId ? observed.receipt : undefined
        if (!receipt) throw new Error(`full_chain_linked_receipt_missing:${pending.step.tool}:${pending.call.id}`)
        linked.push({ inputId, turnId: context.identity.turnId, ...(context.identity.workItemId ? { workItemId: context.identity.workItemId } : {}), callId: pending.call.id, tool: pending.step.tool, args: clone(pending.args), receipt: clone(receipt) })
        await pending.step.inspect?.(receipt)
        delete program.pending
      }
      const step = program.steps[program.next]
      if (!step) return []
      const discovery = discover(body, call, step.tool)
      if (discovery) return [discovery]
      const args = typeof step.args === 'function' ? step.args() : step.args, selected = call(step.tool, args)
      // Match the adapter's actual model-facing input wrapper exactly. The
      // fixture must not invent arguments from optional schema properties or
      // alter the model-selected complete proposal.
      selected.function.arguments = JSON.stringify({ input: args })
      program.next++
      program.pending = { call: selected, step, args: clone(args) }
      callOwners.set(selected.id, { inputId, tool: step.tool })
      return [selected]
    },
  } }) as { origin: string; evidence: unknown[]; diagnostics: unknown; close(): Promise<void> }
  dispose.push(() => model.close())
  const binding: AgentModelBinding = { providerId: 'deterministic-local-protocol', modelId: 'goal-full-chain-fixture', protocol: 'chat_completions', toolCallingVerified: true, contextTokens: AGENT_CONTEXT_POLICY.contextTokens, contextPolicy: AGENT_CONTEXT_POLICY, maxOutputTokens: AGENT_REQUEST_OUTPUT_TOKEN_BUDGET, configuredMaxOutputTokens: 32768 }
  const transport: AgentModelTransport = async request => {
    assertAgentModelInputBudget(request.body, binding, binding.maxOutputTokens)
    const serialized = JSON.stringify(request.body), budgetBytes = Buffer.byteLength(JSON.stringify({ messages: request.body.messages, input: request.body.input, instructions: request.body.instructions, tools: request.body.tools }), 'utf8')
    if (request.runtimeInput) wireIdentities.set(sha(serialized), clone(request.runtimeInput))
    requests.push({ body: clone(request.body), runtimeInput: clone(request.runtimeInput), wireBytes: Buffer.byteLength(serialized, 'utf8'), estimatedInputTokens: Math.ceil(budgetBytes / 2), outputTokens: binding.maxOutputTokens, reservedTokens: binding.contextPolicy?.reservedTokens, toolNames: (Array.isArray(request.body.tools) ? request.body.tools : []).map(tool => object(object(tool).function).name ?? object(tool).name) })
    return fetch(`${model.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request.body), signal: request.signal })
  }
  const service = new CreativeHarnessService({ projects, ports, animation, deliveryVerifier: verifier, extensions, directory: path.join(f.root, 'creative'),
    resolveModel: async () => ({ binding, configurationFingerprint: creativeFingerprint(binding), transport }), runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }),
  })
  const goalErrors: Json[] = [], originalPropose = service.goals.propose.bind(service.goals)
  const send = NativeAgentRuntime.prototype.send
  const observeSend = vi.spyOn(NativeAgentRuntime.prototype, 'send').mockImplementation(async function (this: NativeAgentRuntime, ...args) {
    try { return await send.apply(this, args) }
    catch (error) { goalErrors.push({ method: 'send', message: String(error), stack: error instanceof Error ? error.stack : undefined }); throw error }
  })
  dispose.push(() => observeSend.mockRestore())
  const observePropose = vi.spyOn(service.goals, 'propose').mockImplementation(async (...args) => {
    try { return await originalPropose(...args) }
    catch (error) { goalErrors.push({ method: 'propose', args: clone(args), name: error instanceof Error ? error.name : typeof error, message: error instanceof Error ? error.message : String(error), stack: error instanceof Error ? error.stack : undefined }); throw error }
  })
  dispose.push(() => observePropose.mockRestore())
  const execution = service as unknown as { execute(...args: unknown[]): Promise<unknown> }, execute = execution.execute.bind(execution)
  const observeExecution = vi.spyOn(execution, 'execute').mockImplementation(async (...args) => {
    try { return await execute(...args) }
    catch (error) { goalErrors.push({ method: 'execute', invocation: clone(args[2]), name: error instanceof Error ? error.name : typeof error, message: error instanceof Error ? error.message : String(error), stack: error instanceof Error ? error.stack : undefined }); throw error }
  })
  dispose.push(() => observeExecution.mockRestore())
  dispose.push(() => service.close())
  dispose.push(() => writeFile(path.join(directory, 'raw-runtime-diagnostics.json'), JSON.stringify({ linked, requests, goalErrors, contexts: [...contexts.values()], observedReceipts: [...observedReceipts.values()], compactions, fixtureEvidence: model.evidence, fixtureDiagnostics: model.diagnostics }, null, 2)))
  await service.initialize()
  const settings = await service.settings()
  await service.request({ type: 'saveSettings', operationId: 'full-chain-settings', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'fixture-model', inferenceConcurrency: 2, reviewPolicy: 'manual' } })
  const project = (id: string) => projects.createProject({ operationId: `create-${id}`, title: id, creationMode: 'mixed' }) as Promise<{ projectId: string; sessionId: string }>
  const finished = (turnId: string) => poll(async () => {
    const row = await projects.get('operation', turnId)
    if(row?.projectId&&typeof row.value.sessionId==='string'){
      const approvals=(await service.request({type:'toolApprovals',projectId:row.projectId,sessionId:row.value.sessionId})).result as CreativeToolApproval[]
      for(const approval of approvals){
        expect(approval.toolName).toBe('native_goal_propose')
        expect(approval.turnId).toBe(turnId)
        await service.request({type:'resolveToolApproval',operationId:`human-approve-${approval.id}`,projectId:row.projectId,sessionId:row.value.sessionId,approvalId:approval.id,expectedRevision:approval.revision,decision:'approve'})
      }
    }
    if (['failed_before_submit', 'reconciliation_required', 'cancelled'].includes(String(row?.value.phase))) throw new Error(`full_chain_input_terminal:${turnId}:${JSON.stringify(row?.value)}`)
    return row?.value.phase === 'completed'
  }, turnId)
  const saved = async (turnId: string) => {
    const row = await projects.get('operation', turnId)
    if (!row) throw new Error(`full_chain_admitted_input_missing:${turnId}`)
    return { row, context: row.value.contextEnvelope as NativeContextEnvelopeV2 }
  }
  const confirm = async (projectId: string, rootTurnId: string, answerOperationId: string) => {
    const goal = await service.goals.read(projectId, rootTurnId)
    if (!goal || goal.status !== 'pending_confirmation') throw new Error('full_chain_actual_goal_proposal_missing')
    const decision = await projects.get('document', goal.decisionId)
    if (!decision) throw new Error('full_chain_actual_human_decision_missing')
    const currentSettings=await service.settings()
    await service.request({type:'saveSettings',operationId:`${answerOperationId}:automatic-subsequent-tools`,expectedRevision:currentSettings.revision,settings:{...currentSettings.settings,reviewPolicy:'automatic'}})
    await service.request({ type: 'answerDecision', operationId: answerOperationId, projectId, decisionId: decision.id, expectedRevision: decision.revision, answer: 'confirm_complete_checklist' })
    return { decision, goal: await service.goals.read(projectId, rootTurnId), followupTurnId: `${answerOperationId}:continue` }
  }
  const evidence = async (name: string, records: unknown) => writeFile(path.join(directory, `${name}.json`), JSON.stringify({ status: 'Passed', boundary: 'Production Main/Harness/goal contract and production goal reader/native Canvas/SQLite/scheduler + embedded agent; actual human-control Main requests; deterministic local model protocol choices only. Production default 65536 context/1024 reserve/16384 output budget is active for every admitted request. No seeded confirmed goals or native business outputs.', modelBinding: binding, realModelAutonomousPlanning: 'Unrun', realMediaSupplier: 'Unrun', packagedUi: 'Unrun', contractVersion: NATIVE_TOOL_CONTRACT_VERSION, database: f.databasePath, records, linked, requests, contexts: [...contexts.values()], observedReceipts: [...observedReceipts.values()], compactions, fixtureEvidence: model.evidence, fixtureDiagnostics: model.diagnostics }, null, 2))
  return { f, projects, chatText, service, model, linked, requests, contexts, project, finished, saved, confirm, evidence, directory }
}

describe('complete goal chain through real Main/native services and embedded agent', () => {
  it('confirms the original goal through human controls, creates and binds native Canvas, then evaluates the worker and its persistent continuation against the same root', async () => {
    const rootTurnId = 'full-chain-original-root', finalText = '本地正式终稿：保留原始目标，由受限子任务在同一个可编辑画板提示词节点上完成续改。'
    const initialText = '真实原生初稿：已经保存，但还没有达到完整终稿。'
    const rootText = `请在一个新建的原生画板的唯一提示词节点中保存可人工继续编辑的完整终稿，正文必须逐字等于：${finalText}`
    const continuationObjective = `Read the saved original draft and refine that SAME prompt node to the exact final body: ${finalText}`
    const proposal: GoalProposal = { purpose: 'goal_proposal', intent: 'native', slots: [{ id: 'formal-text', kind: 'workflow', source: 'created' }], requirements: [{ id: 'exact-formal-body', kind: 'canvas_graph', targetSlot: 'formal-text', exact: true, nodes: [{ key: 'draft', type: 'prompt', data: { text: finalText } }], edges: [] }] }
    let graph: WorkflowDocument, draft: WorkflowDocument
    let workspaceItemId = '', workflowId = '', taskOperationId = '', draftOperationId = '', continuationId = '', workId = ''
    let initialAssessment: GoalEvaluation | undefined
    let a!: Awaited<ReturnType<typeof setup>>
    a = await setup(context => {
      const source = context.admission.source
      if (context.identity.turnId === rootTurnId) return [{ tool: 'native_goal_propose', args: { ...clone(proposal) }, inspect: receipt => { expect(receipt.state).toBe('waiting_user'); expect(object(receipt.result).question).toContain(rootText) } }]
      if (source.kind === 'goal_followup') return [
        { tool: 'native_load_modules', args: { modules: [], toolNames: ['native_goal_read', 'project_create_task', 'harness_delegate'] }, inspect: readReceipt },
        { tool: 'native_goal_read', args: {}, inspect: receipt => { readReceipt(receipt); expect(receipt.result).toMatchObject({ rootTurnId, goal: { proposal, hash: expect.any(String) } }) } },
        { tool: 'project_create_task', args: { kind: 'canvas', title: 'Goal-bound editable Canvas' }, inspect: receipt => {
          completedReceipt(receipt)
          const result = object(receipt.result)
          expect(result).toMatchObject({ workspaceItemId: expect.any(String), workflowId: expect.any(String) })
          workspaceItemId = String(result.workspaceItemId)
          workflowId = String(result.workflowId)
          taskOperationId = String(receipt.operationId)
        } },
        { tool: 'harness_delegate', args: () => ({ objective: 'Create one editable prompt node in the granted Canvas, persist a continuation, then refine that exact node to the original complete goal. Never create a second Canvas or claim a draft satisfies the final target.', role: 'native-text-editor', targetRefs: [workspaceItemId], requirementIds: ['exact-formal-body'] }), inspect: receipt => { expect(receipt.code).toBeUndefined(); workId = String(receipt.workItemId); expect(workId).toBeTruthy() } },
      ]
      if (source.kind === 'worker') return [
        { tool: 'native_load_modules', args: { modules: ['canvas'], toolNames: ['canvas_read', 'canvas_apply'] }, inspect: readReceipt },
        { tool: 'canvas_read', args: () => ({ workflowId }), inspect: receipt => {
          completedReceipt(receipt)
          graph = receipt.result as WorkflowDocument
          expect(graph).toMatchObject({ id: workflowId, nodes: [], edges: [] })
        } },
        { tool: 'canvas_apply', args: () => ({ workflowId, expectedGraphRevision: graph.revision, operations: [{ type: 'add_nodes', nodes: [
          { id: 'draft', type: 'prompt', position: { x: 40, y: 80 }, data: { label: 'Editable', text: initialText } },
        ] }] }), inspect: async receipt => {
          completedReceipt(receipt)
          draft = (receipt.result as CanvasCommandResult).workflow
          expect(draft).toMatchObject({ id: workflowId, nodes: [{ id: expect.any(String), type: 'prompt', data: { text: initialText } }], edges: [] })
          draftOperationId = String(receipt.operationId)
          const goal = await a.service.goals.read(String(context.identity.projectId), rootTurnId)
          expect(goal?.bindings['formal-text']).toMatchObject({ ref: { kind: 'workflow', id: workflowId }, sourceOperationId: taskOperationId, creationOrdinal: 1 })
          initialAssessment = await a.service.goals.evaluateRoot(context.identity.projectId, rootTurnId, true)
          expect(initialAssessment).toMatchObject({ goal: 'native', complete: false, status: 'Failed' })
        } },
        { tool: 'native_load_modules', args: { modules: [], toolNames: ['native_continue_after'] }, inspect: readReceipt },
        { tool: 'native_continue_after', args: () => ({ sourceOperationId: draftOperationId, stepId: 'refine-same-native-node', objective: continuationObjective }), inspect: receipt => { expect(receipt.state).toBe('accepted'); continuationId = String(object(receipt.result).id); expect(continuationId).toBeTruthy() } },
      ]
      if (source.kind === 'continuation') return [
        // Discover each capability on demand so the continuation can compact between tool selections.
        { tool: 'native_goal_read', args: {}, inspect: receipt => { readReceipt(receipt); expect(receipt.result).toMatchObject({ rootTurnId }) } },
        { tool: 'canvas_read', args: () => ({ workflowId }), inspect: receipt => {
          completedReceipt(receipt)
          graph = receipt.result as WorkflowDocument
          expect(graph).toMatchObject({ id: workflowId, revision: draft.revision, nodes: draft.nodes })
        } },
        { tool: 'canvas_apply', args: () => ({ workflowId, expectedGraphRevision: graph.revision, operations: [{ type: 'replace_nodes', nodes: [
          { ...graph.nodes[0]!, data: { ...graph.nodes[0]!.data, text: finalText } },
        ] }] }), inspect: receipt => {
          completedReceipt(receipt)
          expect(receipt.result).toMatchObject({ graphRevision: draft.revision + 1, workflow: { nodes: [{ id: draft.nodes[0]!.id, data: { text: finalText } }] } })
        } },
      ]
      return []
    })
    const created = await a.project('full-chain-native')
    await a.service.request({ type: 'send', operationId: rootTurnId, sessionId: created.sessionId, text: rootText })
    await a.finished(rootTurnId)
    expect(await a.projects.list('task', created.projectId)).toHaveLength(0)
    expect(await a.projects.list('work', created.projectId)).toHaveLength(0)
    expect((await a.service.goals.read(created.projectId, rootTurnId))?.status).toBe('pending_confirmation')
    const human = await a.confirm(created.projectId, rootTurnId, 'human-confirms-full-native-goal')
    expect(human.goal).toMatchObject({ rootTurnId, status: 'confirmed', userTextHash: sha(rootText), confirmation: { humanOperationId: 'human-confirms-full-native-goal' } })
    expect((await a.projects.get('document', human.decision.id))?.value).toMatchObject({ answeredBy: 'human', answer: 'confirm_complete_checklist' })
    await a.finished(human.followupTurnId)
    await poll(async () => {
      const work = workId ? await a.projects.get('work', workId) : undefined
      if (['failed', 'reconciliation_required', 'cancelled'].includes(String(work?.value.state))) throw new Error(`full_chain_worker_terminal:${JSON.stringify(work?.value)}`)
      return !!continuationId && work?.value.state === 'waiting_generation'
    }, 'actual worker saved draft and waits on durable continuation')
    const boundGoal = await a.service.goals.read(created.projectId, rootTurnId), sourceBefore = await a.projects.get('operation', draftOperationId)
    expect(initialAssessment?.complete).toBe(false)
    expect(boundGoal?.bindings['formal-text']).toMatchObject({ sourceOperationId: taskOperationId, ref: { kind: 'workflow', id: workflowId } })
    const continuationBefore = await a.projects.get('continuation', continuationId)
    expect(continuationBefore?.value).toMatchObject({ sourceOperationId: draftOperationId, objective: continuationObjective, workItemId: workId, goalScope: { rootTurnId, hash: human.goal!.hash, requirementIds: ['exact-formal-body'] } })
    await poll(async () => {
      await a.service.tickContinuations()
      const continuation = await a.projects.get('continuation', continuationId), work = await a.projects.get('work', workId)
      if (['waiting_user', 'reconciliation_required', 'paused', 'cancelled'].includes(String(continuation?.value.state))) throw new Error(`actual_continuation_blocked:${JSON.stringify(continuation?.value)}`)
      if (['failed', 'reconciliation_required', 'cancelled'].includes(String(work?.value.state))) throw new Error(`actual_worker_failed:${JSON.stringify(work?.value)}`)
      return continuation?.value.state === 'completed' && work?.value.state === 'succeeded'
    }, 'actual worker continuation completes current exact structure', 150000)
    const continuation = (await a.projects.get('continuation', continuationId))!, work = (await a.projects.get('work', workId))!
    const original = await a.saved(rootTurnId), followup = await a.saved(human.followupTurnId), worker = await a.saved(`delegate-turn:${workId}`), continued = await a.saved(String(continuation.value.runtimeInputOperationId))
    expect(followup.context.admission.source).toMatchObject({ kind: 'goal_followup', sourceTurnId: rootTurnId, inputOperationId: followup.row.id, sourceDecisionId: human.decision.id })
    expect(followup.context.admission.executionObjective.text).not.toBe(rootText)
    for (const input of [followup, worker, continued]) {
      expect(input.context.admission.goal.text).toBe(rootText)
      expect(input.context.admission.goal.hash).toBe(sha(rootText))
      expect(input.context.admission.source.sourceTurnId).toBe(rootTurnId)
      expect(input.row.value.goalScope).toMatchObject({ rootTurnId, hash: human.goal!.hash, generation: human.goal!.generation, requirementIds: ['exact-formal-body'] } satisfies GoalScope)
    }
    expect(continued.context.admission.source).toMatchObject({ kind: 'continuation', sourceOperationId: draftOperationId, continuationId })
    expect(continued.context.admission.executionObjective).toMatchObject({ text: continuationObjective, source: { kind: 'continuation', id: continuationId, field: 'objective' } })
    expect(work.value.goalAssessment).toMatchObject({ status: 'Passed', complete: true })
    expect(await a.projects.get('operation', draftOperationId)).toEqual(sourceBefore)
    const current = await a.f.repository.getWorkflow(workflowId)
    expect(sourceBefore?.value.receipt).toMatchObject({ result: { workflow: draft! } })
    expect(current).toMatchObject({ id: workflowId, revision: draft!.revision + 1, nodes: [{ id: draft!.nodes[0]!.id, type: 'prompt', data: { text: finalText } }], edges: [] })
    expect(await a.projects.list('task', created.projectId)).toHaveLength(1)
    const finalGoal = await a.service.goals.read(created.projectId, rootTurnId), assessment = await a.service.goals.evaluateRoot(created.projectId, rootTurnId, true)
    expect(finalGoal?.bindings).toEqual(boundGoal?.bindings)
    expect(assessment).toMatchObject({ goal: 'native', status: 'Passed', complete: true, conditions: [{ id: 'exact-formal-body', status: 'Passed' }] })
    expect(a.f.notCalled).not.toHaveBeenCalled()
    await a.evidence('human-worker-continuation-native-canvas', { created, human, original, followup, worker, continued, sourceBefore, continuationBefore, continuation, work, initialAssessment, finalGoal, assessment, current, draft: draft! })
  }, 300000)

  it('keeps explicit discussion free of native objects and a finished reply without a complete goal Blocked', async () => {
    const discussionRoot = 'full-chain-discussion-root', missingRoot = 'full-chain-no-complete-goal'
    const discussion: GoalProposal = { purpose: 'goal_proposal', intent: 'discussion', slots: [], requirements: [] }
    const a = await setup(context => context.identity.turnId === discussionRoot ? [{ tool: 'native_goal_propose', args: { ...clone(discussion) }, inspect: receipt => { expect(receipt.state).toBe('waiting_user') } }] : context.admission.source.kind === 'goal_followup' ? [{ tool: 'native_goal_read', args: {}, inspect: readReceipt }] : [])
    const chat = await a.project('full-chain-discussion'), missing = await a.project('full-chain-missing-goal')
    await a.service.request({ type: 'send', operationId: discussionRoot, sessionId: chat.sessionId, text: '只讨论创作思路，保留为会话内容，无需创建或修改任何原生作品。' })
    await a.finished(discussionRoot)
    const human = await a.confirm(chat.projectId, discussionRoot, 'human-confirms-discussion-only')
    await a.finished(human.followupTurnId)
    const discussionAssessment = await a.service.goals.evaluateRoot(chat.projectId, discussionRoot, true)
    expect(discussionAssessment).toMatchObject({ goal: 'discussion', status: 'Passed', complete: true })
    await a.service.request({ type: 'send', operationId: missingRoot, sessionId: missing.sessionId, text: '制作完整原生作品，但这次模型没有提出完整验收目标，不能把回复结束当作完成。' })
    await a.finished(missingRoot)
    const unconfirmed = await a.saved(missingRoot), missingAssessment = await a.service.goals.evaluateRoot(missing.projectId, missingRoot, true)
    expect(unconfirmed.row.value.nativeGoal).toBeUndefined()
    expect(unconfirmed.row.value.goalAssessment).toMatchObject({ goal: 'unresolved', status: 'Blocked', complete: false, code: 'goal_confirmation_required' })
    expect(missingAssessment).toMatchObject({ goal: 'unresolved', status: 'Blocked', complete: false })
    for (const created of [chat, missing]) {
      expect(await a.projects.list('task', created.projectId)).toHaveLength(0)
      expect(await a.projects.list('work', created.projectId)).toHaveLength(0)
      expect(await a.projects.list('link', created.projectId)).toHaveLength(0)
      expect((await a.projects.list('operation', created.projectId)).filter(row => row.value.tool && !String(row.value.tool).startsWith('native_goal_'))).toHaveLength(0)
    }
    expect(a.f.notCalled).not.toHaveBeenCalled()
    await a.evidence('discussion-zero-native-and-unresolved-blocked', { chat, missing, human, discussionAssessment, unconfirmed, missingAssessment })
  }, 240000)
})
