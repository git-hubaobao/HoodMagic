import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentModelGateway } from './AgentModelGateway'
import type { AgentModelBinding, RuntimeToolInvocation, RuntimeToolReceipt } from './contracts'

const gateways: AgentModelGateway[] = []
afterEach(async () => { await Promise.all(gateways.splice(0).map(gateway => gateway.close())) })

async function setup(protocol: AgentModelBinding['protocol'], execute?: (invocation: RuntimeToolInvocation) => Promise<RuntimeToolReceipt>, overrides: Partial<AgentModelBinding> = {}) {
  const requests: Record<string, unknown>[] = [], admissions = new Set<string>(), calls: RuntimeToolInvocation[] = []
  const binding: AgentModelBinding = {
    providerId: 'local-provider', modelId: 'local-model', protocol, toolCallingVerified: true,
    maxOutputTokens: 1024, contextTokens: 32768,
    contextPolicy: { version: 1, source: 'conservative_application', contextTokens: 32768, reservedTokens: 1024, estimator: 'utf8_bytes_div_2' },
    ...overrides,
  }
  const gateway = new AgentModelGateway({
    binding,
    tools: { definitions: [{ name: 'native_load_modules', description: 'Select tools', parameters: { type: 'object' } }], execute: async invocation => {
      calls.push(invocation)
      return execute ? execute(invocation) : { operationId: `original-${invocation.callId}`, state: 'read', targetRefs: [], result: { selectedToolNames: ['native_goal_read', 'native_observe'], frozenRevision: 2 } }
    } },
    admitRequest: async fingerprint => { if (admissions.has(fingerprint)) return false; admissions.add(fingerprint); return true },
    transport: async request => { requests.push(request.body); return new Response('{}', { headers: { 'content-type': 'application/json' } }) },
  })
  gateways.push(gateway); await gateway.start()
  gateway.registerSession('session-a'); gateway.registerSession('session-b')
  const post = (route: string, body: unknown, sessionId = 'session-a') => fetch(gateway.connection.origin + route, {
    method: 'POST', headers: { authorization: `Bearer ${gateway.connection.token}`, 'content-type': 'application/json', 'x-hoodmagic-session-id': sessionId }, body: JSON.stringify(body),
  })
  const route = protocol === 'responses' ? '/v1/responses' : '/v1/chat/completions'
  const model = (text: string, sessionId = 'session-a', summary = false) => post(route, {
    model: 'creative-agent', ...(protocol === 'responses' ? { input: [{ role: 'user', content: text }] } : { messages: [{ role: 'user', content: text }] }),
    tools: summary ? [] : [{ type: 'function', ...(protocol === 'responses' ? { name: 'native_load_modules', parameters: { type: 'object' } } : { function: { name: 'native_load_modules', parameters: { type: 'object' } } }) }],
  }, sessionId)
  const invoke = async (callId: string, sessionId = 'session-a') => {
    const response = await post('/tools/execute', { sessionId, messageId: `message-${callId}`, callId, toolName: 'native_load_modules', args: { modules: [] } }, sessionId)
    expect(response.status).toBe(200)
    return response.json()
  }
  const overflow = async (sessionId = 'session-a') => {
    const response = await model('x'.repeat(100_000), sessionId)
    expect(response.status).toBe(413)
    expect(await response.json()).toMatchObject({ error: { code: 'context_length_exceeded' } })
  }
  return { gateway, requests, admissions, calls, model, invoke, overflow }
}

