export const DOUBAO_SEED_AUDIO_ENDPOINT = 'https://openspeech.bytedance.com/api/v3/tts/create'

const MAX_PROMPT_CHARS = 3_000
const MAX_REFERENCE_BYTES = 10 * 1024 * 1024
const MAX_AUDIO_REFERENCE_DURATION_MS = 30_000
const MAX_RESPONSE_AUDIO_BYTES = 32 * 1024 * 1024
const MAX_RESPONSE_JSON_BYTES = 48 * 1024 * 1024
const SAFE_REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/u
const SAFE_REFERENCE_ID = /^[A-Za-z0-9._:-]{1,128}$/u

export type DoubaoSeedAudioFormat = 'mp3' | 'opus' | 'wav'

export type DoubaoSeedAudioParameters = Readonly<{
  format?: DoubaoSeedAudioFormat
  sampleRate?: 8000 | 16000 | 24000 | 32000 | 40000 | 44100 | 48000
  speechRate?: number
  loudnessRate?: number
  pitchRate?: number
  enableSubtitle?: boolean
}>

type DoubaoProviderSampleRate = 8000 | 16000 | 24000 | 32000 | 40000 | 44100 | 48000
type DoubaoProviderAudioConfig = Readonly<{
  format: 'mp3' | 'wav' | 'ogg_opus'
  sample_rate: DoubaoProviderSampleRate
  speech_rate: number
  loudness_rate: number
  pitch_rate: number
  enable_subtitle: boolean
}>

type Base64ReferenceTransport = Readonly<{ kind: 'base64'; data: string }>
type UrlReferenceTransport = Readonly<{ kind: 'url'; url: string }>

export type CanonicalDoubaoAudioReference = Readonly<{
  id: string
  mediaKind: 'audio'
  format: DoubaoSeedAudioFormat
  mimeType: 'audio/mpeg' | 'audio/ogg' | 'audio/wav' | 'audio/x-wav'
  sizeBytes: number
  durationMs: number
  transport: Base64ReferenceTransport | UrlReferenceTransport
}>

export type CanonicalDoubaoImageReference = Readonly<{
  id: string
  mediaKind: 'image'
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp'
  sizeBytes: number
  transport: Base64ReferenceTransport | UrlReferenceTransport
}>

export type CanonicalDoubaoSpeakerReference = Readonly<{ id: string; mediaKind: 'speaker'; speaker: string }>
export type CanonicalDoubaoReference =
  | CanonicalDoubaoAudioReference
  | CanonicalDoubaoImageReference
  | CanonicalDoubaoSpeakerReference

export type DoubaoSeedAudioCompileInput = Readonly<{
  apiKey?: string
  auth?: Readonly<{ kind: 'legacy'; appId: string; accessKey: string }>
  requestId?: string
  text: string
  audioReferenceIds: readonly string[]
  mentionedAudioOrdinals?: readonly number[]
  references?: readonly CanonicalDoubaoReference[]
  parameters?: DoubaoSeedAudioParameters
}>

export type DoubaoSeedAudioTransport = Readonly<{
  method: 'POST'
  endpoint: typeof DOUBAO_SEED_AUDIO_ENDPOINT
  headers: Readonly<Record<string, string>>
  body: Readonly<{
    model: 'seed-audio-1.0'
    text_prompt: string
    references?: readonly Readonly<Record<string, string>>[]
    audio_config: DoubaoProviderAudioConfig
  }>
}>

export type DoubaoSeedAudioFailureCode =
  | 'auth_invalid'
  | 'provider_forbidden'
  | 'rate_limited'
  | 'provider_timeout'
  | 'provider_unavailable'
  | 'provider_rejected'
  | 'parameters_invalid'
  | 'provider_protocol_error'

export type DecodedDoubaoSeedAudioResponse =
  | Readonly<{
      ok: true
      audio: Uint8Array
      providerDurationMs?: number
      providerOriginalDurationMs?: number
      providerRequestId?: string
      subtitleAvailable: boolean
    }>
  | Readonly<{
      ok: false
      code: DoubaoSeedAudioFailureCode
      diagnostic?: Readonly<{ stage: 'response'; businessCode?: number; httpStatus?: number }>
      providerRequestId?: string
    }>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const assertExactKeys = (value: unknown, allowed: readonly string[], label: string): Record<string, unknown> => {
  if (!isRecord(value) || Object.keys(value).some((key) => !allowed.includes(key))) {
    throw new TypeError(`${label} is invalid.`)
  }
  return value
}

