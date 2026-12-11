import { type ProviderHttpClient, ProviderTransportError } from '@hoodmagic/video-core'
import type { AudioProviderAdapter, AudioProviderExecutionInput, NormalizedAudioProviderResult, ProviderAudioReferenceResolver } from './AudioProviderAdapter'

export const GOOGLE_TTS_VOICES = ['Zephyr','Puck','Charon','Kore','Fenrir','Leda','Orus','Aoede','Callirrhoe','Autonoe','Enceladus','Iapetus','Umbriel','Algieba','Despina','Erinome','Algenib','Rasalgethi','Laomedeia','Achernar','Alnilam','Schedar','Gacrux','Pulcherrima','Achird','Zubenelgenubi','Vindemiatrix','Sadachbia','Sadaltager','Sulafat'] as const
const record = (value: unknown): Record<string, unknown> | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
export const googleAudioEndpoint = (base: unknown, path: string): URL => {
  if (typeof base !== 'string') throw new TypeError('Google audio endpoint is invalid.')
  const url = new URL(base)
  if (url.protocol !== 'https:' || url.hostname !== 'generativelanguage.googleapis.com' || url.port ||
      url.username || url.password || url.search || url.hash || !['', '/', '/v1beta', '/v1beta/'].includes(url.pathname))
    throw new TypeError('Google audio requires its official endpoint.')
  url.pathname = '/v1beta/' + path
  return url
}
const pcmWav = (audio: Uint8Array): Uint8Array => {
  if (audio.length % 2) throw new TypeError('Google PCM frame is incomplete.')
  const out = Buffer.alloc(44 + audio.length)
  out.write('RIFF'); out.writeUInt32LE(36 + audio.length, 4); out.write('WAVEfmt ', 8)
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22)
  out.writeUInt32LE(24000, 24); out.writeUInt32LE(48000, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34)
  out.write('data', 36); out.writeUInt32LE(audio.length, 40); out.set(audio, 44)
  return out
}
export class GoogleAudioAdapter implements AudioProviderAdapter {
  readonly contractVersion = 1 as const
  constructor(readonly adapterId: 'google.tts' | 'google.lyria', private readonly options: Readonly<{ httpClient: ProviderHttpClient; resolveReferences?: ProviderAudioReferenceResolver }>) {}
  async execute(request: AudioProviderExecutionInput): Promise<NormalizedAudioProviderResult> {
    if (request.binding.adapterId !== this.adapterId || request.model.adapterId !== this.adapterId ||
        request.binding.providerConnectionId !== request.model.providerConnectionId || request.binding.modelConfigId !== request.model.id ||
        request.binding.upstreamModel !== request.model.upstreamModel || request.binding.contractVersion !== 1 || request.binding.mediaKind !== 'audio' ||
        request.binding.endpointSchemaId !== 'endpoint.google-gemini.v1') throw new TypeError('Google audio binding mismatch.')
    const key = request.binding.credentials.apiKey
    if (typeof key !== 'string' || !key.trim() || /[\r\n]/u.test(key)) throw new TypeError('Google audio key is missing.')
    const creation = record(request.input.creation)
    const values = record(record(request.input.parameterState)?.values)
    const references = request.input.references
    const prompt = request.input.prompt
    if (typeof prompt !== 'string' || !prompt.trim() || !Array.isArray(references)) throw new TypeError('Google audio input is invalid.')
    const body: Record<string, unknown> = { model: request.model.upstreamModel, store: false }
    if (this.adapterId === 'google.tts') {
      if (creation?.intent !== 'speech' || references.length || typeof values?.voiceId !== 'string' ||
          !values.voiceId.trim()) throw new TypeError('Google TTS requires a selected voice and text-only input.')
      const modern = request.model.upstreamModel.startsWith('gemini-3.8-')
      if (!modern && !GOOGLE_TTS_VOICES.includes(values.voiceId as typeof GOOGLE_TTS_VOICES[number]))
        throw new TypeError('This preview TTS model supports prebuilt voices only.')
      body.input = modern
        ? [{ type: 'user_input', content: [{ type: 'text', text: prompt,
          ...(creation.speechInstruction ? { annotations: [{ type: 'speech_metadata', style: creation.speechInstruction }] } : {}) }] }]
        : (creation.speechInstruction ? String(creation.speechInstruction) + '\n' : '') + prompt
      body.response_format = { type: 'audio' }
      body.generation_config = { speech_config: [{ voice: values.voiceId }] }
    } else {
      if (creation?.intent !== 'music' || references.length > 1 || values?.format !== 'mp3') throw new TypeError('Lyria music input is invalid.')
      const direction = (creation.instrumental === true ? 'Instrumental only. ' : '') + prompt +
        (typeof creation.lyrics === 'string' && creation.lyrics.trim() ? '\nLyrics:\n' + creation.lyrics : '')
      const blocks: Record<string, unknown>[] = [{ type: 'text', text: direction }]
      if (references.length) {
        if (!this.options.resolveReferences) throw new TypeError('Lyria image resolver is unavailable.')
        const resolved = await this.options.resolveReferences({ workflowId: request.workflowId, references, referencePolicy: request.model.capabilities.referencePolicy, signal: request.signal, adapterId: this.adapterId })
        if (resolved.length !== 1 || resolved[0]?.mediaKind !== 'image' || resolved[0].transport.kind !== 'base64') throw new TypeError('Lyria requires one verified image.')
        blocks.push({ type: 'image', mime_type: resolved[0].mimeType, data: resolved[0].transport.data })
      }
      body.input = blocks
    }
    const response = await this.options.httpClient.request({
      method: 'POST', url: googleAudioEndpoint(request.binding.endpointConfig.baseUrl, 'interactions'),
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      timeoutMs: 180_000, signal: request.signal, correlationId: request.requestId, expectedContent: 'json', maxResponseBytes: 90 * 1024 * 1024,
    }).catch((error: unknown) => {
      if (request.signal.aborted || error instanceof ProviderTransportError) throw error
      throw new ProviderTransportError({ code: 'PROVIDER_UNAVAILABLE', messageKey: 'audio_provider_submission_unknown', retryable: false, correlationId: request.requestId })
    })
    const fail = (code: ConstructorParameters<typeof ProviderTransportError>[0]['code']): never => {
      throw new ProviderTransportError({ code, messageKey: 'audio_provider_rejected', retryable: false, correlationId: request.requestId })
    }
    if (response.status === 401 || response.status === 403) return fail('AUTH_INVALID')
    if (response.status === 429) return fail('RATE_LIMITED')
    if (response.status >= 500) return fail('PROVIDER_UNAVAILABLE')
    if (response.status < 200 || response.status >= 300) return fail('INVALID_INPUT')
    let document: Record<string, unknown> | undefined
    try { document = record(JSON.parse(new TextDecoder().decode(response.body))) } catch { return fail('PROVIDER_PROTOCOL_ERROR') }
    if (!document || document.error) return fail('PROVIDER_PROTOCOL_ERROR')
    const blocks: Record<string, unknown>[] = []
    if (Array.isArray(document.steps)) for (const step of document.steps) {
      const value = record(step)
      if (value?.type === 'model_output' && Array.isArray(value.content)) for (const block of value.content) {
        const item = record(block)
        if (item?.type === 'audio') blocks.push(item)
      }
    }
    if (!blocks.length && record(document.output_audio)) blocks.push(record(document.output_audio)!)
    if (blocks.length !== 1) return fail('PROVIDER_PROTOCOL_ERROR')
    const block = blocks[0]!
    if (typeof block.data !== 'string' || !block.data.length || block.data.length > 90 * 1024 * 1024 ||
        !/^[A-Za-z0-9+/]*={0,2}$/u.test(block.data)) return fail('PROVIDER_PROTOCOL_ERROR')
    let audio = new Uint8Array(Buffer.from(block.data, 'base64'))
    const mime = block.mime_type ?? block.mimeType ?? (this.adapterId === 'google.lyria' ? 'audio/mpeg' :
      request.model.upstreamModel.startsWith('gemini-3.8-') ? 'audio/wav' : 'audio/l16')
    let format: 'wav' | 'mp3'
    if (typeof mime === 'string' && mime.toLowerCase().startsWith('audio/l16')) { audio = pcmWav(audio); format = 'wav' }
    else if (mime === 'audio/wav') format = 'wav'
    else if (mime === 'audio/mpeg' || mime === 'audio/mp3') format = 'mp3'
    else return fail('PROVIDER_PROTOCOL_ERROR')
    return { mode: 'immediate', audio, format, contentType: format === 'wav' ? 'audio/wav' : 'audio/mpeg', subtitleAvailable: false }
  }
}
