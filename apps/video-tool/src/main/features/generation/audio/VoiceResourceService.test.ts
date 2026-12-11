import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'
import { createAudioParameterSchemaRegistry } from './AudioParameterSchema'
import { audioAdapterModelFromRuntimeBinding } from './AudioProviderAdapter'
import { VoiceResourceService } from './VoiceResourceService'

const binding = (modelConfigId: string): MainOnlyResolvedProviderRuntimeBinding => ({
  modelConfigId,
  providerProfileId: 'profile',
  providerConnectionId: `voice-account-${modelConfigId}`,
  adapterId: 'minimax.speech',
  contractVersion: 1,
  mediaKind: 'audio',
  upstreamModel: 'speech-2.8-hd',
  endpointSchemaId: 'endpoint.minimax-h3.v1',
  endpointConfig: { baseUrl: 'https://api.minimax.cn' },
  credentials: { apiKey: 'test-api-key' },
  capabilitySchemaId: 'capability.minimax.speech.v1',
  capabilityValues: {
    operation: 'audio_generation',
    maxInputChars: 9999,
    maxOutputDurationSeconds: 1800,
    maxImageReferences: 0,
    maxAudioReferences: 0,
    allowsMixedReferences: false,
  },
})

describe('connection-bound voice resources', () => {
  it('uses the relay voice catalog path and keeps the relay connection identity', async () => {
    const root = join(process.cwd(), '..', '..', 'tmp')
    await mkdir(root, { recursive: true })
    const dataDirectory = await mkdtemp(join(root, 'relay-voices-'))
    const request = vi.fn<ProviderHttpClient['request']>(async () => ({status: 200, elapsedMs: 1, headers: {'content-type':'application/json'}, body: new TextEncoder().encode(JSON.stringify({ system_voice: [{voice_id:'male-qn-qingse', voice_name:'青年'}] }))}))
    const service = new VoiceResourceService({dataDirectory, httpClient:{request}, resolveRuntimeBinding: async id => ({...binding(id), endpointSchemaId:'endpoint.openai-compatible.v1', endpointConfig:{baseUrl:'https://relay.example/proxy/v1'}})})
    const result = await service.sync('relay')
    expect(request.mock.calls[0]![0].url.toString()).toBe('https://relay.example/proxy/v1/tts/get_voice')
    expect(result[0]).toMatchObject({providerConnectionId:'voice-account-relay',voiceId:'male-qn-qingse'})
  })
  it('synchronizes actual official request fields, preserves disable intent across refresh/restart, and rejects cross-account voices', async () => {
    const root = join(process.cwd(), '..', '..', 'tmp')
    await mkdir(root, { recursive: true })
    const dataDirectory = await mkdtemp(join(root, 'voice-resources-'))
    const request = vi.fn<ProviderHttpClient['request']>(async (input) => {
      expect(input.url.toString()).toBe('https://api.minimax.cn/v1/get_voice')
      expect(input.headers).toMatchObject({ Authorization: 'Bearer test-api-key' })
      expect(JSON.parse(String(input.body))).toEqual({ voice_type: 'all' })
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        elapsedMs: 1,
        body: new TextEncoder().encode(
          JSON.stringify({
            base_resp: { status_code: 0 },
            system_voice: [{ voice_id: 'male-qn-qingse', voice_name: '青涩青年' }],
            voice_cloning: [{ voice_id: 'my-cloned-voice' }],
          }),
        ),
      }
    })
    const options = { dataDirectory, httpClient: { request }, resolveRuntimeBinding: async (id: string) => binding(id) }
    const service = new VoiceResourceService(options)
    const voices = await service.sync('one')
    expect(voices.find((voice) => voice.voiceId === 'my-cloned-voice')).toMatchObject({
      providerConnectionId: 'voice-account-one',
      kind: 'cloned',
      state: 'ready',
      enabled: true,
    })
    const schema = createAudioParameterSchemaRegistry()
    expect(
      schema.validateForModel(
        { schemaId: 'minimax_speech_v1', values: { voiceId: 'my-cloned-voice' } },
        audioAdapterModelFromRuntimeBinding(binding('one')),
      ).values.voiceId,
    ).toBe('my-cloned-voice')
    expect(() =>
      schema.validateForModel(
        { schemaId: 'minimax_speech_v1', values: { voiceId: 'my-cloned-voice' } },
        audioAdapterModelFromRuntimeBinding(binding('two')),
      ),
    ).toThrow('voiceId')
    await service.setEnabled('one', 'my-cloned-voice', false)
    await service.sync('one')
    const reopened = new VoiceResourceService(options)
    const restored = await reopened.list('one')
    expect(restored.find((voice) => voice.voiceId === 'my-cloned-voice')?.enabled).toBe(false)
    expect(() =>
      schema.validateForModel(
        { schemaId: 'minimax_speech_v1', values: { voiceId: 'my-cloned-voice' } },
        audioAdapterModelFromRuntimeBinding(binding('one')),
      ),
    ).toThrow('voiceId')
    expect(await readFile(join(dataDirectory, 'voice-resources.json'), 'utf8')).not.toMatch(/test-api-key|https:\/\//u)
    expect((await reopened.list('two')).every((voice) => voice.providerConnectionId === 'voice-account-two')).toBe(true)
  })

  it('does not turn an upstream error into an empty successful catalogue', async () => {
    const root = join(process.cwd(), '..', '..', 'tmp')
    await mkdir(root, { recursive: true })
    const dataDirectory = await mkdtemp(join(root, 'voice-error-'))
    const request = vi.fn<ProviderHttpClient['request']>(async () => ({
      status: 200,
      elapsedMs: 0,
      headers: {},
      body: new TextEncoder().encode(JSON.stringify({ base_resp: { status_code: 1004 }, system_voice: [] })),
    }))
    const service = new VoiceResourceService({
      dataDirectory,
      httpClient: { request },
      resolveRuntimeBinding: async (id) => binding(id),
    })
    const before = await service.list('error')
    await expect(service.sync('error')).rejects.toThrow('failed')
    expect(await service.list('error')).toEqual(before)
  })
})
