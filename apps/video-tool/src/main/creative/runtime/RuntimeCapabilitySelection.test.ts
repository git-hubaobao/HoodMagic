import { afterEach, describe, expect, it } from 'vitest'
import { AgentModelGateway, NATIVE_DISCOVERY_TOOLS } from './AgentModelGateway'
import type { RuntimeToolDefinition } from './contracts'

const gateways: AgentModelGateway[] = []
afterEach(async () => { await Promise.all(gateways.splice(0).map(gateway => gateway.close())) })
describe('unified native/Skill/MCP selection through the actual gateway', () => {
  it.each(['chat_completions', 'responses'] as const)('keeps a catalog above 128 bounded and replaces complete selected schemas in %s', async protocol => {
    const parameters = { type: 'object', properties: { payload: { type: 'object', properties: { value: { type: 'string', minLength: 2 } }, required: ['value'], additionalProperties: false } }, required: ['payload'], additionalProperties: false }
    const definitions: RuntimeToolDefinition[] = [
      ...NATIVE_DISCOVERY_TOOLS.map(name => ({ name, description: name, parameters: { type: 'object', properties: {}, additionalProperties: false } })),
      { name: 'canvas_read', description: 'Native reader', parameters, capability: { kind: 'native' } },
      { name: 'skill_frozen', description: 'Frozen enabled Skill', parameters, capability: { kind: 'skill', installationId: 'skill-one', version: '1', schemaHash: 'skill-schema' } },
      ...Array.from({ length: 150 }, (_, index) => ({ name: `ext_frozen_${index}`, description: 'Already authorized MCP binding', parameters, capability: { kind: 'mcp' as const, installationId: `mcp-${index}`, version: '1', schemaHash: `schema-${index}` } })),
    ]
    const calls: string[] = [], wires: Record<string, unknown>[] = []
    const gateway = new AgentModelGateway({ binding: { providerId: 'local', modelId: 'local', protocol, toolCallingVerified: true, maxOutputTokens: 1024, contextTokens: 65536 }, tools: { definitions, execute: async call => { calls.push(call.toolName); return { operationId: call.callId, state: 'read', targetRefs: [] } } }, moduleForTool: { canvas_read: 'canvas' }, transport: async request => { wires.push(request.body); return new Response('{}', { headers: { 'content-type': 'application/json' } }) } })
    gateways.push(gateway); await gateway.start(); gateway.registerSession('session')
    const post = (route: string, body: unknown) => fetch(gateway.connection.origin + route, { method: 'POST', headers: { authorization: `Bearer ${gateway.connection.token}`, 'x-hoodmagic-session-id': 'session', 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const wireTools = definitions.map(tool => protocol === 'responses' ? { type: 'function', name: tool.name, description: tool.description, parameters: tool.parameters } : { type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.parameters } })
    const model = async () => { const response = await post(protocol === 'responses' ? '/v1/responses' : '/v1/chat/completions', { model: 'creative-agent', [protocol === 'responses' ? 'input' : 'messages']: [{ role: 'user', content: 'Use the already authorized project capabilities.' }], tools: wireTools }); expect(response.status).toBe(200); await response.text() }
    const names = () => (wires.at(-1)!.tools as { name?: string; function?: { name: string } }[]).map(tool => tool.name ?? tool.function!.name)
    await model(); expect(names()).toEqual([...NATIVE_DISCOVERY_TOOLS])
    gateway.selectToolModules('session', ['canvas'], ['canvas_read']); await model(); expect(names()).toContain('canvas_read'); expect(names()).not.toContain('skill_frozen')
    gateway.selectToolModules('session', [], ['skill_frozen', 'ext_frozen_149']); await model(); expect(names()).toEqual([...NATIVE_DISCOVERY_TOOLS, 'skill_frozen', 'ext_frozen_149'])
    expect(JSON.stringify(wires.at(-1))).toContain('minLength'); expect(JSON.stringify(wires.at(-1))).toContain('additionalProperties')
    const response = await post('/tools/execute', { sessionId: 'session', messageId: 'message', callId: 'exact-call', toolName: 'ext_frozen_149', args: { payload: { value: 'authorized' } } }); expect(response.status).toBe(200); await response.text(); expect(calls).toEqual(['ext_frozen_149'])
    gateway.selectToolModules('session', ['canvas'], ['canvas_read']); await model(); expect(names()).toContain('canvas_read'); expect(names()).not.toContain('ext_frozen_149')
    expect(() => gateway.selectToolModules('session', [], ['ext_new_unaccepted'])).toThrow('registered tools')
  })
})