const requireString = (value: unknown, label: string, maximum: number): string => {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) throw new TypeError(`${label} is invalid.`)
  return value
}

const requireNonNegativeInteger = (value: unknown, label: string, maximum: number): number => {
  if (!Number.isSafeInteger(value) || (value as number) < 0 || (value as number) > maximum) {
    throw new RangeError(`${label} is invalid.`)
  }
  return value as number
}

const assertHttpsUrl = (value: string, label: string): string => {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new TypeError(`${label} is invalid.`)
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new TypeError(`${label} is invalid.`)
  }
  return url.toString()
}

const decodeReferenceBase64 = (value: string, expectedBytes: number, label: string): void => {
  if (
    value.length > Math.ceil((MAX_REFERENCE_BYTES * 4) / 3) + 4 ||
    value.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]+={0,2}$/u.test(value)
  ) {
    throw new TypeError(`${label} is invalid.`)
  }
  const decoded = Buffer.from(value, 'base64')
  if (decoded.length !== expectedBytes || decoded.length === 0)
    throw new TypeError(`${label} does not match its verified size.`)
}

type ValidatedReferenceTransport = Readonly<{ kind: 'base64'; data: string }> | Readonly<{ kind: 'url'; url: string }>

const assertReferenceTransport = (
  transport: Base64ReferenceTransport | UrlReferenceTransport,
  sizeBytes: number,
  label: string,
): ValidatedReferenceTransport => {
  if (transport.kind === 'base64') assertExactKeys(transport, ['kind', 'data'], `${label} transport`)
  if (transport.kind === 'url') assertExactKeys(transport, ['kind', 'url'], `${label} transport`)
  if (transport.kind === 'base64') {
    decodeReferenceBase64(transport.data, sizeBytes, label)
    return Object.freeze({ kind: 'base64', data: transport.data })
  }
  if (transport.kind === 'url') return Object.freeze({ kind: 'url', url: assertHttpsUrl(transport.url, label) })
  throw new TypeError(`${label} transport is invalid.`)
}

const assertAudioReference = (reference: CanonicalDoubaoAudioReference): Readonly<Record<string, string>> => {
  assertExactKeys(
    reference,
    ['id', 'mediaKind', 'format', 'mimeType', 'sizeBytes', 'durationMs', 'transport'],
    'Audio reference',
  )
  requireString(reference.id, 'Audio reference id', 128)
  requireNonNegativeInteger(reference.sizeBytes, 'Audio reference size', MAX_REFERENCE_BYTES)
  if (reference.sizeBytes === 0) throw new RangeError('Audio reference size is invalid.')
  if (reference.durationMs <= 0 || reference.durationMs > MAX_AUDIO_REFERENCE_DURATION_MS) {
    throw new RangeError('Audio reference duration is invalid.')
  }
  if (
    (reference.format !== 'mp3' && reference.format !== 'opus' && reference.format !== 'wav') ||
    (reference.format === 'mp3' && reference.mimeType !== 'audio/mpeg') ||
    (reference.format === 'opus' && reference.mimeType !== 'audio/ogg') ||
    (reference.format === 'wav' && reference.mimeType !== 'audio/wav' && reference.mimeType !== 'audio/x-wav')
  ) {
    throw new TypeError('Audio reference MIME type is invalid.')
  }
  const transport = assertReferenceTransport(reference.transport, reference.sizeBytes, 'Audio reference')
  return Object.freeze(transport.kind === 'url' ? { audio_url: transport.url } : { audio_data: transport.data })
}

const assertImageReference = (reference: CanonicalDoubaoImageReference): Readonly<Record<string, string>> => {
  assertExactKeys(reference, ['id', 'mediaKind', 'mimeType', 'sizeBytes', 'transport'], 'Image reference')
  requireString(reference.id, 'Image reference id', 128)
  requireNonNegativeInteger(reference.sizeBytes, 'Image reference size', MAX_REFERENCE_BYTES)
  if (reference.sizeBytes === 0) throw new RangeError('Image reference size is invalid.')
  const transport = assertReferenceTransport(reference.transport, reference.sizeBytes, 'Image reference')
  return Object.freeze(transport.kind === 'url' ? { image_url: transport.url } : { image_data: transport.data })
}

