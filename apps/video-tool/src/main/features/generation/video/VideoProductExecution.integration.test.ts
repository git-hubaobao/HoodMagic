import { createAcceptedGenerationRun, type JsonObject } from '@hoodmagic/generation-core'
import { getReviewedVideoModelCapabilities, type ProviderHttpRequest } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { createOfficialVideoTaskService } from '../../../bootstrap/OfficialVideoTaskService'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'
import { officialVideoCapabilityValues } from '../../../media/registry/officialVideoManifests'
import { createBuiltInProviderCapabilityRegistry } from '../../../media/registry/builtInProviderCapabilityRegistry'
import { createBuiltInProviderTransportBindingResolver } from '../../../media/runtime/ProviderTransportBindingResolver'
import { VideoGenerationRequestPreparer, type CanonicalVideoGenerationReference } from './VideoGenerationRequestPreparer'
import { ContractBackedVideoProviderGateway } from './VideoProviderGateway'
import { VideoGenerationExecutor } from './VideoGenerationExecutor'
import { VideoBoundTaskPreparer } from './VideoBoundTaskPreparer'
import { encodeVideoProviderTaskRoutingSnapshot } from './VideoProviderTaskRoutingSnapshot'
import { resolveVideoV5GatewayBinding } from './VideoV5RuntimeBinding'

