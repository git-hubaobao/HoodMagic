import {describe,expect,it,vi} from 'vitest'
import type {CreativeRecord} from '../../shared/creative/contracts'
import type {CreativeToolReceipt} from '../../shared/creative/tools'
import {assessCreativeInputDelivery,runtimeDeliveryReceipt} from './CreativeInputDeliveryAssessment'

const receipt=(operationId:string,phase:CreativeToolReceipt['phase']='completed'):CreativeToolReceipt=>({operationId,tool:'canvas_create_nodes',projectId:'p',sessionId:'s',phase,targets:[],artifacts:[{kind:'workflow',id:'workflow'}],readVersions:[],warnings:[],nextActions:[],result:{}})
const record=(id:string,value:Record<string,unknown>):CreativeRecord=>({id,kind:'operation',projectId:'p',revision:1,value,createdAt:'2026-11-13T00:00:00Z',updatedAt:'2026-11-13T00:00:00Z'})
function fixture(values:CreativeToolReceipt[],ids=values.map(value=>value.operationId)){
  const records=new Map(values.map(value=>[value.operationId,record(value.operationId,{phase:'completed',receipt:value})]))
  const aggregate=vi.fn(async()=>({verified:true,delivery:'ready' as const}))
  const verifier={aggregate,verify:vi.fn(),collect:vi.fn()}
  const projects={get:async(_kind:unknown,id:string)=>records.get(id)}
  const turn=record('turn',{toolOperationIds:ids,text:'Final wording never grants completion.'})
  return {aggregate,verifier,records,input:{projects,verifier,projectId:'p',sessionId:'s',turn}}
}
describe('Main assessment of native input delivery',()=>{
  it('allows discussion without making or requiring a native object',async()=>{
    const f=fixture([])
    expect(await assessCreativeInputDelivery(f.input)).toEqual({verified:true,delivery:'not_required'})
    expect(f.aggregate).not.toHaveBeenCalled()
  })
  it('keeps accepted work pending despite a completed runtime reply',async()=>{
    const f=fixture([receipt('source','accepted')])
    expect(await assessCreativeInputDelivery(f.input)).toEqual({verified:false,delivery:'pending'})
    expect(f.aggregate).not.toHaveBeenCalled()
  })
  it('passes intermediate containers and exact collected source to the final structural check',async()=>{
    const source=receipt('source','accepted'),container=receipt('container'),collected={...receipt('collected'),tool:'delivery_collect',result:{sourceOperationId:'source'}}
    const f=fixture([source,container,collected])
    expect(await assessCreativeInputDelivery(f.input)).toEqual({verified:true,delivery:'ready'})
    expect(f.aggregate).toHaveBeenCalledWith({projectId:'p',sessionId:'s'},[runtimeDeliveryReceipt(container),runtimeDeliveryReceipt(collected)])
  })
  it.each(['missing','project','session','worker'] as const)('blocks a %s source receipt without granting a fallback success',async kind=>{
    const value={...receipt('source'),...(kind==='project'?{projectId:'other'}:kind==='session'?{sessionId:'other'}:kind==='worker'?{workItemId:'other'}:{})}
    const f=fixture(kind==='missing'?[]:[value],['source'])
    expect(await assessCreativeInputDelivery(f.input)).toEqual({verified:false,delivery:'blocked',reason:'receipt_unavailable'})
    expect(f.aggregate).not.toHaveBeenCalled()
  })
  it('reconstructs only the exact Main document identity and committed revision',()=>{
    const value={...receipt('document'),tool:'project_document',artifacts:[],result:{documentId:'saved-doc',revision:4}}
    expect(runtimeDeliveryReceipt(value).targetRefs).toEqual([{kind:'document',id:'saved-doc',revision:4}])
  })
  it('keeps a delegation without presentation refs pending instead of treating it as ordinary discussion',async()=>{
    const value={...receipt('delegate','accepted'),tool:'harness_delegate',artifacts:[],result:{workItemId:'delegate'}}
    const f=fixture([value])
    f.records.set('delegate-work',record('delegate',{sessionId:'s',state:'running'}))
    const projects={get:async(kind:unknown,id:string)=>kind==='work'?f.records.get(`${id}-work`):f.records.get(id)}
    expect(await assessCreativeInputDelivery({...f.input,projects})).toEqual({verified:false,delivery:'pending'})
    expect(f.aggregate).not.toHaveBeenCalled()
  })
  it('requires a succeeded delegated worker to pass its own exact work scope verification',async()=>{
    const value={...receipt('delegate','accepted'),tool:'harness_delegate',artifacts:[],result:{workItemId:'delegate'}}
    const delivered={...receipt('worker-document'),tool:'project_document',workItemId:'delegate',artifacts:[],result:{documentId:'document',revision:1}}
    const f=fixture([value])
    const work=record('delegate',{sessionId:'s',state:'succeeded',deliveries:[runtimeDeliveryReceipt(delivered)]})
    const projects={get:async(kind:unknown,id:string)=>kind==='work'?work:f.records.get(id)}
    expect(await assessCreativeInputDelivery({...f.input,projects})).toEqual({verified:true,delivery:'ready'})
    expect(f.aggregate).toHaveBeenCalledWith({projectId:'p',sessionId:'s',id:'delegate'},[runtimeDeliveryReceipt(delivered)])
  })
  it('assesses only the persisted continuation delivery range while preserving earlier failed receipts',async()=>{
    const value={...receipt('delegate','accepted'),tool:'harness_delegate',artifacts:[],result:{workItemId:'delegate'}}
    const earlier={...receipt('earlier'),workItemId:'delegate',delivery:'blocked' as const,result:{terminalFailure:true}}
    const delivered={...receipt('worker-document'),tool:'project_document',workItemId:'delegate',artifacts:[],result:{documentId:'document',revision:2}}
    const f=fixture([value])
    const deliveries=[runtimeDeliveryReceipt(earlier),runtimeDeliveryReceipt(delivered)]
    const work=record('delegate',{sessionId:'s',state:'succeeded',deliveries,continuation:{deliveryOffset:1}})
    const projects={get:async(kind:unknown,id:string)=>kind==='work'?work:f.records.get(id)}
    expect(await assessCreativeInputDelivery({...f.input,projects})).toEqual({verified:true,delivery:'ready'})
    expect(f.aggregate).toHaveBeenCalledWith({projectId:'p',sessionId:'s',id:'delegate'},[runtimeDeliveryReceipt(delivered)])
    expect(work.value.deliveries).toEqual(deliveries)
  })
  it.each([-1,1.5,3,'1'])('rejects an invalid persisted continuation delivery offset %s',async deliveryOffset=>{
    const value={...receipt('delegate','accepted'),tool:'harness_delegate',artifacts:[],result:{workItemId:'delegate'}}
    const f=fixture([value])
    const work=record('delegate',{sessionId:'s',state:'succeeded',deliveries:[runtimeDeliveryReceipt(receipt('worker-result'))],continuation:{deliveryOffset}})
    const projects={get:async(kind:unknown,id:string)=>kind==='work'?work:f.records.get(id)}
    expect(await assessCreativeInputDelivery({...f.input,projects})).toEqual({verified:false,delivery:'blocked',reason:'invalid_receipt'})
    expect(f.aggregate).not.toHaveBeenCalled()
  })
  it('retains the final empty failed collection so a failed generation cannot remain pending or become ready',async()=>{
    const source=receipt('source','accepted'),poll={...receipt('poll','waiting'),tool:'delivery_collect',artifacts:[],result:{sourceOperationId:'source'}},failed={...receipt('failed'),tool:'delivery_collect',artifacts:[],delivery:'blocked' as const,result:{sourceOperationId:'source',terminalFailure:true}}
    const f=fixture([source,poll,failed]);f.aggregate.mockResolvedValue({verified:false,delivery:'blocked'} as never)
    expect(await assessCreativeInputDelivery(f.input)).toEqual({verified:false,delivery:'blocked'})
    expect(f.aggregate).toHaveBeenCalledWith({projectId:'p',sessionId:'s'},[runtimeDeliveryReceipt(failed)])
  })
  it('verifies a worker follow-up document with no business artifact array in the same immutable work scope',async()=>{
    const value={...receipt('document'),tool:'project_document',workItemId:'worker',artifacts:[],result:{documentId:'saved-document',revision:2}}
    const f=fixture([value])
    expect(await assessCreativeInputDelivery({...f.input,workItemId:'worker'})).toEqual({verified:true,delivery:'ready'})
    expect(f.aggregate).toHaveBeenCalledWith({projectId:'p',sessionId:'s',id:'worker'},[runtimeDeliveryReceipt(value)])
  })
  it('does not let a collection for another source cover a still-accepted generation',async()=>{
    const f=fixture([receipt('source','accepted'),{...receipt('other-collected'),tool:'delivery_collect',result:{sourceOperationId:'unrelated'}}])
    expect(await assessCreativeInputDelivery(f.input)).toEqual({verified:false,delivery:'pending'})
    expect(f.aggregate).not.toHaveBeenCalled()
  })
  it('retains an unknown source despite a later completed observation',async()=>{
    const unknown=receipt('source','outcome_unknown'),collected={...receipt('collected'),tool:'delivery_collect',result:{sourceOperationId:'source'}}
    const f=fixture([unknown,collected]);f.aggregate.mockResolvedValue({verified:false,delivery:'blocked'} as never)
    expect(await assessCreativeInputDelivery(f.input)).toEqual({verified:false,delivery:'blocked'})
    expect(f.aggregate).toHaveBeenCalledWith({projectId:'p',sessionId:'s'},[runtimeDeliveryReceipt(unknown),runtimeDeliveryReceipt(collected)])
  })
  it.each(['cancelled','outcome_unknown'] as const)('does not show an accepted source as still generating after exact %s readback', async phase => {
    const source=receipt('source','accepted'), observed={...receipt('observation',phase),tool:'delivery_collect',artifacts:[],result:{sourceOperationId:'source'}}
    const f=fixture([source,observed])
    expect(await assessCreativeInputDelivery(f.input)).toEqual({verified:false,delivery:'blocked',reason:phase})
    expect(f.aggregate).not.toHaveBeenCalled()
  })

})