const SAMPLE_RATES: readonly DoubaoProviderSampleRate[] = [8000, 16000, 24000, 32000, 40000, 44100, 48000]

const normalizeParameters = (parameters: DoubaoSeedAudioParameters | undefined): DoubaoProviderAudioConfig => {
  const values =
    parameters === undefined
      ? {}
      : assertExactKeys(
          parameters,
          ['format', 'sampleRate', 'speechRate', 'loudnessRate', 'pitchRate', 'enableSubtitle'],
          'Doubao parameters',
        )
  const rawFormat = values.format ?? 'mp3'
  if (rawFormat !== 'mp3' && rawFormat !== 'wav' && rawFormat !== 'opus') {
    throw new TypeError('Doubao audio format is invalid.')
  }
  const format: DoubaoSeedAudioFormat = rawFormat
  const rawSampleRate = values.sampleRate ?? (format === 'opus' ? 48000 : format === 'wav' ? 40000 : 44100)
  if (typeof rawSampleRate !== 'number' || !SAMPLE_RATES.includes(rawSampleRate as DoubaoProviderSampleRate)) {
    throw new RangeError('Doubao sample rate is invalid.')
  }
  const sampleRate = rawSampleRate as DoubaoProviderSampleRate
  if (format === 'opus' && sampleRate !== 48000) {
    throw new RangeError('Doubao opus output requires a 48000 Hz sample rate.')
  }
  if (format === 'mp3' && sampleRate === 40000) {
    throw new RangeError('Doubao mp3 output does not support a 40000 Hz sample rate.')
  }
  const rate = (value: unknown, label: string, min: number, max: number): number => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
      throw new RangeError(`${label} is invalid.`)
    }
    return value
  }
  const enableSubtitle = values.enableSubtitle ?? false
  if (typeof enableSubtitle !== 'boolean') {
    throw new TypeError('Doubao subtitle setting is invalid.')
  }
  return Object.freeze({
    format: format === 'opus' ? ('ogg_opus' as const) : format,
    sample_rate: sampleRate,
    speech_rate: rate(values.speechRate ?? 0, 'Doubao speech rate', -50, 100),
    loudness_rate: rate(values.loudnessRate ?? 0, 'Doubao loudness rate', -50, 100),
    pitch_rate: rate(values.pitchRate ?? 0, 'Doubao pitch rate', -12, 12),
    enable_subtitle: enableSubtitle,
  })
}

export const compileDoubaoSeedAudioPrompt = (
  text: string,
  orderedAudioReferenceIds: readonly string[],
  mentionedAudioOrdinals: readonly number[] = [],
): string => {
  requireString(text, 'Doubao text prompt', MAX_PROMPT_CHARS)
  if (orderedAudioReferenceIds.length > 3) throw new RangeError('Doubao supports at most three audio references.')
  const seen = new Set<string>()
  for (const id of orderedAudioReferenceIds) {
    if (!SAFE_REFERENCE_ID.test(id) || seen.has(id)) throw new TypeError('Doubao audio reference order is invalid.')
    seen.add(id)
  }
  if (
    !Array.isArray(mentionedAudioOrdinals) ||
    new Set(mentionedAudioOrdinals).size !== mentionedAudioOrdinals.length ||
    mentionedAudioOrdinals.some(
      (ordinal) =>
        !Number.isSafeInteger(ordinal) ||
        ordinal < 1 ||
        ordinal > orderedAudioReferenceIds.length ||
        !text.includes(`@音频${ordinal}`),
    )
  )
    throw new TypeError('Doubao audio material mentions are invalid.')
  const mentioned = new Set(mentionedAudioOrdinals)
  const suffix = orderedAudioReferenceIds
    .flatMap((_, index) => (mentioned.has(index + 1) ? [] : [`@音频${index + 1}`]))
    .join(' ')
  const prompt = suffix ? `${text}\n${suffix}` : text
  if (prompt.length > MAX_PROMPT_CHARS) throw new RangeError('Doubao text prompt is too long after audio markers.')
  return prompt
}

