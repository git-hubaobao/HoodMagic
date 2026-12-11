import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type { MainOnlyResolvedProviderRuntimeBinding as Binding } from '../../../media/mediaConfigurationV5Service'
import { VoiceResourceService } from './VoiceResourceService'
import { assertVoiceResourceScope, serviceVoiceOptions } from './VoiceResourceCatalog'

const binding = (patch: Partial<Binding> = {}): Binding => ({
  modelConfigId: 'expanded-voice-model',
  providerConnectionId: 'expanded-voice-connection',
  providerProfileId: 'expanded-voice-profile',
  adapterId: 'minimax.speech',
  contractVersion: 1,
  mediaKind: 'audio',
  upstreamModel: 'speech-2.8-hd',
  endpointSchemaId: 'endpoint.minimax-h3.v1',
  endpointConfig: { baseUrl: 'https://api.minimax.cn/v1' },
  credentials: { apiKey: 'test-voice-key' },
  capabilitySchemaId: 'capability.minimax.speech.v1',
  capabilityValues: {},
  ...patch,
})
const bailian = (upstreamModel = 'qwen-audio-3.0-tts-plus'): Binding => binding({
  adapterId: 'bailian.speech-synthesizer', upstreamModel,
  endpointSchemaId: 'endpoint.bailian-native.v1',
  endpointConfig: { baseUrl: 'https://dashscope.aliyuncs.com' },
})
const volcengine = (): Binding => binding({
  adapterId: 'volcengine.seed-tts', upstreamModel: 'seed-tts-2.0',
  endpointSchemaId: 'endpoint.volcengine-seed-tts.v1',
  endpointConfig: { baseUrl: 'https://openspeech.bytedance.com' },
})
const google = (): Binding => binding({
  adapterId: 'google.tts', upstreamModel: 'gemini-3.8-flash-tts',
  endpointSchemaId: 'endpoint.google-generative-language.v1',
  endpointConfig: { baseUrl: 'https://generativelanguage.googleapis.com' },
})
const response = (body: unknown) => ({
  status: 200, elapsedMs: 1, headers: { 'content-type': 'application/json' },
  body: new TextEncoder().encode(JSON.stringify(body)),
})
const wav = (seconds = 12): Buffer => {
  const buffer = Buffer.alloc(44 + 16000 * 2 * seconds)
  buffer.write('RIFF'); buffer.writeUInt32LE(buffer.length - 8, 4)
  buffer.write('WAVEfmt ', 8); buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(16000, 24); buffer.writeUInt32LE(32000, 28)
  buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36); buffer.writeUInt32LE(buffer.length - 44, 40)
  return buffer
}
const fixture = async () => {
  const root = join(process.cwd(), '..', '..', 'tmp')
  await mkdir(root, { recursive: true })
  const dataDirectory = await mkdtemp(join(root, 'expanded-official-voices-'))
  const filePath = join(dataDirectory, 'synthetic-source.wav')
  await writeFile(filePath, wav())
  return { dataDirectory, filePath }
}
const previewText = 'This is an explicit voice design preview.'
const prompt = 'A warm, clear narrator with a measured pace.'
const mutate = (current: Binding, change: 'key' | 'root'): Binding => change === 'key'
  ? { ...current, credentials: { apiKey: 'changed-fixture-key' } }
  : { ...current, endpointConfig: { baseUrl: 'https://api.minimax.io/v1' } }
const prefixFor = (voiceId: string) => createHash('sha256').update(voiceId).digest('hex').slice(0, 10)

