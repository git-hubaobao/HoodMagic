import {afterEach,describe,expect,it,vi} from 'vitest'
import {AgentModelGateway,NATIVE_DISCOVERY_TOOLS,NATIVE_SELECTION_CONTEXT_RESERVE_TOKENS} from './AgentModelGateway'
import type {AgentModelBinding,AgentProtocol,RuntimeToolDefinition} from './contracts'
import {KnownToolRejectionError} from '../CreativeToolRejection'
import {assertAgentModelInputBudget} from './AgentModelPolicy'
const binding:AgentModelBinding={providerId:'local-fixture',modelId:'fixture',protocol:'chat_completions',toolCallingVerified:true,supportsImages:true,maxOutputTokens:1024,contextTokens:32000,contextPolicy:{version:1,source:'conservative_application',contextTokens:32000,reservedTokens:1024,estimator:'utf8_bytes_div_2'}}
const gateways:AgentModelGateway[]=[]
afterEach(async()=>{await Promise.all(gateways.splice(0).map(gateway=>gateway.close()))})
describe('explicit native module discovery projection',()=>{
  it.each(['chat_completions','responses'] as const)('offers selected definitions and rejects hidden direct calls for %s',async protocol=>{
    const execute=vi.fn(async()=>({operationId:'original',state:'completed',targetRefs:[]})),bodies:Record<string,unknown>[]=[]
    const definitions=[{name:'native_load_modules',description:'Select',parameters:{type:'object'}},{name:'canvas_read',description:'Read native',parameters:{type:'object',properties:{workspaceItemId:{type:'string'}},required:['workspaceItemId'],additionalProperties:false}},{name:'chat_read',description:'Read Chat',parameters:{type:'object'}}]
    const gateway=new AgentModelGateway({binding:{...binding,protocol},tools:{definitions,execute},moduleForTool:{canvas_read:'canvas',chat_read:'chat'},transport:async request=>{bodies.push(request.body);return new Response('{}',{headers:{'content-type':'application/json'}})}})
    gateways.push(gateway);await gateway.start();gateway.registerSession('a');gateway.registerSession('b')
    const post=(route:string,body:unknown)=>fetch(gateway.connection.origin+route,{method:'POST',headers:{authorization:`Bearer ${gateway.connection.token}`,'content-type':'application/json','x-hoodmagic-session-id':'a'},body:JSON.stringify(body)})
    const tools=definitions.map(tool=>protocol==='responses'?{type:'function',name:tool.name,parameters:tool.parameters}:{type:'function',function:{name:tool.name,parameters:tool.parameters}})
    const route=protocol==='responses'?'/v1/responses':'/v1/chat/completions'
    await (await post(route,{model:'creative-agent',messages:[{role:'user',content:'discover'}],tools})).text()
    expect(bodies[0]!.tools).toHaveLength(1)
    const hidden=await post('/tools/execute',{sessionId:'a',messageId:'m',callId:'c',toolName:'canvas_read',args:{workspaceItemId:'real'}})
    expect(await hidden.json()).toMatchObject({code:'native_module_not_loaded',effect:'none'})
    expect(execute).not.toHaveBeenCalled()
    expect(gateway.selectToolModules('a',['canvas'])).toEqual(['native_load_modules','canvas_read'])
    await (await post(route,{model:'creative-agent',messages:[{role:'user',content:'read'}],tools})).text()
    expect(bodies[1]!.tools).toEqual(tools.slice(0,2))
    const loaded=await post('/tools/execute',{sessionId:'a',messageId:'m',callId:'c2',toolName:'canvas_read',args:{workspaceItemId:'real'}})
    expect(loaded.status).toBe(200);expect(execute).toHaveBeenCalledTimes(1)
    const other=await post('/tools/execute',{sessionId:'b',messageId:'m',callId:'c3',toolName:'canvas_read',args:{}})
    expect(await other.json()).toMatchObject({code:'native_module_not_loaded'})
    gateway.selectToolModules('a',['chat'])
    expect(()=>gateway.selectToolModules('a',['invented'])).toThrow('native_modules')
  })
  it('counts bounded images as media rather than base64 text and retains payload limits',()=>{
    const content=[{type:'image_url',image_url:{url:`data:image/png;base64,${Buffer.alloc(1000000).toString('base64')}`}}]
    expect(()=>assertAgentModelInputBudget({messages:[{role:'user',content}]},binding,1024)).not.toThrow()
    expect(()=>assertAgentModelInputBudget({messages:[{role:'user',content}]},{...binding,supportsImages:false},1024)).toThrow('image_input_unsupported')
    expect(()=>assertAgentModelInputBudget({messages:[{role:'user',content:Array(13).fill(content[0])}]},binding,1024)).toThrow('image_payload_limit')
  })
})

