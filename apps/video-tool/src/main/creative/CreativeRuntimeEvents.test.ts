import { describe, expect, it } from 'vitest'
import { creativeRuntimeActivity, OPENCODE_RUNTIME_EVENT_TYPES, startCreativeRuntimeEvents, type CreativeRuntimeActivity } from './CreativeRuntimeEvents'
import type { RuntimeEvent } from './runtime/contracts'
import { createOpencodeClient } from '@opencode-ai/sdk/v2/client'
import { OpenCodeRuntimeAdapter } from './runtime/OpenCodeRuntimeAdapter'
import { OpenCodeRuntimeConnection } from './runtime/OpenCodeRuntimeConnection'
import { EventEmitter } from 'node:events'
import type { ChildProcess } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { CreativeConversationProjection } from './CreativeConversationProjection'

const event = (type: string, id = 'evt_one', properties: Record<string, unknown> = {}): RuntimeEvent => ({ type, payload: { id, type, properties }, reconciliationRequired: false })
/** Inject only a live child connection and official SDK; no native process or
 * model is started by these read-only protocol transport fixtures. */
const attachSdk = (runtime: OpenCodeRuntimeAdapter, sdk: ReturnType<typeof createOpencodeClient>) => {
  const connection = new OpenCodeRuntimeConnection(new EventEmitter() as ChildProcess, () => undefined)
  connection.ready(); Object.assign(runtime, { sdk, connection })
}

