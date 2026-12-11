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

describe('expanded official voice resource boundaries', () => {
  it.each(['key', 'root'] as const)('invalidates a prior custom voice after a %s change on the same connection', async change => {
    const { dataDirectory } = await fixture()
    let current = binding({ providerConnectionId: 'scope-' + change })
    const request = vi.fn<ProviderHttpClient['request']>(async () => response({
      base_resp: { status_code: 0 }, voice_cloning: [{ voice_id: 'AccountScopedVoice1' }],
    }))
    const options = { dataDirectory, httpClient: { request }, resolveRuntimeBinding: async () => current }
    const service = new VoiceResourceService(options)
    await service.sync(current.modelConfigId)
    expect(() => assertVoiceResourceScope(current, 'AccountScopedVoice1')).not.toThrow()
    const oldScope = await service.getScope(current.modelConfigId)
    const connection = current.providerConnectionId
    current = mutate(current, change)
    expect(current.providerConnectionId).toBe(connection)
    expect(() => assertVoiceResourceScope(current, 'AccountScopedVoice1')).toThrow(/scope/u)
    expect(await service.getScope(current.modelConfigId)).not.toBe(oldScope)
    expect(await service.list(current.modelConfigId)).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ voiceId: 'AccountScopedVoice1' }),
    ]))
    expect(serviceVoiceOptions(current.adapterId, connection, current.upstreamModel).map(row => row.value))
      .not.toContain('AccountScopedVoice1')
    await expect(service.setEnabled(current.modelConfigId, 'AccountScopedVoice1', true)).rejects.toThrow('unavailable')
    const reopened = new VoiceResourceService(options)
    expect((await reopened.list(current.modelConfigId)).some(row => row.voiceId === 'AccountScopedVoice1')).toBe(false)
    expect(request).toHaveBeenCalledTimes(1)
    expect(await readFile(join(dataDirectory, 'voice-resources.json'), 'utf8'))
      .not.toMatch(/test-voice-key|changed-fixture-key|https:\/\//u)
  })

  it.each([
    ['clone', 'key'], ['clone', 'root'], ['design', 'key'], ['design', 'root'],
  ] as const)('rejects captured scope before %s performs any I/O after a %s change', async (operation, change) => {
    const { dataDirectory, filePath } = await fixture()
    let current = binding()
    const request = vi.fn<ProviderHttpClient['request']>(async () => { throw new Error('Unexpected provider I/O') })
    const uploadSource = vi.fn(async () => 'https://fixtures.example/voice.wav')
    const service = new VoiceResourceService({
      dataDirectory, httpClient: { request }, uploadSource, resolveRuntimeBinding: async () => current,
    })
    const scope = await service.getScope(current.modelConfigId)
    expect(scope).toMatch(/^[a-f0-9]{64}$/u)
    current = mutate(current, change)
    await expect(operation === 'clone'
      ? service.clone(current.modelConfigId, 'StaleClone1', 'Stale clone', filePath, scope)
      : service.design(current.modelConfigId, 'StaleDesign1', 'Stale design', prompt, previewText, scope))
      .rejects.toThrow('account changed')
    expect(request).not.toHaveBeenCalled()
    expect(uploadSource).not.toHaveBeenCalled()
    expect((await service.list(current.modelConfigId)).every(row => row.kind === 'system')).toBe(true)
  })

  it.each(['clone', 'design'] as const)('rechecks the captured binding immediately before %s provider submission', async operation => {
    const { dataDirectory, filePath } = await fixture()
    const original = binding()
    let resolutions = 0
    const request = vi.fn<ProviderHttpClient['request']>(async () => { throw new Error('Unexpected provider I/O') })
    const service = new VoiceResourceService({
      dataDirectory, httpClient: { request },
      resolveRuntimeBinding: async () => ++resolutions <= 2 ? original : mutate(original, 'key'),
    })
    const scope = await service.getScope(original.modelConfigId)
    await expect(operation === 'clone'
      ? service.clone(original.modelConfigId, 'RacedClone1', 'Race clone', filePath, scope)
      : service.design(original.modelConfigId, 'RacedDesign1', 'Race design', prompt, previewText, scope))
      .rejects.toThrow()
    expect(resolutions).toBeGreaterThanOrEqual(3)
    expect(request).not.toHaveBeenCalled()
  })

  it('rechecks Bailian scope after source transport without issuing a creation request', async () => {
    const { dataDirectory, filePath } = await fixture()
    let current = bailian()
    const request = vi.fn<ProviderHttpClient['request']>(async () => { throw new Error('Unexpected provider I/O') })
    const uploadSource = vi.fn(async () => {
      current = { ...current, credentials: { apiKey: 'test-source-key' } }
      return 'https://fixtures.example/voice.wav'
    })
    const service = new VoiceResourceService({
      dataDirectory, httpClient: { request }, uploadSource, resolveRuntimeBinding: async () => current,
    })
    const scope = await service.getScope(current.modelConfigId)
    await expect(service.clone(current.modelConfigId, 'TransportRace1', 'Race', filePath, scope)).rejects.toThrow()
    expect(uploadSource).toHaveBeenCalledTimes(1)
    expect(request).not.toHaveBeenCalled()
  })

  it('sends only an explicitly requested MiniMax design preview with its stable voice identity', async () => {
    const { dataDirectory } = await fixture()
    const current = binding()
    const request = vi.fn<ProviderHttpClient['request']>(async input => {
      expect(input.method).toBe('POST')
      expect(input.url.toString()).toBe('https://api.minimax.cn/v1/voice_design')
      expect(input.headers?.Authorization).toBe('Bearer test-voice-key')
      expect(JSON.parse(String(input.body))).toEqual({
        voice_id: 'ExplicitDesign1', prompt, preview_text: previewText,
      })
      return response({ base_resp: { status_code: 0 }, voice_id: 'ExplicitDesign1', trial_audio: 'ignored-preview' })
    })
    const options = { dataDirectory, httpClient: { request }, resolveRuntimeBinding: async () => current }
    const service = new VoiceResourceService(options)
    await service.list(current.modelConfigId)
    const scope = await service.getScope(current.modelConfigId)
    expect(request).not.toHaveBeenCalled()
    const result = await service.design(current.modelConfigId, 'ExplicitDesign1', 'Narrator', prompt, previewText, scope)
    expect(result.find(row => row.voiceId === 'ExplicitDesign1')).toMatchObject({
      kind: 'designed', state: 'ready', enabled: true,
    })
    const restarted = new VoiceResourceService(options)
    expect((await restarted.list(current.modelConfigId)).find(row => row.voiceId === 'ExplicitDesign1')?.state).toBe('ready')
    await expect(restarted.design(current.modelConfigId, 'ExplicitDesign1', 'Again', prompt, previewText, scope))
      .rejects.toThrow('already exists')
    expect(request).toHaveBeenCalledTimes(1)
    expect(await readFile(join(dataDirectory, 'voice-resources.json'), 'utf8'))
      .not.toMatch(/ignored-preview|test-voice-key/u)
  })

  it('retains ambiguous MiniMax design acceptance across restart and synchronizes without duplicate creation', async () => {
    const { dataDirectory } = await fixture()
    const current = binding()
    const request = vi.fn<ProviderHttpClient['request']>(async input => {
      if (input.url.pathname === '/v1/voice_design') {
        expect(JSON.parse(String(input.body))).toMatchObject({ voice_id: 'AmbiguousDesign1', preview_text: previewText })
        throw new Error('response lost after provider accepted')
      }
      expect(input.url.pathname).toBe('/v1/get_voice')
      expect(JSON.parse(String(input.body))).toEqual({ voice_type: 'all' })
      return response({ base_resp: { status_code: 0 }, voice_generation: [{ voice_id: 'AmbiguousDesign1' }] })
    })
    const options = { dataDirectory, httpClient: { request }, resolveRuntimeBinding: async () => current }
    const service = new VoiceResourceService(options)
    await expect(service.design(current.modelConfigId, 'AmbiguousDesign1', 'Narrator', prompt, previewText))
      .rejects.toThrow('Synchronize')
    const restarted = new VoiceResourceService(options)
    expect((await restarted.list(current.modelConfigId)).find(row => row.voiceId === 'AmbiguousDesign1'))
      .toMatchObject({ kind: 'designed', state: 'submission_unknown', enabled: false })
    await expect(restarted.design(current.modelConfigId, 'AmbiguousDesign1', 'Again', prompt, previewText))
      .rejects.toThrow('already exists')
    expect((await restarted.sync(current.modelConfigId)).find(row => row.voiceId === 'AmbiguousDesign1'))
      .toMatchObject({ kind: 'designed', state: 'ready', enabled: false })
    await restarted.setEnabled(current.modelConfigId, 'AmbiguousDesign1', true)
    expect(() => assertVoiceResourceScope(current, 'AmbiguousDesign1')).not.toThrow()
    expect(request.mock.calls.filter(([input]) => input.url.pathname === '/v1/voice_design')).toHaveLength(1)
    expect(request).toHaveBeenCalledTimes(2)
  })

  it.each(['clone', 'design'] as const)('reconciles a lost Bailian %s response by exact target and persisted prefix', async operation => {
    const { dataDirectory, filePath } = await fixture()
    const current = bailian()
    const voiceId = operation === 'clone' ? 'BailianClone1' : 'BailianDesign1'
    const prefix = prefixFor(voiceId)
    const assignedId = current.upstreamModel + (operation === 'design' ? '-vd-' : '-') + prefix + '-assigned'
    const foreignId = 'qwen-audio-3.1-tts-flash-' + prefix + '-foreign'
    const request = vi.fn<ProviderHttpClient['request']>(async input => {
      expect(input.url.toString()).toBe('https://dashscope.aliyuncs.com/api/v1/services/audio/tts/customization')
      expect(input.headers?.Authorization).toBe('Bearer test-voice-key')
      const body = JSON.parse(String(input.body))
      if (body.input.action === 'create_voice') {
        expect(body).toEqual(operation === 'design'
          ? { model: 'voice-enrollment', input: { action: 'create_voice', target_model: current.upstreamModel, voice_prompt: prompt, preview_text: previewText, prefix }, parameters: { sample_rate: 24000, response_format: 'wav' } }
          : { model: 'voice-enrollment', input: { action: 'create_voice', target_model: current.upstreamModel, prefix, url: 'https://fixtures.example/voice.wav' } })
        throw new Error('response lost after creation accepted')
      }
      expect(body).toEqual({ model: 'voice-enrollment', input: { action: 'list_voice', page_index: 0, page_size: 100 } })
      return response({ output: { voice_list: [
        { voice_id: assignedId, status: 'OK' },
        { voice_id: foreignId, status: 'OK' },
      ] } })
    })
    const uploadSource = vi.fn(async () => 'https://fixtures.example/voice.wav')
    const options = { dataDirectory, httpClient: { request }, uploadSource, resolveRuntimeBinding: async () => current }
    const service = new VoiceResourceService(options)
    const create = (instance: VoiceResourceService) => operation === 'clone'
      ? instance.clone(current.modelConfigId, voiceId, 'Bailian voice', filePath)
      : instance.design(current.modelConfigId, voiceId, 'Bailian voice', prompt, previewText)
    await expect(create(service)).rejects.toThrow('Synchronize')
    const restarted = new VoiceResourceService(options)
    expect((await restarted.list(current.modelConfigId)).find(row => row.voiceId === voiceId)?.state).toBe('submission_unknown')
    const restored = await restarted.sync(current.modelConfigId)
    expect(restored.find(row => row.voiceId === assignedId)).toMatchObject({
      kind: operation === 'clone' ? 'cloned' : 'designed', state: 'ready', enabled: false,
    })
    expect(restored.some(row => row.voiceId === voiceId || row.voiceId === foreignId)).toBe(false)
    await expect(create(restarted)).rejects.toThrow('already exists')
    await restarted.setEnabled(current.modelConfigId, assignedId, true)
    expect(() => assertVoiceResourceScope(current, assignedId)).not.toThrow()
    const otherTarget = { ...current, upstreamModel: 'qwen-audio-3.1-tts-flash' }
    expect(() => assertVoiceResourceScope(otherTarget, assignedId)).toThrow(/scope/u)
    expect(request.mock.calls.filter(([input]) => JSON.parse(String(input.body)).input.action === 'create_voice')).toHaveLength(1)
    expect(uploadSource).toHaveBeenCalledTimes(operation === 'clone' ? 1 : 0)
  })

  it.each(['clone', 'design'] as const)('rejects a Bailian %s response belonging to another target', async operation => {
    const { dataDirectory, filePath } = await fixture()
    const current = bailian()
    const voiceId = operation === 'clone' ? 'WrongCloneTarget1' : 'WrongDesignTarget1'
    const request = vi.fn<ProviderHttpClient['request']>(async () => response({
      output: {
        target_model: 'qwen-audio-3.1-tts-flash',
        voice_id: 'qwen-audio-3.1-tts-flash-' + (operation === 'design' ? 'vd-' : '') + prefixFor(voiceId) + '-assigned',
      },
    }))
    const service = new VoiceResourceService({
      dataDirectory, httpClient: { request }, resolveRuntimeBinding: async () => current,
      uploadSource: async () => 'https://fixtures.example/voice.wav',
    })
    await expect(operation === 'clone'
      ? service.clone(current.modelConfigId, voiceId, 'Wrong target', filePath)
      : service.design(current.modelConfigId, voiceId, 'Wrong target', prompt, previewText)).rejects.toThrow('Synchronize')
    expect((await service.list(current.modelConfigId)).find(row => row.voiceId === voiceId))
      .toMatchObject({ state: 'submission_unknown', enabled: false })
    expect(request).toHaveBeenCalledTimes(1)
  })

  it.each(['clone', 'design'] as const)('rejects an unverified Bailian target before %s uploads or calls a provider', async operation => {
    const { dataDirectory, filePath } = await fixture()
    const current = bailian('unverified-future-tts')
    const request = vi.fn<ProviderHttpClient['request']>(async () => response({
      output: { voice_id: current.upstreamModel + '-' + prefixFor('UnsupportedVoice1') + '-assigned' },
    }))
    const uploadSource = vi.fn(async () => 'https://fixtures.example/voice.wav')
    const service = new VoiceResourceService({
      dataDirectory, httpClient: { request }, resolveRuntimeBinding: async () => current, uploadSource,
    })
    await expect(operation === 'clone'
      ? service.clone(current.modelConfigId, 'UnsupportedVoice1', 'Unsupported', filePath)
      : service.design(current.modelConfigId, 'UnsupportedVoice1', 'Unsupported', prompt, previewText)).rejects.toThrow()
    expect(uploadSource).not.toHaveBeenCalled()
    expect(request).not.toHaveBeenCalled()
  })

  it('uses only Volcengine prepaid clone/status operations, never a demo or a billing upgrade', async () => {
    const { dataDirectory, filePath } = await fixture()
    const current = volcengine()
    const request = vi.fn<ProviderHttpClient['request']>(async input => {
      expect(input.method).toBe('POST')
      expect(input.headers?.['X-Api-Key']).toBe('test-voice-key')
      expect(input.headers?.Authorization).toBeUndefined()
      const body = JSON.parse(String(input.body))
      if (input.url.pathname === '/api/v3/tts/voice_clone') {
        expect(body).toEqual({ speaker_id: 'S_PrepaidSlot1', audio: { data: wav().toString('base64'), format: 'wav' } })
        return response({ code: 20000000, speaker_id: 'S_PrepaidSlot1', status: 1 })
      }
      expect(input.url.pathname).toBe('/api/v3/tts/get_voice')
      expect(body).toEqual({ speaker_id: 'S_PrepaidSlot1' })
      return response({ code: 20000000, speaker_id: 'S_PrepaidSlot1', status: 2 })
    })
    const options = { dataDirectory, httpClient: { request }, resolveRuntimeBinding: async () => current }
    const service = new VoiceResourceService(options)
    await service.list(current.modelConfigId)
    await service.sync(current.modelConfigId)
    expect(request).not.toHaveBeenCalled()
    expect((await service.clone(current.modelConfigId, 'S_PrepaidSlot1', 'Prepaid', filePath))
      .find(row => row.voiceId === 'S_PrepaidSlot1')).toMatchObject({ state: 'creating', enabled: false })
    const restarted = new VoiceResourceService(options)
    await restarted.list(current.modelConfigId)
    expect(request).toHaveBeenCalledTimes(1)
    expect((await restarted.sync(current.modelConfigId)).find(row => row.voiceId === 'S_PrepaidSlot1'))
      .toMatchObject({ state: 'ready', enabled: false })
    expect(request.mock.calls.map(([input]) => input.url.pathname)).toEqual([
      '/api/v3/tts/voice_clone', '/api/v3/tts/get_voice',
    ])
  })

  it.each(['clone', 'design'] as const)('rejects non-prepaid Volcengine speaker identities before %s network activity', async operation => {
    const { dataDirectory, filePath } = await fixture()
    const current = volcengine()
    const request = vi.fn<ProviderHttpClient['request']>(async () => { throw new Error('Unexpected provider I/O') })
    const service = new VoiceResourceService({
      dataDirectory, httpClient: { request }, resolveRuntimeBinding: async () => current,
    })
    await expect(operation === 'clone'
      ? service.clone(current.modelConfigId, 'PostpaidSlot1', 'Unapproved slot', filePath)
      : service.design(current.modelConfigId, 'PostpaidSlot1', 'Unapproved slot', prompt, previewText)).rejects.toThrow()
    expect(request).not.toHaveBeenCalled()
  })

  it('sends a Volcengine design preview only for explicit design on a prepaid speaker', async () => {
    const { dataDirectory } = await fixture()
    const current = volcengine()
    const request = vi.fn<ProviderHttpClient['request']>(async input => {
      expect(input.url.toString()).toBe('https://openspeech.bytedance.com/api/v3/tts/voice_design')
      expect(JSON.parse(String(input.body))).toEqual({
        speaker_id: 'S_DesignedSlot1', text: previewText, prompt: { text_prompt: prompt },
      })
      return response({ code: 20000000, speaker_id: 'S_DesignedSlot1', status: 2 })
    })
    const service = new VoiceResourceService({
      dataDirectory, httpClient: { request }, resolveRuntimeBinding: async () => current,
    })
    const scope = await service.getScope(current.modelConfigId)
    const result = await service.design(current.modelConfigId, 'S_DesignedSlot1', 'Designed prepaid', prompt, previewText, scope)
    expect(result.find(row => row.voiceId === 'S_DesignedSlot1')).toMatchObject({ kind: 'designed', state: 'ready', enabled: true })
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('paginates Google catalogue without preview synthesis and rejects replication missing consent before I/O', async () => {
    const { dataDirectory, filePath } = await fixture()
    const current = google()
    const request = vi.fn<ProviderHttpClient['request']>(async input => {
      expect(input.method).toBe('GET')
      expect(input.url.origin + input.url.pathname).toBe('https://generativelanguage.googleapis.com/v1beta/voices')
      expect(input.headers?.['x-goog-api-key']).toBe('test-voice-key')
      expect(input.body).toBeUndefined()
      expect(input.url.searchParams.get('page_size')).toBe('100')
      return response(input.url.searchParams.has('page_token')
        ? { voices: [{ id: 'GoogleReplicated1', display_name: 'Imported clone', type: 'replicated' }] }
        : { voices: [{ id: 'GooglePrompted1', display_name: 'Imported design', type: 'prompted' }], next_page_token: 'next-page' })
    })
    const uploadSource = vi.fn(async () => 'https://fixtures.example/voice.wav')
    const service = new VoiceResourceService({
      dataDirectory, httpClient: { request }, resolveRuntimeBinding: async () => current, uploadSource,
    })
    const scope = await service.getScope(current.modelConfigId)
    expect(request).not.toHaveBeenCalled()
    await expect(service.clone(current.modelConfigId, 'GoogleClone1', 'No clone', filePath, scope)).rejects.toThrow('consent recording')
    expect(request).not.toHaveBeenCalled()
    expect(uploadSource).not.toHaveBeenCalled()
    const result = await service.sync(current.modelConfigId)
    expect(result.find(row => row.voiceId === 'GooglePrompted1')).toMatchObject({ kind: 'designed', state: 'ready' })
    expect(result.find(row => row.voiceId === 'GoogleReplicated1')).toMatchObject({ kind: 'cloned', state: 'ready' })
    expect(request).toHaveBeenCalledTimes(2)
    expect(request.mock.calls[1]![0].url.searchParams.get('page_token')).toBe('next-page')
  })
})