const selectionProtocols = ['chat_completions', 'responses'] as const
const selectionModules = { canvas_read: 'canvas', canvas_edit: 'canvas', chat_read: 'chat' }
const selectionDefinitions: readonly RuntimeToolDefinition[] = [
  ...NATIVE_DISCOVERY_TOOLS.map(name => ({ name, description: `Read ${name}`, parameters: { type: 'object', additionalProperties: false } })),
  { name: 'native_goal_read', description: 'Read the current goal', parameters: { type: 'object', additionalProperties: false } },
  { name: 'models_available', description: 'Read configured native models', parameters: { type: 'object', additionalProperties: false } },
  { name: 'request_decision', description: 'Ask in the owning session', parameters: { type: 'object', additionalProperties: false } },
  { name: 'canvas_read', description: 'Read native Canvas', parameters: { type: 'object', properties: { workspaceItemId: { type: 'string' } }, required: ['workspaceItemId'], additionalProperties: false } },
  { name: 'canvas_edit', description: 'Edit native Canvas', parameters: { type: 'object', properties: { workspaceItemId: { type: 'string' } }, required: ['workspaceItemId'], additionalProperties: false } },
  { name: 'chat_read', description: 'Read native Chat', parameters: { type: 'object', additionalProperties: false } },
]
type FunctionDescriptor = { name: string; description: string; parameters: Record<string, unknown> }
type WireTool = { type: 'function'; function: FunctionDescriptor } | ({ type: 'function' } & FunctionDescriptor)
const descriptor = (tool: WireTool): FunctionDescriptor => 'function' in tool ? tool.function : tool
const selectionTools = (protocol: AgentProtocol): WireTool[] => selectionDefinitions.map(tool => {
  const value = { name: tool.name, description: tool.description, parameters: tool.parameters }
  return protocol === 'responses' ? { type: 'function', ...value } : { type: 'function', function: value }
})
const wireNames = (tools: readonly WireTool[]) => tools.map(tool => descriptor(tool).name)
const namesFor = (...names: string[]) => {
  const selected = new Set<string>([...NATIVE_DISCOVERY_TOOLS, ...names])
  return selectionDefinitions.filter(tool => selected.has(tool.name)).map(tool => tool.name)
}

async function selectionFixture(protocol: AgentProtocol, maxOutputTokens = 4096) {
  const execute = vi.fn(async () => ({ operationId: 'original-native-operation', state: 'completed', targetRefs: [] }))
  const bodies: Record<string, unknown>[] = []
  const effective: AgentModelBinding = { ...binding, protocol, maxOutputTokens, contextTokens: 65536, contextPolicy: { version: 1, source: 'conservative_application', contextTokens: 65536, reservedTokens: 1024, estimator: 'utf8_bytes_div_2' } }
  const gateway = new AgentModelGateway({
    binding: effective, tools: { definitions: selectionDefinitions, execute }, moduleForTool: selectionModules,
    transport: async request => { bodies.push(request.body); return new Response('{}', { headers: { 'content-type': 'application/json' } }) },
  })
  gateways.push(gateway)
  await gateway.start()
  gateway.registerSession('a')
  gateway.registerSession('b')
  const post = (route: string, body: unknown, sessionId = 'a') => fetch(gateway.connection.origin + route, {
    method: 'POST', headers: { authorization: `Bearer ${gateway.connection.token}`, 'content-type': 'application/json', 'x-hoodmagic-session-id': sessionId }, body: JSON.stringify(body),
  })
  const route = protocol === 'responses' ? '/v1/responses' : '/v1/chat/completions'
  const model = async (sessionId = 'a', tools = selectionTools(protocol), messages: readonly Record<string, unknown>[] = [{ role: 'user', content: 'Discover native tools' }]) => {
    const response = await post(route, { model: 'creative-agent', ...(protocol === 'responses' ? { input: messages } : { messages }), tools }, sessionId)
    return { status: response.status, body: await response.json() as Record<string, unknown> }
  }
  let callIndex = 0
  const invoke = async (toolName: string, sessionId = 'a') => {
    const response = await post('/tools/execute', { sessionId, messageId: 'm', callId: `call-${++callIndex}`, toolName, args: { workspaceItemId: 'real' } }, sessionId)
    return { status: response.status, body: await response.json() as Record<string, unknown> }
  }
  return { gateway, effective, execute, bodies, model, invoke }
}

function expectKnownRefusal(action: () => unknown, code: string, path: string) {
  let rejected: unknown
  try { action() } catch (error) { rejected = error }
  expect(rejected).toBeInstanceOf(KnownToolRejectionError)
  expect(rejected).toMatchObject({ code, outcome: 'not_executed', diagnostics: [{ code, category: 'parameter', effect: 'none', path, recovery: 'after_correction' }] })
}

