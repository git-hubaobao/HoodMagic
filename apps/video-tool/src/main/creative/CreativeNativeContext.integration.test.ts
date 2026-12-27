/**
 * Exercises the production Harness, context builder and SQLite reader. Only
 * model transport and explicitly
 * named local fault boundaries are controlled; business state stays in SQLite.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import sharp from 'sharp'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { CreativeCommit, CreativeInputReference } from '../../shared/creative/contracts'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../shared/nativeTools/contracts'
import type { NativeContextEnvelopeV2, NativeContextReader } from '../../shared/nativeTools/context'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import type { WorkbenchStorePort, WorkbenchStoreMethod, WorkbenchStoreRequest, WorkbenchStoreResult } from '../workbench/WorkbenchStoreContracts'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeDirectoryGrants } from './CreativeDirectoryGrants'
import { createCreativeInputContext } from './CreativeInputContext'
import { creativeFingerprint } from './CreativeStore'
import { creativeMediaWire } from './CreativeMediaWire'
import { createProductionBusinessPorts } from './tools/createProductionBusinessPorts'
import { createProductionCreativeDeliveryVerifier } from './tools/createProductionCreativeDeliveryVerifier'
import { validateNativeHostToolInput } from './tools/NativeHostToolContract'
import type { AgentModelBinding, AgentModelTransport } from './runtime/contracts'
// @ts-expect-error The reusable local protocol fixture is outside the application TS project.
import { startCreativeHarnessFixture } from '../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error This parser reads actual official-runtime linked tool outputs.
import { creativeScenarioReplies } from '../../../../../scripts/creative-harness-e2e-scenario.mjs'
// @ts-expect-error Test-only model discovery choices follow actual Main receipts.
import { createRuntimeDiscoveryFixture } from '../../../../../scripts/creative-runtime-discovery-fixture.mjs'

type Json = Record<string, unknown>
type ModelCall = { id: string; function: { name: string; arguments: string } }
type PromptEnvelope = { fullManifest: { totalChars: number; hash: string; reader?: NativeContextReader; promptAbbreviated: boolean }; context: NativeContextEnvelopeV2 }
type ModelRequest = { body: Json; runtimeInput?: { sessionId: string; inputId: string }; binding: AgentModelBinding; observations: readonly unknown[] }
type FixtureInput = { body: Json; requestIndex: number; userText: string; call(name: string, args: Json): ModelCall }
type LocalScenario = { steps: unknown[]; selectCalls(input: FixtureInput): ModelCall[] | Promise<ModelCall[]>; finalText?: (input: { body: Json }) => string }
type Fixture = { origin: string; evidence: unknown[]; diagnostics: unknown; close(): Promise<void> }
type RuntimeStep = { tool: string; args: Json | (() => Json); inspect?(receipt: Json): void | Promise<void> }
type CanvasTarget = { workspaceItemId: string; workflowId: string; workflowRevision: number }
type LinkedReceipt = { inputId: string; callId: string; tool: string; args: Json; receipt: Json }
type RuntimeProgram = { steps: RuntimeStep[]; next: number; pending?: { step: RuntimeStep; call: ModelCall; args: Json } }
const dispose: (() => void | Promise<unknown>)[] = []
const repoRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const evidenceRoot = process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT ? path.resolve(process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT, 'context-envelope') : path.join(repoRoot, 'output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/context-envelope')
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const clone = <T>(value: T): T => structuredClone(value)
const asObject = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {}
afterEach(async () => { for (const close of dispose.splice(0).reverse()) await close() })

async function poll(read: () => Promise<boolean>, label: string, timeout = 90000) {
  const began = Date.now()
  while (!await read()) {
    if (Date.now() - began > timeout) throw new Error(`native_context_integration_timeout:${label}`)
    await new Promise(resolve => setTimeout(resolve, 30))
  }
}
function deferred() {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}
function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  return Array.isArray(content) ? content.map(part => typeof part === 'string' ? part : String(asObject(part).text ?? '')).join('\n') : ''
}
function promptEnvelope(body: Json): PromptEnvelope {
  const messages = (Array.isArray(body.messages) ? body.messages : Array.isArray(body.input) ? body.input : []) as Json[]
  for (const message of [...messages].reverse()) {
    if (message.role !== 'user') continue
    const line = contentText(message.content).split('\n').find(value => value.startsWith('{"fullManifest":'))
    if (line) return JSON.parse(line) as PromptEnvelope
  }
  throw new Error('native_context_prompt_envelope_missing')
}
function modelText(body: Json): string {
  return JSON.stringify(body.messages ?? body.input ?? [])
}
function requireRead(receipt: Json) { expect(receipt.state).toBe('read'); expect(receipt.code).toBeUndefined() }
function requireCompleted(receipt: Json) { expect(receipt.state ?? receipt.phase, JSON.stringify(receipt)).toBe('completed'); expect(receipt.code).toBeUndefined() }

function addPrompt(workflowId: string, expectedGraphRevision: number, id: string, text: string, x = 100) {
  return { workflowId, expectedGraphRevision, operations: [
    { type: 'add_nodes', nodes: [{ id, type: 'prompt', position: { x, y: 100 }, data: { label: id, text } }] },
  ] }
}

/** Control flow follows actual call IDs and actual linked tool receipts. This
 * script supplies deterministic model choices, never a replacement Agent loop. */
function scripted(create: (envelope: NativeContextEnvelopeV2, program: RuntimeProgram) => RuntimeStep[]) {
  const programs = new Map<string, RuntimeProgram>(), receipts: LinkedReceipt[] = []
  const discover = createRuntimeDiscoveryFixture()
  const scenario: LocalScenario = {
    steps: [],
    finalText: ({ body }) => `NATIVE_CONTEXT_LOCAL_REPLY:${promptEnvelope(body).context.identity.turnId}`,
    selectCalls: async ({ body, call }) => {
      const envelope = promptEnvelope(body).context, inputId = envelope.identity.inputId
      let program = programs.get(inputId)
      if (!program) { program = { steps: [], next: 0 }; programs.set(inputId, program); program.steps = create(envelope, program) }
      if (program.pending) {
        const { step, call: previous, args } = program.pending
        const receipt = (creativeScenarioReplies(body) as Map<string, Json>).get(previous.id)
        if (!receipt) throw new Error(`native_context_linked_receipt_missing:${step.tool}:${previous.id}`)
        receipts.push({ inputId, callId: previous.id, tool: step.tool, args, receipt: clone(receipt) })
        await step.inspect?.(receipt)
        delete program.pending
      }
      const step = program.steps[program.next]
      if (!step) return []
      const discovery = discover(body, call, step.tool)
      if (discovery) return [discovery]
      const args = typeof step.args === 'function' ? step.args() : step.args
      const selected = call(step.tool, args)
      program.next++
      program.pending = { step, call: selected, args: clone(args) }
      return [selected]
    },
  }
  return { scenario, programs, receipts }
}

