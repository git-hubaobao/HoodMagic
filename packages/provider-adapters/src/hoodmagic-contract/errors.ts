import { optionalRecord } from './decode'

export type HoodMagicStableErrorCode =
  | 'hoodmagic_authentication_failed'
  | 'hoodmagic_forbidden'
  | 'hoodmagic_not_found'
  | 'hoodmagic_rate_limited'
  | 'hoodmagic_validation_failed'
  | 'hoodmagic_provider_unavailable'
  | 'hoodmagic_provider_error'

export interface HoodMagicMappedProviderError {
  code: HoodMagicStableErrorCode
  message: string
  providerCode?: string
  requestId?: string
  httpStatus?: number
}

const safeString = (value: unknown): string | undefined => {
  return typeof value === 'string' && value.trim() ? value : undefined
}

const stableCodeForStatus = (httpStatus: number | undefined): HoodMagicStableErrorCode => {
  if (httpStatus === 401) return 'hoodmagic_authentication_failed'
  if (httpStatus === 403) return 'hoodmagic_forbidden'
  if (httpStatus === 404) return 'hoodmagic_not_found'
  if (httpStatus === 429) return 'hoodmagic_rate_limited'
  if (httpStatus === 400 || httpStatus === 422) return 'hoodmagic_validation_failed'
  if (httpStatus !== undefined && httpStatus >= 500) return 'hoodmagic_provider_unavailable'
  return 'hoodmagic_provider_error'
}

export const mapProviderError = (
  value: unknown,
  context: { httpStatus?: number; requestId?: string } = {},
): HoodMagicMappedProviderError => {
  const root = optionalRecord(value)
  const error = optionalRecord(root?.error)
  const providerCode = safeString(error?.code) ?? safeString(root?.code)
  const message = safeString(error?.message) ?? safeString(root?.message) ?? 'HoodMagic provider request failed.'
  const requestId =
    context.requestId ??
    safeString(root?.request_id) ??
    safeString(root?.correlation_id) ??
    safeString(error?.request_id)

  return {
    code: stableCodeForStatus(context.httpStatus),
    message,
    ...(providerCode ? { providerCode } : {}),
    ...(requestId ? { requestId } : {}),
    ...(context.httpStatus !== undefined ? { httpStatus: context.httpStatus } : {}),
  }
}
