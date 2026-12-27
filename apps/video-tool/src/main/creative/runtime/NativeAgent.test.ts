import { describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { conversationMemory } from './ConversationMemory'
import { NativeAgentRuntime } from './NativeAgentRuntime'
import { readReply, toolOutput } from './NativeAgentWire'
import { AgentModelGateway } from './AgentModelGateway'
import type { AgentModelBinding } from './contracts'

const binding: AgentModelBinding = { providerId: 'local', modelId: 'fixture', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 1024, contextTokens: 16000 }
const profile = async () => {
  const root = resolve('../../tmp/native-agent')
  await mkdir(root, { recursive: true })
  return mkdtemp(join(root, 'profile-'))
}

describe('embedded agent with no CLI, HTTP server or SDK', () => {
  it.each(['recover','blocked','unknown','submitted','ordinary'] as const)('keeps plan tools scoped and corrects an omitted Canvas plan at most once (%s)', async scenario => {
    const pinned = ['canvas_read', 'canvas_create_nodes', 'canvas_production_plan']
    const workflowId = 'workflow'
    const targets = ['image-1','image-2']
    const plan = { workflowId, boardId: 'board', expectedGraphRevision: 1, targets, nodes: targets.map(nodeId => ({ nodeId, action: 'generate', goal: nodeId })) }
    const nodes = targets.map((_, index) => ({ key: 'draft-' + index, kind: 'image', prompt: 'test ' + index, position: { x: 320 * index, y: 0 }, aspectRatio: '1:1' }))
    const rawNodes = nodes.map(node => ({ ...node, modelConfigId: null, resolutionTier: null, imageIntent: null }))
    const rawPlan = { ...plan, continueAfter: null, previousExecutionId: null, repairNodeIds: null, nodes: plan.nodes.map(node => ({...node, inputs: null})) }
    const requests: Record<string,unknown>[] = []
    const invocations: {toolName: string; args: unknown}[] = []
    const runtime = new NativeAgentRuntime({
      profileDirectory: await profile(), binding, moduleForTool: Object.fromEntries(pinned.map(name => [name, 'canvas'])),
      tools: {
        definitions: [...pinned, 'native_load_modules', 'canvas_generate'].map(name => ({name, description: name, parameters: {}})),
        pinnedToolNames: () => scenario === 'ordinary' ? undefined : pinned,
        execute: async ({sessionId, toolName, args}) => {
          invocations.push({toolName,args})
          if (toolName === 'native_load_modules') runtime.selectNativeModules(sessionId, ['canvas'], ['canvas_read'])
          const state = toolName === 'canvas_production_plan' ? (scenario === 'unknown' ? 'outcome_unknown' : 'accepted') : 'completed'
          return { operationId: 'op-' + invocations.length, targetRefs: [], state }
        },
      },
      transport: async ({body}) => {
        const step = requests.push(body)
        const call = (name: string, input: object) => Response.json({choices:[{message:{tool_calls:[{id:'call'+step, function:{name,arguments:JSON.stringify({input})}}]}, finish_reason:'tool_calls'}]})
        if (step === 1) return call('native_load_modules', { modules: ['canvas'], toolNames: ['canvas_read'] })
        if (step === 2) return call('canvas_read', {workflowId})
        if (scenario === 'recover' && step === 3) return call('canvas_create_nodes', {workflowId, expectedGraphRevision: 0, nodes: rawNodes})
        if (scenario === 'recover' && step === 4) return call('canvas_read', {workflowId})
        if (scenario === 'recover' && step === 6 || ['submitted','unknown'].includes(scenario) && step === 3) return call('canvas_production_plan', rawPlan)
        return Response.json({choices:[{message:{content:'Stopped'},finish_reason:'stop'}]})
      },
    })
    try {
      const session = await runtime.createSession({title:scenario})
      const messages = await runtime.send(session,'Use the authorized workflow','canvas-turn')
      expect(messages.at(-1)?.error).toBeUndefined()
      const reminder = 'Main has no canvas_production_plan receipt'
      expect(JSON.stringify(messages)).not.toContain(reminder)
      const correcting = scenario === 'recover' || scenario === 'blocked'
      expect(requests.filter(body => JSON.stringify(body).includes(reminder))).toHaveLength(correcting ? 1 : 0)
      for (const body of requests) {
        const names = (body.tools as {function:{name:string}}[]).map(tool => tool.function.name)
        expect(names).not.toContain('canvas_generate')
        if (scenario === 'ordinary') expect(names).not.toContain('canvas_production_plan')
        else expect(names).toEqual(expect.arrayContaining(pinned))
      }
      if (scenario === 'recover') expect(invocations[2]?.args).toEqual({workflowId,expectedGraphRevision:0,nodes})
      const plans = invocations.filter(item => item.toolName === 'canvas_production_plan')
      expect(plans.map(p => p.args)).toEqual(['recover','unknown','submitted'].includes(scenario) ? [plan] : [])
      expect(requests).toHaveLength(scenario === 'recover' ? 7 : scenario === 'ordinary' ? 3 : 4)
    } finally { await runtime.close() }
  })
  it('keeps outstanding operation identity and editable targets, omitting raw historical payloads',()=>{
    const receipt={operationId:'sub-9',state:'outcome_unknown',targetRefs:[{kind:'canvas_node',id:'cat',revision:7}],result:'blob'.repeat(6000)}
    const current={id:'current',role:'user',parts:[{type:'text',text:'Check status'}]}
    const history=[{id:'goal',role:'user',parts:[{type:'text',text:'One image only'}]},
      {id:'before',role:'assistant',parts:[{type:'tool',tool:'canvas_generate',state:{output:JSON.stringify(receipt)}}]},current]
    const memory=conversationMemory(history,binding)
    expect(memory.at(-1)).toBe(current)
    const facts=JSON.stringify(memory[0])
    for(const token of ['sub-9','outcome_unknown','cat','revision','One image only'])expect(facts).toContain(token)
    expect(facts).not.toContain('blob')
  })

  it('keeps goals and corrections across long conversations without replaying tools or sending summary requests', async () => {
    const profileDirectory = await profile()
    const bodies:string[]=[]
    const transport = vi.fn(async ({body}:{body:Record<string,unknown>}) => {
      bodies.push(JSON.stringify(body))
      return Response.json({choices:[{message:{content:'Saved context'},finish_reason:'stop'}]})
    })
    const runtime = new NativeAgentRuntime({ profileDirectory, binding:{...binding,contextPolicy:{version:1,source:'conservative_application',contextTokens:16000,reservedTokens:1024,estimator:'utf8_bytes_div_2'}}, transport, tools:{definitions:[],execute:async()=>{throw Error('unexpected tool')}} })
    try {
      await runtime.start()
      const session=await runtime.createSession({title:'memory'})
      const goal='猫猫头像，保留正方形'
      const original='Main NativeContextEnvelope v1.\n'+JSON.stringify({context:{admission:{goal:{text:goal}}}})+'\n'+ 'old tool guide '.repeat(1300)
      await runtime.send(session,original,'msg_a')
      await runtime.send(session,'改为橘猫，保留原构图','msg_b')
      await runtime.send(session,'再把背景换成粉色','msg_c')
      expect(bodies).toHaveLength(3)
      expect(bodies[2]).toContain('Previous conversation summary')
      for(const clue of [goal,'改为橘猫','背景换成粉色']) expect(bodies[2]).toContain(clue)
      expect(bodies[2]).not.toContain('old tool guide')
      expect(JSON.stringify(await runtime.messages(session))).toContain('old tool guide')
    } finally { await runtime.close() }
  })

  it('preserves existing scoped sessions and receipts on cold start without replay or changes to the source', async () => {
    const profileDirectory = await profile()
    const dir = join(profileDirectory, 'data', 'opencode')
    await mkdir(dir, { recursive: true })
    const path = join(dir, 'opencode.db'), old = new DatabaseSync(path)
    old.exec(`
      CREATE TABLE session(id TEXT,title TEXT,parent_id TEXT,time_archived INTEGER);
      CREATE TABLE message(id TEXT,session_id TEXT,time_created INTEGER,data TEXT);
      CREATE TABLE part(id TEXT,session_id TEXT,message_id TEXT,time_created INTEGER,data TEXT);
      INSERT INTO session VALUES('ses_old','Work',NULL,NULL),('ses_archived','Archived',NULL,1);
      INSERT INTO message VALUES('msg_in','ses_old',1,'{"role":"user","agent":"hoodmagic"}'),
        ('msg_out','ses_old',2,'{"role":"assistant","parentID":"msg_in","time":{"completed":4}}');
      INSERT INTO part VALUES('prt_a','ses_old','msg_in',1,'{"type":"text","text":"First request"}'),
        ('prt_b','ses_old','msg_out',2,'{"type":"tool","tool":"test_edit","callID":"call_a","state":{"input":{"input":{}},"output":"original","status":"completed"}}');
    `)
    old.close()
    const original = await readFile(path)
    const startServer = vi.spyOn(AgentModelGateway.prototype,'start').mockRejectedValue(new Error('forbidden'))
    const transport = vi.fn(async () => Response.json({ choices: [{ message: { content: 'A new reply' }, finish_reason: 'stop' }] }))
    const execute = vi.fn(async (): Promise<never> => { throw new Error('unexpected call') })
    try {
      for (const restart of [false, true]) {
        const runtime = new NativeAgentRuntime({ profileDirectory, binding, transport, tools: { definitions: [], execute } })
        try {
          await runtime.start()
          expect(await runtime.listSessions()).toEqual([{ id:'ses_old', title:'Work' }])
          const history = await runtime.send('ses_old','First request','msg_in')
          expect(history[1]).toMatchObject({ id:'msg_out', parentId:'msg_in', completed:true, parts:[{ callID:'call_a', state:{output:'original'} }] })
          expect(transport).toHaveBeenCalledTimes(restart ? 1 : 0)
          const messages = await runtime.send('ses_old','Next request','msg_next')
          expect(messages.at(-1)).toMatchObject({ parentId: 'msg_next', parts: [{ text:'A new reply' }] })
        } finally { await runtime.close() }
      }
      expect(execute).not.toHaveBeenCalled()
      expect(transport).toHaveBeenCalledTimes(1)
      expect(startServer).not.toHaveBeenCalled()
      expect(await readFile(path)).toEqual(original)
    } finally { startServer.mockRestore() }
  })
  it('stops an incomplete stream and never invokes a partially received tool', async () => {
    const execute = vi.fn(async (): Promise<never> => { throw new Error('unexpected call') })
    let release!: () => void
    const started = new Promise<void>(resolve => { release = resolve })
    const cancel = vi.fn()
    const profileDirectory = await profile()
    const transport = vi.fn(async () => new Response(new ReadableStream({
      pull(controller) {
        controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"tool_calls":[{"id":"call_1","function":{"name":"edit","arguments":"{}"}}]}}]}\n\n'))
        release()
        return new Promise<void>(() => {})
      }, cancel,
    }), { headers: { 'content-type':'text/event-stream' } }))
    const runtime = new NativeAgentRuntime({ profileDirectory, binding, transport, tools: { definitions: [{ name:'edit', description:'edit', parameters:{} }], execute } })
    try {
      const session = await runtime.createSession({title:'stop'})
      const result = runtime.send(session,'edit','msg_stop')
      await started
      await runtime.stop(session)
      expect((await result).at(-1)?.error).toEqual({ name:'aborted' })
      expect(cancel).toHaveBeenCalledOnce()
      expect(execute).not.toHaveBeenCalled()
      await runtime.send(session,'edit','msg_stop')
      expect(transport).toHaveBeenCalledOnce()
    } finally { await runtime.close() }
  })
  it('reassembles split UTF8 content and tool arguments, rejecting duplicate call identities', async () => {
    const stream = (ids: string[]) => {
      const lines = [
        { delta: {content:'原生', tool_calls:ids.map((id,index) => ({id,index,function:{name:'edit',arguments:'{"text":'}}))} },
        { delta: {tool_calls:ids.map((_,index) => ({index,function:{arguments:'"图"}'}}))}, finish_reason:'tool_calls' },
      ].map(value => 'data: '+ JSON.stringify({choices:[value]})+'\r\n\r\n').join('')
      return new Response(new ReadableStream({start(controller) { for (const byte of new TextEncoder().encode(lines)) controller.enqueue(Uint8Array.of(byte)); controller.close() }}), {headers:{'content-type':'text/event-stream'}})
    }
    const parse = (ids:string[]) => readReply(stream(ids),'chat_completions',new AbortController().signal,()=>{})
    await expect(parse(['call1'])).resolves.toEqual({ text:'原生',calls:[{id:'call1',name:'edit',args:'{"text":"图"}'}] })
    await expect(parse(['call1','call1'])).rejects.toThrow('agent_tool_identity_invalid')
  })
  it('forwards only supported images while keeping audio and raw media out of receipts', () => {
    const body = { result: { media: [{ type:'image',mimeType:'image/png',data:'aW1hZ2U=' },{type:'audio',mimeType:'audio/wav',data:'YXVkaW8='}] } }
    expect(toolOutput('native_observe',body,false).attachments).toHaveLength(0)
    const observed = toolOutput('native_observe',body,true)
    expect(observed.attachments).toEqual([{type:'file',mime:'image/png',url:'data:image/png;base64,aW1hZ2U='}])
    expect(observed.output).not.toMatch(/aW1hZ2U=|YXVkaW8=/)
    expect(observed.output).toContain('has not heard the audio')
  })
})