describe('passive Creative runtime event observer', () => {
  it('accepts the complete fixed official SDK event catalog and only persists safe, deduplicated metadata', async () => {
    const activities: CreativeRuntimeActivity[] = [], issues: string[] = []
    const subscription = startCreativeRuntimeEvents({ runtime: { async *events() {
      for (const type of Object.keys(OPENCODE_RUNTIME_EVENT_TYPES).filter(type => !['global.disposed', 'server.instance.disposed'].includes(type))) yield event(type, `evt_${type.replaceAll('.', '_')}`, { sessionID: 'ses_native', messageID: 'msg_native', secret: 'DO_NOT_PERSIST', text: 'private prompt', url: 'https://credential.invalid', arguments: { token: 'secret' } })
      yield event('message.updated', 'evt_repeated', { info: { id: 'msg_info', sessionID: 'ses_info', text: 'hidden' } })
      yield event('message.updated', 'evt_repeated', { info: { id: 'msg_info', sessionID: 'ses_info', text: 'changed hidden text' } })
    } }, reconnect: { maxAttempts: 0 }, onActivity: activity => { activities.push(activity) }, onCompatibilityIssue: type => { issues.push(type) } })
    await subscription.done
    expect(activities).toHaveLength(Object.keys(OPENCODE_RUNTIME_EVENT_TYPES).length - 1)
    expect(activities.at(-1)).toMatchObject({ type: 'message.updated', sessionId: 'ses_info', messageId: 'msg_info' })
    expect(issues).toEqual(['runtime.events.disconnected'])
    expect(JSON.stringify(activities)).not.toMatch(/DO_NOT_PERSIST|private prompt|credential|hidden|arguments|token/u)
    expect(activities.every(activity => Object.keys(activity).every(key => ['type', 'sessionId', 'messageId', 'dedupeKey'].includes(key)))).toBe(true)
  })
  it('diagnoses an unknown event once with its safe session scope, then diagnoses non-intentional EOF without submitting anything', async () => {
    const issues: { type: string; sessionId?: string }[] = [], activities: CreativeRuntimeActivity[] = []
    const subscription = startCreativeRuntimeEvents({ runtime: { async *events() { yield event('future.tool.finished', 'evt_future', { sessionID: 'ses_unknown', toolResult: 'secret result' }); yield event('future.tool.finished', 'evt_future', { sessionID: 'ses_unknown' }) } }, reconnect: { maxAttempts: 0 }, onActivity: activity => { activities.push(activity) }, onCompatibilityIssue: (type, sessionId) => { issues.push({ type, ...(sessionId ? { sessionId } : {}) }) } })
    await subscription.done
    expect(issues).toEqual([{ type: 'future.tool.finished', sessionId: 'ses_unknown' }, { type: 'runtime.events.disconnected' }])
    expect(activities).toHaveLength(1)
  })
  it('cancels intentional close and pre-abort, and bounds read-only reconnect after a broken stream', async () => {
    let subscriptions = 0; const issues: string[] = []
    const source = { async *events(signal: AbortSignal) { subscriptions++; yield event('server.connected'); await new Promise<void>(resolve => { signal.addEventListener('abort', () => resolve(), { once: true }); if (signal.aborted) resolve() }) } }
    const subscription = startCreativeRuntimeEvents({ runtime: source, onActivity() {}, onCompatibilityIssue: type => { issues.push(type) } })
    await new Promise(resolve => setTimeout(resolve, 5)); await subscription.close(); await subscription.close()
    expect(subscriptions).toBe(1); expect(issues).toEqual([])
    const signal = new AbortController(); signal.abort()
    await startCreativeRuntimeEvents({ runtime: source, signal: signal.signal, onActivity() {}, onCompatibilityIssue: type => { issues.push(type) } }).done
    expect(subscriptions).toBe(1)
    await startCreativeRuntimeEvents({ runtime: { async *events() { subscriptions++; throw new Error('sensitive network diagnostics'); yield event('never') } }, reconnect: { maxAttempts: 2, initialDelayMs: 0 }, onActivity() {}, onCompatibilityIssue: type => { issues.push(type) } }).done
    expect(subscriptions).toBe(4); expect(issues).toEqual(['runtime.events.disconnected'])
  })
  it('diagnoses persistence failure using a closed reason and sanitizes malformed identifiers', async () => {
    const issues: string[] = []
    const subscription = startCreativeRuntimeEvents({ runtime: { async *events() { yield event('message.part.updated', 'evt_safe', { sessionID: 'ses_safe', part: { messageID: 'msg_safe', text: 'SECRET' } }); yield event('never') } }, reconnect: { maxAttempts: 0 }, onActivity() { throw new Error('SECRET DATABASE ERROR') }, onCompatibilityIssue: type => { issues.push(type) } })
    await subscription.done; expect(issues).toEqual(['runtime.events.persistence_failed'])
    const safe = creativeRuntimeActivity(event('bad\nsecret', 'raw/path', { sessionID: 'invalid/private/path', messageID: 'invalid?token' }))
    expect(safe).toEqual({ type: 'runtime.invalid_event_type', dedupeKey: expect.any(String) })
  })
  it('reconnects observation, calibrates before replay, and deduplicates activity without changing execution identity', async () => {
    let connections=0,calibrations=0
    const issues:string[]=[],states:string[]=[],activities:CreativeRuntimeActivity[]=[]
    const subscription=startCreativeRuntimeEvents({runtime:{async *events(signal){
      connections++;yield event('server.connected','connection')
      yield event('session.next.tool.success','same_receipt',{sessionID:'ses_a',messageID:'msg_a'})
      if(connections===1)throw new Error('local disconnect')
      await new Promise<void>(resolve=>{signal.addEventListener('abort',()=>resolve(),{once:true});if(signal.aborted)resolve()})
    }},reconnect:{maxAttempts:2,initialDelayMs:0},onReconnect(){calibrations++},onConnectionState(state){states.push(state)},onActivity(activity){activities.push(activity)},onCompatibilityIssue(type){issues.push(type)}})
    for(let n=0;n<50&&calibrations!==1;n++)await new Promise(resolve=>setTimeout(resolve,2))
    await subscription.close()
    expect(connections).toBe(2);expect(calibrations).toBe(1);expect(states).toEqual(['reconnecting','connected']);expect(issues).toEqual([])
    expect(activities.filter(activity=>activity.type==='session.next.tool.success')).toHaveLength(1)
  })
  it('cancels a pending reconnect delay and treats disposal as terminal observation, never success',async()=>{
    let connections=0;const issues:string[]=[]
    let waiting!:()=>void;const started=new Promise<void>(resolve=>{waiting=resolve})
    const subscription=startCreativeRuntimeEvents({runtime:{async *events(){connections++;throw new Error('offline');yield event('never')}},reconnect:{maxAttempts:3,initialDelayMs:10000},onConnectionState(){waiting()},onActivity(){},onCompatibilityIssue(type){issues.push(type)}})
    await started;await subscription.close();expect(connections).toBe(1);expect(issues).toEqual([])
    await startCreativeRuntimeEvents({runtime:{async *events(){connections++;yield event('global.disposed')}},onActivity(){},onCompatibilityIssue(type){issues.push(type)}}).done
    expect(connections).toBe(2);expect(issues).toEqual(['global.disposed'])
  })
  it('uses official SDK GET reconnection and message calibration to ignore replay and late deltas after a real terminal snapshot',async()=>{
    let connections=0,reads=0,modelSubmissions=0,toolSubmissions=0,reconnected=false
    const methods:string[]=[],values:unknown[]=[],issues:string[]=[]
    const projection=new CreativeConversationProjection(async value=>{values.push(value)},0)
    const text=(id:string,textID:string,delta:string)=>event('session.next.text.delta',id,{sessionID:'ses_a',assistantMessageID:'msg_a',textID,delta})
    const tool=(id:string,callID:string)=>event('session.next.tool.called',id,{sessionID:'ses_a',assistantMessageID:'msg_a',callID,name:'canvas_create',args:{token:'SECRET'}})
    const sdk=createOpencodeClient({baseUrl:'http://127.0.0.1:4777',fetch:async input=>{
      const request=input as Request;methods.push(request.method)
      if(new URL(request.url).pathname.includes('/message')){reads++;return Response.json([{info:{id:'msg_a',role:'assistant',time:{created:1,completed:2}},parts:[{id:'part_a',type:'text',text:'Opening'},{type:'tool',callID:'call_a',tool:'canvas_create'},{id:'part_b',type:'text',text:'Authoritative final answer.'}]}])}
      connections++
      const events=connections===1?[
        event('message.updated','identity',{info:{id:'msg_a',sessionID:'ses_a',role:'assistant'}}),text('delta_a','part_a','Opening'),tool('tool_a','call_a'),text('delta_b','part_b','Partial'),
      ]:[event('server.connected','new_connection'),tool('tool_a','call_a'),tool('ambiguous_tool','call_unknown'),text('delta_b','part_b','Partial'),text('late_delta','part_b','must not append')]
      return new Response(events.map(value=>`data: ${JSON.stringify(value.payload)}\n\n`).join(''),{headers:{'content-type':'text/event-stream'}})
    }})
    const runtime=new OpenCodeRuntimeAdapter({executablePath:'not-started',profileDirectory:'not-started',binding:{providerId:'local',modelId:'local',protocol:'chat_completions',toolCallingVerified:true,maxOutputTokens:1024,contextTokens:32000},transport:async()=>{modelSubmissions++;throw new Error('unexpected model submission')},tools:{definitions:[],execute:async()=>{toolSubmissions++;throw new Error('unexpected tool submission')}}})
    attachSdk(runtime,sdk)
    await startCreativeRuntimeEvents({runtime,reconnect:{maxAttempts:1,initialDelayMs:0},onReconnect:async signal=>{reconnected=true;await projection.reconcile('ses_a',await runtime.messages('ses_a',signal))},onEvent:event=>projection.accept(event,!reconnected),onActivity(){},onCompatibilityIssue(type){issues.push(type)}}).done
    await projection.flush();expect(connections).toBe(2);expect(reads).toBe(1);expect(methods).toEqual(['GET','GET','GET'])
    expect({modelSubmissions,toolSubmissions}).toEqual({modelSubmissions:0,toolSubmissions:0})
    const identity={runtimeSessionId:'ses_a',messageId:'msg_a'}
    const segment=(partId:string,text:string,final:boolean)=>({...identity,kind:'text',ordered:true,partId,text,final})
    expect(values).toEqual([
      segment('part_a','Opening',false),{...identity,kind:'tool',callId:'call_a',tool:'canvas_create'},segment('part_b','Partial',false),
      {...identity,kind:'text',text:'Opening\nAuthoritative final answer.',final:true},segment('part_a','Opening',true),segment('part_b','Authoritative final answer.',true),
    ])
    expect(issues).toEqual(['runtime.events.disconnected'])
    const output=path.resolve('../../output/creative-assistant-ux-2026-11-09');await mkdir(output,{recursive:true});await writeFile(path.join(output,'runtime-reconnection-sdk-proof.json'),JSON.stringify({status:'Passed',boundary:'Official pinned SDK + production adapter/observer/projection; local injected GET protocol; not a full native runtime network interruption.',connections,messageReads:reads,httpMethods:methods,values,issues,modelSubmissions,toolSubmissions},null,2))
    await runtime.close()
  })
  it('diagnoses unknown protocol and exhausted connections through the official SDK without model or tool submissions', async () => {
    let connections = 0
    const sdk = createOpencodeClient({ baseUrl: 'http://127.0.0.1:4777', fetch: async () => {
      connections++
      return new Response([
        { id: 'evt_known', type: 'session.next.tool.success', properties: { sessionID: 'ses_protocol', messageID: 'msg_protocol', output: 'SECRET_TOOL_OUTPUT' } },
        { id: 'evt_future', type: 'future.execution.terminal', properties: { sessionID: 'ses_protocol', messageID: 'msg_protocol', token: 'SECRET_TOKEN' } },
      ].map(value => `data: ${JSON.stringify(value)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } })
    } })
    const runtime = new OpenCodeRuntimeAdapter({ executablePath: 'not-started', profileDirectory: 'not-started', binding: { providerId: 'protocol-fixture', modelId: 'fixture', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 1024, contextTokens: 32000 }, transport: async () => { throw new Error('no_model_submission_allowed') }, tools: { definitions: [], execute: async () => { throw new Error('no_tool_submission_allowed') } } })
    attachSdk(runtime,sdk)
    const issues: string[] = [], activities: CreativeRuntimeActivity[] = []
    await startCreativeRuntimeEvents({ runtime, reconnect: { maxAttempts: 0 }, onActivity: activity => { activities.push(activity) }, onCompatibilityIssue: (type, sessionId) => { issues.push(`${type}:${sessionId ?? ''}`) } }).done
    expect(connections).toBe(1)
    expect(activities.map(activity => activity.type)).toEqual(['session.next.tool.success', 'future.execution.terminal'])
    expect(issues).toEqual(['future.execution.terminal:ses_protocol', 'runtime.events.disconnected:'])
    expect(JSON.stringify(activities)).not.toContain('SECRET')
    const broken = createOpencodeClient({ baseUrl: 'http://127.0.0.1:4777', fetch: async () => { connections++; throw new Error('SECRET_NETWORK_FAILURE') } })
    attachSdk(runtime,broken)
    await startCreativeRuntimeEvents({ runtime, reconnect: { maxAttempts: 0 }, onActivity() {}, onCompatibilityIssue: type => { issues.push(type) } }).done
    expect(connections).toBe(2); expect(issues.at(-1)).toBe('runtime.events.disconnected')
    const output = path.resolve(process.cwd(), '../../output/creative-harness'); await mkdir(output, { recursive: true })
    await writeFile(path.join(output, 'opencode-event-compatibility-proof.json'), JSON.stringify({ officialSdk: '1.19.5', evidenceClass: 'Official SDK + real adapter/consumer with local injected event protocol, separate from native normal-event proof', knownTypeCount: Object.keys(OPENCODE_RUNTIME_EVENT_TYPES).length, activities, compatibilityIssues: issues, connections, reconnectAttempts: 0, modelSubmissions: 0, toolSubmissions: 0, rawPayloadPersisted: false }, null, 2))
    await runtime.close()
  })
})
