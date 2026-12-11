import { FetchProviderHttpClient } from '@hoodmagic/provider-adapters'
import { isBailianAudioBaseUrl, type ProviderHttpClient, ProviderTransportError } from '@hoodmagic/video-core'
import { parseFrozenAudioCreation } from './AudioCreationContent'
import { MainProviderHttpTransportPolicy } from '../../../media/runtime/ProviderHttpTransportPolicy'
import { normalizeProviderUsage } from '../../../usage/CanonicalUsageNormalization'
import type { AudioProviderExecutionInput, NormalizedAudioProviderResult } from './AudioProviderAdapter'

type AudioFormat = 'mp3' | 'wav'
type JsonRecord = Record<string, unknown>

export const record = (value: unknown): JsonRecord | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : undefined

export const fail = (
  requestId: string,
  code: ConstructorParameters<typeof ProviderTransportError>[0]['code'],
  messageKey = 'audio_provider_rejected',
  evidence: Partial<
    Pick<ConstructorParameters<typeof ProviderTransportError>[0], 'diagnostic' | 'providerRequestId'>
  > = {},
): never => {
  throw new ProviderTransportError({ code, messageKey, correlationId: requestId, retryable: false, ...evidence })
}

export const assertBinding = (
  request: AudioProviderExecutionInput,
  adapterId: string,
  models: readonly string[],
  endpointSchemaId: string,
  vendor: 'bailian' | 'minimax',
): { endpoint: URL; apiKey: string } => {
  const { binding, model } = request
  if (
    binding.adapterId !== adapterId ||
    model.adapterId !== adapterId ||
    binding.modelConfigId !== model.id ||
    binding.providerConnectionId !== model.providerConnectionId ||
    binding.upstreamModel !== model.upstreamModel ||
    !models.includes(model.upstreamModel) ||
    binding.contractVersion !== 1 ||
    model.contractVersion !== 1 ||
    binding.mediaKind !== 'audio' ||
    binding.endpointSchemaId !== endpointSchemaId
  )
    throw new TypeError('Audio provider binding is invalid.')
  const { apiKey } = binding.credentials
  if (
    Object.keys(binding.credentials).length !== 1 ||
    typeof apiKey !== 'string' ||
    !apiKey.trim() ||
    apiKey.length > 16_384 ||
    /[\r\n]/u.test(apiKey)
  )
    throw new TypeError('Audio provider credential is invalid.')
  const baseUrl = binding.endpointConfig.baseUrl
  if (typeof baseUrl !== 'string') throw new TypeError('Audio provider endpoint is invalid.')
  let endpoint: URL
  try {
    endpoint = new URL(baseUrl)
  } catch {
    throw new TypeError('Audio provider endpoint is invalid.')
  }
  if (
    endpoint.protocol !== 'https:' ||
    endpoint.username ||
    endpoint.password ||
    endpoint.port ||
    endpoint.search ||
    endpoint.hash ||
    !['/', '/api/v1', '/v1'].includes(endpoint.pathname.replace(/\/+$/u, '') || '/')
  )
    throw new TypeError('Audio provider endpoint is invalid.')
  if (vendor === 'bailian' && !isBailianAudioBaseUrl(endpoint))
    throw new TypeError('Bailian audio requires a Beijing official endpoint.')
  if (vendor === 'minimax' && !['api.minimax.cn', 'api.minimaxi.com'].includes(endpoint.hostname))
    throw new TypeError('MiniMax music requires an official endpoint.')
  return { endpoint, apiKey }
}

export const operationUrl = (base: URL, path: string): URL => {
  const endpoint = new URL(base)
  endpoint.pathname = path
  return endpoint
}

export const parameters = (request: AudioProviderExecutionInput, schemaId: string): JsonRecord => {
  const state = record(request.input.parameterState)
  const values = record(state?.values)
  if (
    state?.schemaId !== schemaId ||
    !values ||
    Object.keys(values).some(
      (key) =>
        key !== 'format' &&
        !(schemaId === 'bailian_speech_v1' && (key === 'voiceId' || key === 'delivery')) &&
        !(schemaId === 'bailian_fun_music_v1' && key === 'gender'),
    )
  )
    throw new TypeError('Audio parameter state is invalid.')
  return values
}

