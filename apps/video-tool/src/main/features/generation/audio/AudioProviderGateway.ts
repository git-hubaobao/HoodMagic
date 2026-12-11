import type { AudioFormat } from '@hoodmagic/image-core'
import { type ProviderHttpClient, ProviderTransportError } from '@hoodmagic/video-core'
import type { AudioParameterState } from './AudioParameterSchema'
import type {
  AudioProviderAdapter,
  AudioProviderExecutionInput,
  NormalizedAudioProviderResult,
  ProviderAudioReferenceResolver,
  ResolvedAudioGenerationReference,
} from './AudioProviderAdapter'
import { VOLCENGINE_SEED_AUDIO_ADAPTER_ID, VOLCENGINE_SEED_AUDIO_CONTRACT_VERSION } from './AudioProviderAdapter'
import {
  type CanonicalDoubaoReference,
  compileDoubaoSeedAudioRequest,
  decodeDoubaoSeedAudioResponse,
} from './DoubaoSeedAudioCodec'
import { seedAudioVoiceOptions } from './VoiceResourceCatalog'

export type DoubaoSeedAudioAdapterOptions = Readonly<{
  httpClient: ProviderHttpClient
  resolveReferences?: ProviderAudioReferenceResolver
  fixtureEndpoint?: string
  timeoutMs?: number
  maxResponseBytes?: number
}>

const DEFAULT_TIMEOUT_MS = 120_000
const DEFAULT_MAX_RESPONSE_BYTES = 64 * 1_024 * 1_024
const FIXED_ENDPOINT_SCHEMA_ID = 'endpoint.volcengine-seed-audio.v1'
const CUSTOM_ENDPOINT_SCHEMA_ID = 'endpoint.volcengine-seed-audio-url.v1'
const FIXTURE_HOSTNAMES = new Set(['localhost', '127.0.0.1'])
const bound = (value: number, label: string, maximum: number): number => {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new RangeError(`${label} is invalid.`)
  return value
}
const fixtureDoubaoEndpoint = (fixtureEndpoint: string): URL => {
  const endpoint = new URL(fixtureEndpoint)
  if (
    endpoint.protocol !== 'https:' ||
    !FIXTURE_HOSTNAMES.has(endpoint.hostname) ||
    !endpoint.port ||
    endpoint.pathname !== '/api/v3/tts/create' ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash
  ) {
    throw new TypeError('Doubao fixture endpoint is invalid.')
  }
  return endpoint
}

