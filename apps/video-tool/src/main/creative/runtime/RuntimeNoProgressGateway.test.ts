import { afterEach, describe, expect, it } from 'vitest'
import { AgentModelGateway } from './AgentModelGateway'
import { RuntimeToolLoopGuard, runtimeProgressHash } from './RuntimeToolLoopGuard'
import { AGENT_CONTEXT_POLICY } from './AgentModelPolicy'
import type { AgentProtocol, RuntimeProgressState } from './contracts'

const gateways: AgentModelGateway[] = []
afterEach(async () => { for (const gateway of gateways.splice(0)) await gateway.close() })
const tools = [{ name: 'canvas_read', description: 'Read exact editable Canvas.', parameters: { type: 'object', properties: {} }, nativeEntry: 'read', access: 'read' as const }]
const result = { id: 'canvas', revision: 1, nodes: [], edges: [] }
const repeated = (guard: RuntimeToolLoopGuard, count: number) => { for (let index = 0; index < count; index++) guard.returned({ sessionId: 'session', inputId: 'input', messageId: `m-${index}`, callId: `c-${index}`, toolName: 'canvas_read', args: {} }, { operationId: `o-${index}`, state: 'read', targetRefs: [], result }, tools[0]) }
async function setup(protocol: AgentProtocol, options: { commit?: 'pending' | 'refused'; abortFails?: boolean; held?: { entered(): void; release: Promise<void> } } = {}) {
  const states: RuntimeProgressState[] = [], requests: Record<string, unknown>[] = [], order: string[] = []
  const gateway = new AgentModelGateway({
    binding: { providerId: 'fixture', modelId: 'fixture', protocol, toolCallingVerified: true, maxOutputTokens: 1024, contextTokens: AGENT_CONTEXT_POLICY.contextTokens, contextPolicy: AGENT_CONTEXT_POLICY },
    tools: { definitions: tools, execute: async invocation => {
      if (invocation.callId === 'held' && options.held) { options.held.entered(); await options.held.release; return { operationId: invocation.callId, state: 'outcome_unknown', targetRefs: [] } }
      return { operationId: invocation.callId, state: 'read', targetRefs: [], result }
    } },
    transport: async request => { order.push('transport'); requests.push(request.body); return new Response('data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } }) },
    progress: { persist: async (_sessionId, _inputId, state) => { states.push(state); order.push(`persist-${state.phase}${state.correction?.transportedAt ? '-transported' : ''}`) }, commitStop: async proof => {
      order.push('commit'); expect(states.at(-1)?.phase).toBe('stopping'); expect(runtimeProgressHash(states.at(-1))).toBe(proof.stateHash)
      if (options.commit === 'pending') return new Promise(() => {})
      return options.commit === 'refused' ? undefined : { operationId: 'durable-main-stop', revision: 1 }
    } },
    onInputFrozen: async () => { order.push('abort'); if (options.abortFails) throw new Error('fixture_abort_unconfirmed') },
  })
  gateways.push(gateway); await gateway.start(); gateway.registerSession('session'); gateway.beginInput('session', 'input')
  const post = (route: string, body: unknown) => fetch(`${gateway.connection.origin}${route}`, { method: 'POST', headers: { authorization: `Bearer ${gateway.connection.token}`, 'content-type': 'application/json', 'x-hoodmagic-session-id': 'session' }, body: JSON.stringify(body) })
  const read = async (index: number) => { const response = await post('/tools/execute', { sessionId: 'session', messageId: `message-${index}`, callId: `call-${index}`, toolName: 'canvas_read', args: {} }); expect(response.status).toBe(200); await response.text() }
  const model = (content: string) => post(protocol === 'responses' ? '/v1/responses' : '/v1/chat/completions', { model: 'creative-agent', [protocol === 'responses' ? 'input' : 'messages']: [{ role: 'user', content }] })
  return { gateway, states, requests, order, post, read, model }
}

describe('real gateway correction transport, persistence and bounded input retirement', () => {
  it.each(['chat_completions', 'responses'] as const)('requires actual %s transport and the persisted stopping hash before Main commit', async protocol => {
    const { gateway, states, requests, order, read, model } = await setup(protocol)
    for (let index = 0; index < 3; index++) await read(index)
    const denied = await model('too-large'.repeat(200_000)); expect(denied.status).toBe(413); await denied.text()
    expect(requests).toHaveLength(0); expect(states.at(-1)?.correction?.transportedAt).toBeUndefined()
    const accepted = await model('Read-only goal. Answer from the native facts.'); expect(accepted.status).toBe(200); await accepted.text()
    expect(JSON.stringify(requests[0])).toContain('HOODMAGIC_MAIN_NO_PROGRESS_CORRECTION_V1')
    expect(order.indexOf('transport')).toBeLessThan(order.indexOf('persist-active-transported'))
    await read(4); await read(5)
    expect(await gateway.inputSettlement('session', 'input')).toMatchObject({ commit: { operationId: 'durable-main-stop' } })
    expect(order.indexOf('persist-stopping-transported')).toBeLessThan(order.indexOf('commit')); expect(order.indexOf('commit')).toBeLessThan(order.indexOf('abort'))
    const retired = await model('old prompt must not infer again'); expect(retired.status).toBe(400); expect(await retired.text()).toContain('gateway_input_retired_before_submission')
    await gateway.prepareInput('session', 'next-input'); expect(gateway.inputObservation('session', 'next-input')).toBeDefined()
  })

  it('keeps a refused Main commit unknown without producing a safe stop receipt', async () => {
    const { gateway, read, model } = await setup('responses', { commit: 'refused' })
    for (let index = 0; index < 3; index++) await read(index)
    await (await model('actual correction')).text(); await read(4); await read(5)
    expect(await gateway.inputSettlement('session', 'input')).toEqual({ unknown: true })
  })

  it('bounds an unresolved durable stop callback and preserves uncertainty', async () => {
    const { gateway, read, model, order } = await setup('responses', { commit: 'pending' })
    for (let index = 0; index < 3; index++) await read(index)
    await (await model('actual correction')).text(); await read(4); await read(5)
    const start = Date.now(); expect(await gateway.inputSettlement('session', 'input')).toEqual({ unknown: true }); expect(Date.now() - start).toBeLessThan(6500); expect(order.at(-1)).toBe('abort')
  }, 10_000)

  it('does not give a surviving old prompt the next input identity when SDK abort fails', async () => {
    const { gateway, read, model } = await setup('chat_completions', { abortFails: true })
    for (let index = 0; index < 3; index++) await read(index)
    await (await model('actual correction')).text(); await read(4); await read(5)
    expect(await gateway.inputSettlement('session', 'input')).toEqual({ unknown: true })
    await expect(gateway.prepareInput('session', 'next-input')).rejects.toMatchObject({ code: 'runtime_input_retirement_unconfirmed', outcome: 'not_executed' })
    expect(gateway.inputObservation('session', 'next-input')).toBeUndefined()
  })

  it('drains an already started late unknown tool without signing a stop proof', async () => {
    let entered!: () => void, release!: () => void
    const started = new Promise<void>(resolve => { entered = resolve }), wait = new Promise<void>(resolve => { release = resolve })
    const { gateway, read, post, model, states, order } = await setup('responses', { held: { entered, release: wait } })
    for (let index = 0; index < 3; index++) await read(index)
    await (await model('actual correction')).text()
    const late = post('/tools/execute', { sessionId: 'session', messageId: 'held-message', callId: 'held', toolName: 'canvas_read', args: {} }); await started
    await read(4); await read(5)
    for (let index = 0; index < 100 && !states.some(state => state.phase === 'stopping'); index++) await new Promise(resolve => setTimeout(resolve, 5))
    expect(states.some(state => state.phase === 'stopping')).toBe(true)
    expect(order).not.toContain('commit'); release(); expect((await late).status).toBe(200)
    expect(await gateway.inputSettlement('session', 'input')).toEqual({ unknown: true }); expect(order).not.toContain('commit')
    expect(states.at(-1)?.phase).toBe('unconfirmed')
  })

  it('restores the exact progress identity without treating a prepared correction as transported', async () => {
    const { gateway, model, states } = await setup('responses')
    const guard = new RuntimeToolLoopGuard('session', 'input'); repeated(guard, 3)
    gateway.beginInput('session', 'input', guard.snapshot())
    expect(await gateway.inputSettlement('session', 'input')).toBeUndefined()
    await (await model('restored original goal')).text()
    expect(states.at(-1)?.correction).toMatchObject({ factsHash: guard.snapshot().correction?.factsHash, protocol: 'responses' })
  })
})
