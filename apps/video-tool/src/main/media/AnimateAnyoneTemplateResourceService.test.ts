import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProviderHttpResponse } from '@hoodmagic/video-core'
import type { MainOnlyResolvedProviderRuntimeBinding } from './mediaConfigurationV5Service'
import { AnimateAnyoneTemplateResourceService, animateAnyoneTemplateScope } from './AnimateAnyoneTemplateResourceService'
import type { recordProviderResourceUsage } from '../usage/ProviderResourceUsage'
import type { AnimateAnyoneTemplateSource } from './AnimateAnyoneTemplateSource'

const roots: string[] = []
afterEach(async () => { await Promise.all(roots.splice(0).map(path => rm(path,{recursive:true,force:true}))) })
const binding = (): MainOnlyResolvedProviderRuntimeBinding => ({
  modelConfigId:'model-a',providerProfileId:'profile-a',providerConnectionId:'connection-a',providerDefinitionId:'bailian',
  adapterId:'bailian.wan',contractVersion:1,mediaKind:'video',upstreamModel:'animate-anyone-gen2',
  endpointSchemaId:'endpoint.bailian-wan.v1',endpointConfig:{baseUrl:'https://dashscope.aliyuncs.com/api/v1'},
  credentials:{apiKey:'fixture-secret'},capabilitySchemaId:'video.bailian-wan.v1',capabilityValues:{},
})
const source = (): AnimateAnyoneTemplateSource => {
  const bytes = Buffer.from('isolated video source fixture')
  return { bytes,contentHash:createHash('sha256').update(bytes).digest('hex'),extension:'.mp4',mimeType:'video/mp4',
    facts:{mimeType:'video/mp4',sizeBytes:bytes.length,width:720,height:1280,durationSeconds:5,framesPerSecond:30,codec:'avc1'} }
}
const response = (output: unknown, usage?: unknown): ProviderHttpResponse => ({
  status:200,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify({output,...(usage?{usage}:{})})),elapsedMs:1,
})
const fixture = async () => {
  await mkdir(join(process.cwd(),'tmp'),{recursive:true})
  const dataDirectory = await mkdtemp(join(process.cwd(),'tmp','animate-template-test-')); roots.push(dataDirectory)
  let current = binding()
  const http = {request:vi.fn().mockResolvedValue(response({task_id:'task-a',task_status:'PENDING'}))}
  const usage = vi.fn(async (_dir: string, _input: Parameters<typeof recordProviderResourceUsage>[1]) => {})
  const options = {dataDirectory,httpClient:http,resolveRuntimeBinding:async () => current,recordUsage:usage}
  const service = new AnimateAnyoneTemplateResourceService(options)
  const request = {modelConfigId:'model-a',expectedScope:(await service.list('model-a')).scope,requestId:randomUUID(),name:'Motion',consentConfirmed:true as const}
  const upload = vi.fn(async () => 'https://media.example.com/source.mp4')
  const expected = {providerConnectionId:current.providerConnectionId,apiKey:current.credentials.apiKey!,baseUrl:current.endpointConfig.baseUrl as string}
  return {service,http,request,upload,expected,options,usage,setBinding:(next:MainOnlyResolvedProviderRuntimeBinding)=>{current=next}}
}

