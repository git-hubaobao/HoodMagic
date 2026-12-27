import { describe, expect, it } from 'vitest'
import { creativeRuntimeActivity, AGENT_RUNTIME_EVENT_TYPES, startCreativeRuntimeEvents, type CreativeRuntimeActivity } from './CreativeRuntimeEvents'
import type { RuntimeEvent } from './runtime/contracts'
const event = (type: string, id = 'evt_one', properties: Record<string, unknown> = {}): RuntimeEvent => ({ type, payload: { id, type, properties }, reconciliationRequired: false })
describe('passive Creative runtime event observer', () => {
  it('accepts the legacy event catalog and only persists safe, deduplicated metadata', async () => {
    const activities: CreativeRuntimeActivity[] = [], issues: string[] = []
    const subscription = startCreativeRuntimeEvents({ runtime: { async *events() {
      for (const type of Object.keys(AGENT_RUNTIME_EVENT_TYPES).filter(type => !['global.disposed', 'server.instance.disposed'].includes(type))) yield event(type, `evt_${type.replaceAll('.', '_')}`, { sessionID: 'ses_native', messageID: 'msg_native', secret: 'DO_NOT_PERSIST', text: 'private prompt', url: 'https://credential.invalid', arguments: { token: 'secret' } })
      yield event('message.updated', 'evt_repeated', { info: { id: 'msg_info', sessionID: 'ses_info', text: 'hidden' } })
      yield event('message.updated', 'evt_repeated', { info: { id: 'msg_info', sessionID: 'ses_info', text: 'changed hidden text' } })
    } }, reconnect: { maxAttempts: 0 }, onActivity: activity => { activities.push(activity) }, onCompatibilityIssue: type => { issues.push(type) } })
    await subscription.done
    expect(activities).toHaveLength(Object.keys(AGENT_RUNTIME_EVENT_TYPES).length - 1)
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
})
