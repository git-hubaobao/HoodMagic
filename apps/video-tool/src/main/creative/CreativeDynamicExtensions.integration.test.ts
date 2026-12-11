/** Production Main/SQLite + official runtime + actual loopback MCP transport. Model choices are a local deterministic protocol fixture. */
import { afterEach, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { CreativeToolApproval } from '../../shared/creative/contracts'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../shared/nativeTools/contracts'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { creativeFingerprint } from './CreativeStore'
// @ts-expect-error Reuse the official SDK local MCP fixture; no remote service.
import { startCreativeMcpFixture } from '../../../../../scripts/creative-harness-mcp-fixture.mjs'
// @ts-expect-error Reuse the local MODEL protocol fixture, not an Agent simulation.
import { startCreativeHarnessFixture } from '../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Parse only actual official-runtime linked tool outputs.
import { creativeScenarioReplies } from '../../../../../scripts/creative-harness-e2e-scenario.mjs'
// @ts-expect-error Test-only deterministic discovery choices use actual Main receipts.
import { createRuntimeDiscoveryFixture } from '../../../../../scripts/creative-runtime-discovery-fixture.mjs'

type Json = Record<string, unknown>
type Call = { id: string; function: { name: string; arguments: string } }
type SelectorInput = { body: Json; userText: string; call(name: string, args: Json): Call }
type LinkedReceipt = { inputId: string; turnId: string; callId: string; tool: string; args: Json; receipt: Json }
type McpFixture = {
  url: string
  state: { discoveries: number; connections: number; calls: { name: string; requestId: unknown; at: string }[]; writes: { value: string; requestId: unknown; at: string }[] }
  close(): Promise<void>
}
type ModelFixture = { origin: string; evidence: unknown[]; diagnostics: unknown; close(): Promise<void> }
type Instruction = { tool: string; value: string; inspect(receipt: Json): void }
type Program = { instructions: Instruction[]; next: number; pending?: { instruction: Instruction; call: Call } }
const disposers: (() => Promise<unknown> | void)[] = []
afterEach(async () => { for (const close of disposers.splice(0).reverse()) await close() })
const repoRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const outputRoot = process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT ? path.join(process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT, 'dynamic-extensions') : path.join(repoRoot, 'output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/dynamic-extensions')
const sha = (value: string) => createHash('sha256').update(value).digest('hex')
const clone = <T>(value: T): T => structuredClone(value)
async function poll(read: () => Promise<boolean>, label: string, timeout = 90000) {
  const began = Date.now()
  while (!await read()) { if (Date.now() - began > timeout) throw new Error(`dynamic_extension_timeout:${label}`); await new Promise(resolve => setTimeout(resolve, 30)) }
}
function envelope(body: Json): { identity: { inputId: string; turnId: string; sessionId: string }; admission: { source: { kind: string } } } {
  const messages = (body.messages ?? body.input ?? []) as { role?: string; content?: string | { text?: string }[] }[]
  for (const item of [...messages].reverse()) {
    if (item.role !== 'user') continue
    const text = typeof item.content === 'string' ? item.content : (item.content ?? []).map(part => part.text ?? '').join('\n')
    const line = text.split('\n').find(part => part.startsWith('{"fullManifest":'))
    if (line) return JSON.parse(line).context
  }
  throw new Error('dynamic_extension_v2_context_missing')
}

async function setup(policy: 'automatic' | 'manual', create: (turnId: string, tools: { write: string; lost: string }) => Instruction[]) {
  const parent = path.join(repoRoot, 'tmp/native-dynamic-extensions'); await mkdir(parent, { recursive: true })
  const root = await mkdtemp(path.join(parent, 'profile-')), databasePath = path.join(root, 'generation.sqlite'), dataPath = path.join(root, 'data.json')
  const database = new SqliteGenerationRepository(databasePath); disposers.push(() => database.close())
  const data = new VideoToolDataStore(dataPath); await data.read()
  const projects = new CreativeProjectService(database, data)
  const created = await projects.createProject({ operationId: 'dynamic-extension-project', title: 'Dynamic extension native Harness', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const second = await projects.createSession({ operationId: 'dynamic-extension-session-b', projectId: created.projectId, title: 'Independent dynamic tool review B' }) as { sessionId: string }
  const directory = path.join(outputRoot, path.basename(root)); await mkdir(directory, { recursive: true })
  const mcp = await startCreativeMcpFixture({ token: 'test-fixture-only-dynamic-ext-key', stateFile: path.join(directory, 'actual-mcp-state.json'), loseResponse: true }) as McpFixture
  disposers.push(() => mcp.close())
  const credentials = new Map<string, string>()
  const makeExtensions = (owner: CreativeProjectService) => new CreativeExtensions({ projects: owner, root: path.join(root, 'extensions'), credentials: {
    get: async id => credentials.get(id), set: async (id, value) => { credentials.set(id, value) }, delete: async id => { credentials.delete(id) },
  } })
  const extensions = makeExtensions(projects)
  await extensions.initialize()
  const installation = await extensions.configure({ operationId: 'dynamic-extension-configure', name: 'Actual local MCP dynamic tools', transport: 'http', url: mcp.url, token: 'test-fixture-only-dynamic-ext-key', projectIds: [created.projectId] }) as { id: string }
  let configured = (await projects.get('extension', installation.id))!
  await extensions.control({ operationId: 'dynamic-extension-test', id: installation.id, expectedRevision: configured.revision, action: 'test' })
  configured = (await projects.get('extension', installation.id))!
  await extensions.control({ operationId: 'dynamic-extension-enable', id: installation.id, expectedRevision: configured.revision, action: 'enable' })
  const definitions = await extensions.definitions(created.projectId), tools = {
    write: definitions.find(definition => definition.name.endsWith('_fixture_write'))!.name,
    lost: definitions.find(definition => definition.name.endsWith('_fixture_write_lost'))!.name,
  }
  expect(tools.write).toMatch(/^ext_/); expect(tools.lost).toMatch(/^ext_/)
  const programs = new Map<string, Program>(), receipts: LinkedReceipt[] = [], modelRequests: { inputId: string; turnId: string; body: Json }[] = [], discover = createRuntimeDiscoveryFixture()
  const fixture = await startCreativeHarnessFixture({ delayMs: 15, outputDirectory: path.join(directory, 'model-protocol-fixture'), scenario: {
    steps: [], selectCalls: ({ body, call }: SelectorInput) => {
      const { identity } = envelope(body)
      let program = programs.get(identity.inputId)
      if (!program) { program = { instructions: create(identity.turnId, tools), next: 0 }; programs.set(identity.inputId, program) }
      if (program.pending) {
        const { instruction, call: previous } = program.pending
        const receipt = (creativeScenarioReplies(body) as Map<string, Json>).get(previous.id)
        if (!receipt) throw new Error(`dynamic_extension_actual_receipt_missing:${previous.id}`)
        receipts.push({ inputId: identity.inputId, turnId: identity.turnId, callId: previous.id, tool: instruction.tool, args: { value: instruction.value }, receipt: clone(receipt) })
        instruction.inspect(receipt); delete program.pending
      }
      const instruction = program.instructions[program.next]
      if (!instruction) return []
      const discovery = discover(body, call, instruction.tool)
      if (discovery) return [discovery]
      const args = { value: instruction.value }, selected = call(instruction.tool, args)
      selected.function.arguments = JSON.stringify({ input: args }); program.next++
      program.pending = { instruction, call: selected }
      return [selected]
    },
  } }) as ModelFixture
  disposers.push(() => fixture.close())
  const service = new CreativeHarnessService({ projects, directory: path.join(root, 'creative'), extensions, ports: {}, animation: {} as AnimationApi,
    resolveModel: async () => {
      const binding = { providerId: 'local-protocol-fixture', modelId: 'fixture-agent', protocol: 'chat_completions' as const, toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 64000 }
      return { binding, configurationFingerprint: creativeFingerprint(binding), transport: ({ body, signal }) => {
        const input = envelope(body).identity
        modelRequests.push({ inputId: input.inputId, turnId: input.turnId, body: clone(body) })
        return fetch(`${fixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
      } }
    },
    runtimeExecutable: async () => process.env.HOODMAGIC_OPENCODE_EXE!, runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }),
  })
  disposers.push(() => service.close()); await service.initialize()
  // Retain actual linked replies and transport records even if the local
  // model selector fails an assertion before this case reaches evidence().
  disposers.push(() => writeFile(path.join(directory, 'actual-runtime-diagnostics.json'), JSON.stringify({ linkedReceipts: receipts, modelRequests, mcpState: mcp.state, fixtureRequests: fixture.evidence, fixtureDiagnostics: fixture.diagnostics }, null, 2)))
  const settings = await service.settings()
  await service.request({ type: 'saveSettings', operationId: 'dynamic-extension-review-policy', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'fixture-agent', reviewPolicy: policy } })
  const assertModel = () => { const firstError = (fixture.diagnostics as { firstError?: unknown }).firstError; if (firstError) throw new Error(`dynamic_extension_actual_fixture_error:${JSON.stringify(firstError)}`) }
  const pending = async (sessionId = created.sessionId) => { assertModel(); return (await service.request({ type: 'toolApprovals', projectId: created.projectId, sessionId })).result as CreativeToolApproval[] }
  const answer = (approval: CreativeToolApproval, decision: 'approve' | 'reject', operationId = `${decision}-${approval.id}`) => service.request({ type: 'resolveToolApproval', operationId, projectId: created.projectId, sessionId: approval.sessionId, approvalId: approval.id, expectedRevision: approval.revision, decision })
  const finish = (turnId: string) => poll(async () => { assertModel(); return ['completed', 'reconciliation_required'].includes(String((await projects.get('operation', turnId))?.value.phase)) }, turnId)
  const send = (turnId: string, sessionId = created.sessionId) => ({ type: 'send' as const, operationId: turnId, sessionId, text: `FIXTURE_DYNAMIC_EXTENSION: ${turnId}` })
  async function evidence(name: string, records: unknown) {
    expect((fixture.diagnostics as { firstError: unknown }).firstError, 'Every actual dynamic-tool receipt must finish its model-side assertion.').toBeNull()
    await writeFile(path.join(directory, `${name}.json`), JSON.stringify({ status: 'Passed', contractVersion: NATIVE_TOOL_CONTRACT_VERSION, evidenceBoundary: 'Production Main Harness/SQLite/dynamic CreativeExtensions + official MCP SDK/local MCP server + official OpenCode/local deterministic MODEL protocol. No third-party MCP service, OAuth, paid model/provider, cloud upload or Electron/UI claim.', profileDirectory: root, databasePath, records, mcpState: mcp.state, linkedReceipts: receipts, modelRequests, fixtureRequests: fixture.evidence, fixtureDiagnostics: fixture.diagnostics }, null, 2))
  }
  return { root, database, databasePath, dataPath, projects, created, second, service, extensions, makeExtensions, installation, mcp, tools, fixture, receipts, programs, modelRequests, pending, answer, finish, send, evidence }
}

describe.skipIf(!process.env.HOODMAGIC_OPENCODE_EXE)('dynamic ext tools through actual Main Harness and local official MCP transport', () => {
  it('waits for the owning-session manual control with zero MCP tool calls, approves A once and rejects B without side effects', async () => {
    const a = await setup('manual', (turnId, tools) => [{ tool: tools.write, value: `ACTUAL_SIDE_EFFECT:${turnId}`, inspect: receipt => {
      if (turnId === 'dynamic-review-b') expect(receipt).toMatchObject({ code: 'tool_approval_rejected', effect: 'none', recovery: 'after_correction' })
      else expect(receipt.state ?? receipt.phase).toBe('completed')
    } }])
    const inputA = a.send('dynamic-review-a'), inputB = a.send('dynamic-review-b', a.second.sessionId)
    await a.service.request(inputA); await a.service.request(inputB)
    await poll(async () => (await a.pending()).length === 1 && (await a.pending(a.second.sessionId)).length === 1, 'two actual dynamic pending reviews')
    const [reviewA] = await a.pending(), [reviewB] = await a.pending(a.second.sessionId)
    expect(a.mcp.state.calls).toEqual([]); expect(a.mcp.state.writes).toEqual([])
    expect(reviewA).toMatchObject({ turnId: inputA.operationId, sessionId: a.created.sessionId, toolName: a.tools.write, status: 'pending' })
    expect(reviewB).toMatchObject({ turnId: inputB.operationId, sessionId: a.second.sessionId, toolName: a.tools.write, status: 'pending' })
    expect((await a.service.readiness({ sessionId: a.created.sessionId })).run.state).toBe('waiting_user')
    expect(JSON.stringify([reviewA, reviewB])).not.toMatch(/test-fixture-only-dynamic-ext-key|credentialId|ACTUAL_SIDE_EFFECT/)
    await expect(a.service.request({ type: 'resolveToolApproval', operationId: 'dynamic-cross-session-forgery', projectId: a.created.projectId, sessionId: a.second.sessionId, approvalId: reviewA!.id, expectedRevision: reviewA!.revision, decision: 'approve' })).rejects.toMatchObject({ code: 'tool_approval_scope_invalid' })
    expect(a.mcp.state.calls).toEqual([])
    await a.answer(reviewA!, 'approve'); await a.finish(inputA.operationId)
    expect(await a.pending(a.second.sessionId)).toEqual([reviewB])
    expect(a.mcp.state.calls.map(call => call.name)).toEqual(['fixture_write'])
    expect(a.mcp.state.writes.map(write => write.value)).toEqual([`ACTUAL_SIDE_EFFECT:${inputA.operationId}`])
    await a.answer(reviewB!, 'reject'); await a.finish(inputB.operationId)
    expect(a.mcp.state.calls.map(call => call.name)).toEqual(['fixture_write'])
    expect(a.mcp.state.writes.map(write => write.value)).toEqual([`ACTUAL_SIDE_EFFECT:${inputA.operationId}`])
    const reviewed = await Promise.all([a.service.toolApprovals.list(a.created.projectId, a.created.sessionId, true), a.service.toolApprovals.list(a.created.projectId, a.second.sessionId, true)])
    expect(reviewed.map(records => records[0]!.status)).toEqual(['approved', 'rejected'])
    const journals = (await a.projects.list('operation', a.created.projectId)).filter(record => record.value.tool === a.tools.write)
    expect(journals).toHaveLength(2)
    const admitted = journals.filter(record => record.value.phase === 'completed')
    const rejected = journals.filter(record => record.value.phase === 'rejected')
    expect(admitted).toHaveLength(1); expect(rejected).toHaveLength(1)
    expect(admitted[0]).toMatchObject({ value: { phase: 'completed', scope: { sessionId: a.created.sessionId }, receipt: { phase: 'completed', tool: a.tools.write } } })
    expect(rejected[0]).toMatchObject({ value: { phase: 'rejected', rejectionCode: 'tool_approval_rejected', outcome: 'not_executed', scope: { projectId: a.created.projectId, sessionId: a.second.sessionId, operationId: rejected[0]!.id } } })
    const requestCount = a.modelRequests.length, stateBeforeReplay = clone(a.mcp.state)
    await a.service.request(inputA); await a.service.request(inputB)
    expect(a.modelRequests).toHaveLength(requestCount); expect(a.mcp.state).toEqual(stateBeforeReplay)
    expect(await a.service.gates.list(a.created.projectId)).toEqual([])
    await a.evidence('manual-owning-session', { inputA, inputB, pending: [reviewA, reviewB], reviewed, admitted })
  }, 180000)

  it('rechecks real extension permission after approval and rejects a tool revoked while its manual review was pending', async () => {
    const a = await setup('manual', (_turnId, tools) => [{ tool: tools.write, value: 'MUST_NOT_WRITE_AFTER_REVOCATION', inspect: receipt => expect(receipt).toMatchObject({ code: 'extension_permission_revoked', effect: 'none', recovery: 'after_correction' }) }])
    const input = a.send('dynamic-revoke-pending')
    await a.service.request(input)
    await poll(async () => (await a.pending()).length === 1, 'dynamic pending before revocation')
    const [review] = await a.pending(), installation = (await a.projects.get('extension', a.installation.id))!
    expect(a.mcp.state.calls).toEqual([])
    await a.extensions.control({ operationId: 'dynamic-human-revoke-extension', id: installation.id, expectedRevision: installation.revision, action: 'disable' })
    await a.answer(review!, 'approve'); await a.finish(input.operationId)
    expect(a.mcp.state.calls).toEqual([]); expect(a.mcp.state.writes).toEqual([])
    const [journal] = (await a.projects.list('operation', a.created.projectId)).filter(record => record.value.tool === a.tools.write)
    expect(journal).toMatchObject({ value: { phase: 'rejected', rejectionCode: 'extension_permission_revoked', outcome: 'not_executed' } })
    expect(await a.service.gates.list(a.created.projectId)).toEqual([])
    await a.evidence('manual-revoked-before-dispatch', { input, review, installation: { id: installation.id, revision: installation.revision }, journal })
  }, 180000)

  it.each(['automatic', 'manual'] as const)('preserves the actual lost-response identity, blocks a new call ID, and never replays after SQLite reconstruction in %s mode', async policy => {
    const a = await setup(policy, (_turnId, tools) => [
      { tool: tools.lost, value: `UNKNOWN_ORIGINAL:${policy}`, inspect: receipt => expect(receipt).toMatchObject({ code: 'tool_outcome_unknown', effect: 'unknown', recovery: 'inspect_original' }) },
      { tool: tools.lost, value: `DO_NOT_BYPASS_WITH_NEW_CALL_ID:${policy}`, inspect: receipt => expect(receipt).toMatchObject({ code: 'creative_effect_reconciliation_required', effect: 'none', recovery: 'after_correction' }) },
    ])
    const input = a.send(`dynamic-unknown-${policy}`)
    await a.service.request(input)
    let approved: CreativeToolApproval | undefined
    if (policy === 'manual') {
      await poll(async () => (await a.pending()).length === 1, 'approve exact unknown-source invocation once')
      approved = (await a.pending())[0]!
      expect(a.mcp.state.calls).toEqual([]); expect(a.mcp.state.writes).toEqual([])
      await a.answer(approved, 'approve')
    }
    await a.finish(input.operationId)
    await poll(async () => a.receipts.length === 2, 'original unknown and gated fresh-call receipt')
    expect(a.receipts[0]!.callId).not.toBe(a.receipts[1]!.callId)
    expect(a.mcp.state.calls.map(call => call.name)).toEqual(['fixture_write_lost'])
    expect(a.mcp.state.writes.map(write => write.value)).toEqual([`UNKNOWN_ORIGINAL:${policy}`])
    expect(await a.pending()).toEqual([])
    const journals = (await a.projects.list('operation', a.created.projectId)).filter(record => record.value.tool === a.tools.lost)
    expect(journals).toHaveLength(2)
    const originals = journals.filter(record => record.value.phase === 'reconciliation_required')
    const bypasses = journals.filter(record => record.value.phase === 'rejected')
    expect(originals).toHaveLength(1); expect(bypasses).toHaveLength(1)
    const original = originals[0]!
    expect(original).toMatchObject({ value: { phase: 'reconciliation_required', scope: { projectId: a.created.projectId, sessionId: a.created.sessionId, operationId: original.id } } })
    expect(bypasses[0]).toMatchObject({ value: { phase: 'rejected', rejectionCode: 'creative_effect_reconciliation_required', outcome: 'not_executed', scope: { projectId: a.created.projectId, sessionId: a.created.sessionId, operationId: bypasses[0]!.id } } })
    expect(bypasses[0]!.id).not.toBe(original.id)
    const gates = await a.service.gates.list(a.created.projectId)
    expect(gates).toHaveLength(1)
    expect(gates[0]!.value.unknownEffects).toEqual([expect.objectContaining({ operationId: original.id, tool: a.tools.lost })])
    const originalHash = sha(JSON.stringify(original)), requestsBefore = a.modelRequests.length, mcpBefore = clone(a.mcp.state)
    await a.service.request(input)
    expect(a.modelRequests).toHaveLength(requestsBefore); expect(a.mcp.state).toEqual(mcpBefore)
    await expect(a.service.request(a.send(`dynamic-fresh-bypass-${policy}`))).rejects.toMatchObject({ name: 'CreativeAssistantFailure', detail: { code: 'input_reconciliation_required' } })
    expect(a.modelRequests).toHaveLength(requestsBefore); expect(a.mcp.state).toEqual(mcpBefore)
    await a.service.close(); await a.database.close()
    const reopenedDatabase = new SqliteGenerationRepository(a.databasePath); disposers.push(() => reopenedDatabase.close())
    const reopenedProjects = new CreativeProjectService(reopenedDatabase, new VideoToolDataStore(a.dataPath))
    const reopened = new CreativeHarnessService({ ...a.service.d, projects: reopenedProjects, extensions: a.makeExtensions(reopenedProjects) })
    disposers.push(() => reopened.close()); await reopened.initialize()
    expect(await reopenedProjects.get('operation', original!.id)).toEqual(original)
    expect(sha(JSON.stringify(await reopenedProjects.get('operation', original!.id)))).toBe(originalHash)
    expect((await reopened.gates.list(a.created.projectId))[0]!.value.unknownEffects).toEqual(gates[0]!.value.unknownEffects)
    await reopened.request(input)
    await expect(reopened.request(a.send(`dynamic-post-restart-bypass-${policy}`))).rejects.toMatchObject({ name: 'CreativeAssistantFailure', detail: { code: 'input_reconciliation_required' } })
    await reopened.tickContinuations()
    expect(a.modelRequests).toHaveLength(requestsBefore); expect(a.mcp.state).toEqual(mcpBefore)
    // A human release changes future admission only; the exact unknown source
    // record, result classification and prior review never become success.
    const currentGate = (await reopened.gates.list(a.created.projectId))[0]!
    await reopened.request({ type: 'resolveEffectGate', operationId: `dynamic-human-reconcile-${policy}`, projectId: a.created.projectId, gateId: currentGate.id, expectedRevision: currentGate.revision, reason: 'Inspected the actual local MCP side effect; allow future unrelated work only.' })
    expect(await reopened.gates.list(a.created.projectId)).toEqual([])
    expect(await reopenedProjects.get('operation', original!.id)).toEqual(original)
    await reopened.request(input)
    expect(a.modelRequests).toHaveLength(requestsBefore); expect(a.mcp.state).toEqual(mcpBefore)
    await a.evidence(`lost-response-${policy}`, { input, approved, original, originalHash, gates, persistedOriginal: await reopenedProjects.get('operation', original!.id), releaseHistory: await reopened.gates.publicList({ projectId: a.created.projectId, sessionId: a.created.sessionId, includeResolved: true }) })
  }, 240000)
})