async function setup(scenario: LocalScenario, options: {
  afterCommit?(commit: CreativeCommit): Promise<void> | void
  transport?(request: ModelRequest): Promise<void> | void
} = {}) {
  // The reusable fixture derives tmp/ from the app package's working directory.
  // Refuse a mistaken invocation before it can write outside this repository.
  if (path.resolve(process.cwd(), '../..').toLowerCase() !== path.resolve(repoRoot).toLowerCase()) throw new Error('Run this integration draft from apps/video-tool; see vitest.integration.config.ts and README.md.')
  // Existing fixture creates a real SqliteGenerationRepository, VideoToolDataStore,
  // WorkflowRepository, managed Library, and fail-if-called remote transports.
  const f = await templateServiceTestFixture()
  dispose.push(() => f.close({ preserveFiles: true }))
  const commits: CreativeCommit[] = []
  const store: WorkbenchStorePort = {
    async workbench<K extends WorkbenchStoreMethod>(request: WorkbenchStoreRequest<K>): Promise<WorkbenchStoreResult<K>> {
      const result = await f.store.workbench(request)
      if (request.type === 'creativeCommit') {
        const commit = clone(request.input as CreativeCommit)
        commits.push(commit)
        await options.afterCommit?.(commit)
      }
      return result
    },
  }
  const projects = new CreativeProjectService(store, f.data)
  const chatText = new ChatTextService({ store, chatExists: async id => (await f.data.read()).workspaceItems.some(item => item.id === id && item.kind === 'chat') })
  // Only lazy accessors used by historical Chat inputs and local Canvas edits are bound.
  // Other domains/providers are not exercised or claimed by this suite.
  const core = {
    readVideoToolData: () => f.data.readStrict(), getVideoToolDataStore: () => f.data,
    getVideoToolDataDir: () => f.dataDirectory, getWorkbenchLibrary: () => f.library,
  } as unknown as MainCoreRuntime
  const workflows = { getWorkflowRepository: () => f.repository } as unknown as MainWorkflowRuntime
  const animation = {} as AnimationApi
  const verifier = createProductionCreativeDeliveryVerifier({ core, workflows, projects, chatText, animation })
  const inputs = createCreativeInputContext({ projects, library: f.library, workflows: f.repository, chatText, animation,
    storyboard: async () => { throw new Error('unused_storyboard_fixture_path') }, director: async () => { throw new Error('unused_director_fixture_path') },
  })
  const credentials = new Map<string, string>()
  const extensions = new CreativeExtensions({ projects, root: path.join(f.root, 'extensions'), credentials: {
    get: async id => credentials.get(id), set: async (id, value) => { credentials.set(id, value) }, delete: async id => { credentials.delete(id) },
  } })
  const directory = path.join(evidenceRoot, path.basename(f.root))
  await mkdir(directory, { recursive: true })
  const fixture = await startCreativeHarnessFixture({ scenario, delayMs: 15, outputDirectory: path.join(directory, 'model-protocol-fixture') }) as Fixture
  dispose.push(() => fixture.close())
  const requests: ModelRequest[] = []
  const transport: AgentModelTransport = async request => {
    // runtimeInput is private gateway provenance, not body-supplied authority.
    const runtimeInput = (request as typeof request & { runtimeInput?: { sessionId: string; inputId: string } }).runtimeInput
    const captured: ModelRequest = { body: clone(request.body), binding: clone(request.binding), ...(runtimeInput ? { runtimeInput: clone(runtimeInput) } : {}), observations: clone(await projects.list('observation')) }
    requests.push(captured)
    await options.transport?.(captured)
    return fetch(`${fixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request.body), signal: request.signal })
  }
  const ports = createProductionBusinessPorts({ core, workflows, projects, chatText, deliveryVerifier: verifier })
  const service = new CreativeHarnessService({ projects, directory: path.join(f.root, 'creative'), extensions,
    grants: new CreativeDirectoryGrants(projects), animation, deliveryVerifier: verifier,
    ports,
    inputReferences: inputs.list, prepareInputContext: inputs.prepare, prepareInputMedia: inputs.media,
    listModels: async () => ['fixture-model-a', 'fixture-model-b'].map(modelConfigId => ({ modelConfigId, label: modelConfigId, providerLabel: 'Local deterministic protocol fixture', state: 'ready' as const })),
    resolveModel: async settings => {
      const binding: AgentModelBinding = { providerId: 'local-protocol-fixture', modelId: settings.modelId || 'fixture-model-a', protocol: 'chat_completions', toolCallingVerified: true, supportsImages: true, maxOutputTokens: 4096, contextTokens: 64000 }
      return { binding, configurationFingerprint: creativeFingerprint(binding), transport }
    },
    runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }),
  })
  dispose.push(() => service.close())
  await service.initialize()
  // Preserve actual gateway bodies and fixture failures even when a selector
  // assertion aborts the deterministic model before the final evidence call.
  // These are raw observations; only Vitest/final assertions assign a status.
  dispose.push(() => writeFile(path.join(directory, 'actual-runtime-diagnostics.json'), JSON.stringify({ modelRequests: requests, fixtureRequests: fixture.evidence, fixtureDiagnostics: fixture.diagnostics }, null, 2)))
  const initial = await service.settings()
  await service.request({ type: 'saveSettings', operationId: 'fixture-context-settings', expectedRevision: initial.revision, settings: { ...initial.settings, modelId: 'fixture-model-a', reviewPolicy: 'automatic' } })
  const created = await projects.createProject({ operationId: 'fixture-context-project', title: 'Native context integration', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  async function saved(turnId: string): Promise<NativeContextEnvelopeV2> {
    const op = await projects.get('operation', turnId)
    expect(op?.value.contextEnvelope).toBeDefined()
    return op!.value.contextEnvelope as NativeContextEnvelopeV2
  }
  async function completed(turnId: string) {
    await poll(async () => {
      const op = await projects.get('operation', turnId), phase = String(op?.value.phase)
      if (['failed_before_submit', 'reconciliation_required', 'cancelled'].includes(phase)) throw new Error(`native_context_input_terminal:${turnId}:${phase}:${JSON.stringify(op?.value.error ?? op?.value.errorDetail)}`)
      return phase === 'completed'
    }, turnId)
  }
  async function evidence(name: string, records: unknown) {
    await writeFile(path.join(directory, `${name}.json`), JSON.stringify({ status: 'Passed', evidenceBoundary: 'Actual production Main Harness/SQLite/historical Chat inputs/Canvas edits/input media preparation + embedded agent runtime; local deterministic MODEL protocol only. No real model autonomy, paid provider, OAuth, upload, Electron or packaged UI.', profileDirectory: f.dataDirectory, databasePath: f.databasePath, contractVersion: NATIVE_TOOL_CONTRACT_VERSION, records, modelRequests: requests, fixtureRequests: fixture.evidence, fixtureDiagnostics: fixture.diagnostics }, null, 2))
  }
  async function createCanvas(operationId: string) {
    return await ports.createTask!({ operationId, kind: 'canvas', title: operationId, scope: { ...created, operationId } }) as CanvasTarget
  }
  return { f, projects, chatText, extensions, service, inputs, fixture, commits, requests, created, saved, completed, evidence, createCanvas }
}

describe('native v2 context through production Main/SQLite and embedded agent (local deterministic model)', () => {
  it('persists v2 before dispatch and atomically edits a queued goal, formal message and envelope under the original input identity', async () => {
    const firstTurn = 'context-primary-held', queuedTurn = 'context-primary-queued', hold = deferred()
    const program = scripted(() => [])
    const a = await setup(program.scenario, { transport: async request => { if (promptEnvelope(request.body).context.identity.turnId === firstTurn) await hold.promise } })
    // Cleanup releases only this test-owned transport, never a user process.
    dispose.push(hold.release)
    await a.service.request({ type: 'send', operationId: firstTurn, sessionId: a.created.sessionId, text: '第一轮原始用户目标。' })
    await poll(async () => a.requests.some(request => promptEnvelope(request.body).context.identity.turnId === firstTurn), 'first real gateway admission')
    const running = await a.saved(firstTurn), runningRecord = await a.projects.get('operation', firstTurn)
    expect(running).toMatchObject({ version: 2, phase: 'dispatch', authority: 'Main', contractVersion: NATIVE_TOOL_CONTRACT_VERSION, identity: { projectId: a.created.projectId, sessionId: a.created.sessionId, turnId: firstTurn, inputId: runningRecord!.value.inputId }, admission: { source: { kind: 'primary', inputOperationId: firstTurn, sourceTurnId: firstTurn }, goal: { operationId: firstTurn, messageId: `user-${firstTurn}`, text: '第一轮原始用户目标。' }, model: { modelConfigId: 'fixture-model-a', modelId: 'fixture-model-a' } } })
    expect(running.admission.executionObjective).toMatchObject({ text: '第一轮原始用户目标。', source: { kind: 'input', id: firstTurn, revision: 1, field: 'text' }, authority: 'task_data_only' })
    expect(JSON.stringify(running)).not.toMatch(/fixture-only-secret|credentialId|runtimeExecutable|Authorization|transportUrl/)
    await a.service.request({ type: 'send', operationId: queuedTurn, sessionId: a.created.sessionId, text: '排队旧目标。' })
    const queued = await a.projects.get('operation', queuedTurn), admitted = await a.saved(queuedTurn)
    expect(queued!.value.phase).toBe('queued'); expect(admitted.phase).toBe('admitted'); expect(admitted.dispatch).toBeUndefined()
    const originalInputId = queued!.value.inputId, editedText = '人工改文后的完整目标；保留原输入 ID。'
    await a.service.request({ type: 'updateQueuedInput', operationId: 'context-queued-human-edit', sessionId: a.created.sessionId, inputOperationId: queuedTurn, expectedRevision: queued!.revision, text: editedText })
    const editCommit = a.commits.find(commit => commit.operationId === 'context-queued-human-edit')!
    expect(editCommit).toBeDefined()
    const operationMutation = editCommit.mutations.find(mutation => mutation.kind === 'operation' && mutation.id === queuedTurn)!, sessionMutation = editCommit.mutations.find(mutation => mutation.kind === 'session' && mutation.id === a.created.sessionId)!
    expect(operationMutation.expectedRevision).toBe(queued!.revision)
    expect(operationMutation.value).toMatchObject({ inputId: originalInputId, text: editedText, frozenInput: { nativeGoalText: editedText, nativeGoalTurnId: queuedTurn } })
    const editedEnvelope = (operationMutation.value as Json).contextEnvelope as NativeContextEnvelopeV2
    expect(editedEnvelope.admission.goal.text).toBe(editedText)
    expect(editedEnvelope.admission.executionObjective).toMatchObject({ text: editedText, source: { kind: 'input', id: queuedTurn, revision: queued!.revision + 1, field: 'text' } })
    expect((sessionMutation.value as { messages: Json[] }).messages.find(message => message.id === `user-${queuedTurn}`)).toMatchObject({ text: editedText, parts: [{ type: 'text', text: editedText }] })
    expect(await a.saved(queuedTurn)).toEqual(editedEnvelope)
    const before = await a.projects.get('operation', queuedTurn)
    await expect(a.service.request({ type: 'updateQueuedInput', operationId: 'context-stale-human-edit', sessionId: a.created.sessionId, inputOperationId: queuedTurn, expectedRevision: queued!.revision, text: 'STALE_REPLACEMENT' })).rejects.toThrow(/changed|started/)
    expect(await a.projects.get('operation', queuedTurn)).toEqual(before)
    hold.release(); await a.completed(firstTurn); await a.completed(queuedTurn)
    const dispatched = await a.saved(queuedTurn), wire = a.requests.find(request => promptEnvelope(request.body).context.identity.turnId === queuedTurn)!
    expect(dispatched.identity.inputId).toBe(originalInputId)
    expect(dispatched.admission.goal.text).toBe(editedText)
    expect(dispatched.admission.executionObjective.text).toBe(editedText)
    expect(promptEnvelope(wire.body).context.admission.goal.text).toBe(editedText)
    expect(wire.runtimeInput).toEqual({ sessionId: dispatched.dispatch!.runtimeSessionId, inputId: originalInputId })
    await a.evidence('primary-queued-atomic', { admitted, running, editCommit, dispatched, linkedReceipts: program.receipts })
  }, 180000)

  it('seeds public history after model/extension binding changes and distinguishes selected long Skill text from a real scoped Skill-read receipt', async () => {
    let skillName = ''
    const program = scripted(envelope => envelope.identity.turnId === 'context-skill-read' ? [{ tool: skillName, args: {}, inspect: receipt => { requireRead(receipt); expect(asObject(receipt.result).instructions).toContain('MANAGED_LONG_SKILL_TAIL') } }] : [])
    const a = await setup(program.scenario)
    const send = async (operationId: string, text: string, context?: readonly CreativeInputReference[]) => { await a.service.request({ type: 'send', operationId, sessionId: a.created.sessionId, text, ...(context ? { context } : {}) }); await a.completed(operationId); return a.saved(operationId) }
    const first = await send('context-model-a', 'ORIGINAL_PUBLIC_GOAL: 先讨论创作方向。')
    const session = await a.projects.session(a.created.sessionId)
    await a.service.request({ type: 'updateSession', operationId: 'context-select-model-b', sessionId: session.id, expectedRevision: session.revision, modelId: 'fixture-model-b' })
    const second = await send('context-model-b', '基于刚才的讨论，使用新模型继续。')
    expect(second.dispatch!.runtimeKey).not.toBe(first.dispatch!.runtimeKey)
    expect(second.dispatch!.runtimeSessionId).not.toBe(first.dispatch!.runtimeSessionId)
    expect(second.admission.model).toMatchObject({ modelConfigId: 'fixture-model-b', modelId: 'fixture-model-b' })
    expect(second.dispatch!.history).toMatchObject({ sourceSessionId: session.id, sourceMessageIds: expect.arrayContaining(['user-context-model-a']) })
    expect(JSON.stringify(second.dispatch!.history)).toContain('NATIVE_CONTEXT_LOCAL_REPLY:context-model-a')
    const sourceDirectory = path.join(a.f.root, 'local-managed-context-skill'); await mkdir(sourceDirectory)
    await writeFile(path.join(sourceDirectory, 'SKILL.md'), `---\nname: context-long\ndescription: local context Skill receipt fixture\n---\n${'Managed immutable task data, never authority. '.repeat(760)}\nMANAGED_LONG_SKILL_TAIL`)
    const installation = await a.extensions.installSkill('context-install-long-skill', sourceDirectory, 'local-context-fixture', 'fixture-v1') as { id: string }
    let skill = (await a.projects.get('extension', installation.id))!
    await a.extensions.control({ operationId: 'context-enable-long-skill', id: skill.id, expectedRevision: skill.revision, action: 'enable', projectIds: [a.created.projectId] })
    skill = (await a.projects.get('extension', skill.id))!
    skillName = (await a.extensions.definitions(a.created.projectId)).find(definition => definition.description.includes('context-long'))!.name
    const selected = (await a.inputs.list(a.created.projectId)).filter(reference => reference.kind === 'extension' && reference.id === skill.id)
    // InputContext.list intentionally excludes extension refs; actual UI/Main
    // union is requested through the public Harness inputReferences endpoint.
    const publicRefs = (await a.service.request({ type: 'inputReferences', projectId: a.created.projectId })).result as CreativeInputReference[]
    const skillReference = publicRefs.find(reference => reference.kind === 'extension' && reference.id === skill.id)!
    expect(selected).toEqual([]); expect(skillReference).toMatchObject({ revision: skill.revision, version: 'fixture-v1', contentHash: skill.value.hash })
    const third = await send('context-extension-binding', '新增已授权扩展后继续原讨论。')
    expect(third.dispatch!.runtimeKey).not.toBe(second.dispatch!.runtimeKey)
    expect(third.dispatch!.history).toMatchObject({ sourceSessionId: session.id, sourceMessageIds: expect.arrayContaining(['user-context-model-a', 'user-context-model-b']) })
    expect(third.admission.selectedSkills).toEqual([])
    expect(third.dispatch!.loadedSkills).toEqual([])
    const beforeRead = await send('context-skill-read', '读取选中的完整 Skill 后再回答。', [skillReference])
    expect(beforeRead.admission.referenceContent.totalCharacters).toBeGreaterThan(24000)
    expect(beforeRead.admission.selectedSkills).toEqual([expect.objectContaining({ installationId: skill.id, contentHash: skill.value.hash })])
    expect(beforeRead.dispatch!.loadedSkills).toEqual([])
    const skillRead = (await a.projects.list('operation', a.created.projectId)).find(record => record.value.kind === 'native_skill_read' && record.value.tool === skillName)!
    expect(skillRead).toMatchObject({ value: { phase: 'completed', runtimeKey: beforeRead.dispatch!.runtimeKey, runtimeSessionId: beforeRead.dispatch!.runtimeSessionId, scope: { sessionId: session.id } } })
    const afterRead = await send('context-skill-followup', '沿用已读的相同 Skill 版本。', [skillReference])
    expect(afterRead.dispatch!.loadedSkills).toEqual(expect.arrayContaining([expect.objectContaining({ installationId: skill.id, revision: skill.revision, version: 'fixture-v1', contentHash: skill.value.hash, source: { kind: 'tool_receipt', operationId: skillRead.id } })]))
    const afterWire = a.requests.find(request => promptEnvelope(request.body).context.identity.turnId === 'context-skill-followup')!
    expect(modelText(afterWire.body)).toContain(skillRead.id)
    expect(afterRead.admissionHash).not.toBe(beforeRead.admissionHash)
    const revision = await a.projects.session(session.id)
    await a.service.request({ type: 'updateSession', operationId: 'context-model-away-from-read', sessionId: session.id, expectedRevision: revision.revision, modelId: 'fixture-model-a' })
    const rebound = await send('context-skill-new-runtime', '新 runtime 需要重新读取被省略的 Skill 正文。', [skillReference])
    expect(rebound.dispatch!.runtimeKey).not.toBe(afterRead.dispatch!.runtimeKey)
    expect(rebound.dispatch!.loadedSkills).toEqual([])
    await a.evidence('binding-history-skill-provenance', { first, second, third, beforeRead, skillRead, afterRead, rebound, linkedReceipts: program.receipts })
  }, 240000)

  it('rebuilds the full worker envelope through real paged tool receipts, clips unrelated native text, and rejects other input/work/session carriers and writes', async () => {
    let chatA = '', chatB = '', otherSession = '', foreignTurn = '', olderParent = ''
    let canvasA: CanvasTarget, canvasB: CanvasTarget
    const delivery = 'ALLOWED_A_NATIVE_DELIVERY: 新文案进入获准画板。'
    const siblingCarriers = new Map<string, string>()
    const pages: { workerId: string; objectId: string; revision: number; offset: number; text: string; hasMore: boolean; nextOffset?: number }[] = []
    const scopesRejected: LinkedReceipt[] = []
    const program = scripted((envelope, runner) => {
      if (envelope.identity.turnId === 'context-scope-parent') return [
        { tool: 'harness_delegate', args: { role: 'copy', objective: 'FIXTURE_WORKER_COPY: 参考历史文本 A，仅修改画板 A。', dependsOn: [], targetRefs: [chatA, canvasA.workspaceItemId] }, inspect: receipt => { expect(receipt.workItemId).toEqual(expect.any(String)) } },
        { tool: 'harness_delegate', args: { role: 'assets', objective: 'FIXTURE_WORKER_ASSETS: 仅读取自身上下文，不触碰其他作品。', dependsOn: [], targetRefs: [chatB, canvasB.workspaceItemId] }, inspect: receipt => { expect(receipt.workItemId).toEqual(expect.any(String)) } },
      ]
      if (envelope.admission.source.kind !== 'worker') return []
      const workId = envelope.identity.workItemId!, ownCarrier = envelope.identity.turnId
      const deniedInputRead = (target: string | (() => string)): RuntimeStep => ({
        tool: 'project_context_read',
        args: () => {
          const args = { collection: 'inputs', objectId: typeof target === 'function' ? target() : target, field: 'contextEnvelope', limit: 1000 }
          // An authorization proof must reach the real reader with a valid
          // public schema; an invalid field cannot stand in for scope denial.
          validateNativeHostToolInput('project_context_read', args)
          return args
        },
        inspect: receipt => expect(receipt).toMatchObject({ code: 'context_scope_denied', effect: 'none', recovery: 'after_correction' }),
      })
      const pageStep = (offset: number, expectedRevision?: number): RuntimeStep => ({ tool: 'project_context_read', args: { collection: 'inputs', objectId: ownCarrier, field: 'contextEnvelope', offset, limit: 3000, ...(expectedRevision ? { expectedRevision } : {}) }, inspect: async receipt => {
        requireRead(receipt); const result = asObject(receipt.result)
        expect(result).toMatchObject({ collection: 'inputs', objectId: ownCarrier, field: 'contextEnvelope' })
        pages.push({ workerId: workId, objectId: ownCarrier, revision: Number(result.revision), offset, text: String(result.text), hasMore: result.hasMore === true, ...(typeof result.nextOffset === 'number' ? { nextOffset: result.nextOffset } : {}) })
        if (result.hasMore) runner.steps.splice(runner.next, 0, pageStep(Number(result.nextOffset), Number(result.revision)))
        else {
          await poll(async () => (await a.projects.list('work', a.created.projectId)).length === 2, 'real sibling work admitted')
          const sibling = (await a.projects.list('work', a.created.projectId)).find(work => work.id !== workId)!
          await poll(async () => !!(await a.projects.get('operation', `delegate-turn:${sibling.id}`))?.value.contextEnvelope, 'sibling carrier actually persisted')
          siblingCarriers.set(workId, `delegate-turn:${sibling.id}`)
        }
      } })
      const steps: RuntimeStep[] = [pageStep(0),
        deniedInputRead(foreignTurn),
        deniedInputRead(olderParent),
        deniedInputRead(() => siblingCarriers.get(workId)!),
        // Private frozen state has no public schema field. This separate
        // negative case checks field diagnostics, not authorization scope.
        { tool: 'project_context_read', args: { collection: 'inputs', objectId: ownCarrier, field: 'frozenInput', limit: 1000 }, inspect: receipt => expect(receipt).toMatchObject({ code: 'native_parameter_invalid', effect: 'none', recovery: 'after_correction', diagnostics: [expect.objectContaining({ code: 'native_parameter_invalid', category: 'parameter', path: '$.field', effect: 'none' })] }) },
        { tool: 'native_load_modules', args: { modules: ['canvas'], toolNames: ['canvas_apply'] }, inspect: requireRead },
      ]
      if (envelope.admission.executionObjective.text.includes('FIXTURE_WORKER_COPY')) {
        steps.push({ tool: 'canvas_apply', args: addPrompt(canvasB.workflowId, canvasB.workflowRevision, 'forbidden-b', 'FORBIDDEN_B_OVERWRITE'), inspect: receipt => expect(receipt, `Actual linked worker target rejection: ${JSON.stringify(receipt)}`).toMatchObject({ code: 'worker_target_not_granted', effect: 'none', recovery: 'after_correction' }) })
        steps.push({ tool: 'canvas_apply', args: addPrompt(canvasA.workflowId, canvasA.workflowRevision, 'allowed-a', delivery), inspect: requireCompleted })
      }
      return steps
    })
    const a = await setup(program.scenario)
    dispose.push(() => writeFile(path.join(evidenceRoot, path.basename(a.f.root), 'worker-attempt-records.json'), JSON.stringify({ linkedReceipts: program.receipts, pages, fixtureDiagnostics: a.fixture.diagnostics }, null, 2)))
    const taskA = await a.projects.createTask({ operationId: 'context-create-chat-a', projectId: a.created.projectId, kind: 'chat', title: 'Chat A' }) as { workspaceItemId: string }
    const taskB = await a.projects.createTask({ operationId: 'context-create-chat-b', projectId: a.created.projectId, kind: 'chat', title: 'Chat B' }) as { workspaceItemId: string }
    chatA = taskA.workspaceItemId; chatB = taskB.workspaceItemId
    // Historical Chat stays readable as input. Only current Canvas tools can edit the outputs.
    canvasA = await a.createCanvas('context-output-a')
    canvasB = await a.createCanvas('context-output-b')
    const untouchedB = await a.f.repository.getWorkflow(canvasB.workflowId)
    await a.chatText.write({ operationId: 'context-chat-a-user-text', workspaceItemId: chatA, expectedRevision: 0, role: 'user', text: 'A_SAVED_NATIVE_SOURCE_TEXT' })
    await a.chatText.write({ operationId: 'context-chat-b-user-text', workspaceItemId: chatB, expectedRevision: 0, role: 'user', text: 'B_UNRELATED_SAVED_SOURCE_TEXT' })
    const second = await a.projects.createSession({ operationId: 'context-other-session', projectId: a.created.projectId, title: 'Other scope' }) as { sessionId: string }; otherSession = second.sessionId
    foreignTurn = 'context-foreign-session-input'; olderParent = 'context-other-parent-input'
    await a.service.request({ type: 'send', operationId: foreignTurn, sessionId: otherSession, text: 'FOREIGN_SESSION_PRIVATE_GOAL' }); await a.completed(foreignTurn)
    await a.service.request({ type: 'send', operationId: olderParent, sessionId: a.created.sessionId, text: 'OTHER_PARENT_PRIVATE_CARRIER' }); await a.completed(olderParent)
    const references = await a.inputs.list(a.created.projectId)
    const refs = [chatA, chatB, canvasA.workspaceItemId, canvasB.workspaceItemId].map(id => references.find(reference => reference.kind === 'object' && reference.id === id)!)
    expect(refs.every(Boolean)).toBe(true)
    await a.service.request({ type: 'send', operationId: 'context-scope-parent', sessionId: a.created.sessionId, text: 'PARENT_ROOT_GOAL: 分工继续现有作品，各自只改获准对象。', context: refs })
    await a.completed('context-scope-parent')
    await poll(async () => {
      const works = await a.projects.list('work', a.created.projectId)
      return works.length === 2 && works.every(work => ['succeeded', 'waiting_user', 'failed'].includes(String(work.value.state)))
    }, 'scoped workers finished')
    const works = await a.projects.list('work', a.created.projectId), workerEnvelopes = await Promise.all(works.map(work => a.saved(`delegate-turn:${work.id}`)))
    for (const envelope of workerEnvelopes) {
      const work = works.find(record => record.id === envelope.identity.workItemId)!
      expect(envelope).toMatchObject({ version: 2, phase: 'dispatch', admission: { source: { kind: 'worker', inputOperationId: `delegate-turn:${work.id}`, sourceTurnId: 'context-scope-parent', sourceWorkItemId: work.id }, goal: { text: 'PARENT_ROOT_GOAL: 分工继续现有作品，各自只改获准对象。', operationId: 'context-scope-parent' }, executionObjective: { text: work.value.objective, source: { kind: 'work', id: work.id, field: 'objective' }, authority: 'task_data_only' }, permission: { accessPolicy: 'worker_explicit_targets', workItemId: work.id, writeTargetRefs: (work.value.targetRefs as string[]).map(id => ({ kind: 'task', id })) } } })
      expect(envelope.admission.references.map(reference => reference.id)).toEqual(work.value.targetRefs)
      const chosenA = (work.value.targetRefs as string[]).includes(chatA)
      expect(envelope.admission.referenceContent.text).toContain(chosenA ? 'A_SAVED_NATIVE_SOURCE_TEXT' : 'B_UNRELATED_SAVED_SOURCE_TEXT')
      expect(envelope.admission.referenceContent.text).not.toContain(chosenA ? 'B_UNRELATED_SAVED_SOURCE_TEXT' : 'A_SAVED_NATIVE_SOURCE_TEXT')
      const ownPages = pages.filter(page => page.workerId === work.id).sort((x, y) => x.offset - y.offset)
      expect(ownPages.length).toBeGreaterThan(1)
      expect(ownPages.at(-1)!.hasMore).toBe(false)
      expect(new Set(ownPages.map(page => page.revision)).size).toBe(1)
      const completeText = ownPages.map(page => page.text).join('')
      expect(JSON.parse(completeText)).toEqual(envelope)
      const wire = a.requests.find(request => promptEnvelope(request.body).context.identity.inputId === envelope.identity.inputId)!
      expect(promptEnvelope(wire.body).fullManifest).toMatchObject({ totalChars: completeText.length, hash: sha(completeText) })
      expect(wire.runtimeInput).toEqual({ sessionId: envelope.dispatch!.runtimeSessionId, inputId: envelope.identity.inputId })
      expect(completeText).not.toMatch(/credentialId|runtimeExecutable|FOREIGN_SESSION_PRIVATE_GOAL/)
    }
    const workerInputs = new Set(workerEnvelopes.map(envelope => envelope.identity.inputId))
    scopesRejected.push(...program.receipts.filter(receipt => workerInputs.has(receipt.inputId) && receipt.tool === 'project_context_read' && receipt.args.objectId !== `delegate-turn:${workerEnvelopes.find(envelope => envelope.identity.inputId === receipt.inputId)!.identity.workItemId}`))
    expect(asObject(a.fixture.diagnostics).firstError, 'The deterministic model must not stop before all real worker scope checks finish.').toBeNull()
    expect(scopesRejected).toHaveLength(6)
    const privateFieldRejections = program.receipts.filter(receipt => workerInputs.has(receipt.inputId) && receipt.tool === 'project_context_read' && receipt.args.field === 'frozenInput')
    expect(privateFieldRejections).toHaveLength(2)
    for (const rejection of scopesRejected) expect(rejection).toMatchObject({ args: { field: 'contextEnvelope' }, receipt: { code: 'context_scope_denied', effect: 'none' } })
    const chatAMessages = await a.chatText.messages({ workspaceItemId: chatA, limit: 100 }), chatBMessages = await a.chatText.messages({ workspaceItemId: chatB, limit: 100 })
    expect(chatAMessages.items.map(message => message.text)).toEqual(['A_SAVED_NATIVE_SOURCE_TEXT'])
    expect(chatBMessages.items.map(message => message.text)).toEqual(['B_UNRELATED_SAVED_SOURCE_TEXT'])
    const graphA = await a.f.repository.getWorkflow(canvasA.workflowId), graphB = await a.f.repository.getWorkflow(canvasB.workflowId)
    expect(graphA.nodes).toMatchObject([{ type: 'prompt', data: { text: delivery } }])
    expect(graphB).toEqual(untouchedB)
    expect(program.receipts.filter(receipt => receipt.tool === 'canvas_apply' && receipt.args.workflowId === canvasB.workflowId)).toEqual([expect.objectContaining({ receipt: expect.objectContaining({ effect: 'none', recovery: 'after_correction' }) })])
    // Every rejection above came through an offered tool in the actual worker
    // runtime; direct ProjectService reads alone are not scope evidence.
    await a.evidence('worker-context-paging-scope', { parent: await a.saved('context-scope-parent'), works, workerEnvelopes, pages, scopeRejections: scopesRejected, privateFieldRejections, chatAMessages, chatBMessages, graphA, graphB, linkedReceipts: program.receipts })
  }, 240000)

  it('keeps the original user goal separate from the exact persisted continuation step after a verified native Canvas text source', async () => {
    let canvas: CanvasTarget, sourceOperationId = '', sourceRevision = 0, draftNodeId = ''
    const rootGoal = 'ROOT_USER_CREATIVE_GOAL: 在画板保存初稿，再按原目标继续补写结尾。'
    const stepGoal = 'EXACT_REGISTERED_STEP: 检查已保存初稿，为同一画板补写结尾；禁止重新提交来源。'
    const draft = 'VERIFIED_NATIVE_DRAFT: 正文初稿持久化并保留不可变版本。'
    const ending = 'CONTINUED_NATIVE_ENDING: 由已保存初稿继续写入的正式结尾。'
    const program = scripted(envelope => envelope.admission.source.kind === 'continuation' ? [
      { tool: 'native_load_modules', args: { modules: ['canvas'], toolNames: ['canvas_read', 'canvas_apply'] }, inspect: requireRead },
      { tool: 'canvas_read', args: { workflowId: canvas.workflowId }, inspect: receipt => {
        requireCompleted(receipt)
        expect(receipt.result).toMatchObject({ revision: sourceRevision, nodes: [{ id: draftNodeId, type: 'prompt', data: { text: draft } }] })
      } },
      { tool: 'canvas_apply', args: () => addPrompt(canvas.workflowId, sourceRevision, 'ending', ending, 560), inspect: requireCompleted },
    ] : envelope.identity.turnId === 'context-continuation-root' ? [
      { tool: 'native_goal_propose', args: {
        purpose: 'goal_proposal', intent: 'native',
        slots: [{ id: 'writing', kind: 'workflow', source: 'existing', ref: { kind: 'workflow', id: canvas.workflowId } }],
        requirements: [{ id: 'complete-story', kind: 'canvas_graph', targetSlot: 'writing', exact: true,
          nodes: [{ key: 'draft', type: 'prompt', data: { text: draft } }, { key: 'ending', type: 'prompt', data: { text: ending } }], edges: [] }],
      }, inspect: receipt => { requireCompleted(receipt); expect(receipt.result).toMatchObject({ state: 'policy_admitted' }) } },
      { tool: 'native_load_modules', args: { modules: ['canvas'], toolNames: ['canvas_apply', 'native_continue_after'] }, inspect: requireRead },
      { tool: 'canvas_apply', args: addPrompt(canvas.workflowId, canvas.workflowRevision, 'draft', draft), inspect: receipt => {
        requireCompleted(receipt)
        sourceOperationId = String(receipt.operationId)
        sourceRevision = Number(asObject(receipt.result).graphRevision)
        expect(sourceRevision).toBe(canvas.workflowRevision + 1)
        const changed = asObject(receipt.result).changedNodeIds
        expect(changed).toEqual([expect.any(String)])
        draftNodeId = (changed as string[])[0]!
      } },
      { tool: 'native_continue_after', args: () => ({ sourceOperationId, stepId: 'continue-native-ending', objective: stepGoal }), inspect: receipt => { expect(receipt.state).toBe('accepted') } },
    ] : [])
    const a = await setup(program.scenario)
    canvas = await a.createCanvas('context-continuation-canvas')
    await a.service.request({ type: 'send', operationId: 'context-continuation-root', sessionId: a.created.sessionId, text: rootGoal })
    await a.completed('context-continuation-root')
    const [registered] = await a.service.continuations.list(a.created.projectId, a.created.sessionId)
    expect(registered?.value.goalScope).toMatchObject({ rootTurnId: 'context-continuation-root', requirementIds: ['complete-story'] })
    expect(registered).toMatchObject({ value: { turnId: 'context-continuation-root', sourceOperationId, objective: stepGoal, frozenInput: { nativeGoalText: rootGoal, nativeGoalTurnId: 'context-continuation-root' } } })
    const sourceBefore = await a.projects.get('operation', sourceOperationId)
    expect(sourceBefore).toMatchObject({ value: { tool: 'canvas_apply', phase: 'completed', receipt: { artifacts: expect.arrayContaining([expect.objectContaining({ kind: 'workflow', id: canvas.workflowId, revision: sourceRevision }), expect.objectContaining({ kind: 'canvas_node', parentId: canvas.workflowId, revision: sourceRevision })]) } } })
    await poll(async () => {
      await a.service.tickContinuations()
      const current = await a.projects.get('continuation', registered!.id)
      if (['reconciliation_required', 'waiting_user', 'cancelled'].includes(String(current?.value.state))) {
        throw new Error(`native_context_continuation_terminal:${current?.value.state}:${current?.value.error}`)
      }
      return current?.value.state === 'completed'
    }, 'durable continuation source observation and exact dispatch')
    const continued = (await a.projects.get('continuation', registered!.id))!, inputId = String(continued.value.runtimeInputOperationId)
    const envelope = await a.saved(inputId), originalEnvelope = await a.saved('context-continuation-root')
    expect(envelope.admission.goal).toEqual(originalEnvelope.admission.goal)
    expect(envelope.admission.executionObjective).toMatchObject({ text: stepGoal, source: { kind: 'continuation', id: registered!.id, field: 'objective' }, authority: 'task_data_only' })
    expect(envelope.admission.executionObjective.hash).toBe(sha(stepGoal))
    expect(envelope.admission.source).toMatchObject({ kind: 'continuation', inputOperationId: inputId, sourceTurnId: 'context-continuation-root', sourceOperationId, continuationId: registered!.id })
    expect(envelope.admission.goal.text).not.toBe(stepGoal)
    expect(await a.projects.get('operation', sourceOperationId)).toEqual(sourceBefore)
    const graph = await a.f.repository.getWorkflow(canvas.workflowId)
    expect(graph.revision).toBe(sourceRevision + 1)
    expect(graph.nodes).toMatchObject([{ id: draftNodeId, type: 'prompt', data: { text: draft } }, { type: 'prompt', data: { text: ending } }])
    expect((await a.projects.get('operation', inputId))?.value.goalAssessment).toMatchObject({ complete: true })
    expect(program.receipts.filter(receipt => receipt.tool === 'canvas_apply')).toHaveLength(2)
    const exactWire = a.requests.find(request => promptEnvelope(request.body).context.identity.turnId === inputId)!
    expect(promptEnvelope(exactWire.body).context.admission.executionObjective.text).toBe(stepGoal)
    const requestsBefore = a.requests.length
    await a.service.tickContinuations(); await a.service.tickContinuations()
    expect(a.requests).toHaveLength(requestsBefore)
    await a.evidence('continuation-original-goal-step', { registered, continued, sourceBefore, originalEnvelope, envelope, graph, linkedReceipts: program.receipts })
  }, 240000)

  it('associates real managed image bytes with only the gateway original input and leaves an earlier prepared same-hash observation untouched', async () => {
    const interruptedTurn = 'context-media-prepared-only', actualTurn = 'context-media-actual-wire'
    let injectAfterPrepared = true
    const program = scripted(() => [])
    const a = await setup(program.scenario, { afterCommit: commit => {
      // This is a named local fault after actual SQLite observation preparation,
      // before runtime dispatch. It never pretends that bytes were sent.
      if (injectAfterPrepared && commit.mutations.some(mutation => mutation.kind === 'observation' && mutation.expectedRevision === 0)) {
        injectAfterPrepared = false
        throw new Error('fixture_after_real_media_prepare_before_runtime_dispatch')
      }
    } })
    const png = await sharp({ create: { width: 31, height: 19, channels: 3, background: { r: 210, g: 82, b: 36 } } }).png().toBuffer(), file = path.join(a.f.root, 'managed-context-original.png')
    await writeFile(file, png)
    const imported = await a.f.library.importGranted({ operationId: 'context-import-native-image', target: { scope: { kind: 'local' }, folderId: null } }, [{ kind: 'path', path: file }])
    expect(imported).toBeDefined()
    await poll(async () => (await a.f.library.imports()).find(batch => batch.id === imported!.id)?.state === 'completed', 'real local managed image import')
    const finishedImport = await a.f.library.batches.get(imported!.id)
    const importedEntryId = finishedImport.items[0]!.entryId!
    const reference = (await a.inputs.list(a.created.projectId)).find(ref => ref.kind === 'library_entry' && ref.contentKind === 'image' && ref.id === importedEntryId)!
    expect(reference).toBeDefined()
    await a.service.request({ type: 'send', operationId: interruptedTurn, sessionId: a.created.sessionId, text: '先准备同一真实原件，但在 runtime 调用前注入本地中断。', context: [reference] })
    await poll(async () => (await a.projects.get('operation', interruptedTurn))?.value.phase === 'failed_before_submit', 'prepared-only input terminal')
    const interruptedInput = await a.projects.get('operation', interruptedTurn), [prepared] = (await a.projects.list('observation', a.created.projectId)).filter(record => record.value.inputId === interruptedInput!.value.inputId)
    expect(prepared).toMatchObject({ revision: 1, value: { state: 'prepared', sessionId: a.created.sessionId, inputId: interruptedInput!.value.inputId, sourceHash: sha(png), method: 'bounded_image' } })
    expect(a.requests).toHaveLength(0)
    await a.service.request({ type: 'send', operationId: actualTurn, sessionId: a.created.sessionId, text: '现在在原身份边界下把原件实际送入模型。', context: [reference] })
    await a.completed(actualTurn)
    const actualInput = await a.projects.get('operation', actualTurn), actualEnvelope = await a.saved(actualTurn)
    const actualRecords = (await a.projects.list('observation', a.created.projectId)).filter(record => record.value.inputId === actualInput!.value.inputId)
    expect(actualRecords).toHaveLength(1)
    expect(actualRecords[0]).toMatchObject({ revision: 2, value: { state: 'submitted_to_transport', sourceHash: sha(png), inputId: actualInput!.value.inputId, sessionId: a.created.sessionId } })
    expect(await a.projects.get('observation', prepared!.id)).toEqual(prepared)
    const request = a.requests.find(value => value.runtimeInput?.inputId === actualInput!.value.inputId)!
    expect(request).toBeDefined()
    expect(request.runtimeInput).toEqual({ sessionId: actualEnvelope.dispatch!.runtimeSessionId, inputId: actualInput!.value.inputId })
    const wire = creativeMediaWire(request.body)
    expect(wire.length).toBeGreaterThan(0)
    expect(wire.map(item => item.sha256)).toEqual(actualRecords[0]!.value.partHashes)
    expect((request.observations as { id: string; value: Json }[]).find(record => record.id === prepared!.id)).toMatchObject({ value: { state: 'prepared', inputId: interruptedInput!.value.inputId } })
    expect(actualEnvelope.dispatch!.observations.items.map(record => record.id)).toEqual([actualRecords[0]!.id])
    expect(actualEnvelope.dispatch!.observations.items[0]!.state).toBe('prepared')
    // Dispatch capture precedes real wire admission; only the stored observation
    // afterwards proves submitted_to_transport. Neither fact proves perception.
    const second = await a.projects.createSession({ operationId: 'context-media-second-session', projectId: a.created.projectId, title: 'Independent media scope' }) as { sessionId: string }
    await a.service.request({ type: 'send', operationId: 'context-media-other-session', sessionId: second.sessionId, text: '另一会话独立观察同一原件。', context: [reference] })
    await a.completed('context-media-other-session')
    expect(await a.projects.get('observation', prepared!.id)).toEqual(prepared)
    expect(await a.projects.get('observation', actualRecords[0]!.id)).toEqual(actualRecords[0])
    expect(a.f.notCalled).not.toHaveBeenCalled()
    await a.evidence('media-gateway-original-input', { sourceFileHash: sha(await readFile(file)), reference, interruptedInput, prepared, actualInput, actualEnvelope, actualRecords, finalObservations: await a.projects.list('observation', a.created.projectId), actualWire: wire })
  }, 240000)
})