// Real product policy, request preparation, executor, official adapter and task recovery. Fake I/O only.
const now = '2026-12-15T00:00:00.000Z'
const sd = 'doubao-seedance-2-5-260628'
const seed = 'doubao-seedance-2-0-260128'
const wan = 'wan2.7-r2v'
type Kind = 'image' | 'video' | 'audio'
function fixture(model: string, kinds: Kind[], controls: JsonObject = {}, override: Partial<MainOnlyResolvedProviderRuntimeBinding> = {}) {
  const ark = model.startsWith('doubao-')
  const mini = model.startsWith('MiniMax') || model === 'S2V-01'
  const provider = ark ? 'volcengine' : mini ? 'minimax' : 'bailian'
  const adapterId = ark ? 'volcengine.seedance' : mini ? 'minimax.h3' : 'bailian.wan'
  const runtime: MainOnlyResolvedProviderRuntimeBinding = {
    modelConfigId: 'model', providerProfileId: 'profile', providerConnectionId: 'connection', providerDefinitionId: provider,
    adapterId, contractVersion: 1, mediaKind: 'video', upstreamModel: model,
    endpointSchemaId: ark ? 'endpoint.volcengine-ark.v1' : mini ? 'endpoint.minimax-h3.v1' : 'endpoint.bailian-wan.v1',
    endpointConfig: ark ? {region:'cn-beijing'} : {baseUrl: mini ? 'https://api.minimaxi.com' : 'https://dashscope.aliyuncs.com'},
    credentials: {apiKey:'synthetic-only'}, capabilitySchemaId: `capability.${adapterId}.v1`,
    capabilityValues: officialVideoCapabilityValues(model) ?? getReviewedVideoModelCapabilities(model)!, ...override,
  }
  const references = kinds.map((mediaKind, order) => {
    const hash = String(order + 1).repeat(64)
    return {kind:'asset', origin:'uploaded_asset', assetId:`asset-${mediaKind}${order}`, contentHash:hash,
      contentIdentity:`sha256:${hash}`, mediaKind, role:`reference_${mediaKind}`, order}
  })
  const mixed = kinds.length === 2 && kinds.includes('video') && kinds.includes('image')
  const mentions = references.map((r,index) => ({bindingId:`edge:edge-${index}`,mediaKind:r.mediaKind,ordinal:1,
    sourceNodeId:`source-${index}`,contentIdentity:r.contentIdentity,contentHash:r.contentHash,bindingMode:'follow_active'}))
  const clock = { now: () => now }, ids = {nextId: (scope: string) => scope + '-1'}
  const run = createAcceptedGenerationRun({
    type:'start_generation', commandId:'command', workflowId:'workflow', nodeId:'node', mediaKind:'video',
    inputSnapshot:{ prompt:mixed ? ark ? '@视频1 和 @图片1' : '视频1 和 图1' : 'Synthetic paper bird', references, ...(mixed ? {mentions} : {}) },
    configurationSnapshot:{providerId:'profile', modelId:model, modelConfigId:'model', generationMode:'reference',
      resolution:'720p', ratio:'16:9', duration:5, generateAudio:false, enableWebSearch:false, watermark:false, returnLastFrame:false, ...controls},
    submittedBy:'user', expectedNodeRevision:1,
  }, 1, {clock, ids})
  const resolve = vi.fn(async ({reference:r}: {reference:CanonicalVideoGenerationReference}) => {
    if (r.kind !== 'asset') throw new Error('unexpected reference')
    return {kind:r.kind, origin:r.origin, assetId:r.assetId, contentHash:r.contentHash, contentIdentity:r.contentIdentity,
      mediaKind:r.mediaKind, availability:'available' as const, url:'https://fixture.invalid/'+r.assetId,
      mediaFacts:{width:1280, height:720, sizeBytes:100, mimeType:r.mediaKind === 'image' ? 'image/png' : r.mediaKind === 'audio' ? 'audio/mpeg' : 'video/mp4',
        ...(r.mediaKind === 'audio' ? {durationSeconds:4} : {}),
        ...(r.mediaKind === 'video' ? {durationSeconds:8, framesPerSecond:24, codec:'avc1'} : {})}}
  })
  const resolveRuntimeBinding = vi.fn(async () => runtime)
  const resolveAnnotation = vi.fn(async () => ({ frames: [{
    frameId:'marked-frame', timestamp:2.5, description:'Replace the marked leaf',
    assetId:`video-annotation-${'e'.repeat(64)}`, contentHash:'e'.repeat(64),
  }] }))
  const preparer = new VideoGenerationRequestPreparer({resolveAnnotation,resolveRuntimeBinding, resolveMediaModel:vi.fn(), getMediaProviderCredential:vi.fn(), references:{resolve}})
  const http = vi.fn(async (input:ProviderHttpRequest) => {
    const data = input.method === 'POST' ? ark ? {id:'task_1'} : {output:{task_id:'task_1',task_status:'PENDING'}} :
      ark ? {id:'task_1',model,status:'succeeded',content:{video_url:'https://fixture.invalid/output.mp4'}} :
        {output:{task_id:'task_1',task_status:'SUCCEEDED',video_url:'https://fixture.invalid/output.mp4'}}
    return {status:200,headers:{},elapsedMs:1,body:new TextEncoder().encode(JSON.stringify(data))}
  })
  let snapshot: JsonObject | undefined
  const boundTaskPreparer = new VideoBoundTaskPreparer({resolveRuntimeBinding, routingSnapshots:{getProviderTaskRoutingSnapshot:async()=>snapshot}})
  const gateway = new ContractBackedVideoProviderGateway({createTaskService:route=>createOfficialVideoTaskService(route.provider,{request:http}),now:clock.now})
  const executor = new VideoGenerationExecutor({requestPreparer:preparer,boundTaskPreparer,gateway,materializer:{materialize:vi.fn()}})
  const context = {run, clock, ids, cancellation:{aborted:false,throwIfAborted:vi.fn()}}
  const submit = async () => {
    const accepted = await executor.submit(await executor.prepare(context),context)
    if (accepted.disposition !== 'provider_accepted') throw new Error(JSON.stringify(accepted))
    snapshot = accepted.providerTaskRoutingSnapshot
    expect(JSON.stringify(snapshot)).not.toMatch(/synthetic-only|fixture.invalid/)
    const running = {...run,status:'running' as const,providerBinding:{provider,accountScope:'connection',providerTaskId:'task_1',boundAt:now}}
    expect(await executor.reconcile(running,context)).toEqual({status:'provider_succeeded'})
    expect(http.mock.calls.filter(([r])=>r.method==='POST')).toHaveLength(1)
    expect(resolve).toHaveBeenCalledTimes(kinds.length + (controls.annotationDocument ? 1 : 0))
    const request = http.mock.calls[0]![0]
    expect(request.url.pathname).toBe(ark ? '/api/v3/contents/generations/tasks' : '/api/v1/services/aigc/video-generation/video-synthesis')
    return JSON.parse(String(request.body))
  }
  // Simulate a durable, already accepted receipt without submitting a now-disallowed model.
  const recoverReceipt = (override: JsonObject = {}) => {
    const binding = resolveVideoV5GatewayBinding(runtime)
    snapshot = {...encodeVideoProviderTaskRoutingSnapshot({binding,request:{provider,model,modelConfigId:'model'}}), ...override}
    const running = {...run,status:'running' as const,providerBinding:{provider,accountScope:'connection',providerTaskId:'task_1',boundAt:now}}
    return executor.reconcile(running,context)
  }
  return {resolve,resolveAnnotation,http,submit,run,preparer,executor,context,recoverReceipt}
}

