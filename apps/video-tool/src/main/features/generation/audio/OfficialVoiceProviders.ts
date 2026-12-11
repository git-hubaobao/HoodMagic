import { bailianHostedSpeechEndpoint } from './BailianHostedMiniMaxSpeechAdapter'
import { createHash, randomUUID } from 'node:crypto'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import type { MainOnlyResolvedProviderRuntimeBinding as Binding } from '../../../media/mediaConfigurationV5Service'
import type { VoiceResourceDto } from '../../../../shared/ipc/voiceResources'
import { publicAudioReferenceUrl } from './AudioProtocolTransport'
import { createMiniMaxVoiceClone, readVoiceCloneSource } from './MiniMaxVoiceClone'
import { AudioBinaryValidator } from './AudioBinaryValidator'
import { systemVoiceOptions, voiceBindingScope } from './VoiceResourceCatalog'

export type PrivateVoiceResource = VoiceResourceDto & Readonly<{ scope: string; creationId?: string; taskId?: string; prefix?: string; expiresAt?: number; deletionState?: 'none' | 'pending' | 'unknown' | 'deleted' }>
const obj = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
const id = (v: unknown): string => {
  if (typeof v !== 'string' || !v.length || v.length > 256 || v.trim() !== v || /[\x00-\x1f\x7f]/u.test(v)) throw new Error('Voice response identity is invalid.')
  return v
}
export const googleVoiceCreationName = (binding: Binding, creationId: string): string => 'hoodmagic-' + createHash('sha256').update(voiceBindingScope(binding) + ':' + creationId).digest('hex').slice(0, 32)
const state = (value: unknown): VoiceResourceDto['state'] =>
  ['OK', 'ready', 'succeed', '2', '4'].includes(String(value)) ? 'ready' :
  ['Training', 'processing', 'submitted', '1'].includes(String(value)) ? 'creating' :
  ['UNDEPLOYED', 'Expired', 'Expired', '0'].includes(String(value)) ? 'unavailable' : 'failed'

