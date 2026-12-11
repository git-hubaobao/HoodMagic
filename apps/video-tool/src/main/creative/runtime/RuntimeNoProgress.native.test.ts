import { describe, expect, it } from 'vitest'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { OpenCodeRuntimeAdapter } from './OpenCodeRuntimeAdapter'
import { NATIVE_DISCOVERY_TOOLS } from './AgentModelGateway'
import { RUNTIME_NO_PROGRESS_CORRECTION, RuntimeInputNoProgressError } from './RuntimeToolLoopGuard'
import { KnownToolRejectionError } from '../CreativeToolRejection'
import { OPENCODE_WINDOWS_EXE_SHA256, type AgentProtocol, type RuntimeNoProgressProof, type RuntimeProgressState, type RuntimeToolDefinition, type RuntimeToolInvocation } from './contracts'
// @ts-expect-error Existing local model protocol fixture. It performs no domain operations.
import { startCreativeHarnessFixture } from '../../../../../../scripts/creative-harness-fixture.mjs'

const executable = process.env.HOODMAGIC_OPENCODE_EXE
const evidenceRoot = path.resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/runtime')
const profileRoot = path.resolve('../../tmp/autonomy-r2-runtime')
type Json = Record<string, unknown>
type Fixture = { origin: string; diagnostics: { firstError: unknown }; evidence: unknown[]; close(): Promise<void> }
const empty = { type: 'object', properties: {}, additionalProperties: false }
const definitions: RuntimeToolDefinition[] = [
  ...NATIVE_DISCOVERY_TOOLS.map(name => ({ name, description: `Main discovery ${name}`, parameters: name === 'native_load_modules' ? { type: 'object', properties: { modules: { type: 'array', items: { type: 'string' } }, toolNames: { type: 'array', items: { type: 'string' } } }, required: ['modules', 'toolNames'], additionalProperties: false } : empty, access: 'read' as const })),
  { name: 'canvas_read', description: 'Read the exact native Canvas before and after editing.', parameters: empty, access: 'read', nativeEntry: 'fixture.read' },
  { name: 'canvas_apply', description: 'Write the requested text into the current editable Canvas.', parameters: { type: 'object', properties: { expectedRevision: { type: 'integer' }, text: { type: 'string' } }, required: ['expectedRevision', 'text'], additionalProperties: false }, access: 'write', nativeEntry: 'fixture.apply' },
]