const seedAudioEndpointForBaseUrl = (value: string): URL => {
  let endpoint: URL
  try {
    endpoint = new URL(value)
  } catch {
    throw new TypeError('Seed Audio provider base URL is invalid.')
  }
  if (
    endpoint.protocol !== 'https:' ||
    !endpoint.hostname ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash
  ) {
    throw new TypeError('Seed Audio provider base URL is invalid.')
  }
  const path = endpoint.pathname.replace(/\/+$/u, '').replace(/\/v1$/iu, '')
  if (/\/api\/v3\/tts\/create$/iu.test(path)) {
    throw new TypeError('Seed Audio provider base URL must not include an operation path.')
  }
  endpoint.pathname = `${path}/api/v3/tts/create`
  return endpoint
}
const input = (value: AudioProviderExecutionInput) => {
  const source = value.input
  if (
    typeof source.prompt !== 'string' ||
    !source.prompt.trim() ||
    !source.parameterState ||
    typeof source.parameterState !== 'object' ||
    Array.isArray(source.parameterState) ||
    !Array.isArray(source.references)
  ) {
    throw new TypeError('Canonical audio provider input is invalid.')
  }
  return Object.freeze({
    prompt: source.prompt,
    parameterState: source.parameterState as AudioParameterState,
    references: source.references as readonly Readonly<Record<string, unknown>>[],
  })
}
const assertBinding = (
  request: AudioProviderExecutionInput,
): Readonly<{
  auth:
    | Readonly<{ apiKey: string }>
    | Readonly<{ legacy: Readonly<{ kind: 'legacy'; appId: string; accessKey: string }> }>
  endpoint: URL
}> => {
  const { binding, model } = request
  if (
    binding.modelConfigId !== model.id ||
    binding.providerConnectionId !== model.providerConnectionId ||
    binding.adapterId !== VOLCENGINE_SEED_AUDIO_ADAPTER_ID ||
    binding.contractVersion !== VOLCENGINE_SEED_AUDIO_CONTRACT_VERSION ||
    binding.mediaKind !== 'audio' ||
    binding.upstreamModel !== 'seed-audio-1.0'
  ) {
    throw new TypeError('Resolved Seed Audio binding does not match the prepared V5 model.')
  }
  const { apiKey, appId, accessKey } = binding.credentials
  const modern =
    Object.keys(binding.credentials).length === 1 &&
    typeof apiKey === 'string' &&
    Boolean(apiKey.trim()) &&
    apiKey.length <= 16_384
  const legacy =
    Object.keys(binding.credentials).length === 2 &&
    typeof appId === 'string' &&
    Boolean(appId.trim()) &&
    appId.length <= 256 &&
    typeof accessKey === 'string' &&
    Boolean(accessKey.trim()) &&
    accessKey.length <= 16_384
  if (!modern && !legacy) throw new TypeError('Resolved Seed Audio credential is invalid.')
  const endpoint =
    binding.endpointSchemaId === FIXED_ENDPOINT_SCHEMA_ID && Object.keys(binding.endpointConfig).length === 0
      ? seedAudioEndpointForBaseUrl('https://openspeech.bytedance.com')
      : binding.endpointSchemaId === CUSTOM_ENDPOINT_SCHEMA_ID &&
          Object.keys(binding.endpointConfig).length === 1 &&
          typeof binding.endpointConfig.baseUrl === 'string'
        ? seedAudioEndpointForBaseUrl(binding.endpointConfig.baseUrl)
        : undefined
  if (!endpoint) {
    throw new TypeError('Resolved Seed Audio binding does not match the prepared V5 model.')
  }
  if (
    binding.transport !== undefined &&
    seedAudioEndpointForBaseUrl(binding.transport.endpoint).toString() !== endpoint.toString()
  ) {
    throw new TypeError('Resolved Seed Audio transport binding is invalid.')
  }
  return Object.freeze({
    auth: modern
      ? { apiKey: apiKey as string }
      : { legacy: { kind: 'legacy', appId: appId as string, accessKey: accessKey as string } },
    endpoint,
  })
}
const decodedDoubaoError = (
  requestId: string,
  decoded: Extract<ReturnType<typeof decodeDoubaoSeedAudioResponse>, { ok: false }>,
): ProviderTransportError => {
  const code =
    decoded.code === 'auth_invalid'
      ? 'AUTH_INVALID'
      : decoded.code === 'provider_forbidden'
        ? 'MODEL_UNAVAILABLE'
        : decoded.code === 'rate_limited'
          ? 'RATE_LIMITED'
          : decoded.code === 'provider_timeout'
            ? 'PROVIDER_TIMEOUT'
            : decoded.code === 'provider_unavailable'
              ? 'PROVIDER_UNAVAILABLE'
              : decoded.code === 'provider_rejected' || decoded.code === 'parameters_invalid'
                ? 'INVALID_INPUT'
                : 'PROVIDER_PROTOCOL_ERROR'
  return new ProviderTransportError({
    code,
    messageKey:
      decoded.code === 'provider_forbidden'
        ? 'audio_provider_permission_denied'
        : decoded.code === 'parameters_invalid'
          ? 'audio_parameters_invalid'
          : decoded.code === 'provider_protocol_error'
            ? 'audio_result_invalid'
            : 'audio.provider_rejected',
    retryable: false,
    correlationId: requestId,
    ...(decoded.providerRequestId ? { providerRequestId: decoded.providerRequestId } : {}),
    ...(decoded.diagnostic ? { diagnostic: decoded.diagnostic } : {}),
  })
}
const contentType = (format: AudioFormat): string =>
  (({ mp3: 'audio/mpeg', wav: 'audio/wav', opus: 'audio/ogg' }) as Partial<Record<AudioFormat, string>>)[format] ??
  'application/octet-stream'
const doubaoReferences = (
  references: readonly ResolvedAudioGenerationReference[],
): readonly CanonicalDoubaoReference[] =>
  references.map((reference) => {
    if (reference.mediaKind === 'audio') {
      if (reference.format !== 'mp3' && reference.format !== 'opus' && reference.format !== 'wav') {
        throw new TypeError('Doubao audio reference format is invalid.')
      }
      if (
        (reference.format === 'mp3' && reference.mimeType !== 'audio/mpeg') ||
        (reference.format === 'opus' && reference.mimeType !== 'audio/ogg') ||
        (reference.format === 'wav' && reference.mimeType !== 'audio/wav' && reference.mimeType !== 'audio/x-wav')
      ) {
        throw new TypeError('Doubao audio reference MIME type is invalid.')
      }
      return Object.freeze({
        id: reference.id,
        mediaKind: 'audio' as const,
        format: reference.format,
        // Reconstruct the narrowed canonical MIME only after the pair check.
        // The shared resolver also admits FLAC for MiniMax cover, not Seed.
        mimeType:
          reference.format === 'mp3'
            ? ('audio/mpeg' as const)
            : reference.format === 'opus'
              ? ('audio/ogg' as const)
              : reference.mimeType === 'audio/x-wav'
                ? ('audio/x-wav' as const)
                : ('audio/wav' as const),
        sizeBytes: reference.sizeBytes,
        durationMs: reference.durationMs,
        transport: reference.transport,
      })
    }
    if (reference.mediaKind !== 'image') throw new TypeError('Seed Audio does not accept video references.')
    return Object.freeze({
      id: reference.id,
      mediaKind: 'image' as const,
      mimeType: reference.mimeType,
      sizeBytes: reference.sizeBytes,
      transport: reference.transport,
    })
  })