export const formatOf = (values: JsonRecord): AudioFormat => {
  if (values.format !== 'mp3' && values.format !== 'wav') throw new TypeError('Audio output format is invalid.')
  return values.format
}

export const noReferences = (request: AudioProviderExecutionInput): void => {
  if (!Array.isArray(request.input.references) || request.input.references.length)
    throw new TypeError('This audio operation does not accept references.')
}

export const promptOf = (request: AudioProviderExecutionInput, max: number, min = 1): string => {
  const value = request.input.prompt
  if (typeof value !== 'string' || value.trim().length < min || value.length > max)
    throw new TypeError('Audio prompt is invalid.')
  return value
}

export const creationOf = (request: AudioProviderExecutionInput, intent: 'speech' | 'music'): JsonRecord => {
  const raw = record(request.input.creation)
  const creation =
    raw?.intent === 'sound'
      ? parseFrozenAudioCreation(
          raw,
          request.model.adapterId,
          String(request.input.prompt),
          request.model.upstreamModel,
        )
      : raw
  if (!creation || creation.intent !== intent) throw new TypeError('Audio creation mode is invalid.')
  return creation
}

export const jsonResponse = async (
  client: ProviderHttpClient,
  request: AudioProviderExecutionInput,
  endpoint: URL,
  apiKey: string,
  body: unknown,
  maxResponseBytes = 2 * 1024 * 1024,
): Promise<JsonRecord> => {
  request.signal.throwIfAborted()
  const response = await client
    .request({
      method: 'POST',
      url: endpoint,
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: request.signal,
      timeoutMs: 300_000,
      correlationId: request.requestId,
      expectedContent: 'json',
      maxResponseBytes,
    })
    .catch((error: unknown) => {
      if (error instanceof ProviderTransportError && error.messageKey === 'provider.response_too_large')
        return fail(request.requestId, 'PROVIDER_PROTOCOL_ERROR', 'audio_response_too_large', {
          diagnostic: { stage: 'response' },
        })
      throw error
    })
  let data: JsonRecord | undefined
  try {
    data = record(JSON.parse(new TextDecoder().decode(response.body)))
  } catch {
    /* Never echo provider text. */
  }
  // Preserve the music protocol's native duration before result validation,
  // including when cancellation arrived after a completed provider response.
  if (request.model.adapterId === 'minimax.music' && data && typeof record(data.base_resp)?.status_code === 'number') {
    if (endpoint.pathname.endsWith('/music_cover_preprocess')) {
      const seconds = data.audio_duration
      if (typeof seconds === 'number' && seconds >= 6 && seconds <= 360 && Number.isSafeInteger(seconds * 1000))
        await request.recordUsage?.([{ name: 'audio_duration_ms', value: seconds * 1000, completeness: 'complete', evidence: { kind: 'reported', sourcePath: 'audio_duration (seconds × 1000)', receiptRevision: request.requestId } }])
    } else if (!endpoint.pathname.endsWith('/lyrics_generation')) {
      await request.recordUsage?.(normalizeProviderUsage({ contract: 'minimax-music', payload: data, receiptRevision: request.requestId }))
    }
  }
  request.signal.throwIfAborted()
  if (
    request.model.adapterId === 'minimax.music' &&
    response.status === 410 &&
    record(data?.base_resp)?.status_code === 2153
  )
    fail(request.requestId, 'MODEL_UNAVAILABLE', 'audio_music_access_restricted', {
      diagnostic: { stage: 'response', httpStatus: 410, businessCode: 2153 },
      ...(safeRequestId(data?.trace_id ?? response.providerRequestId)
        ? { providerRequestId: safeRequestId(data?.trace_id ?? response.providerRequestId)! }
        : {}),
    })
  if (data && record(data.base_resp)?.status_code !== undefined && record(data.base_resp)?.status_code !== 0) {
    try {
      assertMiniMaxBusinessStatus(request.requestId, data)
    } catch (error) {
      if (error instanceof ProviderTransportError)
        throw new ProviderTransportError({
          code: error.code,
          messageKey: error.messageKey,
          retryable: false,
          correlationId: request.requestId,
          ...(error.providerRequestId ? { providerRequestId: error.providerRequestId } : {}),
          diagnostic: { stage: 'response', ...error.diagnostic, httpStatus: response.status },
        })
      throw error
    }
  }
  const businessCode = data?.code
  const evidence = {
    diagnostic: {
      stage: 'response' as const,
      httpStatus: response.status,
      ...(typeof businessCode === 'string' || typeof businessCode === 'number' ? { businessCode } : {}),
    },
    ...(safeRequestId(data?.request_id ?? data?.trace_id ?? response.providerRequestId)
      ? { providerRequestId: safeRequestId(data?.request_id ?? data?.trace_id ?? response.providerRequestId)! }
      : {}),
  }
  const reject = (
    code: ConstructorParameters<typeof ProviderTransportError>[0]['code'],
    key = 'audio_provider_rejected',
  ): never => fail(request.requestId, code, key, evidence)
  if (response.status === 401 || businessCode === 'InvalidApiKey' || businessCode === 'InvalidAccessKeyId')
    reject('AUTH_INVALID')
  if (businessCode === 'Arrearage' || businessCode === 'InsufficientBalance')
    reject('INVALID_INPUT', 'audio_provider_balance_insufficient')
  if (response.status === 403 || businessCode === 'AccessDenied' || businessCode === 'Forbidden')
    reject('MODEL_UNAVAILABLE', 'audio_provider_permission_denied')
  if (response.status === 429 || businessCode === 'Throttling' || businessCode === 'Throttling.RateQuota')
    reject('RATE_LIMITED')
  if (response.status === 404 || businessCode === 'ModelNotFound')
    reject('MODEL_UNAVAILABLE', 'audio_model_unavailable')
  if (response.status === 400 || businessCode === 'InvalidParameter')
    reject('INVALID_INPUT', 'audio_parameters_invalid')
  if (response.status >= 500) reject('PROVIDER_UNAVAILABLE', 'audio_provider_unavailable')
  if (response.status < 200 || response.status >= 300) reject('PROVIDER_PROTOCOL_ERROR')
  if (businessCode !== undefined) reject('PROVIDER_PROTOCOL_ERROR')
  if (data) return data
  return reject('PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
}

const safeRequestId = (value: unknown): string | undefined =>
  typeof value === 'string' && /^[A-Za-z0-9._:-]{1,128}$/u.test(value) ? value : undefined

const signedAudioUrl = (value: unknown): URL => {
  if (typeof value !== 'string' || value.length > 8192) throw new TypeError('Audio result URL is invalid.')
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new TypeError('Audio result URL is invalid.')
  }
  // Official Speech/Fun-Music examples use Beijing OSS bucket hosts over HTTP;
  // Qwen's example.com is explicitly a placeholder. Do not allow arbitrary CDNs
  // without verified host evidence. A signed URL is never a trusted redirect.
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.port ||
    url.hash ||
    !/^[a-z0-9][a-z0-9-]*\.oss-cn-beijing\.aliyuncs\.com$/iu.test(url.hostname)
  )
    throw new TypeError('Audio result URL is invalid.')
  return url
}