describe('Main recovery context after official runtime context overflow', () => {
  it.each(['chat_completions', 'responses'] as const)('restores confirmed original facts through %s summary and ordinary requests without calling the tool again', async protocol => {
    const { gateway, requests, admissions, calls, invoke, model, overflow } = await setup(protocol)
    gateway.beginInput('session-a', 'input-a')
    await invoke('loader-once')
    const ordinary = await model('Before overflow'); await ordinary.text()
    expect(JSON.stringify(requests[0])).not.toContain('original-loader-once')
    await overflow()
    expect(requests).toHaveLength(1); expect(admissions.size).toBe(1)
    const summary = await model('Summarize the older turn only', 'session-a', true); expect(summary.status).toBe(200); await summary.text()
    const resumed = await model('Continue the original goal'); expect(resumed.status).toBe(200); await resumed.text()
    for (const request of requests.slice(1)) {
      const wire = JSON.stringify(request)
      expect(wire).toContain('original-loader-once')
      expect(wire).toContain('loader-once')
      expect(wire).toContain('native_goal_read')
      expect(wire).toContain('input-a')
      const messages = (protocol === 'responses' ? request.input : request.messages) as { role?: string }[]
      expect(messages.filter(message => message.role === 'tool' || message.role === 'assistant')).toHaveLength(0)
    }
    expect(calls).toHaveLength(1)
    const duplicate = await model('Continue the original goal')
    expect(duplicate.status).toBe(400); expect(await duplicate.text()).toContain('submission_already_recorded')
    expect(requests).toHaveLength(3); expect(calls).toHaveLength(1)
  })

  it('isolates recovery facts by runtime session and clears them on the next input', async () => {
    const { gateway, requests, invoke, model, overflow } = await setup('chat_completions')
    gateway.beginInput('session-a', 'input-a'); gateway.beginInput('session-b', 'input-b')
    await invoke('a-only'); await overflow()
    const other = await model('Other session', 'session-b'); await other.text()
    expect(JSON.stringify(requests[0])).not.toContain('original-a-only')
    const current = await model('Original session'); await current.text()
    expect(JSON.stringify(requests[1])).toContain('original-a-only')
    gateway.beginInput('session-a', 'input-next')
    await overflow()
    const next = await model('Next input'); await next.text()
    expect(JSON.stringify(requests[2])).not.toContain('original-a-only')
    expect(gateway.inputObservation('session-a', 'input-next')).toMatchObject({ modelAdmissions: 1, toolInvocations: 0 })
  })

  it('includes the complete recovery projection in the frozen budget instead of silently dropping history to submit it', async () => {
    const { gateway, requests, admissions, calls, invoke, model, overflow } = await setup('chat_completions', async invocation => ({ operationId: `original-${invocation.callId}`, state: 'read', targetRefs: [], result: { originalPublicText: 'bounded public receipt '.repeat(240) } }), {
      maxOutputTokens: 256, contextTokens: 2048,
      contextPolicy: { version: 1, source: 'conservative_application', contextTokens: 2048, reservedTokens: 128, estimator: 'utf8_bytes_div_2' },
    })
    gateway.beginInput('session-a', 'input-a')
    await invoke('budgeted-receipt')
    const ordinary = await model('Fits before recovery'); expect(ordinary.status).toBe(200); await ordinary.text()
    await overflow()
    const exceeds = await model('Keep this original input')
    expect(exceeds.status).toBe(413); expect(await exceeds.text()).toContain('context_length_exceeded')
    expect(requests).toHaveLength(1); expect(admissions.size).toBe(1); expect(calls).toHaveLength(1)
    expect(JSON.stringify(requests[0])).not.toContain('original-budgeted-receipt')
  })

  it.each(['stop', 'new-input'] as const)('prevents an in-flight Main return from restoring retired facts after %s', async mode => {
    let release!: (receipt: RuntimeToolReceipt) => void, started!: () => void
    const began = new Promise<void>(resolve => { started = resolve })
    const { gateway, requests, invoke, model, overflow } = await setup('chat_completions', () => { started(); return new Promise(resolve => { release = resolve }) })
    gateway.beginInput('session-a', 'input-old')
    const pending = invoke('late-return'); await began
    if (mode === 'stop') gateway.endInput('session-a')
    else gateway.beginInput('session-a', 'input-new')
    release({ operationId: 'original-retired-operation', state: 'committed', targetRefs: [] })
    await pending
    if (mode === 'stop') {
      const retired = await model('A stopped input cannot continue')
      expect(retired.status).toBe(400); expect(await retired.text()).toContain('gateway_input_retired_before_submission')
      expect(requests).toHaveLength(0)
      return
    }
    await overflow()
    const next = await model('Continue new input'); await next.text()
    expect(JSON.stringify(requests)).not.toContain('original-retired-operation')
  })

  it.each(['stop', 'new-input'] as const)('rejects a queued old model request after %s before durable admission and keeps other sessions running', async mode => {
    const admitted: string[] = [], submitted: { body: Record<string, unknown>; runtimeInput?: { sessionId: string; inputId: string } }[] = []
    let release!: () => void
    const firstBody = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new TextEncoder().encode('first')); release = () => controller.close() } })
    const binding: AgentModelBinding = { providerId: 'local', modelId: 'local', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 1024, contextTokens: 32768 }
    const gateway = new AgentModelGateway({ binding, maxConcurrency: 1, tools: { definitions: [], execute: async () => { throw new Error('No tool is part of this model-queue proof.') } },
      admitRequest: async fingerprint => { admitted.push(fingerprint); return true },
      transport: async request => { submitted.push(request); return new Response(submitted.length === 1 ? firstBody : 'next') },
    })
    gateways.push(gateway); await gateway.start(); gateway.registerSession('owner'); gateway.registerSession('other')
    gateway.beginInput('owner', 'old-input'); gateway.beginInput('other', 'other-input')
    const send = (sessionId: string, text: string) => fetch(gateway.connection.origin + '/v1/chat/completions', { method: 'POST', headers: { authorization: `Bearer ${gateway.connection.token}`, 'content-type': 'application/json', 'x-hoodmagic-session-id': sessionId }, body: JSON.stringify({ model: 'creative-agent', messages: [{ role: 'user', content: text }] }) })
    const first = await send('other', 'Own the inference slot')
    const queued = send('owner', 'Original old-input body')
    // Read only the queue length to establish this exact race boundary. All
    // admissions and provider submissions are exercised over real loopback.
    await vi.waitFor(() => expect((gateway as unknown as { modelQueue: unknown[] }).modelQueue).toHaveLength(1))
    if (mode === 'stop') gateway.endInput('owner')
    else gateway.beginInput('owner', 'replacement-input')
    release(); await first.text()
    const retired = await queued
    expect(retired.status).toBe(400); expect(await retired.text()).toContain('gateway_input_retired_before_submission')
    expect(admitted).toHaveLength(1); expect(submitted).toHaveLength(1)
    expect(submitted[0]?.runtimeInput).toEqual({ sessionId: 'other', inputId: 'other-input' })
    if (mode === 'new-input') expect(gateway.inputObservation('owner', 'replacement-input')).toEqual({ sessionId: 'owner', inputId: 'replacement-input', modelAdmissions: 0, toolInvocations: 0, localRejections: [] })
    const other = await send('other', 'Still allowed'); expect(other.status).toBe(200); await other.text()
    expect(submitted).toHaveLength(2)
    expect(submitted[1]?.runtimeInput).toEqual({ sessionId: 'other', inputId: 'other-input' })
    expect(JSON.stringify(submitted)).not.toContain('Original old-input body')
  })

  it.each(['stop', 'new-input'] as const)('retains the original admission reservation but submits nothing when %s happens during its flush', async mode => {
    const ledger: string[] = [], submitted: unknown[] = []
    let release!: () => void, entered!: () => void
    const flushing = new Promise<void>(resolve => { entered = resolve })
    const barrier = new Promise<void>(resolve => { release = resolve })
    const binding: AgentModelBinding = { providerId: 'local', modelId: 'local', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 1024, contextTokens: 32768 }
    const gateway = new AgentModelGateway({ binding, tools: { definitions: [], execute: async () => { throw new Error('No native operation is dispatched.') } },
      admitRequest: async fingerprint => { ledger.push(fingerprint); entered(); await barrier; return true },
      transport: async request => { submitted.push(request); return new Response('Unexpected submission') },
    })
    gateways.push(gateway); await gateway.start(); gateway.registerSession('owner'); gateway.beginInput('owner', 'old-input')
    const responsePromise = fetch(gateway.connection.origin + '/v1/chat/completions', { method: 'POST', headers: { authorization: `Bearer ${gateway.connection.token}`, 'content-type': 'application/json', 'x-hoodmagic-session-id': 'owner' }, body: JSON.stringify({ model: 'creative-agent', messages: [{ role: 'user', content: 'Original body' }] }) })
    await flushing
    if (mode === 'stop') gateway.endInput('owner')
    else gateway.beginInput('owner', 'new-input')
    release()
    const response = await responsePromise
    expect(response.status).toBe(400); expect(await response.text()).toContain('gateway_input_retired_before_submission')
    expect(ledger).toHaveLength(1); expect(submitted).toHaveLength(0)
    if (mode === 'new-input') expect(gateway.inputObservation('owner', 'new-input')).toEqual({ sessionId: 'owner', inputId: 'new-input', modelAdmissions: 0, toolInvocations: 0, localRejections: [] })
    else expect(gateway.inputObservation('owner', 'old-input')).toMatchObject({ modelAdmissions: 0, localRejections: ['gateway_input_retired_before_submission'] })
  })
})