describe('AnimateAnyone private template lifecycle', () => {
  it('lists locally, creates exactly the documented task, refreshes to a private ready receipt and resolves after restart', async () => {
    const f = await fixture()
    expect(f.http.request).not.toHaveBeenCalled()
    const submitted = await f.service.create(f.request,source(),f.upload)
    expect(submitted.resources[0]?.state).toBe('submitted')
    const call = f.http.request.mock.calls[0]![0]
    expect(call.url.toString()).toBe('https://dashscope.aliyuncs.com/api/v1/services/aigc/image2video/aa-template-generation/')
    expect(call.headers['X-DashScope-Async']).toBe('enable')
    expect(JSON.parse(call.body)).toEqual({model:'animate-anyone-template-gen2',input:{video_url:'https://media.example.com/source.mp4'}})
    const receipt = submitted.resources[0]!.receiptId
    await expect(f.service.resolveTemplateReceipt('model-a',receipt,f.expected)).rejects.toThrow('not_ready')
    f.http.request.mockResolvedValue(response({task_id:'task-a',task_status:'SUCCEEDED',template_id:'AACT.account.template'},{video_duration:4.9,video_ratio:'standard'}))
    const ready = await f.service.refresh('model-a',f.request.expectedScope,receipt)
    expect(ready.resources[0]?.state).toBe('ready')
    expect(f.http.request.mock.calls[1]![0].url.pathname).toBe('/api/v1/tasks/task-a')
    expect(JSON.stringify(ready)).not.toMatch(/AACT|task-a|fixture-secret|dashscope|sha256/)
    const restarted = new AnimateAnyoneTemplateResourceService(f.options)
    expect((await restarted.resolveTemplateReceipt('model-a',receipt,f.expected)).templateId).toBe('AACT.account.template')
    expect((await restarted.resolveTemplateReceipt('model-a',receipt,f.expected)).durationSeconds).toBe(4.9)
    expect(f.http.request).toHaveBeenCalledTimes(2)
    expect(f.usage.mock.calls.map(call => [call[1].status,call[1].sequence])).toEqual([['submission_unknown',0],['queued',1],['succeeded',2]])
    expect(new Set(f.usage.mock.calls.map(call => call[1].id)).size).toBe(1)
    const disk = await readFile(join(f.options.dataDirectory,'animate-anyone-template-resources.json'),'utf8')
    expect(disk).not.toContain('fixture-secret'); expect(disk).not.toContain('media.example.com')
  })
  it('never duplicates POST after uncertain acceptance, new click IDs or a restart', async () => {
    const f = await fixture()
    f.http.request.mockRejectedValue(new Error('lost response secret'))
    await expect(f.service.create(f.request,source(),f.upload)).rejects.toThrow('submission_pending')
    await f.service.create({...f.request,requestId:randomUUID()},source(),f.upload)
    const restarted = new AnimateAnyoneTemplateResourceService(f.options)
    const local = await restarted.list('model-a')
    await restarted.create({...f.request,expectedScope:local.scope,requestId:randomUUID()},source(),f.upload)
    expect(f.http.request).toHaveBeenCalledTimes(1); expect(f.upload).toHaveBeenCalledTimes(1)
    expect(local.resources[0]?.state).toBe('submission_unknown')
    await expect(restarted.refresh('model-a',local.scope,local.resources[0]!.receiptId)).rejects.toThrow('known_task_required')
    await expect(restarted.forget('model-a',local.scope,local.resources[0]!.receiptId,true)).rejects.toThrow('forget_invalid')
  })
  it('persists accepted task identity before rejecting malformed status and can recover only that task', async () => {
    const f = await fixture()
    f.http.request.mockResolvedValue(response({task_id:'task-a',task_status:'NOT_REAL'}))
    await expect(f.service.create(f.request,source(),f.upload)).rejects.toThrow('submission_pending')
    const restarted = new AnimateAnyoneTemplateResourceService(f.options), local = await restarted.list('model-a')
    expect(local.resources[0]?.canRefresh).toBe(true)
    f.http.request.mockResolvedValue(response({task_id:'other-task',task_status:'SUCCEEDED',template_id:'AACT.other'}))
    await expect(restarted.refresh('model-a',local.scope,local.resources[0]!.receiptId)).rejects.toThrow('task_mismatch')
    f.http.request.mockResolvedValue(response({task_id:'task-a',task_status:'RUNNING'}))
    expect((await restarted.refresh('model-a',local.scope,local.resources[0]!.receiptId)).resources[0]?.state).toBe('processing')
  })
  it('rejects cross-account, key, endpoint and credential replacement receipts without requests', async () => {
    const f = await fixture()
    const created = await f.service.create(f.request,source(),f.upload), receipt = created.resources[0]!.receiptId
    for (const changed of [
      {...binding(),providerConnectionId:'connection-b'},
      {...binding(),credentials:{apiKey:'other-secret'}},
      {...binding(),endpointConfig:{baseUrl:'https://workspace-b.cn-beijing.maas.aliyuncs.com/api/v1'}},
      {...binding(),credentialBindingId:'replacement'},
    ]) {
      f.setBinding(changed)
      expect((await f.service.list('model-a')).resources).toEqual([])
      await expect(f.service.refresh('model-a',f.request.expectedScope,receipt)).rejects.toThrow('account_changed')
      await expect(f.service.resolveTemplateReceipt('model-a',receipt,f.expected)).rejects.toThrow()
    }
    expect(f.http.request).toHaveBeenCalledTimes(1)
  })
  it('keeps late account-switch acceptance with its original scope and never leaks it into the new account', async () => {
    const f = await fixture()
    f.http.request.mockImplementation(async () => {f.setBinding({...binding(),credentials:{apiKey:'other-secret'}});return response({task_id:'task-a',task_status:'PENDING'})})
    await expect(f.service.create(f.request,source(),f.upload)).rejects.toThrow('account_changed')
    expect((await f.service.list('model-a')).resources).toEqual([])
    f.setBinding(binding())
    expect((await f.service.list('model-a')).resources[0]?.state).toBe('submitted')
  })
  it('never duplicates an UNKNOWN task and local hide never deletes remotely or loses its dedupe record', async () => {
    const f = await fixture()
    const created = await f.service.create(f.request,source(),f.upload), receipt = created.resources[0]!.receiptId
    f.http.request.mockResolvedValue(response({task_id:'task-a',task_status:'UNKNOWN'}))
    await f.service.refresh('model-a',f.request.expectedScope,receipt)
    await f.service.create({...f.request,requestId:randomUUID()},source(),f.upload)
    await f.service.forget('model-a',f.request.expectedScope,receipt,true)
    expect((await f.service.list('model-a')).resources).toEqual([])
    await f.service.create({...f.request,requestId:randomUUID()},source(),f.upload)
    expect(f.http.request).toHaveBeenCalledTimes(2); expect(f.upload).toHaveBeenCalledTimes(1)
  })
  it('rejects bad media before upload or paid work and does not trust raw remote IDs', async () => {
    const f = await fixture(), s = source()
    await expect(f.service.create(f.request,{...s,facts:{...s.facts,framesPerSecond:23}},f.upload)).rejects.toThrow('video_invalid')
    await expect(f.service.resolveTemplateReceipt('model-a','AACT.account.template',f.expected)).rejects.toThrow()
    expect(f.upload).not.toHaveBeenCalled(); expect(f.http.request).not.toHaveBeenCalled()
  })
  it('quarantines interrupted preparation and corrupt persistent IDs', async () => {
    const f = await fixture(), s = source(), receiptId=randomUUID()
    const file = join(f.options.dataDirectory,'animate-anyone-template-resources.json')
    const row = {receiptId,requestId:randomUUID(),scope:animateAnyoneTemplateScope(binding()),name:'Interrupted',state:'preparing',
      sourceContentIdentity:'sha256:'+s.contentHash,durationSeconds:5,createdAt:1}
    await writeFile(file,JSON.stringify({version:1,rows:[row]}))
    const restarted = new AnimateAnyoneTemplateResourceService(f.options)
    const local = await restarted.list('model-a')
    expect(local.resources[0]?.state).toBe('submission_unknown')
    await restarted.create({...f.request,expectedScope:local.scope},s,f.upload)
    expect(f.http.request).not.toHaveBeenCalled()
    await writeFile(file,JSON.stringify({version:1,rows:[{...row,state:'ready',taskId:'../evil',templateId:'AACT.bad'}]}))
    await expect(new AnimateAnyoneTemplateResourceService(f.options).list('model-a')).rejects.toThrow()
  })
  it('replays a failed usage publication after restart without another provider call or new sequence', async () => {
    const f = await fixture()
    f.usage.mockImplementation(async (_dir, input) => { if (input.status === 'queued') throw new Error('local publication unavailable') })
    await expect(f.service.create(f.request,source(),f.upload)).rejects.toThrow('submission_pending')
    const last = f.usage.mock.calls.at(-1)![1]
    expect(last.status).toBe('queued'); expect(last.sequence).toBe(1)
    f.usage.mockResolvedValue(undefined)
    const restarted = new AnimateAnyoneTemplateResourceService(f.options)
    expect((await restarted.list('model-a')).resources[0]?.state).toBe('submitted')
    expect(f.usage.mock.calls.at(-1)![1]).toEqual(last)
    expect(f.http.request).toHaveBeenCalledTimes(1)
    const count = f.usage.mock.calls.length
    await restarted.list('model-a')
    expect(f.usage.mock.calls.length).toBe(count)
  })
  it('blocks paid submission when its durable usage receipt cannot be recorded', async () => {
    const f = await fixture()
    f.usage.mockRejectedValue(new Error('journal unavailable'))
    await expect(f.service.create(f.request,source(),f.upload)).rejects.toThrow('journal unavailable')
    expect(f.http.request).not.toHaveBeenCalled()
  })
})