export const isBailianAudioDownloadUrl = (value: unknown): boolean => {
  try {
    signedAudioUrl(value)
    return true
  } catch {
    return false
  }
}

/** Resolver-provided reference locators may be third-party public URLs, not
 * signed output links. Reject obvious local/credential-bearing locators here;
 * the Main reference resolver must still enforce its own source policy. */
export const publicAudioReferenceUrl = (value: unknown): string => {
  if (typeof value !== 'string' || value.length > 8192) throw new TypeError('Audio reference URL is invalid.')
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new TypeError('Audio reference URL is invalid.')
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/iu.test(url.hostname) ||
    url.hostname.endsWith('.local') ||
    url.hostname.endsWith('.internal') ||
    url.hostname === 'localhost' ||
    /^\d+(?:\.\d+){3}$/u.test(url.hostname)
  )
    throw new TypeError('Audio reference URL is invalid.')
  return value
}

export const bailianAudioResult = async (
  _downloadClient: ProviderHttpClient,
  request: AudioProviderExecutionInput,
  payload: JsonRecord,
  format: AudioFormat,
): Promise<NormalizedAudioProviderResult> => {
  const output = record(payload.output)
  const audio = record(output?.audio)
  if (payload.code !== undefined)
    fail(request.requestId, payload.code === 'InvalidApiKey' ? 'AUTH_INVALID' : 'INVALID_INPUT')
  if (output?.finish_reason !== 'stop' || !audio || !audio.url)
    fail(request.requestId, 'PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
  if (
    typeof audio?.expires_at === 'number' &&
    Number.isFinite(audio.expires_at) &&
    audio.expires_at * 1000 <= Date.now()
  )
    fail(request.requestId, 'OUTPUT_EXPIRED', 'audio_result_invalid')
  let url: URL
  try {
    url = signedAudioUrl(audio?.url)
  } catch {
    return fail(request.requestId, 'PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
  }
  request.signal.throwIfAborted()
  const duration = audio?.duration
  const providerRequestId = safeRequestId(payload.request_id)
  return {
    mode: 'remote_audio',
    url: url.toString(),
    format,
    contentType: format === 'wav' ? 'audio/wav' : 'audio/mpeg',
    subtitleAvailable: false,
    ...(typeof audio?.expires_at === 'number' && Number.isFinite(audio.expires_at)
      ? { expiresAt: audio.expires_at * 1000 }
      : {}),
    ...(providerRequestId ? { providerRequestId } : {}),
    ...(typeof duration === 'number' && Number.isFinite(duration) && duration >= 0
      ? { providerDurationMs: Math.round(duration * 1000) }
      : {}),
  }
}

export const materializeBailianAudioResult = async (
  downloadClient: ProviderHttpClient,
  request: Readonly<{ signal: AbortSignal; requestId?: string; adapterId?: string }>,
  result: Extract<NormalizedAudioProviderResult, { mode: 'remote_audio' }>,
): Promise<Extract<NormalizedAudioProviderResult, { mode: 'immediate' }>> => {
  const requestId = request.requestId ?? 'audio_result_materialize'
  const evidence = {
    diagnostic: { stage: 'download' as const },
    ...(result.providerRequestId ? { providerRequestId: result.providerRequestId } : {}),
  }
  if (result.expiresAt !== undefined && result.expiresAt <= Date.now())
    fail(requestId, 'OUTPUT_EXPIRED', 'audio_result_expired', evidence)
  let url: URL
  try {
    url = request.adapterId?.startsWith('kling.') || request.adapterId === 'minimax.speech' || request.adapterId === 'volcengine.seed-tts'
      ? new URL(publicAudioReferenceUrl(result.url)) : signedAudioUrl(result.url)
  } catch {
    return fail(requestId, 'OUTPUT_MISSING', 'audio_result_policy_rejected', evidence)
  }
  request.signal.throwIfAborted()
  const downloaded = await downloadClient
    .request({
      method: 'GET',
      url,
      signal: request.signal,
      timeoutMs: 120_000,
      correlationId: requestId,
      expectedContent: 'binary',
      maxResponseBytes: 64 * 1024 * 1024,
    })
    .catch((error: unknown) => {
      request.signal.throwIfAborted()
      if (error instanceof ProviderTransportError && error.code === 'CANCELED') throw error
      if (
        error instanceof ProviderTransportError &&
        (error.messageKey.startsWith('provider_transport_target_') || error.messageKey.startsWith('provider.redirect_'))
      )
        return fail(requestId, 'OUTPUT_MISSING', 'audio_result_policy_rejected', evidence)
      return fail(requestId, 'OUTPUT_MISSING', 'audio_result_download_failed', evidence)
    })
  request.signal.throwIfAborted()
  if (downloaded.status !== 200 || !downloaded.body.length)
    fail(requestId, 'OUTPUT_MISSING', 'audio_result_download_failed', {
      ...evidence,
      diagnostic: { stage: 'download', httpStatus: downloaded.status },
    })
  const declaredLength = downloaded.headers['content-length']
  const encoding = downloaded.headers['content-encoding']?.toLowerCase()
  if (
    declaredLength !== undefined &&
    (!encoding || encoding === 'identity') &&
    (!/^\d+$/u.test(declaredLength) || Number(declaredLength) !== downloaded.body.byteLength)
  )
    fail(requestId, 'OUTPUT_MISSING', 'audio_result_download_failed', evidence)
  const { url: _url, expiresAt: _expiresAt, ...metadata } = result
  return {
    ...metadata,
    mode: 'immediate',
    audio: downloaded.body,
    contentType: downloaded.headers['content-type'] ?? '',
  }
}

/**
 * Audio result downloads use an isolated, header-free transport. The shared
 * provider client follows GET redirects, which would bypass our OSS host
 * boundary; maxRedirects:0 rejects them. A caller may inject an equivalent
 * no-follow client in tests or for a platform-specific native fetch.
 */
export const createBailianAudioDownloadClient = (): ProviderHttpClient =>
  new FetchProviderHttpClient({ maxRedirects: 0, fetch: new MainProviderHttpTransportPolicy().fetchBailianAudioResult })

export const assertMiniMaxBusinessStatus = (requestId: string, payload: JsonRecord): void => {
  const code = record(payload.base_resp)?.status_code
  const evidence = {
    diagnostic: {
      stage: 'response' as const,
      ...(typeof code === 'number' || typeof code === 'string' ? { businessCode: code } : {}),
    },
    ...(safeRequestId(payload.trace_id) ? { providerRequestId: safeRequestId(payload.trace_id)! } : {}),
  }
  const reject = (
    error: ConstructorParameters<typeof ProviderTransportError>[0]['code'],
    key = 'audio_provider_rejected',
  ): never => fail(requestId, error, key, evidence)
  if (code === 1004 || code === 2049) reject('AUTH_INVALID')
  if (code === 1002 || code === 2045 || code === 2056) reject('RATE_LIMITED')
  if (code === 1008) reject('INVALID_INPUT', 'audio_provider_balance_insufficient')
  if (code === 2013 || code === 20132 || code === 2042) reject('INVALID_INPUT', 'audio_parameters_invalid')
  if (code !== 0) reject('PROVIDER_PROTOCOL_ERROR')
}

export const MUSIC_AUDIO_MAX_BYTES = 64 * 1024 * 1024
export const MUSIC_HEX_MAX_CHARS = MUSIC_AUDIO_MAX_BYTES * 2
export const MUSIC_JSON_MAX_BYTES = MUSIC_HEX_MAX_CHARS + 1024 * 1024

export const minimaxAudioResult = (
  request: AudioProviderExecutionInput,
  payload: JsonRecord,
  format: AudioFormat,
): NormalizedAudioProviderResult => {
  assertMiniMaxBusinessStatus(request.requestId, payload)
  const data = record(payload.data)
  const hex = data?.audio
  request.signal.throwIfAborted()
  if (typeof hex === 'string' && hex.length > MUSIC_HEX_MAX_CHARS)
    fail(request.requestId, 'PROVIDER_PROTOCOL_ERROR', 'audio_response_too_large', {
      diagnostic: { stage: 'response' },
    })
  if (
    data?.status !== 2 ||
    typeof hex !== 'string' ||
    !hex.length ||
    hex.length > MUSIC_HEX_MAX_CHARS ||
    hex.length % 2 !== 0 ||
    /[^0-9a-f]/iu.test(hex)
  )
    fail(request.requestId, 'PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
  const duration = record(payload.extra_info)?.music_duration
  const providerRequestId = safeRequestId(payload.trace_id)
  return {
    mode: 'immediate',
    audio: Buffer.from(hex as string, 'hex'),
    format,
    contentType: format === 'wav' ? 'audio/wav' : 'audio/mpeg',
    subtitleAvailable: false,
    ...(providerRequestId ? { providerRequestId } : {}),
    ...(typeof duration === 'number' && Number.isFinite(duration) && duration >= 0
      ? { providerDurationMs: duration }
      : {}),
  }
}
