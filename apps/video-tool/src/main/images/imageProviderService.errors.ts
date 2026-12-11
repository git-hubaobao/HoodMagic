import { type ImageTaskError, sanitizeImageTaskError } from '@hoodmagic/image-core'

type ImageProviderServiceErrorShape = Omit<ImageTaskError, 'message'> & {
  code: string
  message: string
}

const publicProviderCodes = new Set([
  'invalid_request_error',
  'authentication_error',
  'permission_error',
  'rate_limit_error',
  'server_error',
  'invalid_api_key',
  'insufficient_quota',
  'rate_limit',
  'rate_limit_exceeded',
  'model_not_found',
  'model_not_available',
  'model_not_supported',
  'unsupported_parameter',
  'invalid_parameter',
  'invalid_value',
  'content_policy_violation',
  'service_unavailable',
])

export const safeImageProviderCode = (value: unknown): string | undefined =>
  typeof value === 'string' && publicProviderCodes.has(value) ? value : undefined

/** Only Main-authored guidance crosses into Chat / Canvas, never provider-authored prose. */
export const safeImageProviderFailureMessage = (code: string, status?: number, upstreamCode?: string): string => {
  if (code === 'gemini_image_channel_unavailable') return 'This provider route currently has no available channel for the selected model. No protocol fallback or automatic resubmission was sent.'
  if (status === 401 || status === 403)
    return `Image provider authorization failed (HTTP ${status}). Check the saved API key and this account's model permissions in Settings.`
  if (
    upstreamCode === 'model_not_found' ||
    upstreamCode === 'model_not_available' ||
    upstreamCode === 'model_not_supported'
  )
    return 'The provider did not make this model available. Check the exact model ID and account access; refreshing the catalog does not enable account permissions.'
  if (status === 400 || status === 422)
    return `Image provider rejected the request (HTTP ${status}). Check the model ID, image size and optional parameters against this provider's API contract. The status alone does not identify the invalid field; no automatic retry was sent.`
  if (status === 404 || status === 405)
    return `Image provider endpoint or model was not found (HTTP ${status}). Check the API URL, generation path and exact model ID in Settings.`
  if (status === 402)
    return 'Image provider requires available account quota (HTTP 402). Check the provider account balance and model access.'
  if (status === 429)
    return 'Image provider rate or quota limit reached (HTTP 429). Check account limits and retry manually after waiting.'
  if (status !== undefined && status >= 500)
    return `Image provider is temporarily unavailable (HTTP ${status}). Retry manually later; check the provider task or billing history first if submission acceptance is unclear.`
  if (status === 408 || code === 'image2_request_timeout')
    return 'Image provider request timed out; upstream acceptance and charging are unknown. Check provider history before retrying manually.'
  if (code === 'image2_transport_error' || code === 'image2_request_aborted')
    return 'Image provider request did not receive a response; upstream acceptance and charging are unknown. Check the API URL, network and provider history before retrying manually.'
  if (code === 'image2_protocol_error')
    return 'Image provider returned an invalid response. Check that the API URL and selected model use the supported image protocol.'
  if (status !== undefined)
    return `Image provider rejected the request with HTTP ${status}. Check provider configuration and its API contract.`
  return 'Image provider request failed. Check provider configuration and its API contract.'
}

export class ImageProviderServiceError extends Error {
  readonly code: string
  readonly status?: number
  readonly upstreamType?: string
  readonly upstreamCode?: string
  readonly endpoint?: string
  readonly requestSummary?: ImageTaskError['requestSummary']

  constructor(error: ImageProviderServiceErrorShape) {
    super(error.message)
    this.name = 'ImageProviderServiceError'
    this.code = error.code
    if (error.status !== undefined) this.status = error.status
    if (error.upstreamType !== undefined) this.upstreamType = error.upstreamType
    if (error.upstreamCode !== undefined) this.upstreamCode = error.upstreamCode
    if (error.endpoint !== undefined) this.endpoint = error.endpoint
    if (error.requestSummary !== undefined) this.requestSummary = error.requestSummary
  }
}

export function fail(code: string, message: string): never {
  throw new ImageProviderServiceError({ code, message })
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const redactString = (value: string, apiKey: string): string => {
  const withoutKey = apiKey.length > 0 ? value.split(apiKey).join('[redacted]') : value
  return withoutKey
    .replace(/authorization/gi, '[redacted-header]')
    .replace(/bearer\s+[^\s,;"']+/gi, 'Bearer [redacted]')
}

const redactJsonStrings = <T>(value: T, apiKey: string): T => {
  if (typeof value === 'string') {
    return redactString(value, apiKey) as T
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactJsonStrings(item, apiKey)) as T
  }
  if (isRecord(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactJsonStrings(item, apiKey)])) as T
  }
  return value
}

export const sanitizeGatewayError = (value: unknown, apiKey: string): ImageProviderServiceError => {
  if (!isRecord(value) || typeof value.code !== 'string') {
    return new ImageProviderServiceError({
      code: 'image_provider_request_failed',
      message: 'Image provider request failed.',
    })
  }

  const sanitized = redactJsonStrings(sanitizeImageTaskError(value), apiKey)
  const upstreamType = safeImageProviderCode(sanitized.upstreamType)
  const upstreamCode = safeImageProviderCode(sanitized.upstreamCode)
  return new ImageProviderServiceError({
    code: sanitized.code ?? 'image_provider_request_failed',
    message: safeImageProviderFailureMessage(
      sanitized.code ?? '',
      sanitized.status,
      safeImageProviderCode(sanitized.upstreamCode),
    ),
    ...(sanitized.status !== undefined ? { status: sanitized.status } : {}),
    ...(upstreamType !== undefined ? { upstreamType } : {}),
    ...(upstreamCode !== undefined ? { upstreamCode } : {}),
    ...(sanitized.endpoint !== undefined ? { endpoint: sanitized.endpoint } : {}),
    ...(sanitized.requestSummary !== undefined ? { requestSummary: sanitized.requestSummary } : {}),
  })
}
