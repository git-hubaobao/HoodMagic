import { createHash } from 'node:crypto'
import { publishScopedVoiceResources, voiceBindingScope } from '../features/generation/audio/VoiceResourceCatalog'
import type { recordProviderResourceUsage } from '../usage/ProviderResourceUsage'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import type { MainOnlyResolvedProviderRuntimeBinding } from './mediaConfigurationV5Service'
import { KlingElementResourceService, klingElementBindingScope } from './KlingElementResourceService'
const folders: string[] = []
afterEach(async () => { await Promise.all(folders.splice(0).map(path => rm(path,{recursive:true,force:true}))) })
const binding: MainOnlyResolvedProviderRuntimeBinding = {
  providerDefinitionId:'kling', modelConfigId:'model', providerProfileId:'profile', providerConnectionId:'connection',
  adapterId:'kling.images', contractVersion:1, mediaKind:'image', upstreamModel:'kling-v3-omni',
  endpointSchemaId:'endpoint.kling.v1', endpointConfig:{baseUrl:'https://api-beijing.klingai.com'},
  credentials:{apiKey:'fixture-key'}, capabilitySchemaId:'fixture', capabilityValues:{},
}
const requestId = '1fd8ea66-e21e-4bbf-aa9c-96a9fd9a4e80'
const elementId = '829836802793406551'
const task = (status='succeed', ownedBy='owner') => ({ task_id:'task-1', task_status:status,
  task_info:{external_task_id:requestId}, ...(status==='succeed'?{task_result:{elements:[{
    element_id:elementId,element_name:'Subject',element_description:'A subject',reference_type:'image_refer',owned_by:ownedBy,status:'succeed',
  }]}}:{}) })
