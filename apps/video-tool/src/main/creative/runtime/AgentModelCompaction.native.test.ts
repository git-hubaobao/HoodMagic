import { describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { OpenCodeRuntimeAdapter } from './OpenCodeRuntimeAdapter'
import { AGENT_CONTEXT_POLICY, assertAgentModelInputBudget } from './AgentModelPolicy'
import { AgentInputRejectedBeforeSubmitError } from './AgentModelInputOutcome'
import { CreativeConversationProjection } from '../CreativeConversationProjection'
import type { AgentModelBinding } from './contracts'
import { isInternalRuntimeMessage } from './contracts'
import { runtimeConversationOwnership } from './RuntimeConversationOwnership'

const executable = process.env.HOODMAGIC_OPENCODE_EXE
const output = path.resolve('../../output/creative-assistant-ux-2026-11-09')
const binding: AgentModelBinding = { providerId: 'local-budget-proof', modelId: 'local-scripted-model', protocol: 'chat_completions', tokenParameter: 'max_completion_tokens', toolCallingVerified: true, configuredMaxOutputTokens: 32768, maxOutputTokens: 16384, contextTokens: AGENT_CONTEXT_POLICY.contextTokens, contextPolicy: AGENT_CONTEXT_POLICY }
async function profile() {
  const parent = path.resolve('../../tmp/creative-runtime/context-budget-final8')
  await mkdir(parent, { recursive: true }); return mkdtemp(path.join(parent, 'profile-'))
}
function completion(body: Record<string, unknown>, content: string) {
  const base = { id: 'local_budget_proof', created: 1, model: body.model }
  const usage = { prompt_tokens: 120, completion_tokens: 40, total_tokens: 160 }
  if (!body.stream) return Response.json({ ...base, object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage })
  return new Response([
    `data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }] })}\n\n`,
    `data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage })}\n\n`,
    'data: [DONE]\n\n',
  ].join(''), { headers: { 'content-type': 'text/event-stream' } })
}

describe.skipIf(!executable)('official runtime with Main context admission and local model protocol', () => {
  it('compacts real growing history after a local 413 without raising the real budget or trusting fixture usage', async () => {
    const profileDirectory = await profile(), requests: { toolCount: number; messageCount: number; contextBytes: number; outputTokens: number; compactionSystem?: string }[] = []
    const visible: { messageId: string; text: string; final: boolean }[] = [], internalEventIds = new Set<string>(), controller = new AbortController()
    const projection = new CreativeConversationProjection(async value => { if (value.kind === 'text') visible.push(value) }, 5)
    const definitions = Array.from({ length: 116 }, (_, index) => ({ name: `native_tool_${index}`, description: 'Read and modify one real Main object with exact revision. '.repeat(5), parameters: { type: 'object', properties: { objectId: { type: 'string' } }, required: ['objectId'], additionalProperties: false } }))
    const runtime = new OpenCodeRuntimeAdapter({ executablePath: executable!, profileDirectory, binding, tools: { definitions, execute: async () => { throw new Error('No tool execution is requested by this text-only protocol fixture.') } }, transport: async ({ body }) => {
      assertAgentModelInputBudget(body, binding, binding.maxOutputTokens)
      const tools = Array.isArray(body.tools) ? body.tools : [], messages = Array.isArray(body.messages) ? body.messages : []
      const contextBytes = Buffer.byteLength(JSON.stringify({ messages: body.messages, tools: body.tools, input: body.input, instructions: body.instructions }))
      requests.push({ toolCount: tools.length, messageCount: messages.length, contextBytes, outputTokens: Number(body.max_completion_tokens), ...(tools.length === 0 && contextBytes > 20_000 ? { compactionSystem: JSON.stringify(messages.filter((message: { role?: string }) => message.role === 'system')).slice(0, 1000) } : {}) })
      if (requests.length > 40) throw new Error('Local test request ceiling reached; no external supplier is involved.')
      return completion(body, tools.length ? 'Retained editable history. '.repeat(260) : 'Compacted conversation: retain the user intent and exact object references. No object was edited.')
    } })
    let observer: Promise<void> | undefined
    try {
      await runtime.start()
      observer = (async () => { for await (const event of runtime.events(controller.signal)) {
        const info = (event.payload as { properties?: { info?: { id?: string; summary?: boolean; mode?: string; agent?: string } } }).properties?.info
        if (event.type === 'message.updated' && info?.id && isInternalRuntimeMessage(info)) internalEventIds.add(info.id)
        await projection.accept(event)
      } })()
      const sessionId = await runtime.createSession({ title: 'Long history budget regression' })
      for (let index = 0; index < 12; index++) {
        const messages = await runtime.send(sessionId, `History request ${index}: discuss this draft without editing any native object.`, `msg_budget_history_${index}`)
        expect(messages.at(-1)).toMatchObject({ role: 'assistant', completed: true })
        expect(messages.at(-1)!.error).toBeUndefined()
        await projection.reconcile(sessionId, messages)
      }
      // The fixed runtime folds a compaction transcript into a bounded pair of
      // system/user messages. Count its large tool-free summary request, not
      // its number of messages or the separate tiny title request.
      const compactions = requests.filter(request => request.toolCount === 0 && request.contextBytes > 20_000)
      expect(compactions.length).toBeGreaterThan(0)
      expect(requests.filter(request => request.toolCount === 116).length).toBe(12)
      expect(requests.every(request => Math.ceil(request.contextBytes / 2) + binding.maxOutputTokens + AGENT_CONTEXT_POLICY.reservedTokens <= binding.contextTokens)).toBe(true)
      const messages = await runtime.messages(sessionId), summaries = messages.filter(isInternalRuntimeMessage)
      expect(summaries.length).toBe(compactions.length)
      expect(summaries.every(message => message.summary === true && message.agent === 'compaction' && message.mode === 'compaction')).toBe(true)
      // GET and the real SSE subscription retain the same trusted identities;
      // neither streaming nor snapshot calibration may publish their content.
      for (let attempt = 0; attempt < 100 && internalEventIds.size < summaries.length; attempt++) await new Promise(resolve => setTimeout(resolve, 10))
      await projection.flush()
      expect(internalEventIds.size).toBe(summaries.length)
      expect(visible.some(message => summaries.some(summary => summary.id === message.messageId))).toBe(false)
      expect(visible.some(message => message.text.includes('Compacted conversation:'))).toBe(false)
      expect(new Set(visible.filter(message => message.final).map(message => message.messageId)).size).toBe(12)
      const ownership = runtimeConversationOwnership(messages, new Map(Array.from({ length: 12 }, (_, index) => [`msg_budget_history_${index}`, `turn_${index}`])))
      const publicFinalIds = new Set(visible.filter(message => message.final).map(message => message.messageId))
      expect(ownership.owned.filter(value => publicFinalIds.has(value.message.id))).toHaveLength(12)
      expect(ownership.aliases.size).toBe(compactions.length)
      for (const cloneId of ownership.aliases.keys()) expect(ownership.owned.some(value => value.message.parentId === cloneId && value.message.completed)).toBe(true)
      await mkdir(output, { recursive: true })
      await writeFile(path.join(output, 'backend-context-compaction-native-proof.json'), JSON.stringify({ status: 'Passed', boundary: 'Pinned official OpenCode 1.19.5 + SDK + actual authenticated Main Gateway; scripted local protocol deliberately reports constant usage120/40. No packaged App or paid provider.', profileDirectory, sessionId, inputCount: 12, suppliedUsage: { input: 120, output: 40 }, contextPolicy: AGENT_CONTEXT_POLICY, outputBudget: binding.maxOutputTokens, requests, compactions: compactions.length, toolExecutions: 0 }, null, 2))
      await writeFile(path.join(output, 'backend-compaction-reconnect-final8-native-proof.json'), JSON.stringify({ status: 'Passed', boundary: 'Actual pinned official runtime + production Main adapter/Gateway, identity ownership helper and public projection. Local scripted protocol, no packaged App, external supplier or paid call. Actual forced HTTP response loss is covered separately by Main integration and the root-owned package helper.', profileDirectory, sessionId, explicitInputCount: 12, compactions: compactions.length, trustedGetSummaries: summaries.map(message => ({ id: message.id, parentId: message.parentId, summary: message.summary, mode: message.mode, agent: message.agent })), trustedSseSummaryIds: [...internalEventIds], cloneAliases: [...ownership.aliases].map(([inputId, turnId]) => ({ inputId, turnId })), ownedPublicFinalMessages: ownership.owned.filter(value => publicFinalIds.has(value.message.id)).map(value => ({ messageId: value.message.id, parentId: value.message.parentId, turnId: value.turnId })), publicFinalMessageIds: [...publicFinalIds], summaryPublished: false, ordinaryRepliesPreserved: true }, null, 2))
    } finally { controller.abort(); await observer?.catch(() => undefined); await projection.flush(); await runtime.close() }
  }, 180_000)

  it('persists an exact local zero-admission rejection and never resubmits that original runtime input', async () => {
    const profileDirectory = await profile(); let modelAdmissions = 0
    const runtime = new OpenCodeRuntimeAdapter({ executablePath: executable!, profileDirectory, binding: { ...binding, maxInputChars: 20 }, tools: { definitions: [], execute: async () => { throw new Error('unrun') } }, transport: async ({ body }) => { modelAdmissions++; return completion(body, 'Unexpected supplier request') } })
    try {
      const sessionId = await runtime.createSession({ title: 'Known local rejection' }), inputId = 'msg_known_local_input'
      const error = await runtime.send(sessionId, 'x'.repeat(200), inputId).catch(error => error)
      expect(error).toBeInstanceOf(AgentInputRejectedBeforeSubmitError)
      expect(error.observation).toEqual({ sessionId, inputId, modelAdmissions: 0, toolInvocations: 0, localRejections: expect.arrayContaining(['agent_input_character_budget_exceeded']) })
      const persisted = (await readFile(path.join(profileDirectory, 'input-local-rejections.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line))
      expect(persisted).toHaveLength(1); expect(persisted[0]).toMatchObject({ state: 'rejected_before_submit', sessionId, inputId, modelAdmissions: 0, toolInvocations: 0 })
      await runtime.send(sessionId, 'x'.repeat(200), inputId)
      expect(modelAdmissions).toBe(0)
      await mkdir(output, { recursive: true }); await writeFile(path.join(output, 'backend-context-local-rejection-native-proof.json'), JSON.stringify({ status: 'Passed', boundary: 'Pinned official runtime + SDK + production Gateway local rejection; no provider submission, packaged UI or paid calls.', profileDirectory, persisted, modelAdmissions, originalInputWasNotReplayed: true }, null, 2))
    } finally { await runtime.close() }
  }, 120_000)

  it('preserves a supplier error with the same local-looking code as an admitted outcome across restart', async () => {
    const profileDirectory = await profile(); let modelAdmissions = 0
    const runtime = new OpenCodeRuntimeAdapter({ executablePath: executable!, profileDirectory, binding, tools: { definitions: [], execute: async () => { throw new Error('unrun') } }, transport: async () => {
      modelAdmissions++
      return Response.json({ error: { message: 'agent_input_character_budget_exceeded', type: 'invalid_request_error', code: 'agent_input_character_budget_exceeded' } }, { status: 400 })
    } })
    try {
      const sessionId = await runtime.createSession({ title: 'Supplier error cannot impersonate Main rejection' }), inputId = 'msg_supplier_budget_error'
      const messages = await runtime.send(sessionId, 'Short input.', inputId)
      expect(messages.some(message => message.error)).toBe(true)
      expect(modelAdmissions).toBeGreaterThan(0)
      await expect(readFile(path.join(profileDirectory, 'input-local-rejections.jsonl'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
      const previous = modelAdmissions
      await runtime.close(); await runtime.start(); await runtime.listSessions()
      await runtime.send(sessionId, 'Short input.', inputId)
      expect(modelAdmissions).toBe(previous)
      await mkdir(output, { recursive: true }); await writeFile(path.join(output, 'backend-context-supplier-error-native-proof.json'), JSON.stringify({ status: 'Passed', boundary: 'Real pinned runtime/Gateway with an admitted local supplier 400. Same code is not Main local rejection proof. No paid calls.', profileDirectory, sessionId, inputId, modelAdmissions, noKnownLocalRejectionProof: true, restartDoesNotReplay: true }, null, 2))
    } finally { await runtime.close() }
  }, 120_000)
})
