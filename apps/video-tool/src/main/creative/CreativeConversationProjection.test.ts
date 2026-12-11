import { describe, expect, it } from 'vitest'
import { CreativeConversationProjection } from './CreativeConversationProjection'

const answer = (id: string, text: string, partId?: string) => ({ id, role: 'assistant' as const, parts: [{ type: 'text', text, ...(partId ? { id: partId } : {}) }] })
const textPart = (messageId: string, text: string, final: boolean, partId?: string, ordered?: true) => ({ kind: 'text', runtimeSessionId: 'ses_a', messageId, text, final, ...(partId ? { partId } : {}), ...(ordered ? { ordered } : {}) })

describe('public assistant conversation projection',()=>{
  it('isolates assistant text, coalesces tokens, deduplicates replay, and calibrates final content',async()=>{
    const values:unknown[]=[],projection=new CreativeConversationProjection(async value=>{values.push(value)},10000)
    const event=(id:string,type:string,properties:Record<string,unknown>)=>({type,sessionId:'ses_a',payload:{id,type,properties},reconciliationRequired:false})
    await projection.accept(event('identity','message.updated',{info:{id:'msg_a',role:'assistant',agent:'hoodmagic',mode:'hoodmagic'}}))
    await projection.accept(event('reason','session.next.reasoning.delta',{assistantMessageID:'msg_a',textID:'reasoning',delta:'PRIVATE REASONING'}))
    await projection.accept(event('tool','session.next.tool.called',{assistantMessageID:'msg_a',args:{secret:'SECRET TOOL ARGS'}}))
    await projection.accept(event('one','session.next.text.delta',{assistantMessageID:'msg_a',textID:'part_a',delta:'你好'}))
    await projection.accept(event('one','session.next.text.delta',{assistantMessageID:'msg_a',textID:'part_a',delta:'你好'}))
    await projection.accept(event('two','session.next.text.delta',{assistantMessageID:'msg_a',textID:'part_a',delta:'世界'}))
    expect(values).toEqual([])
    await projection.flush();expect(values).toEqual([textPart('msg_a','你好世界',false,'part_a',true)])
    await projection.accept(event('end','session.next.text.ended',{assistantMessageID:'msg_a',textID:'part_a',text:'你好，世界。'}))
    expect(values.at(-1)).toEqual(textPart('msg_a','你好，世界。',true,'part_a',true))
    await projection.final('ses_a',answer('msg_a','最终校准正文。','part_a'))
    await projection.accept(event('late-replay','session.next.text.delta',{assistantMessageID:'msg_a',textID:'part_a',delta:'陈旧重连片段'}));await projection.flush()
    expect(values.slice(2)).toEqual([textPart('msg_a','最终校准正文。',true),textPart('msg_a','最终校准正文。',true,'part_a',true)])
    expect(JSON.stringify(values)).not.toMatch(/PRIVATE|SECRET|reasoning|args/)
  })
  it('requires a known assistant role for legacy parts and ignores echoed user content',async()=>{
    const values:unknown[]=[],projection=new CreativeConversationProjection(async value=>{values.push(value)})
    const event=(type:string,properties:Record<string,unknown>)=>({type,payload:{type,properties},reconciliationRequired:false})
    await projection.accept(event('message.updated',{info:{id:'msg_user',role:'user'}}))
    await projection.accept(event('message.part.updated',{part:{id:'part_user',sessionID:'ses_a',messageID:'msg_user',type:'text',text:'PRIVATE USER TEXT'}}))
    await projection.accept(event('message.updated',{info:{id:'msg_assistant',role:'assistant'}}))
    await projection.accept(event('message.part.updated',{part:{id:'part_answer',sessionID:'ses_a',messageID:'msg_assistant',type:'text',text:'Public answer'}}))
    await projection.flush();expect(values).toEqual([textPart('msg_assistant','Public answer',false,'part_answer',true)])
  })
  it('publishes an identical final once while preserving whitespace and allowing an authoritative correction',async()=>{
    const values:unknown[]=[],projection=new CreativeConversationProjection(async value=>{values.push(value)})
    const body='\nIntentional leading and trailing whitespace.\n'
    const event=(id:string,type:string,properties:Record<string,unknown>)=>({type,sessionId:'ses_a',payload:{id,type,properties},reconciliationRequired:false})
    await projection.accept(event('final_identity','message.updated',{info:{id:'msg_final',role:'assistant'}}))
    await projection.accept(event('final_end','session.next.text.ended',{assistantMessageID:'msg_final',textID:'final_text',text:body}))
    await Promise.all([projection.final('ses_a',answer('msg_final',body,'final_text')),projection.final('ses_a',answer('msg_final',body,'final_text'))])
    await projection.final('ses_a',answer('msg_final',body,'final_text'))
    expect(values).toEqual([textPart('msg_final',body,true,'final_text',true),textPart('msg_final',body,true)])
    await projection.final('ses_a',answer('msg_final','Corrected authoritative answer.','final_text'))
    await projection.final('ses_a',answer('msg_final','Corrected authoritative answer.','final_text'))
    expect(values).toEqual([
      textPart('msg_final',body,true,'final_text',true),
      textPart('msg_final',body,true),
      textPart('msg_final','Corrected authoritative answer.',true),
      textPart('msg_final','Corrected authoritative answer.',true,'final_text',true),
    ])
  })
  it('does not mark a failed final publication as delivered',async()=>{
    const values:unknown[]=[],projection=new CreativeConversationProjection(async value=>{
      if(!values.length){values.push('failed attempt');throw new Error('Local persistence unavailable')}
      values.push(value)
    })
    await expect(projection.final('ses_a',answer('msg_retry','Exact final answer.'))).rejects.toThrow('Local persistence unavailable')
    await projection.final('ses_a',answer('msg_retry','Exact final answer.'))
    await projection.final('ses_a',answer('msg_retry','Exact final answer.'))
    expect(values).toEqual(['failed attempt',textPart('msg_retry','Exact final answer.',true)])
  })
  it('calibrates partial snapshots without appending ambiguous replay and locks completed text against old events',async()=>{
    const values:unknown[]=[],projection=new CreativeConversationProjection(async value=>{values.push(value)},10000)
    const event=(eventId:string,type:string,properties:Record<string,unknown>)=>({type,sessionId:'ses_a',payload:{id:eventId,type,properties},reconciliationRequired:false})
    await projection.reconcile('ses_a',[{id:'msg_a',role:'assistant',parts:[{id:'part_a',type:'text',text:'Saved prefix'}],completed:false}])
    await projection.accept(event('replay','session.next.text.delta',{assistantMessageID:'msg_a',textID:'part_a',delta:'Saved prefix'}))
    await projection.accept(event('end','session.next.text.ended',{assistantMessageID:'msg_a',textID:'part_a',timestamp:3,text:'Saved prefix and complete text'}))
    await projection.accept(event('old','session.next.text.ended',{assistantMessageID:'msg_a',textID:'part_a',timestamp:2,text:'old'}))
    await projection.reconcile('ses_a',[{id:'msg_a',role:'assistant',parts:[{id:'part_a',type:'text',text:'Final calibrated text'}],completed:true}])
    await projection.reconcile('ses_a',[{id:'msg_a',role:'assistant',parts:[{id:'part_a',type:'text',text:'stale snapshot'}],completed:false}])
    await projection.accept(event('late','session.next.text.delta',{assistantMessageID:'msg_a',textID:'part_a',delta:'duplicate'}));await projection.flush()
    expect(values).toEqual([
      textPart('msg_a','Saved prefix',false),textPart('msg_a','Saved prefix',false,'part_a'),
      textPart('msg_a','Saved prefix and complete text',true,'part_a'),
      textPart('msg_a','Final calibrated text',true),textPart('msg_a','Final calibrated text',true,'part_a'),
    ])
  })
  it.each([{summary:true},{mode:'compaction'},{agent:'compaction'}])('keeps trusted internal %j text private across early next events, legacy updates and replay',async metadata=>{
    const values:unknown[]=[],projection=new CreativeConversationProjection(async value=>{values.push(value)},10000)
    const event=(eventId:string,type:string,properties:Record<string,unknown>)=>({type,sessionId:'ses_a',payload:{id:eventId,type,properties},reconciliationRequired:false})
    await projection.accept(event('early','session.next.text.delta',{assistantMessageID:'msg_internal',textID:'part_internal',delta:'INTERNAL CONTEXT'}))
    await projection.accept(event('early-end','session.next.text.ended',{assistantMessageID:'msg_internal',textID:'part_internal',text:'INTERNAL CONTEXT SUMMARY'}))
    await projection.flush();expect(values).toEqual([])
    await projection.accept(event('identity','message.updated',{info:{id:'msg_internal',role:'assistant',...metadata}}))
    await projection.accept(event('legacy','message.part.updated',{part:{id:'part_internal',sessionID:'ses_a',messageID:'msg_internal',type:'text',text:'INTERNAL CONTEXT SUMMARY'}}))
    await projection.accept(event('replayed-identity','message.updated',{info:{id:'msg_internal',role:'assistant'}}))
    await projection.accept(event('replay','session.next.text.delta',{assistantMessageID:'msg_internal',textID:'part_other',delta:'REPLAYED INTERNAL'}))
    await projection.reconcile('ses_a',[{id:'msg_internal',role:'assistant',...metadata,parts:[{type:'text',text:'INTERNAL CONTEXT SUMMARY'}],completed:true}])
    await projection.final('ses_a',answer('msg_internal','INTERNAL CONTEXT SUMMARY'));await projection.flush()
    expect(values).toEqual([])
  })
  it('releases an early public prefix only after trusted identity and preserves ordinary business summary language',async()=>{
    const values:unknown[]=[],projection=new CreativeConversationProjection(async value=>{values.push(value)},10000)
    const event=(eventId:string,type:string,properties:Record<string,unknown>)=>({type,sessionId:'ses_a',payload:{id:eventId,type,properties},reconciliationRequired:false})
    await projection.accept(event('early','session.next.text.delta',{assistantMessageID:'msg_public',textID:'part_public',delta:'A compaction summary requested by the user.'}))
    await projection.flush();expect(values).toEqual([])
    await projection.accept(event('public-identity','message.updated',{info:{id:'msg_public',role:'assistant',summary:false,mode:'hoodmagic',agent:'hoodmagic'}}))
    await projection.flush()
    await projection.reconcile('ses_a',[
      {id:'msg_hidden_snapshot',role:'assistant',summary:true,parts:[{type:'text',text:'PRIVATE SNAPSHOT'}],completed:true},
      {id:'msg_public',role:'assistant',summary:false,parts:[{type:'text',text:'A compaction summary requested by the user. Completed.'}],completed:true},
    ])
    expect(values).toEqual([textPart('msg_public','A compaction summary requested by the user.',false,'part_public',true),textPart('msg_public','A compaction summary requested by the user. Completed.',true)])
  })
  it('flushes pending text before a tool, deduplicates its lifecycle, and preserves the next text position',async()=>{
    const values:unknown[]=[],projection=new CreativeConversationProjection(async value=>{values.push(value)},10000)
    const accept=(id:string,type:string,properties:Record<string,unknown>)=>projection.accept({type,sessionId:'ses_a',payload:{id,properties:{assistantMessageID:'msg_a',...properties}},reconciliationRequired:false})
    await accept('identity','message.updated',{info:{id:'msg_a',role:'assistant'}})
    await accept('a','session.next.text.delta',{textID:'part_a',delta:'A'})
    await accept('start','session.next.tool.input.started',{callID:'call_a',name:'canvas_read'})
    await accept('called','session.next.tool.called',{callID:'call_a',name:'canvas_read',args:{secret:'SECRET'}})
    await accept('legacy','message.part.updated',{part:{type:'tool',messageID:'msg_a',id:'runtime_part',callID:'call_a',tool:'canvas_read'}})
    await accept('b','session.next.text.delta',{textID:'part_b',delta:'B'})
    await projection.flush()
    expect(values).toEqual([
      textPart('msg_a','A',false,'part_a',true),
      {kind:'tool',runtimeSessionId:'ses_a',messageId:'msg_a',callId:'call_a',tool:'canvas_read'},
      textPart('msg_a','B',false,'part_b',true),
    ])
    await projection.final('ses_a',{id:'msg_a',role:'assistant',parts:[{type:'text',id:'part_a',text:'A'},{type:'tool',callID:'call_a',tool:'canvas_read'},{type:'text',id:'part_b',text:'B!'}]})
    expect(values.slice(3)).toEqual([textPart('msg_a','A\nB!',true),textPart('msg_a','A',true,'part_a',true),textPart('msg_a','B!',true,'part_b',true)])
  })
  it('does not infer positions from a snapshot or ambiguous replay',async()=>{
    const values:unknown[]=[],projection=new CreativeConversationProjection(async value=>{values.push(value)})
    await projection.reconcile('ses_a',[{id:'msg_a',role:'assistant',parts:[{type:'text',id:'part_a',text:'A'},{type:'tool',callID:'call_a',tool:'canvas_read'},{type:'text',id:'part_b',text:'B'}]}])
    const type='session.next.tool.called'
    await projection.accept({type,sessionId:'ses_a',payload:{properties:{assistantMessageID:'msg_a',callID:'call_a',name:'canvas_read'}},reconciliationRequired:false},false)
    await projection.flush()
    expect(values).toEqual([textPart('msg_a','A\nB',false),textPart('msg_a','A',false,'part_a'),textPart('msg_a','B',false,'part_b')])
  })
})