const fixture = async (recordUsage?: typeof recordProviderResourceUsage) => {
  const directory=await mkdtemp(join(tmpdir(),'kling-elements-')); folders.push(directory)
  let current=binding
  const replies: unknown[]=[]
  const request=vi.fn(async (_request: Parameters<ProviderHttpClient['request']>[0]) => {
    const next=replies.shift()
    if (next instanceof Error) throw next
    return {status:200,headers:{},body:new TextEncoder().encode(JSON.stringify({code:0,data:next})),elapsedMs:1}
  })
  const createService=() => new KlingElementResourceService({dataDirectory:directory,httpClient:{request},resolveRuntimeBinding:async()=>current,now:()=>1000,...(recordUsage ? {recordUsage} : {})})
  const service=createService()
  const input=async()=>({modelConfigId:'model',expectedScope:(await service.list('model')).scope,requestId,name:'Subject',description:'A subject',referenceType:'image_refer' as const,tags:[],consentConfirmed:true as const})
  return {directory,replies,request,service,input,createService,setBinding:(value:typeof binding)=>{current=value}}
}
describe('Main scoped Kling element receipts',()=>{
  it('starts with no store and returns an opaque session scope, not credential fingerprint',async()=>{
    const f=await fixture(), list=await f.service.list('model')
    expect(list.resources).toEqual([]); expect(list.scope).toMatch(/^[a-f0-9]{64}$/)
    expect(list.scope).not.toBe(klingElementBindingScope(binding)); expect(f.request).not.toHaveBeenCalled()
  })
  it('persists a submitted task before GET, never recreates the same request, and resumes after restart',async()=>{
    const f=await fixture(); f.replies.push(task('submitted'))
    const input=await f.input(), prepare=vi.fn(async()=>({images:['AQ==','Ag==']}))
    const created=await f.service.create(input,prepare)
    expect(created.resources[0]?.state).toBe('submitted')
    const stored=JSON.parse(await readFile(join(f.directory,'kling-element-resources.json'),'utf8'))
    expect(stored.rows[0].taskId).toBe('task-1')
    await f.service.create(input,prepare); expect(f.request).toHaveBeenCalledTimes(1); expect(prepare).toHaveBeenCalledTimes(1)
    const restarted=f.createService(), fresh=await restarted.list('model'); f.replies.push(task())
    const ready=await restarted.refresh('model',fresh.scope,fresh.resources[0]!.receiptId)
    expect(ready.resources[0]?.state).toBe('ready')
    expect(f.request.mock.calls.map(call=>call[0].method)).toEqual(['POST','GET'])
    expect(JSON.stringify(ready)).not.toContain(elementId); expect(JSON.stringify(ready)).not.toContain('fixture-key')
  })
  it('keeps an uncertain submission without another POST and recovers it by external request identity',async()=>{
    const f=await fixture(), input=await f.input(); f.replies.push(new Error('network'))
    await expect(f.service.create(input,async()=>({images:['AQ==','Ag==']}))).rejects.toThrow('unknown')
    await f.service.create(input,async()=>{throw Error('must not prepare again')})
    expect(f.request).toHaveBeenCalledTimes(1)
    const before=await f.service.list('model'); expect(before.resources[0]?.state).toBe('submission_unknown')
    f.replies.push([task()]); const after=await f.service.sync('model',before.scope,'custom',1)
    expect(after.resources).toHaveLength(1); expect(after.resources[0]?.state).toBe('ready')
  })
  it('rejects changed keys and frozen connection mismatches without sending a request',async()=>{
    const f=await fixture(), input=await f.input()
    f.setBinding({...binding,credentials:{apiKey:'different-fixture'}})
    await expect(f.service.sync('model',input.expectedScope,'custom',1)).rejects.toThrow('account changed')
    await expect(f.service.resolveElementReceipts('model',[],{providerConnectionId:'connection',apiKey:'fixture-key',baseUrl:'https://api-beijing.klingai.com'})).rejects.toThrow('account changed')
    expect(f.request).not.toHaveBeenCalled()
  })
  it('refreshes a custom receipt before consumption and preserves int64 exactly',async()=>{
    const f=await fixture(); f.replies.push(task())
    const list=await f.service.create(await f.input(),async()=>({images:['AQ==','Ag==']}))
    f.replies.push(task())
    expect(await f.service.resolveElementReceipts('model',[list.resources[0]!.receiptId],{providerConnectionId:'connection',apiKey:'fixture-key',baseUrl:'https://api-beijing.klingai.com/'}))
      .toEqual([{elementId,referenceType:'image_refer'}])
    expect(f.request.mock.calls.at(-1)?.[0].method).toBe('GET')
  })
  it('never deletes official resources, including official ownership returned from a custom list',async()=>{
    const f=await fixture(), input=await f.input(); f.replies.push([task('succeed','kling')])
    const list=await f.service.sync('model',input.expectedScope,'custom',1)
    expect(list.resources[0]).toMatchObject({kind:'official',canDelete:false})
    await expect(f.service.deleteRemote('model',list.scope,list.resources[0]!.receiptId,true)).rejects.toThrow()
    expect(f.request).toHaveBeenCalledTimes(1)
  })
  it('does not re-enable an uncertain deletion or permit generation after it',async()=>{
    const f=await fixture(); f.replies.push(task())
    let list=await f.service.create(await f.input(),async()=>({images:['AQ==','Ag==']}))
    const id=list.resources[0]!.receiptId; f.replies.push(new Error('disconnect'))
    list=await f.service.deleteRemote('model',list.scope,id,true); expect(list.resources[0]?.state).toBe('deletion_unknown')
    f.replies.push(task()); list=await f.service.refresh('model',list.scope,id)
    expect(list.resources[0]?.state).toBe('deletion_unknown')
    await expect(f.service.resolveElementReceipts('model',[id])).rejects.toThrow('unavailable')
    await expect(f.service.deleteRemote('model',list.scope,id,true)).rejects.toThrow()
    expect(f.request.mock.calls.filter(call=>call[0].url.pathname.includes('delete-elements'))).toHaveLength(1)
  })
  it('rejects an incomplete successful result without publishing a ready receipt',async()=>{
    const f=await fixture(); f.replies.push({...task(),task_result:{elements:[{element_id:elementId}]}})
    await expect(f.service.create(await f.input(),async()=>({images:['AQ==','Ag==']}))).rejects.toThrow()
    expect((await f.service.list('model')).resources[0]?.state).toBe('submitted')
  })
  it('replays pending local usage with the same identity after restart without submitting provider work',async()=>{
    let unavailable=true
    const usage=vi.fn<typeof recordProviderResourceUsage>(async()=>{ if(unavailable) throw new Error('local journal unavailable') })
    const f=await fixture(usage), input=await f.input()
    await expect(f.service.create(input,async()=>({images:['AQ==','Ag==']}))).rejects.toThrow('journal unavailable')
    expect(f.request).not.toHaveBeenCalled()
    const before=JSON.parse(await readFile(join(f.directory,'kling-element-resources.json'),'utf8'))
    expect(before.rows[0].usage).toMatchObject({pending:true,sequence:1,status:'submission_unknown',observedAt:'1970-01-01T00:00:01.000Z'})
    unavailable=false
    const restarted=f.createService(), list=await restarted.list('model')
    expect(list.resources[0]?.state).toBe('submission_unknown')
    expect(usage.mock.calls[1]).toEqual(usage.mock.calls[0])
    await restarted.create({...input,expectedScope:list.scope},async()=>{throw Error('no repeat preparation')})
    expect(f.request).not.toHaveBeenCalled()
    const after=JSON.parse(await readFile(join(f.directory,'kling-element-resources.json'),'utf8'))
    expect(after.rows[0].usage.pending).toBeUndefined()
  })
  it('retains an accepted task and replays queued usage after a local journal failure',async()=>{
    let failQueued=true
    const usage=vi.fn<typeof recordProviderResourceUsage>(async(_directory,event)=>{if(event.status==='queued'&&failQueued)throw Error('journal unavailable')})
    const f=await fixture(usage); f.replies.push(task('submitted'))
    await expect(f.service.create(await f.input(),async()=>({images:['AQ==','Ag==']}))).rejects.toThrow('pending')
    const stored=JSON.parse(await readFile(join(f.directory,'kling-element-resources.json'),'utf8'))
    expect(stored.rows[0]).toMatchObject({state:'submitted',taskId:'task-1',usage:{pending:true,sequence:2,status:'queued'}})
    failQueued=false
    const restarted=f.createService(); await restarted.list('model')
    expect(usage.mock.calls[2]).toEqual(usage.mock.calls[1])
    expect(f.request).toHaveBeenCalledTimes(1)
  })
  it('requires an explicitly synchronized same-account voice and rejects stale scopes before media preparation',async()=>{
    const f=await fixture(), videoBinding={...binding,adapterId:'kling.video',mediaKind:'video' as const,upstreamModel:'kling-v3-omni'}
    f.setBinding(videoBinding)
    const voiceId='fixture-element-voice', expectedScope=createHash('sha256').update(voiceBindingScope(videoBinding)).digest('hex')
    publishScopedVoiceResources(videoBinding,[{providerConnectionId:'connection',voiceId,label:'Fixture',kind:'cloned',state:'ready',enabled:true}])
    const input=await f.input(), prepare=vi.fn(async()=>({images:['AQ==','Ag==']}))
    await expect(f.service.create({...input,voice:{voiceId,expectedScope:'0'.repeat(64)}},prepare)).rejects.toThrow('same Kling video account')
    await expect(f.service.create({...input,referenceType:'video_refer',voice:{voiceId,expectedScope}},prepare)).rejects.toThrow('same Kling video account')
    expect(prepare).not.toHaveBeenCalled();expect(f.request).not.toHaveBeenCalled()
    f.replies.push(task('submitted')); await f.service.create({...input,voice:{voiceId,expectedScope}},prepare)
    expect(JSON.parse(String(f.request.mock.calls[0]?.[0].body)).element_voice_id).toBe(voiceId)
  })
  it('rechecks voice availability after source preparation and does not send a disabled voice',async()=>{
    const f=await fixture(), videoBinding={...binding,adapterId:'kling.video',mediaKind:'video' as const,upstreamModel:'kling-v3-omni'}
    f.setBinding(videoBinding)
    const voiceId='fixture-element-revoked', expectedScope=createHash('sha256').update(voiceBindingScope(videoBinding)).digest('hex')
    const voice={providerConnectionId:'connection',voiceId,label:'Fixture',kind:'cloned' as const,state:'ready' as const,enabled:true}
    publishScopedVoiceResources(videoBinding,[voice])
    await expect(f.service.create({...await f.input(),voice:{voiceId,expectedScope}},async()=>{
      publishScopedVoiceResources(videoBinding,[{...voice,enabled:false}]);return {images:['AQ==','Ag==']}
    })).rejects.toThrow('unavailable')
    expect(f.request).not.toHaveBeenCalled()
  })

})
