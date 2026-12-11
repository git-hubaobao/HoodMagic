import type { MediaKind } from '@hoodmagic/image-core'
import { isValidProviderUpstreamModel } from '@hoodmagic/storage'

const MAX_REQUEST_FIELDS = 32
const MAX_FIELD_VALUE_LENGTH = 16_384

export type ProviderInstallationServiceErrorCode =
  | 'provider_installation_invalid'
  | 'provider_installation_not_found'
  | 'provider_installation_definition_not_found'
  | 'provider_installation_definition_mismatch'
  | 'provider_installation_ambiguous_connection'
  | 'provider_installation_endpoint_update_unsupported'
  | 'provider_installation_url_key_unsupported'
  | 'provider_installation_compatible_protocol_invalid'
  | 'provider_installation_model_not_supported'
  | 'provider_installation_model_ambiguous'
  | 'provider_installation_model_duplicate'
  | 'provider_installation_model_removed'
  | 'provider_installation_model_runtime_unavailable'
  | 'provider_installation_model_discovery_unavailable'
  | 'provider_installation_compensated'

export class ProviderInstallationServiceError extends Error {
  constructor(readonly code: ProviderInstallationServiceErrorCode) {
    super(code)
    this.name = 'ProviderInstallationServiceError'
  }
}

export type ProviderInstallationStringMap = Readonly<Record<string, string>>
export type ProviderInstallationWriteOnlySecretMap = Readonly<Record<string, string | undefined>>

export const failProviderInstallation = (code: ProviderInstallationServiceErrorCode): never => {
  throw new ProviderInstallationServiceError(code)
}

export const validateProviderInstallationIdentifier = (value: unknown): string => {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > 200 ||
    value !== value.trim() ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(value)
  ) {
    return failProviderInstallation('provider_installation_invalid')
  }
  return value
}

export const validateProviderInstallationDisplayName = (value: unknown): string => {
  if (typeof value !== 'string' || value.length === 0 || value.length > 200 || value !== value.trim()) {
    return failProviderInstallation('provider_installation_invalid')
  }
  return value
}

/**
 * URL/Key installation input accepts a service root or a proxy prefix, but
 * never a credential-bearing URL or a complete request URL with query state.
 * Endpoint-specific routing remains Main-owned after this syntactic check.
 */
export const validateProviderInstallationUrl = (value: unknown): string => {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2_048 || value !== value.trim()) {
    return failProviderInstallation('provider_installation_invalid')
  }
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return failProviderInstallation('provider_installation_invalid')
  }
  if (
    parsed.protocol !== 'https:' ||
    !parsed.hostname ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    /(?:\/v1){2}|(?:\/api\/v3){2}/iu.test(parsed.pathname) ||
    /\/(?:models|chat\/completions|images\/(?:generations|edits)|image_generation|contents\/generations\/tasks)\/?$/iu.test(
      parsed.pathname,
    )
  ) {
    return failProviderInstallation('provider_installation_invalid')
  }
  parsed.pathname = parsed.pathname.replace(/\/+$/u, '') || '/'
  return parsed.toString()
}

export const validateProviderInstallationApiKey = (value: unknown): string => {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > MAX_FIELD_VALUE_LENGTH ||
    value !== value.trim() ||
    /[\r\n]/u.test(value)
  ) {
    return failProviderInstallation('provider_installation_invalid')
  }
  return value
}

export const validateProviderInstallationFingerprint = (value: unknown): string => {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/u.test(value)) {
    return failProviderInstallation('provider_installation_invalid')
  }
  return value
}

export const validateProviderInstallationUpstreamModel = (value: unknown): string => {
  if (!isValidProviderUpstreamModel(value)) return failProviderInstallation('provider_installation_invalid')
  return value
}

export const validateProviderInstallationBoolean = (value: unknown): boolean => {
  if (typeof value !== 'boolean') return failProviderInstallation('provider_installation_invalid')
  return value
}

export const validateProviderInstallationStringMap = (
  value: unknown,
  allowUndefined: boolean,
): ProviderInstallationStringMap | ProviderInstallationWriteOnlySecretMap => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return failProviderInstallation('provider_installation_invalid')
  }
  const entries = Object.entries(value as Record<string, unknown>)
  if (entries.length > MAX_REQUEST_FIELDS) return failProviderInstallation('provider_installation_invalid')
  const result: Record<string, string | undefined> = {}
  for (const [key, entry] of entries) {
    if (
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(key) ||
      !(typeof entry === 'string' || (allowUndefined && entry === undefined)) ||
      (typeof entry === 'string' && (entry.length === 0 && key !== 'textOutputTokenLimit' || entry.length > MAX_FIELD_VALUE_LENGTH))
    ) {
      return failProviderInstallation('provider_installation_invalid')
    }
    result[key] = entry as string | undefined
  }
  return result
}

export const filterProviderInstallationValues = (
  values: Readonly<Record<string, string | undefined>>,
  allowedKeys: readonly string[],
): Readonly<Record<string, string | undefined>> =>
  Object.fromEntries(Object.entries(values).filter(([key]) => allowedKeys.includes(key)))

export const hasProviderInstallationValues = (values: Readonly<Record<string, string | undefined>>): boolean =>
  Object.keys(values).length > 0

export const supportsProviderInstallationCompatibleProtocol = (
  providerDefinitionId: string,
  compatibleProtocol: unknown,
): boolean =>
  providerDefinitionId === 'hoodmagic' ? compatibleProtocol === 'seedance_video' : compatibleProtocol === undefined

export const asProviderInstallationMediaKind = (value: unknown): MediaKind | undefined =>
  value === 'text' || value === 'image' || value === 'video' || value === 'audio' ? value : undefined