const target = (binding: Binding, path: string): URL => {
  const base = binding.endpointConfig.baseUrl ?? (binding.adapterId.startsWith('volcengine.') && binding.endpointSchemaId.startsWith('endpoint.volcengine-seed-') ? 'https://openspeech.bytedance.com' : undefined)
  if (typeof base !== 'string') throw new Error('Voice endpoint is unavailable.')
  const url = new URL(base)
  if (binding.adapterId === 'bailian.minimax-speech') {
    if (binding.endpointSchemaId !== 'endpoint.bailian-hosted-speech.v1' || path !== '/api/v1/services/aigc/multimodal-generation/generation') throw new Error('Hosted voice route is invalid.')
    return bailianHostedSpeechEndpoint(base)
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('Voice endpoint is invalid.')
  const relay = binding.endpointSchemaId === 'endpoint.openai-compatible.v1'
  if (!relay) {
    const allowed = binding.adapterId.startsWith('minimax.') ? ['api.minimax.cn', 'api.minimax.io', 'api.minimaxi.com'].includes(url.hostname) :
      binding.adapterId.startsWith('volcengine.') ? url.hostname === 'openspeech.bytedance.com' :
      binding.adapterId.startsWith('bailian.') ? /^(?:dashscope(?:-intl|-us)?\.aliyuncs\.com|[a-zA-Z0-9-]+\.(?:cn-beijing|ap-southeast-1)\.maas\.aliyuncs\.com)$/u.test(url.hostname) :
      binding.adapterId === 'google.tts' ? url.hostname === 'generativelanguage.googleapis.com' :
      binding.adapterId === 'kling.video' ? url.hostname === 'api-beijing.klingai.com' : false
    if (!allowed) throw new Error('Voice endpoint is outside this service contract.')
  }
  url.pathname = relay ? url.pathname.replace(/\/+$/u, '').replace(/\/(?:v1|v1beta|api\/v3)$/u, '') + path.replace('/v1/', '/v1/tts/') : path
  return url
}
export class OfficialVoiceProviders {
  constructor(private readonly client: ProviderHttpClient) {}

  private readonly previews = new Map<string, string | Uint8Array>()
  private previewKey(binding: Binding, voiceId: string): string { return voiceBindingScope(binding) + ':' + voiceId }
  private rememberPreview(binding: Binding, voiceId: string, value: unknown, encoding: 'url' | 'hex' | 'base64' = 'url'): void {
    if (typeof value !== 'string' || !value.length || value.length > 20 * 1024 * 1024) return
    try {
      const source = encoding === 'url' ? publicAudioReferenceUrl(value) :
        encoding === 'hex' && /^(?:[a-f0-9]{2})+$/iu.test(value) ? new Uint8Array(Buffer.from(value, 'hex')) :
        encoding === 'base64' && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(value) ? new Uint8Array(Buffer.from(value, 'base64')) : undefined
      if (!source) return
      if (this.previews.size >= 16) this.previews.delete(this.previews.keys().next().value!)
      this.previews.set(this.previewKey(binding, voiceId), source)
    } catch { /* An absent/invalid existing sample never triggers synthesis. */ }
  }
  hasPreview(binding: Binding, voiceId: string): boolean { return this.previews.has(this.previewKey(binding, voiceId)) }
  async preview(binding: Binding, voiceId: string, downloadClient?: ProviderHttpClient): Promise<Readonly<{ mimeType: 'audio/wav' | 'audio/mpeg'; dataBase64: string }>> {
    let source = this.previews.get(this.previewKey(binding, voiceId))
    if (!source && binding.adapterId === 'google.tts' && /^voice_[A-Za-z0-9_-]+$/u.test(voiceId)) {
      const document = await this.request(binding, '/v1beta/voices/' + encodeURIComponent(voiceId))
      if (document.id !== voiceId || document.type !== 'prompted') throw new Error('Existing voice sample identity mismatch.')
      if (obj(document.sample_audio).mime_type === 'audio/wav') this.rememberPreview(binding, voiceId, obj(document.sample_audio).data, 'base64')
      source = this.previews.get(this.previewKey(binding, voiceId))
    }
    if (!source) throw new Error('No existing sample is available. No preview will be generated.')
    if (typeof source === 'string') {
      if (!downloadClient) throw new Error('Voice preview download transport is unavailable.')
      const response = await downloadClient.request({ method: 'GET', url: new URL(source), headers: {}, timeoutMs: 30000, correlationId: randomUUID(), expectedContent: 'binary', maxResponseBytes: 10 * 1024 * 1024 })
      if (response.status !== 200) throw new Error('Existing voice sample is unavailable.')
      source = response.body
    }
    if (!source.length || source.length > 10 * 1024 * 1024) throw new Error('Voice sample is invalid.')
    const wav = Buffer.from(source.subarray(0, 4)).toString('ascii') === 'RIFF'
    const mimeType = wav ? 'audio/wav' as const : 'audio/mpeg' as const
    const validator = new AudioBinaryValidator({ format: wav ? 'wav' : 'mp3', contentType: mimeType, correlationId: 'voice-preview' })
    validator.update(source); validator.finish()
    return { mimeType, dataBase64: Buffer.from(source).toString('base64') }
  }
  canDelete(binding: Binding, voice: VoiceResourceDto): boolean {
    return voice.kind !== 'system' && binding.endpointSchemaId !== 'endpoint.openai-compatible.v1' &&
      (binding.adapterId === 'minimax.speech' || binding.adapterId === 'bailian.speech-synthesizer' || binding.adapterId === 'bailian.minimax-speech' || binding.adapterId === 'google.tts')
  }
  async deleteRemote(binding: Binding, voice: VoiceResourceDto): Promise<void> {
    if (!this.canDelete(binding, voice)) throw new Error('Remote deletion is unavailable for this voice.')
    if (binding.adapterId === 'google.tts') {
      if (!/^voice_[A-Za-z0-9_-]+$/u.test(voice.voiceId)) throw new Error('Google voice identity is invalid.')
      await this.request(binding, '/v1beta/voices/' + encodeURIComponent(voice.voiceId), undefined, undefined, 'DELETE')
    } else if (binding.adapterId === 'bailian.minimax-speech') {
      const document = await this.request(binding, '/api/v1/services/aigc/multimodal-generation/generation', { model: 'MiniMax/speech-2.8-turbo', input: { action: 'delete_voice', voice_type: 'voice_cloning', voice_id: voice.voiceId } })
      if (obj(obj(document.output).base_resp).status_code !== 0 || obj(document.output).voice_id !== voice.voiceId) throw new Error('Hosted voice deletion identity mismatch.')
    } else if (binding.adapterId === 'minimax.speech') {
      const document = await this.request(binding, '/v1/delete_voice', { voice_id: voice.voiceId, voice_type: voice.kind === 'designed' ? 'voice_generation' : 'voice_cloning' })
      if (document.voice_id !== voice.voiceId) throw new Error('Deleted voice identity mismatch.')
    } else {
      const document = await this.request(binding, '/api/v1/services/audio/tts/customization', { model: 'voice-enrollment', input: { action: 'delete_voice', voice_id: voice.voiceId } })
      if (!document.output || Object.keys(obj(document.output)).length) throw new Error('Voice deletion response is invalid.')
    }
    this.previews.delete(this.previewKey(binding, voice.voiceId))
  }

  private async request(binding: Binding, path: string, body?: Record<string, unknown>, query?: Record<string, string>, method?: 'DELETE') {
    const url = target(binding, path)
    for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, value)
    const key = binding.credentials.apiKey
    if (typeof key !== 'string' || !key.trim()) throw new Error('Voice credentials are unavailable.')
    const headers = binding.adapterId.startsWith('volcengine.')
      ? { 'X-Api-Key': key, 'X-Api-Request-Id': randomUUID(), 'Content-Type': 'application/json' }
      : binding.adapterId === 'google.tts' ? { 'x-goog-api-key': key, 'Content-Type': 'application/json' }
      : { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }
    const response = await this.client.request({ method: method ?? (body ? 'POST' : 'GET'), url, headers,
      ...(body ? { body: JSON.stringify(body) } : {}), timeoutMs: 120000, correlationId: randomUUID(),
      expectedContent: 'json', maxResponseBytes: 8 * 1024 * 1024 })
    if (method === 'DELETE' && response.status === 204) return {}
    if (response.status !== 200) throw Object.assign(new Error('Voice provider request failed.'), { definitiveRejection: response.status >= 400 && response.status < 500 })
    const document = method === 'DELETE' && response.body.length === 0 ? {} : obj(JSON.parse(new TextDecoder().decode(response.body)))
    if (document.error || (document.base_resp !== undefined && obj(document.base_resp).status_code !== 0) ||
      (document.code !== undefined && ![0, 20000000].includes(document.code as number)))
      throw Object.assign(new Error('Voice provider request failed.'), { definitiveRejection: true })
    return document
  }
  async sync(binding: Binding, existing: readonly PrivateVoiceResource[]): Promise<readonly VoiceResourceDto[]> {
    const base = (voiceId: string, label: unknown, kind: VoiceResourceDto['kind'], status: VoiceResourceDto['state'] = 'ready'): VoiceResourceDto => ({
      providerConnectionId: binding.providerConnectionId, voiceId, label: typeof label === 'string' && label.trim() && label.length <= 256 ? label : voiceId,
      kind, state: status, enabled: existing.find(row => row.voiceId === voiceId)?.enabled ?? status === 'ready',
    })
    if (binding.adapterId === 'bailian.minimax-speech') {
      const document = await this.request(binding, '/api/v1/services/aigc/multimodal-generation/generation', {
        model: 'MiniMax/speech-2.8-turbo', input: { action: 'get_voice', voice_type: 'all' },
      })
      const output = obj(document.output)
      if (obj(output.base_resp).status_code !== 0) throw new Error('Hosted voice catalogue failed.')
      const voices: VoiceResourceDto[] = []
      for (const [field, kind] of [['system_voice','system'], ['voice_cloning','cloned']] as const) {
        if (output[field] === undefined) continue
        if (!Array.isArray(output[field]) || output[field].length > 3000) throw new Error('Hosted voice catalogue is invalid.')
        for (const row of output[field]) {
          const voice = obj(row); const voiceId = id(voice.voice_id)
          this.rememberPreview(binding, voiceId, voice.demo_audio)
          voices.push(base(voiceId, voice.voice_name, kind))
        }
      }
      if (!Array.isArray(output.system_voice) && !Array.isArray(output.voice_cloning)) throw new Error('Hosted voice catalogue is invalid.')
      return voices
    }
    if (binding.adapterId.startsWith('minimax.speech')) {
      const document = await this.request(binding, '/v1/get_voice', { voice_type: 'all' })
      if (binding.endpointSchemaId !== 'endpoint.openai-compatible.v1' && obj(document.base_resp).status_code !== 0) throw new Error('Voice catalogue request failed.')
      const result: VoiceResourceDto[] = []
      for (const [field, kind] of [['system_voice', 'system'], ['voice_cloning', 'cloned'], ['voice_generation', 'designed']] as const) {
        const rows = document[field]
        if (rows === undefined) continue
        if (!Array.isArray(rows) || rows.length > 3000) throw new Error('Voice catalogue is invalid.')
        for (const row of rows) {
          const voice = obj(row); const voiceId = id(voice.voice_id)
          this.rememberPreview(binding, voiceId, voice.demo_audio)
          result.push(base(voiceId, voice.voice_name, kind))
        }
      }
      if (!['system_voice', 'voice_cloning', 'voice_generation'].some(field => Array.isArray(document[field]))) throw new Error('Voice catalogue is invalid.')
      return result
    }
    const result: VoiceResourceDto[] = systemVoiceOptions(binding.adapterId, binding.upstreamModel).map(voice => base(voice.value, voice.label, 'system'))
    if (binding.adapterId.startsWith('volcengine.seed-')) {
      for (const voice of existing.filter(row => row.kind !== 'system')) {
        const document = await this.request(binding, '/api/v3/tts/get_voice', { speaker_id: voice.voiceId })
        if (document.speaker_id !== voice.voiceId) throw new Error('Voice status identity mismatch.')
        this.rememberPreview(binding, voice.voiceId, document.demo_audio)
        result.push(base(voice.voiceId, voice.label, voice.kind, state(document.status)))
      }
      return result
    }
    if (binding.adapterId.startsWith('bailian.')) {
      for (let page = 0; page < 100; page++) {
        const document = await this.request(binding, '/api/v1/services/audio/tts/customization', { model: 'voice-enrollment', input: { action: 'list_voice', page_index: page, page_size: 100 } })
        const rows = obj(document.output).voice_list
        if (!Array.isArray(rows) || rows.length > 100) throw new Error('Voice catalogue is invalid.')
        for (const row of rows) {
          const voice = obj(row); const voiceId = id(voice.voice_id)
          if (!voiceId.startsWith(binding.upstreamModel + '-')) continue
          result.push(base(voiceId, voiceId, voiceId.startsWith(binding.upstreamModel + '-vd-') ? 'designed' : 'cloned', state(voice.status)))
        }
        if (rows.length < 100) return result
      }
      throw new Error('Voice catalogue pagination exceeded its safety bound.')
    }
    if (binding.adapterId === 'google.tts') {
      let token: string | undefined
      const tokens = new Set<string>()
      for (let page = 0; page < 100; page++) {
        const document = await this.request(binding, '/v1beta/voices', undefined, token ? { page_token: token, page_size: '100' } : { page_size: '100' })
        if (!Array.isArray(document.voices) || document.voices.length > 100) throw new Error('Voice catalogue is invalid.')
        for (const value of document.voices) {
          const voice = obj(value); const voiceId = id(voice.id)
          if (!['prebuilt','prompted','replicated'].includes(String(voice.type))) throw new Error('Google voice type is invalid.')
          const kind = voice.type === 'prompted' ? 'designed' : voice.type === 'replicated' ? 'cloned' : 'system'
          if (kind !== 'system' && !['gemini-3.8-flash-tts','gemini-3.8-flash-lite-tts'].includes(binding.upstreamModel)) continue
          const known = existing.find(row => row.voiceId === voiceId || (row.creationId && voice.display_name === googleVoiceCreationName(binding, row.creationId)))
          result.push({ ...base(voiceId, known?.label ?? voice.display_name, kind), ...(known?.creationId ? { creationId: known.creationId } : {}) })
        }
        if (!document.next_page_token) return [...new Map(result.map(voice => [voice.voiceId, voice])).values()]
        token = id(document.next_page_token)
        if (tokens.has(token)) throw new Error('Voice pagination loop.')
        tokens.add(token)
      }
      throw new Error('Voice catalogue pagination exceeded its safety bound.')
    }
    if (binding.adapterId === 'kling.video') {
      for (const route of ['presets-voices', 'custom-voices']) {
        for (let page = 1; page <= 100; page++) {
          const document = await this.request(binding, '/v1/general/' + route, undefined, { pageNum: String(page), pageSize: '100' })
          if (!Array.isArray(document.data) || document.data.length > 100) throw new Error('Voice catalogue is invalid.')
          for (const value of document.data) {
            const task = obj(value)
            if (task.task_status !== 'succeed') continue
            const voices = obj(task.task_result).voices
            if (!Array.isArray(voices) || voices.length > 100) throw new Error('Voice catalogue is invalid.')
            for (const value of voices) {
              const voice = obj(value)
              const creationId = obj(task.task_info).external_task_id
              this.rememberPreview(binding, id(voice.voice_id), voice.trial_url)
              const projected = base(id(voice.voice_id), voice.voice_name, route === 'presets-voices' ? 'system' : 'cloned')
              result.push(typeof creationId === 'string' ? { ...projected, ...{ creationId: id(creationId) } } : projected)
            }
          }
          if (document.data.length < 100) break
          if (page === 100) throw new Error('Voice catalogue pagination exceeded its safety bound.')
        }
      }
      return result
    }
    throw new Error('Voice management is unavailable for this service.')
  }

  /** Only an explicit design action may synthesize the required preview text. */
  async design(options: Readonly<{ binding: Binding; voiceId: string; prompt: string; previewText: string; onSubmitted(): Promise<void> }>): Promise<Readonly<{ voiceId: string; state: VoiceResourceDto['state']; prefix?: string }>> {
    const { binding, voiceId, prompt, previewText } = options
    if (binding.endpointSchemaId === 'endpoint.openai-compatible.v1') throw new Error('Voice design is not part of the verified relay contract.')
    if (binding.adapterId === 'google.tts') {
      if (!['gemini-3.8-flash-tts','gemini-3.8-flash-lite-tts'].includes(binding.upstreamModel)) throw new Error('Google voice design is unavailable for this exact model.')
      await options.onSubmitted()
      const document = await this.request(binding, '/v1beta/voices', { store: true, voice: { model: binding.upstreamModel, type: 'prompted', display_name: googleVoiceCreationName(binding, voiceId), prompted: { input: prompt } } })
      const created = id(document.id)
      if (!/^voice_[A-Za-z0-9_-]+$/u.test(created) || document.type !== 'prompted' || document.display_name !== googleVoiceCreationName(binding, voiceId)) throw new Error('Google designed voice identity mismatch.')
      if (obj(document.sample_audio).mime_type === 'audio/wav') this.rememberPreview(binding, created, obj(document.sample_audio).data, 'base64')
      return { voiceId: created, state: 'ready' }
    }
    if (binding.adapterId === 'minimax.speech') {
      await options.onSubmitted()
      const document = await this.request(binding, '/v1/voice_design', { voice_id: voiceId, prompt, preview_text: previewText })
      if (id(document.voice_id) !== voiceId) throw new Error('Voice design identity mismatch.')
      this.rememberPreview(binding, voiceId, document.trial_audio, 'hex')
      return { voiceId, state: 'ready' }
    }
    if (binding.adapterId.startsWith('volcengine.seed-')) {
      if (!/^S_[A-Za-z0-9_-]{1,253}$/u.test(voiceId)) throw new TypeError('An existing prepaid SpeakerID is required.')
      await options.onSubmitted()
      const document = await this.request(binding, '/api/v3/tts/voice_design', { speaker_id: voiceId, text: previewText, prompt: { text_prompt: prompt } })
      if (document.speaker_id !== voiceId) throw new Error('Voice design identity mismatch.')
      this.rememberPreview(binding, voiceId, document.demo_audio)
      return { voiceId, state: state(document.status) }
    }
    if (binding.adapterId === 'bailian.speech-synthesizer') {
      const prefix = createHash('sha256').update(voiceId).digest('hex').slice(0, 10)
      await options.onSubmitted()
      const document = await this.request(binding, '/api/v1/services/audio/tts/customization', {
        model: 'voice-enrollment', input: { action: 'create_voice', target_model: binding.upstreamModel, voice_prompt: prompt, preview_text: previewText, prefix },
        parameters: { sample_rate: 24000, response_format: 'wav' },
      })
      const output = obj(document.output); const created = id(output.voice_id)
      if (output.target_model !== binding.upstreamModel || !created.startsWith(binding.upstreamModel + '-vd-' + prefix + '-')) throw new Error('Voice design target mismatch.')
      this.rememberPreview(binding, created, obj(output.preview_audio).data, 'base64')
      return { voiceId: created, prefix, state: 'ready' }
    }
    throw new Error('This service has no verified voice design contract.')
  }

  async clone(options: Readonly<{ binding: Binding; voiceId: string; label: string; source: Awaited<ReturnType<typeof readVoiceCloneSource>>; sourceUrl?: string; previewText?: string; consentSource?: Awaited<ReturnType<typeof readVoiceCloneSource>>; onSubmitted(): Promise<void> }>): Promise<Readonly<{ voiceId: string; state: VoiceResourceDto['state']; taskId?: string; prefix?: string }>> {
    const { binding, voiceId, source } = options
    if (binding.adapterId === 'google.tts') {
      if (!['gemini-3.8-flash-tts','gemini-3.8-flash-lite-tts'].includes(binding.upstreamModel) || source.mimeType !== 'audio/wav' || options.consentSource?.mimeType !== 'audio/wav') throw new Error('Google replication requires WAV source and separate adult consent recording.')
      await options.onSubmitted()
      const document = await this.request(binding, '/v1beta/voices', { store: true, voice: { model: binding.upstreamModel, type: 'replicated', display_name: googleVoiceCreationName(binding, voiceId), replicated: { source_audio: { mime_type: 'audio/wav', data: Buffer.from(source.bytes).toString('base64') }, consent_audio: { mime_type: 'audio/wav', data: Buffer.from(options.consentSource.bytes).toString('base64') } } } })
      const created = id(document.id)
      if (!/^voice_[A-Za-z0-9_-]+$/u.test(created) || document.type !== 'replicated' || document.display_name !== googleVoiceCreationName(binding, voiceId)) throw new Error('Google replicated voice identity mismatch.')
      return { voiceId: created, state: 'ready' }
    }
    if (binding.adapterId === 'bailian.minimax-speech') {
      if (!options.sourceUrl || !options.previewText?.trim() || options.previewText.length > 1000 || voiceId.length < 8) throw new Error('Hosted clone requires an explicit preview text and voice identity of at least 8 characters.')
      await options.onSubmitted()
      const document = await this.request(binding, '/api/v1/services/aigc/multimodal-generation/generation', { model: binding.upstreamModel, input: { action: 'voice_clone', voice_id: voiceId, audio_url: publicAudioReferenceUrl(options.sourceUrl), text: options.previewText } })
      const output = obj(document.output)
      if (obj(output.base_resp).status_code !== 0 || output.input_sensitive === true) throw Object.assign(new Error('Hosted voice clone rejected.'), { definitiveRejection: true })
      this.rememberPreview(binding, voiceId, output.demo_audio)
      return { voiceId, state: 'ready' }
    }
    if (binding.adapterId.startsWith('minimax.speech')) {
      await createMiniMaxVoiceClone({ httpClient: this.client, binding, voiceId, source, onCreationSubmitted: options.onSubmitted })
      return { voiceId, state: 'ready' }
    }
    if (binding.adapterId.startsWith('volcengine.seed-')) {
      // Existing prepaid slot only. Never order, renew, or silently activate postpaid billing.
      if (!/^S_[A-Za-z0-9_-]{1,253}$/u.test(voiceId) || source.bytes.length > 10 * 1024 * 1024) throw new TypeError('An existing prepaid SpeakerID and audio under 10 MiB are required.')
      await options.onSubmitted()
      const document = await this.request(binding, '/api/v3/tts/voice_clone', { speaker_id: voiceId, audio: { data: Buffer.from(source.bytes).toString('base64'), format: source.extension.slice(1) } })
      if (document.speaker_id !== voiceId) throw new Error('Voice creation identity mismatch.')
      return { voiceId, state: state(document.status) }
    }
    if (binding.adapterId.startsWith('bailian.')) {
      if (!options.sourceUrl) throw new Error('Voice reference transport is unavailable.')
      const prefix = createHash('sha256').update(voiceId).digest('hex').slice(0, 10)
      await options.onSubmitted()
      const document = await this.request(binding, '/api/v1/services/audio/tts/customization', { model: 'voice-enrollment', input: { action: 'create_voice', target_model: binding.upstreamModel, prefix, url: publicAudioReferenceUrl(options.sourceUrl) } })
      const created = id(obj(document.output).voice_id)
      if (!created.startsWith(binding.upstreamModel + '-' + prefix + '-')) throw new Error('Voice creation target mismatch.')
      return { voiceId: created, prefix, state: 'creating' }
    }
    if (binding.adapterId === 'kling.video') {
      if (!options.sourceUrl || options.label.length > 20) throw new Error('Kling voice requires a verified source and name up to 20 characters.')
      await options.onSubmitted()
      const document = await this.request(binding, '/v1/general/custom-voices', { voice_name: options.label, voice_url: publicAudioReferenceUrl(options.sourceUrl), external_task_id: voiceId })
      const task = obj(document.data)
      return { voiceId, taskId: id(task.task_id), state: 'creating' }
    }
    throw new Error('This service has no verified voice creation contract.')
  }
}
