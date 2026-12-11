import { klingOfficialEndpoint, klingOfficialHeaders } from '@hoodmagic/provider-adapters'
import { type ProviderHttpClient, ProviderTransportError } from '@hoodmagic/video-core'
import type { AudioProviderAdapter, AudioProviderExecutionInput, NormalizedAudioProviderResult, ProviderAudioReferenceResolver } from './AudioProviderAdapter'

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
const identity = (value: unknown): string => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9._:-]{1,256}$/u.test(value)) throw new TypeError('Kling task identity is invalid.')
  return value
}
const publicUrl = (value: unknown): string => {
  if (typeof value !== 'string') throw new TypeError('Kling media URL is missing.')
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || url.hash ||
      /^(?:localhost|127\.|10\.|192\.168\.|169\.254\.|0\.|\[)/u.test(url.hostname))
    throw new TypeError('Kling media URL must be public HTTPS.')
  return url.toString()
}
const fail = (request: AudioProviderExecutionInput, code: ConstructorParameters<typeof ProviderTransportError>[0]['code'], messageKey = 'audio_provider_rejected'): never => {
  throw new ProviderTransportError({ code, messageKey, retryable: false, correlationId: request.requestId })
}
/** Internal service identities are never sent as invented upstream model names. */
export class KlingAudioAdapter implements AudioProviderAdapter {
  readonly contractVersion = 1 as const
  constructor(
    readonly adapterId: 'kling.text-to-audio' | 'kling.video-to-audio',
    private readonly options: Readonly<{ httpClient: ProviderHttpClient; resolveReferences?: ProviderAudioReferenceResolver }>,
  ) {}
  private route(request: AudioProviderExecutionInput, suffix = '') {
    if (request.binding.adapterId !== this.adapterId || request.model.adapterId !== this.adapterId ||
        request.binding.providerConnectionId !== request.model.providerConnectionId ||
        request.binding.endpointSchemaId !== 'endpoint.kling.v1')
      throw new TypeError('Kling audio binding does not match the selected service.')
    const base = request.binding.endpointConfig.baseUrl
    const key = request.binding.credentials.apiKey
    if (typeof base !== 'string' || typeof key !== 'string') throw new TypeError('Kling audio configuration is invalid.')
    return {
      url: klingOfficialEndpoint(base, '/v1/audio/' + (this.adapterId === 'kling.video-to-audio' ? 'video-to-audio' : 'text-to-audio') + suffix),
      headers: klingOfficialHeaders(key),
    }
  }
  private async response(request: AudioProviderExecutionInput, method: 'GET' | 'POST', body?: unknown, token?: string): Promise<NormalizedAudioProviderResult> {
    const route = this.route(request, token ? '/' + encodeURIComponent(identity(token)) : '')
    const response = await this.options.httpClient.request({
      ...route, method, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      timeoutMs: 60_000, signal: request.signal, correlationId: request.requestId, expectedContent: 'json', maxResponseBytes: 2 * 1024 * 1024,
    }).catch((error: unknown) => {
      if (request.signal.aborted || error instanceof ProviderTransportError) throw error
      return fail(request, 'PROVIDER_UNAVAILABLE', 'audio_provider_submission_unknown')
    })
    if (response.status === 401) return fail(request, 'AUTH_INVALID')
    if (response.status === 403) return fail(request, 'MODEL_UNAVAILABLE', 'audio_provider_permission_denied')
    if (response.status === 429) return fail(request, 'RATE_LIMITED')
    if (response.status >= 500) return fail(request, 'PROVIDER_UNAVAILABLE')
    if (response.status < 200 || response.status >= 300) return fail(request, 'INVALID_INPUT')
    let document: Record<string, unknown> | undefined
    try { document = record(JSON.parse(new TextDecoder().decode(response.body))) } catch { return fail(request, 'PROVIDER_PROTOCOL_ERROR') }
    if (document?.code !== 0) return fail(request, 'PROVIDER_PROTOCOL_ERROR')
    const task = record(document.data)
    if (!task) return fail(request, 'PROVIDER_PROTOCOL_ERROR')
    const taskId = identity(task.task_id)
    if (token && taskId !== token) return fail(request, 'PROVIDER_PROTOCOL_ERROR')
    const providerRequestId = typeof document.request_id === 'string' && /^[A-Za-z0-9._:-]{1,128}$/u.test(document.request_id) ? document.request_id : undefined
    if (task.task_status === 'failed') return fail(request, 'INVALID_INPUT')
    if (task.task_status === 'submitted' || task.task_status === 'processing')
      return { mode: 'polling', pollToken: taskId, ...(providerRequestId ? { providerRequestId } : {}), retryAfterMs: 5000 }
    if (task.task_status !== 'succeed') return fail(request, 'PROVIDER_PROTOCOL_ERROR')
    const result = record(task.task_result)
    const audios = result?.audios
    if (!Array.isArray(audios) || audios.length !== 1) return fail(request, 'PROVIDER_PROTOCOL_ERROR')
    const audio = record(audios[0])
    const parameters = record(record(request.input.parameterState)?.values)
    const format = parameters?.format === 'wav' ? 'wav' : 'mp3'
    const durationMs = Math.round(Number(audio?.['duration_' + format]) * 1000)
    const videos = result?.videos
    if (videos !== undefined && (!Array.isArray(videos) || videos.length > 4)) return fail(request, 'PROVIDER_PROTOCOL_ERROR')
    return {
      mode: 'remote_audio', url: publicUrl(audio?.['url_' + format]), format,
      contentType: format === 'wav' ? 'audio/wav' : 'audio/mpeg', subtitleAvailable: false,
      ...(providerRequestId ? { providerRequestId } : {}),
      ...(Number.isFinite(durationMs) && durationMs > 0 ? { providerDurationMs: durationMs } : {}),
      ...(Array.isArray(videos) && videos.length ? { associatedVideos: videos.map(item => {
        const video = record(item)
        const ms = Math.round(Number(video?.duration) * 1000)
        return { id: identity(video?.id), url: publicUrl(video?.url), ...(Number.isFinite(ms) && ms > 0 ? { durationMs: ms } : {}) }
      }) } : {}),
    }
  }
  async execute(request: AudioProviderExecutionInput): Promise<NormalizedAudioProviderResult> {
    this.route(request)
    const prompt = request.input.prompt
    const creation = record(request.input.creation)
    const values = record(record(request.input.parameterState)?.values)
    const references = request.input.references
    if (typeof prompt !== 'string' || prompt.length > 200 || !Array.isArray(references)) throw new TypeError('Kling audio input is invalid.')
    const body: Record<string, unknown> = { external_task_id: request.requestId }
    if (this.adapterId === 'kling.video-to-audio') {
      if (creation?.intent !== 'video_to_sound' || references.length !== 1 || !this.options.resolveReferences)
        throw new TypeError('Video-to-sound requires one video.')
      const resolved = await this.options.resolveReferences({ workflowId: request.workflowId, references, referencePolicy: request.model.capabilities.referencePolicy, signal: request.signal, adapterId: this.adapterId })
      const video = resolved[0]
      if (resolved.length !== 1 || video?.mediaKind !== 'video' || video.transport.kind !== 'url' ||
          video.sizeBytes > 100 * 1024 * 1024 || video.durationMs < 3000 || video.durationMs > 20000 ||
          !['video/mp4', 'video/quicktime'].includes(video.mimeType)) throw new TypeError('Kling video must be MP4/MOV, 3–20 seconds, at most 100 MB.')
      body.video_url = publicUrl(video.transport.url)
      if (prompt.trim()) body.sound_effect_prompt = prompt
      if (typeof creation.bgmPrompt === 'string' && creation.bgmPrompt.length <= 200 && creation.bgmPrompt.trim()) body.bgm_prompt = creation.bgmPrompt
      body.asmr_mode = values?.asmrMode === true
    } else {
      if (creation?.intent !== 'text_to_sound' || !prompt.trim() || references.length ||
          typeof values?.duration !== 'number' || values.duration < 3 || values.duration > 10 ||
          Math.abs(values.duration * 10 - Math.round(values.duration * 10)) > 1e-8) throw new TypeError('Text-to-sound duration must be 3–10 seconds.')
      body.prompt = prompt
      body.duration = values.duration
    }
    return this.response(request, 'POST', body)
  }
  poll(request: AudioProviderExecutionInput, pollToken: string): Promise<NormalizedAudioProviderResult> {
    return this.response(request, 'GET', undefined, pollToken)
  }
}
