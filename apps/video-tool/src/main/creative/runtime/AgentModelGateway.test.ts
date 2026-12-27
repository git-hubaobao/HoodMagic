import { afterEach, describe, expect, it, vi } from 'vitest'
import { Server } from 'node:http'
import { AgentModelGateway } from './AgentModelGateway'
import type { AgentModelBinding } from './contracts'
import { AGENT_CONTEXT_POLICY } from './AgentModelPolicy'

const binding: AgentModelBinding = { providerId: 'provider-main', modelId: 'real-model', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 1024, contextTokens: 32000 }
const gateways: AgentModelGateway[] = []
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(gateways.splice(0).map(g => g.close())) })
describe('Main Agent model gateway boundaries', () => {
  it('closes fetch-blocked ephemeral listeners before publishing a reachable authenticated gateway', async () => {
    // Simulate Windows assigning these addresses to otherwise real loopback
    // listeners. The gateway must retire each owned listener before retrying;
    // the last address comes from the real OS and is exercised through fetch.
    const forbidden = [1719, 1720, 1723, 4190, 6679]
    const actualAddress = Server.prototype.address
    let observed = 0
    vi.spyOn(Server.prototype, 'address').mockImplementation(function (this: Server) {
      const port = forbidden[observed++]
      return port === undefined ? actualAddress.call(this) : { address: '127.0.0.1', family: 'IPv4', port }
    })
    const { gateway, post, requests } = await setup()
    expect(observed).toBeGreaterThan(forbidden.length)
    expect(forbidden).not.toContain(Number(new URL(gateway.connection.origin).port))
    const response = await post('/v1/chat/completions', { model: 'creative-agent', messages: [{ role: 'user', content: 'safe listener' }] })
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('[DONE]')
    expect(requests).toHaveLength(1)
  })
  async function setup(protocol: AgentModelBinding['protocol'] = 'chat_completions', overrides: Partial<AgentModelBinding> = {}) {
    const requests: Record<string, unknown>[] = []; const admissions = new Set<string>()
    const gateway = new AgentModelGateway({ binding: { ...binding, protocol, ...overrides }, tools: { definitions: [{ name: 'read_project', description: 'read', parameters: { type: 'object' } }], execute: async invocation => ({ operationId: invocation.callId, state: 'committed', targetRefs: [] }) }, transport: async request => { requests.push(request.body); return new Response('data: {"tool_calls":[]}\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } }) }, admitRequest: async id => { if (admissions.has(id)) return false; admissions.add(id); return true } })
    gateways.push(gateway); await gateway.start(); gateway.registerSession('session-main')
    const { origin, token } = gateway.connection
    const post = (route: string, body: unknown, auth = token, session = 'session-main') => fetch(`${origin}${route}`, { method: 'POST', headers: { authorization: `Bearer ${auth}`, 'content-type': 'application/json', 'x-hoodmagic-session-id': session }, body: JSON.stringify(body) })
    return { gateway, requests, post, admissions }
  }
  it('keeps role/tool/schema/call identity and SSE bytes intact while resolving only the selected model', async () => {
    const { requests, post } = await setup()
    const body = { model: 'creative-agent', messages: [{ role: 'assistant', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'read_project', arguments: '{}' } }] }, { role: 'tool', tool_call_id: 'call_1', content: '{"revision":2}' }], tools: [{ type: 'function', function: { name: 'read_project', parameters: { type: 'object' } } }], stream: true }
    const result = await post('/v1/chat/completions', body)
    expect(result.status).toBe(200); expect(await result.text()).toContain('[DONE]')
    expect(requests[0]).toEqual({ ...body, model: 'real-model', max_tokens: 1024 })
  })
  it('rejects secrets/session spoofing, unknown tools, protocol switching and unbounded token requests', async () => {
    const { requests, post } = await setup()
    expect((await post('/v1/chat/completions', { model: 'creative-agent' }, 'wrong')).status).toBe(401)
    expect((await post('/v1/chat/completions', { model: 'creative-agent' }, undefined, 'other-project')).status).toBe(400)
    expect((await post('/v1/responses', { model: 'creative-agent' })).status).toBe(404)
    expect((await post('/v1/chat/completions', { model: 'other-model' })).status).toBe(400)
    expect((await post('/v1/chat/completions', { model: 'creative-agent', max_tokens: 999999 })).status).toBe(400)
    expect((await post('/tools/execute', { sessionId: 'session-main', messageId: 'message', callId: 'call', toolName: 'sql', args: {} })).status).toBe(400)
    expect((await post('/tools/execute', { sessionId: 'session-main', messageId: 'message', toolName: 'read_project', args: {} })).status).toBe(400)
    expect(requests).toHaveLength(0)
  })
  it('prevents upstream runtime retries from submitting the same possible paid request twice', async () => {
    const { requests, post } = await setup()
    const body = { model: 'creative-agent', messages: [{ role: 'user', content: 'same input' }] }
    const first = await post('/v1/chat/completions', body); await first.text()
    const repeated = await post('/v1/chat/completions', body)
    expect(repeated.status).toBe(400); expect(await repeated.text()).toContain('submission_already_recorded')
    expect(requests).toHaveLength(1)
  })
  it('injects the gateway tracked input into tool calls and ignores body input spoofing across successive inputs', async () => {
    const calls: unknown[] = []
    const gateway = new AgentModelGateway({ binding, tools: { definitions: [{ name: 'read_project', description: 'read', parameters: { type: 'object' } }], execute: async invocation => { calls.push(invocation); return { operationId: invocation.callId, state: 'read', targetRefs: [] } } }, transport: async () => { throw new Error('No model request is permitted by this identity test.') } })
    gateways.push(gateway); await gateway.start(); gateway.registerSession('session-main')
    const { origin, token } = gateway.connection
    const invoke = (callId: string) => fetch(`${origin}/tools/execute`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 'session-main', messageId: 'actual-model-message', callId, toolName: 'read_project', args: {}, inputId: 'model-claimed-input' }) })
    gateway.beginInput('session-main', 'main-input-one')
    expect((await invoke('one')).status).toBe(200)
    gateway.beginInput('session-main', 'main-input-two')
    expect((await invoke('two')).status).toBe(200)
    expect(calls).toEqual([
      { sessionId: 'session-main', messageId: 'actual-model-message', callId: 'one', toolName: 'read_project', args: {}, inputId: 'main-input-one' },
      { sessionId: 'session-main', messageId: 'actual-model-message', callId: 'two', toolName: 'read_project', args: {}, inputId: 'main-input-two' },
    ])
  })
  it('forwards Responses through the exact selected protocol', async () => {
    const { requests, post } = await setup('responses')
    const body = { model: 'creative-agent', input: [{ role: 'user', content: 'hi' }], tools: [{ type: 'function', name: 'read_project', parameters: { type: 'object' } }] }
    const result = await post('/v1/responses', body); await result.text()
    expect(requests[0]).toEqual({ ...body, model: 'real-model', max_output_tokens: 1024 })
  })
  it('normalizes runtime token fields to the selected connection field and never hides a second excessive limit', async () => {
    const { requests, post } = await setup('chat_completions', { tokenParameter: 'max_completion_tokens', maxOutputTokens: 1500 })
    const response = await post('/v1/chat/completions', { model: 'creative-agent', max_tokens: 1200, messages: [{ role: 'user', content: 'selected token field' }] })
    expect(response.status).toBe(200); await response.text()
    expect(requests[0]).toMatchObject({ max_completion_tokens: 1200 })
    expect(requests[0]).not.toHaveProperty('max_tokens')
    for (const invalid of [{ max_tokens: 1200, max_completion_tokens: 999999 }, { max_tokens: 1200, max_completion_tokens: 1400 }, { max_output_tokens: 1501 }]) {
      const rejected = await post('/v1/chat/completions', { model: 'creative-agent', ...invalid })
      expect(rejected.status).toBe(400)
    }
    expect(requests).toHaveLength(1)
  })
  it('rejects over-budget context and input before durable admission or upstream submission', async () => {
    const { requests, post } = await setup('chat_completions', { maxInputChars: 20, contextPolicy: { version: 1, source: 'conservative_application', contextTokens: 32000, reservedTokens: 1024, estimator: 'utf8_bytes_div_2' } })
    const prompt = await post('/v1/chat/completions', { model: 'creative-agent', messages: [{ role: 'user', content: 'a'.repeat(21) }] })
    expect(prompt.status).toBe(400); expect(await prompt.text()).toContain('agent_input_character_budget_exceeded')
    const context = await post('/v1/chat/completions', { model: 'creative-agent', messages: [{ role: 'tool', content: '中'.repeat(30000) }, { role: 'user', content: 'continue' }] })
    expect(context.status).toBe(413); expect(await context.json()).toMatchObject({ error: { code: 'context_length_exceeded', message: expect.stringContaining('agent_context_budget_exceeded') } })
    expect(requests).toHaveLength(0)
    const valid = await post('/v1/chat/completions', { model: 'creative-agent', messages: [{ role: 'user', content: 'continue' }] })
    expect(valid.status).toBe(200); await valid.text(); expect(requests).toHaveLength(1)
  })
  it('records exact input-scoped local rejection proof separately from model admissions and tool invocations', async () => {
    const { gateway, requests, post, admissions } = await setup('chat_completions', { maxInputChars: 20 })
    gateway.beginInput('session-main', 'first-input')
    const rejected = await post('/v1/chat/completions', { model: 'creative-agent', messages: [{ role: 'user', content: 'x'.repeat(21) }] })
    expect(rejected.status).toBe(400); await rejected.text()
    expect(gateway.inputObservation('session-main', 'first-input')).toEqual({ sessionId: 'session-main', inputId: 'first-input', modelAdmissions: 0, toolInvocations: 0, localRejections: ['agent_input_character_budget_exceeded'] })
    expect(requests).toHaveLength(0); expect(admissions.size).toBe(0)
    const valid = await post('/v1/chat/completions', { model: 'creative-agent', messages: [{ role: 'user', content: 'continue' }] }); await valid.text()
    const tool = await post('/tools/execute', { sessionId: 'session-main', messageId: 'message', callId: 'call', toolName: 'read_project', args: {} }); await tool.text()
    expect(gateway.inputObservation('session-main', 'first-input')).toMatchObject({ modelAdmissions: 1, toolInvocations: 1 })
    gateway.beginInput('session-main', 'next-input')
    expect(gateway.inputObservation('session-main', 'first-input')).toBeUndefined()
    expect(gateway.inputObservation('session-main', 'next-input')).toMatchObject({ modelAdmissions: 0, toolInvocations: 0, localRejections: [] })
  })
  it('never relabels a transport exception with a matching budget string as a trusted local rejection', async () => {
    const gateway = new AgentModelGateway({ binding, tools: { definitions: [], execute: async () => { throw new Error('unrun') } }, transport: async () => { throw new Error('agent_context_budget_exceeded') } })
    gateways.push(gateway); await gateway.start(); gateway.registerSession('main'); gateway.beginInput('main', 'input')
    const result = await fetch(gateway.connection.origin + '/v1/chat/completions', { method: 'POST', headers: { authorization: `Bearer ${gateway.connection.token}`, 'content-type': 'application/json', 'x-hoodmagic-session-id': 'main' }, body: JSON.stringify({ model: 'creative-agent', messages: [{ role: 'user', content: 'continue' }] }) })
    expect(result.status).toBe(400); expect(await result.json()).toEqual({ error: 'agent_context_budget_exceeded' })
    expect(gateway.inputObservation('main', 'input')).toMatchObject({ modelAdmissions: 1, localRejections: [] })
  })
  it('submits the full tool schema plus long business history with the effective application output budget', async () => {
    const { requests, post } = await setup('chat_completions', { configuredMaxOutputTokens: 32768, maxOutputTokens: 16384, tokenParameter: 'max_completion_tokens', contextTokens: AGENT_CONTEXT_POLICY.contextTokens, contextPolicy: AGENT_CONTEXT_POLICY, maxInputChars: 1500 })
    const body = { model: 'creative-agent', max_tokens: 16384, messages: [{ role: 'tool', content: 'Actual editable business object '.repeat(650) }, { role: 'user', content: 'Continue' }], tools: [{ type: 'function', function: { name: 'read_project', description: 'Production schema '.repeat(3600), parameters: { type: 'object' } } }] }
    expect(Buffer.byteLength(JSON.stringify(body))).toBeGreaterThan(80_000)
    const response = await post('/v1/chat/completions', body)
    expect(response.status).toBe(200); await response.text()
    expect(requests).toHaveLength(1)
    expect(requests[0]).toEqual({ ...body, model: 'real-model', max_tokens: undefined, max_completion_tokens: 16384 })
    expect(requests[0]).not.toHaveProperty('max_tokens')
  })
  it('holds the inference slot through stream EOF, cancels queued requests before admission, and releases on disconnect', async () => {
    const enc = new TextEncoder(); let submitted = 0; let admitted = 0
    const streams: ReadableStreamDefaultController<Uint8Array>[] = []
    const gateway = new AgentModelGateway({ binding, maxConcurrency: 1, tools: { definitions: [], execute: async () => { throw new Error('unreachable') } }, admitRequest: async () => { admitted++; return true }, transport: async ({ signal }) => {
      submitted++
      return new Response(new ReadableStream<Uint8Array>({ start(controller) { streams.push(controller); controller.enqueue(enc.encode('data: first\n\n')); signal.addEventListener('abort', () => { try { controller.error(new Error('fixture_abort')) } catch {} }, { once: true }) } }), { headers: { 'content-type': 'text/event-stream' } })
    } })
    gateways.push(gateway); await gateway.start(); gateway.registerSession('primary'); gateway.registerSession('worker')
    const { origin, token } = gateway.connection
    const post = (label: string, signal?: AbortSignal) => fetch(`${origin}/v1/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-hoodmagic-session-id': label === 'first' ? 'primary' : 'worker' }, body: JSON.stringify({ model: 'creative-agent', messages: [{ role: 'user', content: label }] }), ...(signal ? { signal } : {}) })
    const first = await post('first'); expect(submitted).toBe(1)
    const cancelled = new AbortController(); const second = post('second', cancelled.signal); const rejected = expect(second).rejects.toThrow()
    await new Promise(resolve => setTimeout(resolve, 30)); expect(submitted).toBe(1)
    cancelled.abort(); await rejected; await new Promise(resolve => setTimeout(resolve, 30)); expect(admitted).toBe(1)
    const thirdPromise = post('third'); await new Promise(resolve => setTimeout(resolve, 30)); expect(submitted).toBe(1)
    streams[0]!.close(); await first.text(); const third = await thirdPromise
    expect(submitted).toBe(2); expect(admitted).toBe(2)
    await third.body!.cancel()
    const fourth = await post('fourth'); expect(submitted).toBe(3); streams[2]!.close(); await fourth.text()
  })
})

it('replaces discovery and prior selections with the Main-issued worker catalog on the wire and at invocation', async () => {
  const names = ['canvas_read', 'canvas_apply', 'native_load_modules', 'harness_delegate', 'project_context', 'canvas_generate']
  const requests: Record<string, unknown>[] = []
  let restricted = false
  const execute = vi.fn(async () => ({ operationId: 'op', state: 'read', targetRefs: [] }))
  const gateway = new AgentModelGateway({ binding, moduleForTool: { canvas_read: 'canvas', canvas_apply: 'canvas', canvas_generate: 'canvas' },
    tools: { definitions: names.map(name => ({ name, description: name, parameters: { type: 'object' } })), execute,
      fixedToolNames: id => restricted && id === 'worker' ? ['canvas_read', 'canvas_apply'] : undefined },
    transport: async request => { requests.push(request.body); return new Response('data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } }) } })
  gateways.push(gateway); await gateway.start(); gateway.registerSession('worker')
  gateway.selectToolModules('worker', ['canvas'])
  restricted = true
  expect(() => gateway.selectToolModules('worker', ['canvas'])).toThrow()
  const { origin, token } = gateway.connection
  const post = (route: string, body: unknown) => fetch(`${origin}${route}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-hoodmagic-session-id': 'worker' }, body: JSON.stringify(body) })
  const tools = names.map(name => ({ type: 'function', function: { name, parameters: { type: 'object' } } }))
  const response = await post('/v1/chat/completions', { model: 'creative-agent', messages: [{ role: 'user', content: 'layout' }], tools })
  await response.text()
  expect(requests[0]?.tools).toEqual(tools.slice(0, 2))
  for (const toolName of names) await (await post('/tools/execute', { sessionId: 'worker', messageId: 'message', callId: toolName, toolName, args: {} })).text()
  expect(execute).toHaveBeenCalledTimes(2)
})