export const compileDoubaoSeedAudioRequest = (input: DoubaoSeedAudioCompileInput): DoubaoSeedAudioTransport => {
  if ((input.apiKey === undefined) === (input.auth === undefined)) {
    throw new TypeError('Doubao authentication mode is invalid.')
  }
  const authHeaders =
    input.auth === undefined
      ? { 'X-Api-Key': requireString(input.apiKey, 'Doubao API key', 4096) }
      : input.auth.kind === 'legacy'
        ? {
            'X-Api-App-Id': requireString(input.auth.appId, 'Doubao legacy app id', 256),
            'X-Api-Access-Key': requireString(input.auth.accessKey, 'Doubao legacy access key', 4096),
          }
        : (() => {
            throw new TypeError('Doubao authentication mode is invalid.')
          })()
  if (input.requestId !== undefined && !SAFE_REQUEST_ID.test(input.requestId)) {
    throw new TypeError('Doubao request id is invalid.')
  }
  const references = input.references ?? []
  if (!Array.isArray(references) || references.length > 3) throw new RangeError('Doubao references are invalid.')
  const audioReferences = references.filter(
    (reference): reference is CanonicalDoubaoAudioReference | CanonicalDoubaoSpeakerReference =>
      reference.mediaKind === 'audio' || reference.mediaKind === 'speaker',
  )
  const imageReferences = references.filter(
    (reference): reference is CanonicalDoubaoImageReference => reference.mediaKind === 'image',
  )
  if (
    audioReferences.length > 3 ||
    imageReferences.length > 1 ||
    (audioReferences.length > 0 && imageReferences.length > 0)
  ) {
    throw new RangeError('Doubao reference mode is invalid.')
  }
  const audioIds = audioReferences.map((reference) => reference.id)
  if (
    input.audioReferenceIds.length !== audioIds.length ||
    input.audioReferenceIds.some((id, index) => id !== audioIds[index])
  ) {
    throw new TypeError('Doubao audio prompt order does not match canonical reference order.')
  }
  const providerReferences = references.map((reference) => {
    if (reference.mediaKind === 'speaker') {
      assertExactKeys(reference, ['id', 'mediaKind', 'speaker'], 'Speaker reference')
      if (!SAFE_REFERENCE_ID.test(reference.id) || !/^[A-Za-z0-9_-]{1,256}$/u.test(reference.speaker))
        throw new TypeError('Speaker reference is invalid.')
      return Object.freeze({ speaker: reference.speaker })
    }
    return reference.mediaKind === 'audio' ? assertAudioReference(reference) : assertImageReference(reference)
  })
  const headers = Object.freeze({
    'Content-Type': 'application/json',
    ...authHeaders,
    ...(input.requestId === undefined ? {} : { 'X-Api-Request-Id': input.requestId }),
  })
  return Object.freeze({
    method: 'POST',
    endpoint: DOUBAO_SEED_AUDIO_ENDPOINT,
    headers,
    body: Object.freeze({
      model: 'seed-audio-1.0',
      text_prompt: compileDoubaoSeedAudioPrompt(input.text, input.audioReferenceIds, input.mentionedAudioOrdinals),
      ...(providerReferences.length === 0 ? {} : { references: Object.freeze(providerReferences) }),
      audio_config: normalizeParameters(input.parameters),
    }),
  })
}

const responseFailure = (
  code: DoubaoSeedAudioFailureCode,
  headers: Readonly<Record<string, string | undefined>>,
  evidence?: Readonly<{ businessCode?: number; httpStatus?: number }>,
): DecodedDoubaoSeedAudioResponse => {
  const rawRequestId = headers['x-tt-logid'] ?? headers['X-Tt-Logid']
  const providerRequestId =
    typeof rawRequestId === 'string' && SAFE_REQUEST_ID.test(rawRequestId) ? rawRequestId : undefined
  return Object.freeze({
    ok: false,
    code,
    ...(evidence ? { diagnostic: { stage: 'response' as const, ...evidence } } : {}),
    ...(providerRequestId === undefined ? {} : { providerRequestId }),
  })
}

const failureForHttpStatus = (status: number): DoubaoSeedAudioFailureCode =>
  status === 401
    ? 'auth_invalid'
    : status === 403
      ? 'provider_forbidden'
      : status === 408
        ? 'provider_timeout'
        : status === 429
          ? 'rate_limited'
          : status >= 500
            ? 'provider_unavailable'
            : 'provider_protocol_error'