describe.skipIf(!executable)('official runtime semantic no-progress correction and bounded input termination', () => {
  it.each((['chat_completions', 'responses'] as const).flatMap(protocol => ['correct', 'stop', 'unknown-gate', 'reject-correct', 'reject-stop', 'single-stop'].map(mode => ({ protocol, mode }))))('$protocol: $mode follows the actual wire and exact original input', async ({ protocol, mode }) => {
    await Promise.all([mkdir(profileRoot, { recursive: true }), mkdir(evidenceRoot, { recursive: true })])
    const profileDirectory = await mkdtemp(path.join(profileRoot, 'profile-')), evidenceDirectory = await mkdtemp(path.join(evidenceRoot, `${protocol}-${mode}-`))
    const inputId = `msg_noprogress_${randomUUID().replaceAll('-', '')}`, nativeFile = path.join(profileDirectory, 'editable-canvas.json')
    const native = { id: 'same-native-canvas', revision: 5, nodes: [{ id: 'editable-text', data: { text: 'Before correction' } }], edges: [] }
    await writeFile(nativeFile, JSON.stringify(native))
    const calls: RuntimeToolInvocation[] = [], wire: Json[] = [], states: RuntimeProgressState[] = [], proofs: RuntimeNoProgressProof[] = []
    let runtime!: OpenCodeRuntimeAdapter, sessionId = '', reads = 0, wrote = false, verified = false, afterWriteRead = false, step = 0, correctionRequests = 0
    const fixture = await startCreativeHarnessFixture({ delayMs: 0, outputDirectory: path.join(evidenceDirectory, 'model-protocol'), scenario: { steps: [], selectCalls: ({ body, call }: { body: Json; call(name: string, args: Json): unknown }) => {
      if (JSON.stringify(body).includes('FOLLOWUP_AFTER_INTERNAL_STOP')) return []
      if (++step > 24) throw new Error('No-progress deterministic replay exceeded its bounded expected steps.')
      const corrected = JSON.stringify(body).includes(RUNTIME_NO_PROGRESS_CORRECTION)
      if (corrected) correctionRequests++
      if (step === 1) return [call('native_load_modules', { modules: ['canvas'], toolNames: ['canvas_read', 'canvas_apply'] })]
      if (corrected && mode.endsWith('correct') && !wrote) return [call('canvas_apply', { expectedRevision: native.revision, text: 'Actual semantic edit after Main correction' })]
      if (wrote) {
        if (!afterWriteRead) { afterWriteRead = true; return [call('canvas_read', {})] }
        verified = JSON.stringify(body).includes('Actual semantic edit after Main correction')
        return []
      }
      if (mode.startsWith('reject')) return [call('canvas_apply', { expectedRevision: native.revision, text: 'invalid-unchanged-text' })]
      return [call(mode === 'single-stop' ? 'canvas_read' : reads % 2 === 0 ? 'project_context' : 'canvas_read', {})]
    } } }) as Fixture
    const persist = async (_sessionId: string, _inputId: string, state: RuntimeProgressState) => { states.push(structuredClone(state)); await writeFile(path.join(profileDirectory, 'progress.json'), JSON.stringify(state)) }
    runtime = new OpenCodeRuntimeAdapter({ executablePath: executable!, profileDirectory, binding: { providerId: 'local-deterministic', modelId: 'fixture-agent', protocol: protocol as AgentProtocol, toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 65536 }, moduleForTool: { canvas_read: 'canvas', canvas_apply: 'canvas' },
      progress: { persist, restore: async () => undefined, commitStop: async proof => {
        proofs.push(proof)
        if (mode === 'unknown-gate') return undefined
        await writeFile(path.join(profileDirectory, 'committed-stop.json'), JSON.stringify({ proof, input: { id: inputId, state: 'failed', outcome: 'stopped' } }))
        return { operationId: 'fixture-durable-stop-commit', revision: 1 }
      } },
      transport: async request => { wire.push(structuredClone(request.body)); return fetch(`${fixture.origin}/v1/${protocol === 'responses' ? 'responses' : 'chat/completions'}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request.body), signal: request.signal }) },
      tools: { definitions, execute: async invocation => {
        calls.push(structuredClone(invocation))
        const base = { operationId: `original-operation-${invocation.callId}`, state: 'read', targetRefs: [] }
        if (invocation.toolName === 'native_load_modules') return { ...base, result: { selectedToolNames: runtime.selectNativeModules(invocation.sessionId, ['canvas'], ['canvas_read', 'canvas_apply'], base.operationId) } }
        if (invocation.toolName === 'project_context') { reads++; return { ...base, snapshot: { projects: [{ id: 'fixed-project', revision: 2 }], sessions: [{ id: sessionId, revision: reads, value: { role: 'primary', paused: false, messages: [] } }] } } }
        if (invocation.toolName === 'canvas_read') { reads++; return { ...base, result: JSON.parse(await readFile(nativeFile, 'utf8')) } }
        if (invocation.toolName === 'canvas_apply') {
          const args = invocation.args as { expectedRevision: number; text: string }
          if (args.text === 'invalid-unchanged-text') throw new KnownToolRejectionError('fixture_text_rejected', 'Use the requested corrected text.', 'not_executed', [{ code: 'fixture_text_rejected', category: 'parameter', path: '$.text', messageZh: '请修正文本', messageEn: 'Correct the text field.', effect: 'none', recovery: 'after_correction' }])
          expect(args.expectedRevision).toBe(native.revision)
          native.nodes[0]!.data.text = args.text; native.revision++; wrote = true
          await writeFile(nativeFile, JSON.stringify(native))
          return { ...base, state: 'completed', effect: 'committed', result: { workflow: structuredClone(native) } }
        }
        throw new Error(`Unimplemented fixture tool ${invocation.toolName}`)
      } },
    })
    let error: unknown, messages: unknown, status: 'Passed' | 'Failed' = 'Failed'
    const timer = setTimeout(() => { if (sessionId) void runtime.stop(sessionId).catch(() => undefined) }, 85_000)
    try {
      expect(createHash('sha256').update(await readFile(executable!)).digest('hex')).toBe(OPENCODE_WINDOWS_EXE_SHA256)
      await runtime.start(); sessionId = await runtime.createSession({ title: `R2 exact ${protocol} ${mode}` })
      try { messages = await runtime.send(sessionId, 'Improve the editable project composition and verify the result. This is an isolated deterministic no-progress replay.', inputId) } catch (caught) { error = caught }
      expect(fixture.diagnostics.firstError).toBeNull()
      expect(correctionRequests).toBeGreaterThan(0)
      expect(calls.every(call => call.inputId === inputId)).toBe(true)
      expect(states.some(state => state.correction?.requestFingerprint && state.correction.protocol === protocol && state.correction.transportedAt)).toBe(true)
      const correctedWire = wire.filter(body => JSON.stringify(body).includes(RUNTIME_NO_PROGRESS_CORRECTION))
      expect(correctedWire.length).toBeGreaterThan(0)
      expect(JSON.stringify(correctedWire)).toContain(inputId)
      if (mode.startsWith('reject')) { expect(JSON.stringify(correctedWire)).toContain('known_main_refusal'); expect(JSON.stringify(correctedWire)).toContain('$.text') }
      if (mode.endsWith('correct')) {
        expect(error).toBeUndefined(); expect(wrote).toBe(true); expect(verified).toBe(true)
        expect(calls.filter(call => call.toolName === 'canvas_apply' && (call.args as { text?: string }).text !== 'invalid-unchanged-text')).toHaveLength(1)
        expect(JSON.parse(await readFile(nativeFile, 'utf8')).nodes[0].data.text).toBe('Actual semantic edit after Main correction')
        expect(proofs).toEqual([])
      } else {
        expect(wrote).toBe(false)
        expect(proofs).toHaveLength(1)
        if (mode.endsWith('stop')) {
          expect(error).toBeInstanceOf(RuntimeInputNoProgressError)
          const durable = JSON.parse(await readFile(path.join(profileDirectory, 'committed-stop.json'), 'utf8'))
          expect(durable.proof).toEqual(proofs[0]); expect(durable.input).toMatchObject({ id: inputId, state: 'failed', outcome: 'stopped' })
          expect(JSON.parse(await readFile(path.join(profileDirectory, 'progress.json'), 'utf8')).phase).toBe('stopped')
          const followup = await runtime.send(sessionId, 'FOLLOWUP_AFTER_INTERNAL_STOP: answer this independent input without tools.', `msg_followup_${randomUUID().replaceAll('-', '')}`)
          expect(followup.some(message => message.role === 'assistant' && message.completed)).toBe(true)
        } else {
          expect(error).toBeInstanceOf(Error); expect((error as Error).message).toBe('runtime_no_progress_stop_unconfirmed')
          expect(error).not.toBeInstanceOf(RuntimeInputNoProgressError)
          expect(JSON.parse(await readFile(path.join(profileDirectory, 'progress.json'), 'utf8')).phase).toBe('unconfirmed')
        }
      }
      status = 'Passed'
    } finally {
      clearTimeout(timer); await runtime.close(); await fixture.close()
      await writeFile(path.join(evidenceDirectory, 'actual-wire-and-native-result.json'), JSON.stringify({ status, boundary: 'Official pinned runtime + production Gateway/adapter + deterministic local model + isolated file-backed native tool fixture and progress callback. This is not production Harness CAS/gate proof, autonomous model, media provider or packaged UI evidence.', executable, profileDirectory, protocol, mode, inputId, sessionId, native, calls, wire, states, proofs, correctionRequests, error: error instanceof Error ? { name: error.name, message: error.message } : error, messages, fixtureDiagnostics: fixture.diagnostics }, null, 2))
    }
  }, 100_000)
})
