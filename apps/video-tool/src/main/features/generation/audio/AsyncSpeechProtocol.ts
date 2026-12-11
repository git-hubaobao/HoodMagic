import { createHash } from 'node:crypto'
import { type ProviderHttpClient, ProviderTransportError } from '@hoodmagic/video-core'
import type { AudioProviderExecutionInput, NormalizedAudioProviderResult } from './AudioProviderAdapter'
import { publicAudioReferenceUrl } from './AudioProtocolTransport'
import { assertVoiceResourceScope, systemVoiceOptions } from './VoiceResourceCatalog'

const obj = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const numericId = (value: unknown): string => {
  const text = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value
  if (typeof text !== 'string' || !/^[1-9][0-9]{0,25}$/u.test(text)) throw new TypeError('Speech task identity is invalid.')
  return text
}
export class AsyncSpeechProtocol {
  constructor(private readonly client: ProviderHttpClient) {}
  private async request(input: AudioProviderExecutionInput, path: string, body?: Record<string, unknown>, query?: Record<string, string>) {
    const minimax = input.model.adapterId === 'minimax.speech'
    if (!minimax && input.model.adapterId !== 'volcengine.seed-tts') throw new TypeError('Async speech service mismatch.')
    const rawBase = input.binding.endpointConfig.baseUrl ?? (minimax ? undefined : 'https://openspeech.bytedance.com')
    if (typeof rawBase !== 'string') throw new TypeError('Async speech endpoint is invalid.')
    const url = new URL(rawBase)
    if (url.protocol !== 'https:' || url.port || url.username || url.password || url.search || url.hash ||
      !(minimax ? ['api.minimax.cn', 'api.minimax.io'].includes(url.hostname) : url.hostname === 'openspeech.bytedance.com'))
      throw new TypeError('Async speech requires its official endpoint.')
    url.pathname = path
    for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, value)
    const key = input.binding.credentials.apiKey
    if (typeof key !== 'string' || !key.trim() || /[\r\n]/u.test(key)) throw new TypeError('Speech credential is invalid.')
    const parameters = obj(obj(input.input.parameterState).values)
    const cloned = typeof parameters.voiceId === 'string' && !systemVoiceOptions(input.model.adapterId, input.model.upstreamModel).some(voice => voice.value === parameters.voiceId)
    const headers: Record<string, string> = minimax ? { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' } :
      { 'X-Api-Key': key, 'X-Api-Resource-Id': cloned ? 'seed-icl-2.0' : 'seed-tts-2.0', 'X-Api-Request-Id': input.requestId, 'Content-Type': 'application/json' }
    const response = await this.client.request({ method: body ? 'POST' : 'GET', url, headers,
      ...(body ? { body: JSON.stringify(body) } : {}), signal: input.signal, timeoutMs: 120000, correlationId: input.requestId,
      expectedContent: 'json', maxResponseBytes: 2 * 1024 * 1024 }).catch((error: unknown) => {
        if (input.signal.aborted || error instanceof ProviderTransportError) throw error
        throw new ProviderTransportError({ code: 'PROVIDER_UNAVAILABLE', messageKey: 'audio_provider_submission_unknown', retryable: false, correlationId: input.requestId })
      })
    const fail = (code: ConstructorParameters<typeof ProviderTransportError>[0]['code']): never => {
      throw new ProviderTransportError({ code, messageKey: 'audio_provider_rejected', retryable: false, correlationId: input.requestId })
    }
    if (response.status === 401 || response.status === 403) fail('AUTH_INVALID')
    if (response.status === 429) fail('RATE_LIMITED')
    if (response.status >= 500) fail('PROVIDER_UNAVAILABLE')
    if (response.status !== 200) fail('INVALID_INPUT')
    let document: Record<string, unknown>
    try {
      // MiniMax int64 task/file IDs must not pass through IEEE-754 rounding.
      const serialized = new TextDecoder('utf-8', { fatal: true }).decode(response.body)
        .replace(/("(?:task_id|file_id)"\s*:\s*)([0-9]+)(?=\s*[,}])/gu, '$1"$2"')
      document = obj(JSON.parse(serialized))
    } catch { return fail('PROVIDER_PROTOCOL_ERROR') }
    if (minimax ? obj(document.base_resp).status_code !== 0 : document.code !== 20000000) fail('INVALID_INPUT')
    return document
  }
  async execute(input: AudioProviderExecutionInput): Promise<NormalizedAudioProviderResult> {
    const values = obj(obj(input.input.parameterState).values)
    assertVoiceResourceScope(input.binding, values.voiceId)
    if (typeof input.input.prompt !== 'string' || !input.input.prompt.trim() || !Array.isArray(input.input.references) || input.input.references.length)
      throw new TypeError('Async speech input is invalid.')
    if (input.model.adapterId === 'minimax.speech') {
      if (input.input.prompt.length > 50000) throw new TypeError('MiniMax async text exceeds 50000 characters.')
      const document = await this.request(input, '/v1/t2a_async_v2', {
        model: input.model.upstreamModel, text: input.input.prompt,
        voice_setting: { voice_id: values.voiceId, speed: values.speed, vol: values.volume, pitch: values.pitch },
        audio_setting: { sample_rate: values.sampleRate, format: values.format, channel: 1 },
      })
      return { mode: 'polling', pollToken: numericId(document.task_id) }
    }
    if (input.input.prompt.length > 100000) throw new TypeError('Volcengine async text exceeds 100000 characters.')
    const uniqueId = createHash('sha256').update(input.requestId).digest('hex')
    const document = await this.request(input, '/api/v3/tts/submit', { unique_id: uniqueId,
      req_params: { text: input.input.prompt, speaker: values.voiceId,
        ...(!systemVoiceOptions(input.model.adapterId, input.model.upstreamModel).some(voice => voice.value === values.voiceId) ? { model: 'seed-tts-2.0-standard' } : {}), audio_params: { format: 'mp3', sample_rate: 24000 } } })
    if (obj(document.data).task_id !== uniqueId) throw new TypeError('Speech task identity mismatch.')
    return { mode: 'polling', pollToken: uniqueId }
  }
  async poll(input: AudioProviderExecutionInput, token: string): Promise<NormalizedAudioProviderResult> {
    const values = obj(obj(input.input.parameterState).values)
    if (input.model.adapterId === 'minimax.speech') {
      numericId(token)
      const document = await this.request(input, '/v1/query/t2a_async_query_v2', undefined, { task_id: token })
      if (numericId(document.task_id) !== token) throw new TypeError('Speech task identity mismatch.')
      const status = String(document.status).toLowerCase()
      if (['processing', 'pending'].includes(status)) return { mode: 'polling', pollToken: token }
      if (status !== 'success') throw new TypeError('Speech task failed or expired.')
      const fileId = numericId(document.file_id)
      const retrieved = await this.request(input, '/v1/files/retrieve', undefined, { file_id: fileId })
      const file = obj(retrieved.file)
      if (numericId(file.file_id) !== fileId || typeof file.download_url !== 'string') throw new TypeError('Speech file identity mismatch.')
      const format = values.format === 'wav' ? 'wav' : values.format === 'opus' ? 'opus' : 'mp3'
      return { mode: 'remote_audio', url: publicAudioReferenceUrl(file.download_url), format, subtitleAvailable: false,
        artifactMetadata: { voice: String(values.voiceId) } }
    }
    if (!/^[a-f0-9]{64}$/u.test(token)) throw new TypeError('Speech task identity is invalid.')
    const document = await this.request(input, '/api/v3/tts/query', { task_id: token })
    const data = obj(document.data)
    if (data.task_id !== token) throw new TypeError('Speech task identity mismatch.')
    if (data.task_status === 1) return { mode: 'polling', pollToken: token }
    if (data.task_status !== 2 || typeof data.audio_url !== 'string') throw new TypeError('Speech task failed.')
    return { mode: 'remote_audio', url: publicAudioReferenceUrl(data.audio_url), format: 'mp3', subtitleAvailable: false,
      artifactMetadata: { voice: String(values.voiceId) }, ...(typeof data.url_expire_time === 'number' ? { expiresAt: data.url_expire_time < 1e12 ? data.url_expire_time * 1000 : data.url_expire_time } : {}) }
  }
}
