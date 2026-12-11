import { describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import { OpenCodeRuntimeAdapter } from './OpenCodeRuntimeAdapter'
import { AGENT_CONTEXT_POLICY, AGENT_REQUEST_OUTPUT_TOKEN_BUDGET, assertAgentModelInputBudget } from './AgentModelPolicy'
import { OPENCODE_VERSION, OPENCODE_WINDOWS_EXE_SHA256, isInternalRuntimeMessage, type AgentModelBinding, type RuntimeToolInvocation, type RuntimeToolReceipt } from './contracts'
import { RUNTIME_RECOVERY_CONTEXT_BEGIN, RUNTIME_RECOVERY_CONTEXT_END } from './RuntimeRecoveryContext'

const executable = process.env.HOODMAGIC_OPENCODE_EXE
const proofRoot = path.resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/runtime-recovery-compaction')
const profileRoot = path.resolve('../../tmp/creative-runtime/recovery-compaction')
const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const boundary = 'Pinned official Windows OpenCode EXE and SDK + production Main OpenCodeRuntimeAdapter/AgentModelGateway. Deterministic local model protocol and public read-only tool fixtures. No real domain operation, Electron UI, autonomous model, media supplier, paid call, upload or OAuth.'
type Message = { role?: string; content?: unknown; tool_call_id?: string }
type RecoveryEntry = { messageId: string; callId: string; toolName: string; operationId: string; summaryOnly: boolean; receipt?: RuntimeToolReceipt }
type RecoveryPayload = { source: string; sessionId: string; inputId: string; entries: RecoveryEntry[]; omittedEntryCount: number }
type AdmissionObservation = { sessionId: string; inputId: string; modelAdmissions: number; toolInvocations: number; localRejections: string[] }
function messages(body: Record<string, unknown>): Message[] { return Array.isArray(body.messages) ? body.messages as Message[] : [] }
function wireContextBytes(body: Record<string, unknown>): number { return Buffer.byteLength(JSON.stringify({ messages: body.messages, input: body.input, instructions: body.instructions, tools: body.tools }), 'utf8') }
function stringContent(message: Message): string { return typeof message.content === 'string' ? message.content : JSON.stringify(message.content) ?? '' }
function recovery(body: Record<string, unknown>): RecoveryPayload | undefined {
  for (const message of messages(body)) {
    if (message.role !== 'system' || typeof message.content !== 'string') continue
    const begin = message.content.indexOf(RUNTIME_RECOVERY_CONTEXT_BEGIN), end = message.content.lastIndexOf(RUNTIME_RECOVERY_CONTEXT_END)
    if (begin >= 0 && end > begin) return JSON.parse(message.content.slice(begin + RUNTIME_RECOVERY_CONTEXT_BEGIN.length, end)) as RecoveryPayload
  }
  return undefined
}
function withoutRecoveryPayload(body: Record<string, unknown>): string {
  return messages(body).map(message => {
    const text = stringContent(message), start = text.indexOf(RUNTIME_RECOVERY_CONTEXT_BEGIN), end = text.lastIndexOf(RUNTIME_RECOVERY_CONTEXT_END)
    return start < 0 || end < start ? text : text.slice(0, start) + text.slice(end + RUNTIME_RECOVERY_CONTEXT_END.length)
  }).join('\n')
}
function completion(body: Record<string, unknown>, text: string, calls: { id: string; name: string }[] = []): Response {
  const base = { id: `local_recovery_${randomUUID()}`, model: body.model, created: 1 }
  // Small fixed usage deliberately cannot trigger runtime preemptive token
  // compaction. Only Main's real complete-request admission can reject 413.
  const usage = { prompt_tokens: 120, completion_tokens: 40, total_tokens: 160 }
  const toolCalls = calls.map(call => ({ id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify({ input: {} }) } }))
  if (!body.stream) return Response.json({ ...base, object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: text || null, ...(calls.length ? { tool_calls: toolCalls } : {}) }, finish_reason: calls.length ? 'tool_calls' : 'stop' }], usage })
  const delta = calls.length ? { role: 'assistant', tool_calls: toolCalls.map((call, index) => ({ index, ...call })) } : { role: 'assistant', content: text }
  return new Response([
    `data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`,
    `data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: calls.length ? 'tool_calls' : 'stop' }], usage })}\n\n`,
    'data: [DONE]\n\n',
  ].join(''), { headers: { 'content-type': 'text/event-stream' } })
}