describe('exact native tool subsets and static admission', () => {
  it.each(selectionProtocols)('advertises and executes only exact module and host names, replacing rather than accumulating for %s', async protocol => {
    const { gateway, bodies, model, invoke, execute } = await selectionFixture(protocol)
    await model('a')
    await model('b')
    const firstNames = namesFor('canvas_read', 'models_available')
    expect(gateway.selectToolModules('a', ['canvas'], ['canvas_read', 'models_available'], 'first-subset')).toEqual(firstNames)
    expect(gateway.nativeToolSelection('a')).toEqual({ operationId: 'first-subset', toolNames: firstNames })
    expect((await model('a')).status).toBe(200)
    expect(wireNames(bodies.at(-1)!.tools as WireTool[])).toEqual(firstNames)
    for (const hidden of ['canvas_edit', 'request_decision', 'native_goal_read']) {
      expect((await invoke(hidden)).body).toMatchObject({ code: 'native_module_not_loaded', effect: 'none' })
    }
    expect(execute).not.toHaveBeenCalled()
    expect((await invoke('canvas_read')).status).toBe(200)
    expect((await invoke('models_available')).status).toBe(200)
    gateway.selectToolModules('b', ['chat'], ['chat_read'], 'worker-subset')
    expect((await invoke('canvas_read', 'b')).body).toMatchObject({ code: 'native_module_not_loaded' })
    expect((await invoke('chat_read', 'a')).body).toMatchObject({ code: 'native_module_not_loaded' })
    expect((await invoke('chat_read', 'b')).status).toBe(200)
    expect(gateway.nativeToolSelection('a')?.operationId).toBe('first-subset')
    const secondNames = namesFor('native_goal_read')
    expect(gateway.selectToolModules('a', [], ['native_goal_read'], 'second-subset')).toEqual(secondNames)
    expect(gateway.nativeToolSelection('a')).toEqual({ operationId: 'second-subset', toolNames: secondNames })
    expect((await invoke('canvas_read')).body).toMatchObject({ code: 'native_module_not_loaded' })
    expect((await invoke('models_available')).body).toMatchObject({ code: 'native_module_not_loaded' })
    expect((await model()).status).toBe(200)
    expect(wireNames(bodies.at(-1)!.tools as WireTool[])).toEqual(secondNames)
    expect((await invoke('native_goal_read')).status).toBe(200)
    for (const name of NATIVE_DISCOVERY_TOOLS) expect((await invoke(name)).status).toBe(200)
    expect(gateway.nativeToolSelection('b')).toEqual({ operationId: 'worker-subset', toolNames: namesFor('chat_read') })
  })

  it.each(selectionProtocols)('rejects invalid selections atomically with field diagnostics for %s', async protocol => {
    const { gateway, model, execute } = await selectionFixture(protocol)
    await model()
    gateway.selectToolModules('a', ['canvas'], ['canvas_read'], 'kept-subset')
    const previous = gateway.nativeToolSelection('a')
    const invalid: Array<{ modules: string[]; tools?: string[]; code: string; path: string }> = [
      { modules: ['unknown'], code: 'native_module_unsupported', path: '$.modules' },
      { modules: ['canvas', 'canvas'], code: 'native_module_unsupported', path: '$.modules' },
      { modules: ['canvas'], tools: ['unknown'], code: 'native_tool_selection_invalid', path: '$.toolNames[0]' },
      { modules: ['canvas'], tools: ['canvas_read', 'canvas_read'], code: 'native_tool_selection_invalid', path: '$.toolNames' },
      { modules: ['canvas'], tools: ['chat_read'], code: 'native_tool_selection_invalid', path: '$.toolNames[0]' },
      { modules: ['canvas'], tools: [], code: 'native_tool_selection_invalid', path: '$.toolNames' },
      { modules: [], code: 'native_module_unsupported', path: '$.modules' },
      { modules: [], tools: [], code: 'native_tool_selection_invalid', path: '$.toolNames' },
      { modules: ['canvas'], tools: Array.from({ length: 129 }, () => 'canvas_read'), code: 'native_tool_selection_invalid', path: '$.toolNames' },
    ]
    for (const invalidSelection of invalid) {
      expectKnownRefusal(() => gateway.selectToolModules('a', invalidSelection.modules, invalidSelection.tools, 'must-not-replace'), invalidSelection.code, invalidSelection.path)
      expect(gateway.nativeToolSelection('a')).toEqual(previous)
    }
    expect(execute).not.toHaveBeenCalled()
  })

  it.each(selectionProtocols)('requires the owning session wire catalog and preserves it across zero-tool compaction for %s', async protocol => {
    const { gateway, bodies, model } = await selectionFixture(protocol)
    expectKnownRefusal(() => gateway.selectToolModules('a', ['canvas'], ['canvas_read'], 'not-loaded'), 'native_tool_catalog_unavailable', '$.toolNames')
    expect(gateway.nativeToolSelection('a')).toBeUndefined()
    await model('a')
    expectKnownRefusal(() => gateway.selectToolModules('b', ['chat'], ['chat_read'], 'not-other-catalog'), 'native_tool_catalog_unavailable', '$.toolNames')
    expect(gateway.nativeToolSelection('b')).toBeUndefined()
    gateway.selectToolModules('a', ['canvas'], ['canvas_read'], 'before-compaction')
    expect((await model('a', [], [{ role: 'user', content: 'Create a bounded internal compaction summary' }])).status).toBe(200)
    expect(bodies.at(-1)!.tools).toEqual([])
    expect(gateway.nativeToolSelection('a')?.operationId).toBe('before-compaction')
    expect(gateway.selectToolModules('a', ['chat'], ['chat_read', 'native_goal_read'], 'after-compaction')).toEqual(namesFor('chat_read', 'native_goal_read'))
    expect((await model()).status).toBe(200)
    expect(wireNames(bodies.at(-1)!.tools as WireTool[])).toEqual(namesFor('chat_read', 'native_goal_read'))
  })

  it.each(selectionProtocols.flatMap(protocol => [4096, 16384].map(maxOutputTokens => ({ protocol, maxOutputTokens }))))(
    'uses actual wire bytes at the static boundary and retains the ordinary media budget for $protocol output=$maxOutputTokens',
    async ({ protocol, maxOutputTokens }) => {
      const { gateway, effective, bodies, model } = await selectionFixture(protocol, maxOutputTokens)
      expect(effective).toMatchObject({ contextTokens: 65536, contextPolicy: { contextTokens: 65536, reservedTokens: 1024 } })
      expect(NATIVE_SELECTION_CONTEXT_RESERVE_TOKENS).toBe(16384)
      const names = namesFor('canvas_edit')
      const exactWire = selectionTools(protocol)
      const relevant = () => exactWire.filter(tool => names.includes(descriptor(tool).name))
      const staticCeiling = (65536 - 1024 - maxOutputTokens - 16384) * 2
      const initialBytes = Buffer.byteLength(JSON.stringify({ tools: relevant() }))
      const wide = descriptor(exactWire.find(tool => descriptor(tool).name === 'canvas_edit')!)
      // Source stays tiny: admission must count the supplied runtime envelope.
      expect(Buffer.byteLength(JSON.stringify(selectionDefinitions))).toBeLessThan(5000)
      wide.description += 'x'.repeat(staticCeiling - initialBytes)
      expect(Buffer.byteLength(JSON.stringify({ tools: relevant() }))).toBe(staticCeiling)
      expect((await model('a', exactWire)).status).toBe(200)
      expect(gateway.selectToolModules('a', ['canvas'], ['canvas_edit'], 'at-static-boundary')).toEqual(names)
      const previous = gateway.nativeToolSelection('a')
      expectKnownRefusal(() => gateway.selectToolModules('a', ['canvas'], undefined, 'legacy-too-large'), 'native_module_budget_exceeded', '$.toolNames')
      expect(gateway.nativeToolSelection('a')).toEqual(previous)

      const image = `data:image/png;base64,${Buffer.alloc(100).toString('base64')}`
      const imagePart = protocol === 'responses' ? { type: 'input_image', image_url: image } : { type: 'image_url', image_url: { url: image } }
      const userContent = [{ type: protocol === 'responses' ? 'input_text' : 'text', text: 'h'.repeat(20500) }, imagePart]
      const practicalMessages = [{ role: 'tool', content: JSON.stringify({ operationId: 'bounded-receipt', result: 'r'.repeat(1000) }) }, { role: 'user', content: userContent }]
      expect((await model('a', exactWire, practicalMessages)).status).toBe(200)
      const admissions = bodies.length
      const overflow = await model('a', exactWire, [{ role: 'user', content: [...userContent, imagePart] }])
      expect(overflow.status).toBe(413)
      expect(overflow.body).toMatchObject({ error: { code: 'context_length_exceeded', message: expect.stringContaining('agent_context_budget_exceeded') } })
      expect(bodies).toHaveLength(admissions)
      expect(gateway.nativeToolSelection('a')).toEqual(previous)

      wide.description += 'x'
      expect(Buffer.byteLength(JSON.stringify({ tools: relevant() }))).toBe(staticCeiling + 1)
      // Ordinary admission still fits; the extra static reserve independently
      // refuses this proposal without replacing its operation identity.
      expect((await model('a', exactWire)).status).toBe(200)
      expectKnownRefusal(() => gateway.selectToolModules('a', ['canvas'], ['canvas_edit'], 'one-byte-over'), 'native_module_budget_exceeded', '$.toolNames')
      expect(gateway.nativeToolSelection('a')).toEqual(previous)
    },
  )
})