const decodeResponseBase64 = (value: unknown): Uint8Array => {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > Math.ceil((MAX_RESPONSE_AUDIO_BYTES * 4) / 3) + 4 ||
    value.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]+={0,2}$/u.test(value)
  ) {
    throw new TypeError('Doubao response audio is invalid.')
  }
  const audio = Buffer.from(value, 'base64')
  if (audio.length === 0 || audio.length > MAX_RESPONSE_AUDIO_BYTES)
    throw new TypeError('Doubao response audio is invalid.')
  return new Uint8Array(audio)
}

const durationToMs = (value: unknown, label: string, maximum = 120): number | undefined => {
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > maximum) {
    throw new TypeError(`${label} is invalid.`)
  }
  return Math.round(value * 1_000)
}

const assertResponseShape = (body: Record<string, unknown>): void => {
  if (body.code !== undefined && !Number.isSafeInteger(body.code))
    throw new TypeError('Doubao response code is invalid.')
  if (body.message !== undefined && (typeof body.message !== 'string' || body.message.length > 4_096)) {
    throw new TypeError('Doubao response message is invalid.')
  }
  if (body.url !== undefined && (typeof body.url !== 'string' || body.url.length > 8_192)) {
    throw new TypeError('Doubao response URL is invalid.')
  }
}

export const decodeDoubaoSeedAudioResponse = (
  input: Readonly<{
    status: number
    contentType?: string
    body: string
    headers?: Readonly<Record<string, string | undefined>>
    enableSubtitle: boolean
  }>,
): DecodedDoubaoSeedAudioResponse => {
  const headers = input.headers ?? {}
  if (!Number.isSafeInteger(input.status) || input.status < 100 || input.status > 599) {
    return responseFailure('provider_protocol_error', headers)
  }
  if (input.status < 200 || input.status >= 300) {
    let businessCode: number | undefined
    if (Buffer.byteLength(input.body, 'utf8') <= 64 * 1024) {
      try {
        const error = JSON.parse(input.body)
        if (isRecord(error) && Number.isSafeInteger(error.code)) businessCode = error.code as number
      } catch {
        /* Only bounded numeric business codes may leave the decoder. */
      }
    }
    const evidence = { httpStatus: input.status, ...(businessCode === undefined ? {} : { businessCode }) }
    if (
      input.status === 400 &&
      [45001001, 45001115, 45001116, 45001117, 40000020, 40402002].includes(businessCode ?? -1)
    )
      return responseFailure('parameters_invalid', headers, evidence)
    return responseFailure(failureForHttpStatus(input.status), headers, evidence)
  }
  if (!input.contentType?.toLowerCase().startsWith('application/json') || input.body.length > MAX_RESPONSE_JSON_BYTES) {
    return responseFailure('provider_protocol_error', headers)
  }
  let body: unknown
  try {
    body = JSON.parse(input.body)
  } catch {
    return responseFailure('provider_protocol_error', headers)
  }
  try {
    if (!isRecord(body)) throw new TypeError('Doubao response is invalid.')
    assertResponseShape(body)
    if (body.code !== undefined && body.code !== 0)
      return responseFailure('provider_rejected', headers, {
        httpStatus: input.status,
        businessCode: body.code as number,
      })
    if (body.subtitle !== undefined && !input.enableSubtitle) throw new TypeError('Unexpected Doubao subtitle.')
    if (body.subtitle !== undefined && !isRecord(body.subtitle) && !Array.isArray(body.subtitle)) {
      throw new TypeError('Doubao subtitle is invalid.')
    }
    const providerDurationMs = durationToMs(body.duration, 'Doubao duration', 240)
    const providerOriginalDurationMs = durationToMs(body.original_duration, 'Doubao original duration')
    const rawRequestId = headers['x-tt-logid'] ?? headers['X-Tt-Logid']
    const providerRequestId =
      typeof rawRequestId === 'string' && SAFE_REQUEST_ID.test(rawRequestId) ? rawRequestId : undefined
    return Object.freeze({
      ok: true,
      audio: decodeResponseBase64(body.audio),
      ...(providerDurationMs === undefined ? {} : { providerDurationMs }),
      ...(providerOriginalDurationMs === undefined ? {} : { providerOriginalDurationMs }),
      ...(providerRequestId === undefined ? {} : { providerRequestId }),
      subtitleAvailable: body.subtitle !== undefined,
    })
  } catch {
    return responseFailure('provider_protocol_error', headers)
  }
}