describe.skipIf(!executable)('official overflow recovery of Main-returned receipt facts', () => {
  it('supplies the exact current loader result after real overflow excludes its original tool history, without executing either read twice', async () => {
    await Promise.all([mkdir(profileRoot, { recursive: true }), mkdir(proofRoot, { recursive: true })])
    const profileDirectory = await mkdtemp(path.join(profileRoot, 'profile-'))
    const evidenceDirectory = await mkdtemp(path.join(proofRoot, 'run-'))
    const binding: AgentModelBinding = {
      providerId: 'local-recovery-proof', modelId: 'local-scripted-model', protocol: 'chat_completions',
      tokenParameter: 'max_completion_tokens', toolCallingVerified: true,
      configuredMaxOutputTokens: 32768, maxOutputTokens: AGENT_REQUEST_OUTPUT_TOKEN_BUDGET,
      contextTokens: AGENT_CONTEXT_POLICY.contextTokens, contextPolicy: AGENT_CONTEXT_POLICY,
    }
    const readCallId = `call_recovery_read_${randomUUID()}`, loaderCallId = `call_recovery_loader_${randomUUID()}`
    const oldInputId = `msg_recovery_old_${randomUUID().replaceAll('-', '')}`, currentInputId = `msg_recovery_current_${randomUUID().replaceAll('-', '')}`
    const summaryText = 'The earlier genuine user turn completed. Current-turn original tool receipts and media are intentionally absent from this deterministic summary.'
    const padding = 'Read this registered native object with exact identity, explicit revision, input validation and public receipt; no write or media request. '.repeat(7)
    const emptySchema = { type: 'object', properties: {}, additionalProperties: false }
    const definitions = [
      { name: 'native_large_read', description: 'Read one large public JSON result. This fixture makes no native change.', parameters: emptySchema },
      { name: 'native_load_modules', description: 'Return a small loader discovery result. This fixture makes no native change.', parameters: emptySchema },
      ...Array.from({ length: 52 }, (_, index) => ({ name: `native_unused_read_${index}`, description: padding, parameters: emptySchema })),
    ]
    const wire: { requestIndex: number; file: string; sha256: string; contextBytes: number; toolCount: number; roles: (string | undefined)[]; source?: string; recoveryCalls: string[]; ordinary: boolean }[] = []
    const invocations: { invocation: RuntimeToolInvocation; operationId: string; resultBytes: number; resultNonce?: string }[] = []
    const summaryRequests: number[] = [], ordinaryRecoveryRequests: { requestIndex: number; roles: (string | undefined)[]; recovery: RecoveryPayload; originalToolRoles: number; loaderOriginalOutsideRecovery: boolean }[] = []
    let sessionId: string | undefined, currentContextBytes = 0, callsEmitted = false, currentTurnReadBytes = 0
    let loaderReceipt: RuntimeToolReceipt | undefined, loaderInvocation: RuntimeToolInvocation | undefined
    let observation: AdmissionObservation | undefined, finalMessages: Awaited<ReturnType<OpenCodeRuntimeAdapter['messages']>> = []
    let actualExeSha256: string | undefined, sdkVersion: string | undefined, status: 'Passed' | 'Failed' = 'Failed', failure: { message: string; stack?: string } | undefined
    const runtime = new OpenCodeRuntimeAdapter({
      executablePath: executable!, profileDirectory, binding,
      tools: { definitions, execute: async invocation => {
        if (!['native_large_read', 'native_load_modules'].includes(invocation.toolName)) throw new Error('The local model requested an unplanned fixture tool.')
        if (invocations.some(entry => entry.invocation.callId === invocation.callId)) throw new Error('A fixture tool was replayed; the original identity must be reconciled.')
        const operationId = `tool-${sha256(`${invocation.sessionId}:${invocation.messageId}:${invocation.callId}`)}`
        let returned: RuntimeToolReceipt
        if (invocation.toolName === 'native_large_read') {
          // Derive text size from the actual admitted current model wire and
          // the unchanged production ceiling. Keep it below normal tool-output
          // truncation limits; this is a genuine oversized next request.
          const maximumContextBytes = 2 * (binding.contextTokens - binding.maxOutputTokens - AGENT_CONTEXT_POLICY.reservedTokens)
          currentTurnReadBytes = maximumContextBytes - currentContextBytes + 12_000
          if (currentTurnReadBytes < 256 || currentTurnReadBytes > 45_000) throw new Error(`Fixture tool catalog did not leave the intended real budget margin: ${currentTurnReadBytes}`)
          returned = { operationId, state: 'read', targetRefs: [], result: { fixture: 'large-read-only-result', text: 'R'.repeat(currentTurnReadBytes) } }
        } else {
          const nonce = randomUUID()
          returned = { operationId, state: 'read', targetRefs: [], result: { fixture: 'small-loader-result', nonce, selectedToolNames: ['native_large_read', 'native_load_modules'] } }
          loaderReceipt = returned; loaderInvocation = invocation
        }
        invocations.push({ invocation, operationId, resultBytes: Buffer.byteLength(JSON.stringify(returned), 'utf8'), ...(invocation.toolName === 'native_load_modules' ? { resultNonce: (returned.result as { nonce: string }).nonce } : {}) })
        return returned
      } },
      transport: async ({ body }) => {
        assertAgentModelInputBudget(body, binding, binding.maxOutputTokens)
        const requestIndex = wire.length + 1
        if (requestIndex > 14) throw new Error('Local recovery fixture request ceiling reached. No further model request is authorized by this test.')
        const tools = Array.isArray(body.tools) ? body.tools : [], content = messages(body), actualRecovery = recovery(body)
        const ordinary = tools.length > 0, serialized = JSON.stringify(body, null, 2), file = `wire-${String(requestIndex).padStart(3, '0')}.json`
        wire.push({ requestIndex, file, sha256: sha256(serialized), contextBytes: wireContextBytes(body), toolCount: tools.length, roles: content.map(message => message.role), ...(actualRecovery ? { source: actualRecovery.source } : {}), recoveryCalls: actualRecovery?.entries.map(entry => entry.callId) ?? [], ordinary })
        await writeFile(path.join(evidenceDirectory, file), serialized)
        if (!ordinary) {
          if (actualRecovery) summaryRequests.push(requestIndex)
          // Do not keep the loader result, call, operation or nonce in the
          // returned summary. Later recovery must have its separate provenance.
          return completion(body, summaryText)
        }
        const latestUser = content.filter(message => message.role === 'user').map(stringContent).at(-1) ?? ''
        if (latestUser.includes('RECOVERY_OLD_GENUINE_USER')) return completion(body, 'Earlier user completed without any tool call.')
        if (!callsEmitted && latestUser.includes('RECOVERY_CURRENT_GENUINE_USER')) {
          callsEmitted = true; currentContextBytes = wireContextBytes(body)
          return completion(body, '', [{ id: readCallId, name: 'native_large_read' }, { id: loaderCallId, name: 'native_load_modules' }])
        }
        if (actualRecovery) {
          ordinaryRecoveryRequests.push({ requestIndex, roles: content.map(message => message.role), recovery: actualRecovery, originalToolRoles: content.filter(message => message.role === 'tool').length, loaderOriginalOutsideRecovery: !!loaderReceipt && withoutRecoveryPayload(body).includes((loaderReceipt.result as { nonce: string }).nonce) })
          const entry = actualRecovery.entries.find(entry => entry.callId === loaderCallId)
          const received = entry?.receipt?.result as { nonce?: string } | undefined
          const expected = loaderReceipt?.result as { nonce?: string } | undefined
          const exact = entry?.summaryOnly === false && entry.operationId === loaderReceipt?.operationId && entry.messageId === loaderInvocation?.messageId && received?.nonce === expected?.nonce && !!received?.nonce
          return completion(body, exact ? `Recovered exact Main-returned loader nonce ${received!.nonce}; original delivery remains unproven. Both read-only calls remain single execution.` : 'Failed: the actual ordinary wire did not contain the exact Main-returned loader facts.')
        }
        return completion(body, 'Failed: current-turn tool output reached a normal request without the intended overflow recovery.')
      },
    })
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<never>((_, reject) => {
      deadlineTimer = setTimeout(() => {
        if (sessionId) void runtime.stop(sessionId).catch(() => undefined)
        reject(new Error('Official recovery regression reached its 110-second natural deadline. Only its isolated runtime is stopped.'))
      }, 110_000)
    })
    const bounded = <T>(operation: Promise<T>) => Promise.race([operation, deadline])
    try {
      actualExeSha256 = sha256(await readFile(executable!))
      sdkVersion = (JSON.parse(await readFile(path.resolve('node_modules/@opencode-ai/sdk/package.json'), 'utf8')) as { version: string }).version
      expect(actualExeSha256).toBe(OPENCODE_WINDOWS_EXE_SHA256)
      expect(sdkVersion).toBe(OPENCODE_VERSION)
      await bounded(runtime.start())
      expect(await bounded(runtime.health())).toEqual({ healthy: true, version: OPENCODE_VERSION })
      sessionId = await bounded(runtime.createSession({ title: 'Original tool receipt excluded by real overflow' }))
      await bounded(runtime.send(sessionId, 'RECOVERY_OLD_GENUINE_USER: finish this earlier independent turn. Do not call tools.', oldInputId))
      finalMessages = await bounded(runtime.send(sessionId, 'RECOVERY_CURRENT_GENUINE_USER: call native_large_read and native_load_modules once each, then continue only from the actual received public result identities. Never replay either operation.', currentInputId))
      observation = (runtime as unknown as { gateway?: { inputObservation(sessionId: string, inputId: string): AdmissionObservation | undefined } }).gateway?.inputObservation(sessionId, currentInputId)
      expect(observation?.localRejections).toContain('agent_context_budget_exceeded')
      expect(observation?.toolInvocations).toBe(2)
      expect(invocations.map(entry => entry.invocation.toolName).sort()).toEqual(['native_large_read', 'native_load_modules'])
      expect(invocations.filter(entry => entry.invocation.callId === loaderCallId)).toHaveLength(1)
      expect(invocations.filter(entry => entry.invocation.callId === readCallId)).toHaveLength(1)
      expect(summaryRequests.length).toBeGreaterThan(0)
      expect(ordinaryRecoveryRequests).toHaveLength(1)
      const received = ordinaryRecoveryRequests[0]!
      expect(received.requestIndex).toBeGreaterThan(summaryRequests[0]!)
      expect(received.originalToolRoles).toBe(0)
      expect(received.loaderOriginalOutsideRecovery).toBe(false)
      expect(received.recovery).toMatchObject({ sessionId, inputId: currentInputId, source: 'Main-returned public tool results, supplied now; prior model receipt delivery is unproven' })
      expect(received.recovery.entries.find(entry => entry.callId === loaderCallId)).toMatchObject({ callId: loaderCallId, operationId: loaderReceipt!.operationId, messageId: loaderInvocation!.messageId, toolName: 'native_load_modules', summaryOnly: false, receipt: loaderReceipt })
      expect(received.recovery.entries.find(entry => entry.callId === readCallId)).toMatchObject({ summaryOnly: true })
      const compactionParts = finalMessages.flatMap(message => message.parts).filter((part): part is Record<string, unknown> => !!part && typeof part === 'object' && (part as { type?: string }).type === 'compaction')
      expect(compactionParts.some(part => part.overflow === true && part.auto === true)).toBe(true)
      expect(compactionParts.every(part => part.tail_start_id === undefined)).toBe(true)
      const summaries = finalMessages.filter(isInternalRuntimeMessage)
      expect(summaries.some(message => message.summary && message.parts.some(part => !!part && typeof part === 'object' && (part as { text?: string }).text === summaryText))).toBe(true)
      expect(summaryText).not.toContain((loaderReceipt!.result as { nonce: string }).nonce)
      expect(summaryText).not.toContain(loaderCallId)
      expect(finalMessages.at(-1)).toMatchObject({ role: 'assistant', completed: true })
      expect(finalMessages.at(-1)?.error).toBeUndefined()
      expect(JSON.stringify(finalMessages.at(-1)?.parts)).toContain((loaderReceipt!.result as { nonce: string }).nonce)
      expect(wire.every(request => Math.ceil(request.contextBytes / 2) + binding.maxOutputTokens + AGENT_CONTEXT_POLICY.reservedTokens <= binding.contextTokens)).toBe(true)
      expect(binding.contextTokens).toBe(65_536)
      expect(binding.maxOutputTokens).toBe(16_384)
      expect(AGENT_CONTEXT_POLICY.reservedTokens).toBe(1_024)
      status = 'Passed'
    } catch (error) {
      failure = { message: error instanceof Error ? error.message : String(error), ...(error instanceof Error ? { stack: error.stack } : {}) }
      throw error
    } finally {
      if (deadlineTimer) clearTimeout(deadlineTimer)
      const runtimeDiagnostics = runtime.diagnostics
      const originalFailure = failure
      let closeFailure: unknown
      await runtime.close().catch(error => { closeFailure = error; failure ??= { message: `Isolated runtime close: ${String(error)}` }; status = 'Failed' })
      const sourceFiles = ['RuntimeRecoveryContext.ts', 'OpenCodeRuntimeAdapter.ts', 'AgentModelGateway.ts', 'RuntimeRecoveryCompaction.native.test.ts']
      const sources = await Promise.all(sourceFiles.map(async file => ({ file: `apps/video-tool/src/main/creative/runtime/${file}`, sha256: sha256(await readFile(path.resolve('src/main/creative/runtime', file))) })))
      const logPath = path.join(profileDirectory, 'data/opencode/log/opencode.log')
      const log = await readFile(logPath, 'utf8').catch(error => `Log unavailable: ${String(error)}`)
      await writeFile(path.join(evidenceDirectory, 'runtime-relevant.log'), log.split(/\r?\n/u).filter(line => /compaction|context_budget_exceeded|stream error/u.test(line)).join('\n'))
      await writeFile(path.join(evidenceDirectory, 'proof.json'), JSON.stringify({ status, boundary, evidenceDirectory, profileDirectory, sessionId, oldInputId, currentInputId, runtimeVersion: OPENCODE_VERSION, sdkVersion, actualExeSha256, expectedExeSha256: OPENCODE_WINDOWS_EXE_SHA256, sources, contextPolicy: AGENT_CONTEXT_POLICY, outputBudget: binding.maxOutputTokens, currentContextBytesBeforeToolResults: currentContextBytes, largeReadTextBytes: currentTurnReadBytes, actualLocalAdmissionObservation: observation, wire, summaryRequests, ordinaryRecoveryRequests, toolInvocations: invocations, compactionParts: finalMessages.flatMap(message => message.parts).filter(part => !!part && typeof part === 'object' && (part as { type?: string }).type === 'compaction'), finalMessages, summaryFixture: { text: summaryText, keepsCurrentOriginalToolReceipt: false, suppliedUsage: { prompt_tokens: 120, completion_tokens: 40, total_tokens: 160 } }, runtimeDiagnostics, failure, verification: { officialRuntimeAdapterGateway: status, domainService: 'Unrun', packagedApp: 'Unrun', autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun' } }, null, 2))
      if (closeFailure && !originalFailure) throw closeFailure
    }
  }, 150_000)
})