describe('voice lifecycle deletion, existing preview, hosted namespace and source capture',()=>{
  it('downloads an existing sample without authentication or synthesis and validates its bytes',async()=>{
    const {dataDirectory}=await fixture();const current=binding()
    const request=vi.fn<ProviderHttpClient['request']>(async()=>response({base_resp:{status_code:0},voice_cloning:[{voice_id:'SampleVoice1',demo_audio:'https://samples.example/sample.wav'}]}))
    const download=vi.fn<ProviderHttpClient['request']>(async input=>{
      expect(input.method).toBe('GET');expect(input.headers).toEqual({});expect(input.body).toBeUndefined()
      return {...response({}),headers:{'content-type':'audio/wav'},body:wav(1)}
    })
    const service=new VoiceResourceService({dataDirectory,httpClient:{request},downloadClient:{request:download},resolveRuntimeBinding:async()=>current})
    const scope=await service.getScope(current.modelConfigId)
    expect((await service.sync(current.modelConfigId)).find(v=>v.voiceId==='SampleVoice1')).toMatchObject({previewAvailable:true})
    expect(await service.preview(current.modelConfigId,'SampleVoice1',scope)).toEqual({mimeType:'audio/wav',dataBase64:wav(1).toString('base64')})
    expect(request).toHaveBeenCalledTimes(1);expect(download).toHaveBeenCalledTimes(1)
    await expect(service.preview(current.modelConfigId,'male-qn-qingse',scope)).rejects.toThrow()
    expect(request).toHaveBeenCalledTimes(1)
    expect(await readFile(join(dataDirectory,'voice-resources.json'),'utf8')).not.toContain('samples.example')
  })
  it('keeps an unknown remote deletion disabled across restart and never repeats the mutation',async()=>{
    const {dataDirectory}=await fixture();const current=binding();let deleted=false
    const request=vi.fn<ProviderHttpClient['request']>(async input=>{
      if(input.url.pathname==='/v1/delete_voice'){deleted=true;throw new Error('response lost')}
      return response({base_resp:{status_code:0},voice_cloning:deleted?[]:[{voice_id:'DeleteVoice1'}]})
    })
    const options={dataDirectory,httpClient:{request},resolveRuntimeBinding:async()=>current}
    const service=new VoiceResourceService(options);await service.sync(current.modelConfigId);const scope=await service.getScope(current.modelConfigId)
    await expect(service.deleteRemote(current.modelConfigId,'DeleteVoice1',scope,false)).rejects.toThrow('confirmation')
    expect(request).toHaveBeenCalledTimes(1)
    await expect(service.deleteRemote(current.modelConfigId,'DeleteVoice1',scope,true)).rejects.toThrow('unknown')
    const restarted=new VoiceResourceService(options)
    expect((await restarted.list(current.modelConfigId)).find(v=>v.voiceId==='DeleteVoice1')).toMatchObject({state:'submission_unknown',enabled:false,canDeleteRemote:false})
    await expect(restarted.deleteRemote(current.modelConfigId,'DeleteVoice1',scope,true)).rejects.toThrow('Synchronize')
    expect((await restarted.sync(current.modelConfigId)).find(v=>v.voiceId==='DeleteVoice1')).toMatchObject({state:'unavailable',enabled:false})
    expect(request.mock.calls.filter(([r])=>r.url.pathname==='/v1/delete_voice')).toHaveLength(1)
  })
  it('Bailian remote deletion uses customization, not hosted MiniMax or local disable',async()=>{
    const {dataDirectory}=await fixture();const current=bailian()
    const id=current.upstreamModel+'-test-assigned'
    const request=vi.fn<ProviderHttpClient['request']>(async input=>{
      const body=JSON.parse(String(input.body))
      return body.input.action==='list_voice'?response({output:{voice_list:[{voice_id:id,status:'OK'}]}}):response({output:{}})
    })
    const service=new VoiceResourceService({dataDirectory,httpClient:{request},resolveRuntimeBinding:async()=>current})
    await service.sync(current.modelConfigId);await service.setEnabled(current.modelConfigId,id,false)
    expect(request).toHaveBeenCalledTimes(1)
    await service.deleteRemote(current.modelConfigId,id,await service.getScope(current.modelConfigId),true)
    expect(JSON.parse(String(request.mock.calls[1]![0].body))).toEqual({model:'voice-enrollment',input:{action:'delete_voice',voice_id:id}})
  })
  it('hosted MiniMax cloning requires explicit preview before upload and shares voices only in its hosted account scope',async()=>{
    const {dataDirectory,filePath}=await fixture()
    const current=binding({adapterId:'bailian.minimax-speech',upstreamModel:'MiniMax/speech-2.8-hd',endpointSchemaId:'endpoint.bailian-hosted-speech.v1',endpointConfig:{baseUrl:'https://dashscope.aliyuncs.com'}})
    const request=vi.fn<ProviderHttpClient['request']>(async input=>{
      expect(input.url.toString()).toBe('https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation')
      const body=JSON.parse(String(input.body))
      if(body.input.action==='voice_clone')return response({output:{base_resp:{status_code:0},demo_audio:'https://samples.example/hosted.mp3',input_sensitive:false}})
      if(body.input.action==='delete_voice')return response({output:{base_resp:{status_code:0},voice_id:'HostedClone1'}})
      return response({output:{base_resp:{status_code:0},voice_cloning:[{voice_id:'HostedClone1'}]}})
    })
    const uploadSource=vi.fn(async()=> 'https://sources.example/voice.wav')
    const service=new VoiceResourceService({dataDirectory,httpClient:{request},uploadSource,resolveRuntimeBinding:async()=>current})
    await expect(service.clone(current.modelConfigId,'HostedClone1','Hosted',filePath)).rejects.toThrow('preview')
    expect(uploadSource).not.toHaveBeenCalled();expect(request).not.toHaveBeenCalled()
    await service.clone(current.modelConfigId,'HostedClone1','Hosted',filePath,undefined,'Explicit paid preview.')
    expect(JSON.parse(String(request.mock.calls[0]![0].body))).toEqual({model:'MiniMax/speech-2.8-hd',input:{action:'voice_clone',voice_id:'HostedClone1',audio_url:'https://sources.example/voice.wav',text:'Explicit paid preview.'}})
    expect(()=>assertVoiceResourceScope(current,'HostedClone1')).not.toThrow()
    expect(()=>assertVoiceResourceScope(binding(),'HostedClone1')).toThrow()
    await service.sync(current.modelConfigId)
    expect(JSON.parse(String(request.mock.calls[1]![0].body))).toEqual({model:'MiniMax/speech-2.8-turbo',input:{action:'get_voice',voice_type:'all'}})
    await service.deleteRemote(current.modelConfigId,'HostedClone1',await service.getScope(current.modelConfigId),true)
    expect(JSON.parse(String(request.mock.calls[2]![0].body))).toEqual({model:'MiniMax/speech-2.8-turbo',input:{action:'delete_voice',voice_type:'voice_cloning',voice_id:'HostedClone1'}})
  })
  it('rechecks selected source byte identity before any clone submission',async()=>{
    const {dataDirectory,filePath}=await fixture();const current=binding()
    const request=vi.fn<ProviderHttpClient['request']>(async()=>response({}))
    const service=new VoiceResourceService({dataDirectory,httpClient:{request},resolveRuntimeBinding:async()=>current,
      resolveCloneSource:async()=>({filePath,contentHash:'a'.repeat(64),sizeBytes:wav().length})})
    await expect(service.clone(current.modelConfigId,'ChangedSource1','Changed',{kind:'asset',assetId:'asset-1',contentHash:'a'.repeat(64)})).rejects.toThrow('source changed')
    expect(request).not.toHaveBeenCalled()
  })
  it.each([['minimax.speech',10,300,false],['volcengine.seed-tts',3,30,true],['bailian.speech-synthesizer',3,30,false]] as const)('projects exact %s source limits without contacting a provider',async(adapter,min,max,prepaid)=>{
    const {dataDirectory}=await fixture();const current=adapter==='minimax.speech'?binding():adapter.startsWith('volcengine')?volcengine():bailian()
    const request=vi.fn<ProviderHttpClient['request']>();const service=new VoiceResourceService({dataDirectory,httpClient:{request},resolveRuntimeBinding:async()=>current})
    expect(await service.getCloneRequirements(current.modelConfigId)).toMatchObject({minDurationSeconds:min,maxDurationSeconds:max,requiresPrepaidSpeakerId:prepaid,requiresPreviewText:false})
    expect(request).not.toHaveBeenCalled()
  })
})