describe('production video product admission', () => {
  const invalid: [string, Kind[], JsonObject?, Partial<MainOnlyResolvedProviderRuntimeBinding>?][] = [
    ['wan2.6-t2v',[]], ['wan2.6-r2v-flash',[]], [wan,[]],
    ['wan2.1-vace-plus',['image','video']], ['wan2.7-t2v',[],{generationMode:'text_only'}], ['S2V-01',['image']], ['MiniMax-H3',['video','image']],
    [sd,['image'],{generationMode:'first_frame'}], [seed,['video'],{generationMode:'extend',extendDirection:'forward'}],
    [sd,[],{generationMode:'text_only',bailian:{negativePrompt:'unexpected'}}],
    [sd,['image'],{avatar:{quality:'std'}}],
    [wan,['image','video'],{bailian:{reference:{firstFrameImageIndex:0}}}],
    [wan,['image','video','audio'],{ratio:'adaptive',bailian:{reference:{firstFrameImageIndex:0,voices:[{mediaKind:'image',referenceIndex:0,audioIndex:0}]}}}],
    [seed,['video'],{generationMode:'edit',primarySource:{kind:'asset',assetId:'asset-video0'},ratio:'adaptive',duration:-1,
      annotationDocument:{id:'doc-one',version:2,sourceRevision:'revision-one'}}],
    [sd,['audio']], [sd,['video'],{generationMode:'edit',duration:-1,ratio:'adaptive'}], [wan,['video'],{duration:11}],
    [wan,['video','image','image','image','image','image']], [wan,['image','audio']], ['wan2.6-r2v',['video','audio']],
    [wan,[],{generationMode:'text_only'}], [wan,['video'],{},{providerDefinitionId:'third-party-compatible'}],
    [wan,['video'],{},{endpointConfig:{baseUrl:'https://relay.invalid'}}], [wan,['video'],{},{endpointSchemaId:'endpoint.bailian-image.v1'}],
    [sd,['video'],{officialRegistrations:[{kind:'official_registration', registrationId:'portrait-canvas',mediaKind:'image',role:'reference_image'}]}],
  ]
  it.each(invalid)('rejects %s %j %j %j before resolving media or making requests',async (model,kinds,controls,override)=>{
    const f = fixture(model,kinds,controls,override)
    const saved = JSON.stringify(f.run)
    await expect(f.submit()).rejects.toMatchObject({code:expect.stringMatching(/^video_generation_(catalog|request)_invalid$/)})
    expect(f.resolve).not.toHaveBeenCalled()
    expect(f.http).not.toHaveBeenCalled()
    expect(f.resolveAnnotation).not.toHaveBeenCalled()
    expect(JSON.stringify(f.run)).toBe(saved)
  })
  it('submits prompt-only Seedance Fast to the Ark API root and recovers the same task', async () => {
    const model = 'doubao-seedance-2-0-fast-260128'
    const endpointSchemaId = 'endpoint.volcengine-seedance-url.v1'
    const endpointConfig = { baseUrl: 'https://ark.cn-beijing.volces.com/api/v3' }
    const transport = createBuiltInProviderTransportBindingResolver(createBuiltInProviderCapabilityRegistry()).resolve({
      adapterId: 'volcengine.seedance', contractVersion: 1, endpointSchemaId, endpointConfig,
      credentialSchemaId: 'credential.volcengine-ark.v1', credentials: { apiKey: 'synthetic-only' },
    })
    // This fixture starts after the compiler freezes a prompt-only reference draft.
    const f = fixture(model, [], { generationMode: 'text_only', resolution: '480p', duration: 4 }, {
      endpointSchemaId, endpointConfig, transport,
    })
    expect(await f.submit()).toMatchObject({ model, resolution: '480p', duration: 4, ratio: '16:9', generate_audio: false })
  })
  it.each(['wan2.6-r2v-flash', wan])('submits %s with one reviewed image to the native workspace root', async model => {
    const f = fixture(model, ['image'], {}, { endpointConfig: { baseUrl: 'https://workspace.cn-beijing.maas.aliyuncs.com/api/v1' } })
    const url = 'https://fixture.invalid/asset-image0'
    expect(await f.submit()).toMatchObject(model === wan
      ? { model, input: { media: [{ type: 'reference_image', url }] }, parameters: { duration: 5, resolution: '720P', ratio: '16:9' } }
      : { model, input: { reference_urls: [url] }, parameters: { duration: 5, size: '1280*720', audio: false } })
    expect(f.http.mock.calls.every(([request]) => request.url.hostname === 'workspace.cn-beijing.maas.aliyuncs.com')).toBe(true)
  })
  it.each([sd,seed,'doubao-seedance-2-0-fast-260128','doubao-seedance-2-0-mini-260615',wan,'wan2.6-r2v','wan2.6-r2v-flash'].flatMap(model =>
    (['video','image'] as const).map(first=>({model,first}))))('$model keeps $first first and recovers without resubmission',async ({model,first})=>{
    const kinds: Kind[] = [first, first==='image'?'video':'image']
    const body = await fixture(model,kinds).submit()
    const urls = kinds.map((k,i)=>`https://fixture.invalid/asset-${k}${i}`)
    if (model===wan) expect(body.input.prompt).toBe('视频1 和 图1')
    else if (model==='wan2.6-r2v' || model==='wan2.6-r2v-flash') expect(body.input.prompt).toBe(first==='video' ? 'character1 和 character2' : 'character2 和 character1')
    else expect(body.content[0]).toEqual({type:'text',text:'@视频1 和 @图片1'})
    if (model===wan) expect(body.input.media).toEqual(kinds.map((k,i)=>({type:`reference_${k}`,url:urls[i]})))
    else if (model==='wan2.6-r2v' || model==='wan2.6-r2v-flash') {
      expect(body.input.reference_urls).toEqual(urls)
      if (model==='wan2.6-r2v-flash') expect(body.parameters.audio).toBe(false)
      else expect(body.parameters).not.toHaveProperty('audio')
    }
    else {
      expect(body.content.slice(1)).toEqual(kinds.map((k,i)=>({type:`${k}_url`,role:`reference_${k}`,[`${k}_url`]:{url:urls[i]}})))
      if (model===sd) expect(body.omni_reference_task_type).toBe('reference')
    }
  })
  it('denies new Wan T2V creation but polls a matching historic receipt with no media lookup or POST',async()=>{
    const f = fixture('wan2.7-t2v',[],{generationMode:'text_only'})
    await expect(f.submit()).rejects.toMatchObject({code:'video_generation_catalog_invalid'})
    expect(f.http).not.toHaveBeenCalled()
    expect(await f.recoverReceipt()).toEqual({status:'provider_succeeded'})
    expect(f.http.mock.calls.map(([r])=>[r.method,r.url.pathname])).toEqual([['GET','/api/v1/tasks/task_1']])
    expect(f.resolve).not.toHaveBeenCalled()
  })
  it('never follows a third-party receipt through a different official route',async()=>{
    const f = fixture('wan2.7-t2v',[],{generationMode:'text_only'})
    await f.recoverReceipt({contract:'third-party.bailian.v1'})
    expect(f.http).not.toHaveBeenCalled()
    expect(f.resolve).not.toHaveBeenCalled()
  })
  it('binds Wan 2.7 reference_voice only to the selected visual, not as a standalone media item',async()=>{
    const body = await fixture(wan,['video','audio','image'],{
      bailian:{reference:{voices:[{mediaKind:'video',referenceIndex:0,audioIndex:0}]}},
    }).submit()
    expect(body.input.media).toEqual([
      {type:'reference_video',url:'https://fixture.invalid/asset-video0',reference_voice:'https://fixture.invalid/asset-audio1'},
      {type:'reference_image',url:'https://fixture.invalid/asset-image2'},
    ])
  })
  it('keeps an explicit Wan 2.7 first frame separate from numbered references and omits ratio',async()=>{
    const body = await fixture(wan,['image','video'],{ratio:'adaptive',bailian:{reference:{firstFrameImageIndex:0}}}).submit()
    expect(body.input.media).toEqual([
      {type:'first_frame',url:'https://fixture.invalid/asset-image0'},
      {type:'reference_video',url:'https://fixture.invalid/asset-video1'},
    ])
    expect(body.input.prompt).toBe('视频1 和 首帧')
    expect(body.parameters).not.toHaveProperty('ratio')
  })
  it('accepts five ordered Wan 2.7 visuals at ten seconds', async()=>{
    const body = await fixture(wan,['video','image','image','image','image'],{duration:10}).submit()
    expect(body.input.media).toHaveLength(5)
    expect(body.parameters.duration).toBe(10)
  })
  it('rejects a substituted mode between preparation and submit without sending HTTP',async()=>{
    const f = fixture(sd,['image'])
    const prepared = await f.executor.prepare(f.context)
    const result = await f.executor.submit({...prepared,request:{...prepared.request,mode:'first_frame'}}, f.context)
    expect(result).toMatchObject({disposition:'failed',error:{code:'video_generation_catalog_invalid'}})
    expect(f.http).not.toHaveBeenCalled()
  })
  it.each([sd,seed])('submits a %s text-only compilation without a synthetic first frame',async model=>{
    const body = await fixture(model,[],{generationMode:'text_only'}).submit()
    expect(body.content).toEqual([{type:'text',text:'Synthetic paper bird'}])
    expect(body).not.toHaveProperty('omni_reference_task_type')
  })
  it('submits a 2.5 edit with a bound annotation frame, not an ordinary mixed-reference request',async()=>{
    const primarySource = {kind:'asset',assetId:'asset-video0'}
    const annotationDocument = {id:'doc-one',version:2,sourceRevision:'revision-one'}
    const f = fixture(sd,['video'],{generationMode:'edit',primarySource,annotationDocument,ratio:'adaptive',duration:-1})
    const body = await f.submit()
    expect(f.resolveAnnotation).toHaveBeenCalledWith(annotationDocument,primarySource)
    expect(body).toMatchObject({model:sd,omni_reference_task_type:'edit',ratio:'adaptive',duration:-1})
    expect(body.content[0].text).toContain('@图片1 对应主源@视频1第 2.500 秒')
    expect(body.content[0].text).toContain('Replace the marked leaf')
    expect(body.content.slice(1)).toEqual([
      {type:'video_url',role:'reference_video',video_url:{url:'https://fixture.invalid/asset-video0'}},
      {type:'image_url',role:'reference_image',image_url:{url:`https://fixture.invalid/video-annotation-${'e'.repeat(64)}`}},
    ])
    expect(body).not.toHaveProperty('annotationDocument')
  })
  it('submits the reviewed native edit operation',async()=>{
    const body = await fixture(sd,['video'],{generationMode:'edit',primarySource:{kind:'asset',assetId:'asset-video0'},ratio:'adaptive',duration:-1}).submit()
    expect(body).toMatchObject({model:sd,omni_reference_task_type:'edit',ratio:'adaptive',duration:-1})
  })
})
