import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type { MainOnlyResolvedProviderRuntimeBinding as Binding } from '../../../media/mediaConfigurationV5Service'
import { googleVoiceCreationName } from './OfficialVoiceProviders'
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


describe('Google dedicated Voices REST lifecycle', () => {
  it('creates only a stored prompted voice, uses the returned sample and deletes exactly that identity', async () => {
    const { dataDirectory } = await fixture(); const current = google()
    const name = googleVoiceCreationName(current, 'GoogleDesign01')
    const request = vi.fn<ProviderHttpClient['request']>(async input => {
      expect(input.headers?.['x-goog-api-key']).toBe('test-voice-key')
      if (input.method === 'DELETE') { expect(input.url.pathname).toBe('/v1beta/voices/voice_designed01'); return response({}) }
      expect(input.url.pathname).toBe('/v1beta/voices')
      expect(JSON.parse(String(input.body))).toEqual({store:true,voice:{model:current.upstreamModel,type:'prompted',display_name:name,prompted:{input:prompt}}})
      return response({id:'voice_designed01',type:'prompted',display_name:name,sample_audio:{mime_type:'audio/wav',data:wav(1).toString('base64')}})
    })
    const service = new VoiceResourceService({dataDirectory,httpClient:{request},resolveRuntimeBinding:async()=>current})
    const scope = await service.getScope(current.modelConfigId)
    const voices = await service.design(current.modelConfigId,'GoogleDesign01','Designed voice',prompt,previewText,scope)
    expect(voices.find(v=>v.voiceId==='voice_designed01')).toMatchObject({state:'ready',previewAvailable:true,canDeleteRemote:true})
    expect(await service.preview(current.modelConfigId,'voice_designed01',scope)).toMatchObject({mimeType:'audio/wav'})
    expect(request).toHaveBeenCalledTimes(1)
    await service.deleteRemote(current.modelConfigId,'voice_designed01',scope,true)
    expect(request).toHaveBeenCalledTimes(2)
  })
  it('requires distinct real source and consent recordings before creating a replicated voice', async () => {
    const {dataDirectory,filePath} = await fixture(); const current=google(); const consent=join(dataDirectory,'synthetic-consent.wav')
    await writeFile(consent,wav(4))
    const request=vi.fn<ProviderHttpClient['request']>(async input=>{
      const body=JSON.parse(String(input.body)); expect(body.store).toBe(true)
      expect(body.voice).toMatchObject({type:'replicated',model:current.upstreamModel,replicated:{source_audio:{mime_type:'audio/wav'},consent_audio:{mime_type:'audio/wav'}}})
      expect(body.voice.replicated.source_audio.data).not.toBe(body.voice.replicated.consent_audio.data)
      expect(body.voice.voice_id).toBeUndefined()
      return response({id:'voice_replicated01',type:'replicated',display_name:body.voice.display_name})
    })
    const service=new VoiceResourceService({dataDirectory,httpClient:{request},resolveRuntimeBinding:async()=>current})
    const scope=await service.getScope(current.modelConfigId)
    await expect(service.clone(current.modelConfigId,'GoogleClone01','Replicated',filePath,scope)).rejects.toThrow('consent')
    await expect(service.clone(current.modelConfigId,'GoogleClone01','Replicated',filePath,scope,undefined,filePath)).rejects.toThrow('distinct')
    expect(request).not.toHaveBeenCalled()
    const voices=await service.clone(current.modelConfigId,'GoogleClone01','Replicated',filePath,scope,undefined,consent)
    expect(voices.find(v=>v.voiceId==='voice_replicated01')).toMatchObject({kind:'cloned',state:'ready',previewAvailable:false})
    expect(request).toHaveBeenCalledTimes(1)
  })
  it('reconciles a lost creation response by its stable display identity without replaying POST', async () => {
    const {dataDirectory}=await fixture();const current=google();let sentName=''
    const request=vi.fn<ProviderHttpClient['request']>(async input=>{
      if(input.method==='POST'){sentName=JSON.parse(String(input.body)).voice.display_name;throw new Error('fixture response lost')}
      return response({voices:[{id:'voice_recovered01',type:'prompted',display_name:sentName}]})
    })
    const options={dataDirectory,httpClient:{request},resolveRuntimeBinding:async()=>current}
    const service=new VoiceResourceService(options);const scope=await service.getScope(current.modelConfigId)
    await expect(service.design(current.modelConfigId,'StableGoogle01','Stable name',prompt,previewText,scope)).rejects.toThrow('Synchronize')
    const reopened=new VoiceResourceService(options)
    await expect(reopened.design(current.modelConfigId,'StableGoogle01','Stable name',prompt,previewText,scope)).rejects.toThrow('already exists')
    expect((await reopened.sync(current.modelConfigId)).find(v=>v.voiceId==='voice_recovered01')).toMatchObject({label:'Stable name',state:'ready'})
    expect(request.mock.calls.map(([input])=>input.method)).toEqual(['POST','GET'])
    expect((await reopened.list(current.modelConfigId)).some(v=>v.voiceId==='StableGoogle01')).toBe(false)
  })
  it('loads an existing prompted sample with GET only after restart', async()=>{
    const {dataDirectory}=await fixture();const current=google()
    const request=vi.fn<ProviderHttpClient['request']>(async input=>{
      expect(input.method).toBe('GET')
      return input.url.pathname.endsWith('/voice_existing')?response({id:'voice_existing',type:'prompted',sample_audio:{mime_type:'audio/wav',data:wav(1).toString('base64')}}):response({voices:[{id:'voice_existing',type:'prompted',display_name:'Existing'}]})
    })
    const options={dataDirectory,httpClient:{request},resolveRuntimeBinding:async()=>current}
    await new VoiceResourceService(options).sync(current.modelConfigId)
    const reopened=new VoiceResourceService(options);const scope=await reopened.getScope(current.modelConfigId)
    expect((await reopened.list(current.modelConfigId)).find(v=>v.voiceId==='voice_existing')?.previewAvailable).toBe(true)
    await reopened.preview(current.modelConfigId,'voice_existing',scope)
    expect(request).toHaveBeenCalledTimes(2)
  })
  it('rejects older TTS models and stale account scopes without creation',async()=>{
    const {dataDirectory}=await fixture();let current=google()
    const request=vi.fn<ProviderHttpClient['request']>()
    const service=new VoiceResourceService({dataDirectory,httpClient:{request},resolveRuntimeBinding:async()=>current})
    const scope=await service.getScope(current.modelConfigId)
    current={...current,credentials:{apiKey:'other-account'}}
    await expect(service.design(current.modelConfigId,'NoRetarget01','No retarget',prompt,previewText,scope)).rejects.toThrow('account changed')
    current={...current,upstreamModel:'gemini-3.1-flash-tts-preview'}
    await expect(service.design(current.modelConfigId,'NoLegacy01','No legacy',prompt,previewText)).rejects.toThrow('unavailable')
    expect(request).not.toHaveBeenCalled()
  })
})
