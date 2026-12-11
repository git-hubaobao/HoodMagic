import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { AgentModelGateway } from './AgentModelGateway'
import { OpenCodeRuntimeAdapter, wrapNativeRuntimeToolSchema } from './OpenCodeRuntimeAdapter'
import type { AgentModelBinding, AgentModelTransport, RuntimeToolInvocation, RuntimeToolPort } from './contracts'

/**
 * Fixed, local comparison of loop plumbing only. B is intentionally a two-step
 * receipt-only experiment, not an adapter eligible for production selection.
 * Both transports are in memory; the actual gateway and pinned A runtime only
 * contact loopback. No provider or product profile is read.
 */
const model: AgentModelBinding = { providerId: 'comparison-fixture', modelId: 'comparison-model', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 512, contextTokens: 32000 }
const definition = { name: 'compare_receipt', description: 'Record only the isolated comparison receipt.', parameters: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'], additionalProperties: false } }
const fixtureTitle = 'Opt-19 fixture'
const marker = 'HOODMAGIC_OPT19_LOCAL_FIXTURE'
const prompt = marker + ': call compare_receipt once with title Opt-19 fixture, then acknowledge its exact receipt.'
const resultText = 'Compared the isolated receipt.'
const inputId = 'msg_opt19_fixture_1'
const receiptId = 'opt19-local-receipt'
type ToolCall = { index: number; id: string; type: 'function'; function: { name: string; arguments: string } }
type Chunk = { choices: readonly { delta: { content?: string; tool_calls?: ToolCall[] }; finish_reason: string | null }[] }

function fixture() {
  const requests: { at: number; bytes: number; kind: 'tool_request' | 'tool_result' | 'auxiliary' }[] = []
  const calls: RuntimeToolInvocation[] = []
  const toolPort: RuntimeToolPort = {
    definitions: [definition],
    async execute(invocation) {
      expect(invocation.inputId).toBe(inputId)
      expect(invocation.toolName).toBe(definition.name)
      expect(invocation.args).toEqual({ title: fixtureTitle })
      if (calls.length) throw new Error('comparison_fixture_duplicate_effect')
      calls.push(invocation)
      return { operationId: receiptId, state: 'committed', targetRefs: [] }
    },
  }
  const transport: AgentModelTransport = async ({ binding, body, signal }) => {
    expect(binding).toEqual(model)
    expect(body.model).toBe(model.modelId)
    signal.throwIfAborted()
    const tools = body.tools as readonly { function?: { name?: string; parameters?: { properties?: { input?: unknown } } } }[] | undefined
    const messages = (body.messages ?? []) as readonly { role: string; content?: unknown }[]
    const selected = tools?.find(tool => tool.function?.name === definition.name)
    const toolResult = messages.find(message => message.role === 'tool' && JSON.stringify(message.content).includes(receiptId))
    const kind = selected ? toolResult ? 'tool_result' : 'tool_request' : 'auxiliary'
    requests.push({ at: performance.now(), bytes: Buffer.byteLength(JSON.stringify(body)), kind })
    const call = { index: 0, type: 'function', id: 'call_opt19_fixture', function: { name: definition.name, arguments: JSON.stringify(selected?.function?.parameters?.properties?.input ? { input: { title: fixtureTitle } } : { title: fixtureTitle }) } }
    if (!body.stream) return Response.json({ id: 'opt19-aux', object: 'chat.completion', created: 1, model: body.model, choices: [{ index: 0, message: { role: 'assistant', content: 'Local comparison' }, finish_reason: 'stop' }] })
    const frames = [
      { choices: [{ index: 0, delta: kind === 'tool_request' ? { role: 'assistant', tool_calls: [call] } : { role: 'assistant', content: kind === 'tool_result' ? resultText : 'Local comparison' }, finish_reason: null }] },
      { choices: [{ index: 0, delta: {}, finish_reason: kind === 'tool_request' ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 } },
    ]
    const stream = frames.map(frame => 'data: ' + JSON.stringify({ id: 'opt19-local', object: 'chat.completion.chunk', created: 1, model: body.model, ...frame }) + '\n\n').join('') + 'data: [DONE]\n\n'
    return new Response(stream, { headers: { 'content-type': 'text/event-stream' } })
  }
  return { toolPort, transport, calls, requests }
}
type Trace = ReturnType<typeof fixture>
const summarize = (trace: Trace, start: number, ready: number, submitted: number, settled: number) => ({
  startupMs: ready - start,
  firstModelRequestMs: (trace.requests.find(request => request.kind !== 'auxiliary')?.at ?? submitted) - submitted,
  turnMs: settled - submitted, modelRequests: trace.requests.length,
  requestBytes: trace.requests.reduce((sum, request) => sum + request.bytes, 0),
  modelRequestsByKind: trace.requests.map(request => request.kind), toolReceipts: trace.calls.length,
})

/** A deliberately closed comparator: no routing, no retry, at most two model
 * admissions, no callbacks, and exactly one fixture-only tool can run. */
async function runMainProbe() {
  const trace = fixture()
  const gateway = new AgentModelGateway({ binding: model, transport: trace.transport, tools: trace.toolPort, maxConcurrency: 1 })
  const start = performance.now(), sessionId = 'opt19-local-session'
  try {
    await gateway.start()
    const ready = performance.now()
    gateway.registerSession(sessionId)
    await gateway.prepareInput(sessionId, inputId)
    const { origin, token } = gateway.connection
    const post = async (route: '/v1/chat/completions' | '/tools/execute', body: unknown) => {
      const response = await fetch(origin + route, { method: 'POST', signal: AbortSignal.timeout(5000), headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', 'x-opencode-session-id': sessionId }, body: JSON.stringify(body) })
      if (!response.ok) throw new Error('comparison_fixture_gateway_refused:' + response.status)
      return response
    }
    const tools = [{ type: 'function', function: { ...definition, parameters: { type: 'object', properties: wrapNativeRuntimeToolSchema(definition.parameters), required: ['input'] } } }]
    const user = { role: 'user', content: prompt }
    const complete = async (messages: readonly unknown[]) => {
      const response = await post('/v1/chat/completions', { model: 'creative-agent', stream: true, messages, tools })
      const text = await response.text()
      return text.split(/\r?\n/u).filter(line => line.startsWith('data: ') && line !== 'data: [DONE]').map(line => JSON.parse(line.slice(6)) as Chunk)
    }
    const submitted = performance.now(), first = await complete([user])
    const calls = first.flatMap(chunk => chunk.choices.flatMap(choice => choice.delta.tool_calls ?? []))
    const call = calls[0]
    if (calls.length !== 1 || !call || call.function.name !== definition.name) throw new Error('comparison_fixture_unexpected_tool')
    const args = JSON.parse(call.function.arguments) as { input: unknown }
    const receipt = await (await post('/tools/execute', { sessionId, messageId: 'opt19-assistant', callId: call.id, toolName: definition.name, args: args.input })).json()
    const second = await complete([user, { role: 'assistant', tool_calls: [call] }, { role: 'tool', tool_call_id: call.id, content: JSON.stringify(receipt) }])
    const text = second.flatMap(chunk => chunk.choices.map(choice => choice.delta.content ?? '')).join('')
    const settled = performance.now()
    expect(trace.calls).toHaveLength(1)
    expect(trace.requests.map(request => request.kind)).toEqual(['tool_request', 'tool_result'])
    expect(text).toBe(resultText)
    return summarize(trace, start, ready, submitted, settled)
  } finally {
    gateway.endInput(sessionId)
    await gateway.close()
  }
}

describe('OPT-19 isolated runtime loop comparison', () => {
  it('proves the test-only Main loop calls the shared gateway on the same input', async () => {
    expect(await runMainProbe()).toMatchObject({ modelRequests: 2, toolReceipts: 1 })
  }, 12_000)

  const executablePath = process.env.HOODMAGIC_OPENCODE_EXE
  it.skipIf(!executablePath || process.platform !== 'win32')('captures a paired pinned-OpenCode versus local Main baseline', async () => {
    const output = path.resolve(process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT ?? '../../output/creative-harness-opt19')
    const parent = path.resolve('../../tmp/creative-opt19')
    await mkdir(parent, { recursive: true })
    const profileDirectory = await mkdtemp(path.join(parent, 'profile-')), trace = fixture()
    const runtime = new OpenCodeRuntimeAdapter({ executablePath: executablePath!, profileDirectory, binding: model, transport: trace.transport, tools: trace.toolPort, maxConcurrency: 1 })
    const start = performance.now()
    let pinned: ReturnType<typeof summarize>
    try {
      await runtime.start()
      const ready = performance.now(), sessionId = await runtime.createSession({ title: 'Local comparison' })
      const submitted = performance.now(), messages = await runtime.send(sessionId, prompt, inputId)
      const settled = performance.now()
      expect(messages.some(message => message.role === 'assistant' && message.completed && !message.error && JSON.stringify(message.parts).includes(resultText))).toBe(true)
      expect(trace.calls).toHaveLength(1)
      expect(trace.requests.some(request => request.kind === 'tool_result')).toBe(true)
      pinned = summarize(trace, start, ready, submitted, settled)
    } finally { await runtime.close() }
    const main = await runMainProbe()
    await mkdir(output, { recursive: true })
    await writeFile(path.join(output, 'opt19-local-loop-baseline.json'), JSON.stringify({
      boundary: 'One synthetic chat-completions receipt-only turn through the actual Main gateway; no vendor, production project, paid media, provider credential, or external tool invocation.',
      comparison: 'Pinned OpenCode versus test-only bounded Main loop. Adapter startup overhead is deliberately counted; request bytes include any auxiliary requests. Single sample is descriptive, not a performance trend or rollout recommendation.',
      excluded: ['native business commit and restart recovery', 'permissions and human approval parity', 'multi-session stop', 'compaction', 'supplement/steering'],
      pinned, main,
    }, null, 2))
  }, 40_000)
})