export class DoubaoSeedAudioAdapter implements AudioProviderAdapter {
  readonly adapterId = VOLCENGINE_SEED_AUDIO_ADAPTER_ID
  readonly contractVersion = VOLCENGINE_SEED_AUDIO_CONTRACT_VERSION
  private readonly timeoutMs: number
  private readonly maxResponseBytes: number

  constructor(private readonly options: DoubaoSeedAudioAdapterOptions) {
    this.timeoutMs = bound(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, 'Doubao timeout', 900_000)
    this.maxResponseBytes = bound(
      options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES,
      'Doubao response limit',
      64 * 1024 * 1024,
    )
  }

  async execute(request: AudioProviderExecutionInput): Promise<NormalizedAudioProviderResult> {
    const canonical = input(request)
    const resolvedBinding = assertBinding(request)
    let references: readonly ResolvedAudioGenerationReference[] = []
    if (canonical.references.length) {
      const resolveReferences = this.options.resolveReferences
      if (!resolveReferences) throw new TypeError('Audio references require a Main-owned resolver.')
      references = await resolveReferences({
        workflowId: request.workflowId,
        references: canonical.references,
        referencePolicy: request.model.capabilities.referencePolicy,
        adapterId: VOLCENGINE_SEED_AUDIO_ADAPTER_ID,
        signal: request.signal,
      })
    }
    const { speaker, ...audioParameters } = canonical.parameterState.values
    const providerReferences = [...doubaoReferences(references)]
    if (speaker !== undefined && speaker !== '__none__') {
      if (
        typeof speaker !== 'string' ||
        !seedAudioVoiceOptions(request.binding.providerConnectionId).some((voice) => voice.value === speaker)
      ) {
        throw new TypeError('Seed Audio speaker is unavailable for this connection.')
      }
      providerReferences.push({ id: 'seed-speaker-reference', mediaKind: 'speaker', speaker })
    }
    const transport = compileDoubaoSeedAudioRequest({
      ...('apiKey' in resolvedBinding.auth
        ? { apiKey: resolvedBinding.auth.apiKey }
        : { auth: resolvedBinding.auth.legacy }),
      requestId: request.requestId,
      text: canonical.prompt,
      audioReferenceIds: providerReferences
        .filter((reference) => reference.mediaKind === 'audio' || reference.mediaKind === 'speaker')
        .map((reference) => reference.id),
      mentionedAudioOrdinals: Array.isArray(request.input.mentionedAudioOrdinals)
        ? (request.input.mentionedAudioOrdinals as number[])
        : [],
      ...(providerReferences.length ? { references: providerReferences } : {}),
      parameters: audioParameters,
    })
    const response = await this.options.httpClient.request({
      method: 'POST',
      url:
        this.options.fixtureEndpoint === undefined
          ? resolvedBinding.endpoint
          : fixtureDoubaoEndpoint(this.options.fixtureEndpoint),
      headers: transport.headers,
      body: JSON.stringify(transport.body),
      timeoutMs: this.timeoutMs,
      signal: request.signal,
      correlationId: request.requestId,
      expectedContent: 'json',
      maxResponseBytes: this.maxResponseBytes,
    })
    const decoded = decodeDoubaoSeedAudioResponse({
      status: response.status,
      ...(response.headers['content-type'] ? { contentType: response.headers['content-type'] } : {}),
      body: new TextDecoder().decode(response.body),
      headers: response.headers,
      enableSubtitle: canonical.parameterState.values.enableSubtitle === true,
    })
    if (!decoded.ok) throw decodedDoubaoError(request.requestId, decoded)
    const format = canonical.parameterState.values.format
    const outputFormat = format === 'wav' ? 'wav' : format === 'opus' ? 'opus' : 'mp3'
    return Object.freeze({
      mode: 'immediate',
      audio: decoded.audio,
      contentType: contentType(outputFormat),
      format: outputFormat,
      ...(decoded.providerRequestId ? { providerRequestId: decoded.providerRequestId } : {}),
      ...(decoded.providerDurationMs === undefined ? {} : { providerDurationMs: decoded.providerDurationMs }),
      ...(decoded.providerOriginalDurationMs === undefined
        ? {}
        : { providerOriginalDurationMs: decoded.providerOriginalDurationMs }),
      subtitleAvailable: decoded.subtitleAvailable,
    })
  }
}
