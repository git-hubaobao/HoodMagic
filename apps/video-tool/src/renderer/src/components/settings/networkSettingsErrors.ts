import type { NetworkTestResult } from '../../../../shared/ipc/networkConfiguration'

type NetworkErrorCopy = Readonly<{
  conflict: string
  invalid: string
  passwordRequired: string
  testUnavailable: string
  cancelled: string
  failed: string
  proxyUnreachable: string
  connectionFailed: string
  proxyAuthentication: string
  proxyCredentialsUnavailable: string
  dns: string
  fakeIp: string
  tls: string
  timeout: string
  targetInvalid: string
  targetForbidden: string
  capacity: string
  directoryInvalid: string
  directoryUnavailable: string
  providerAuthentication: string
  providerForbidden: string
  providerRateLimited: string
  providerUnavailable: string
  requestIncompatible: string
  unsupportedProxy: string
}>

const knownErrorCode = (error: unknown): string => {
  if (error && typeof error === 'object') {
    const structured = error as { reasonCode?: unknown; messageKey?: unknown }
    if (typeof structured.reasonCode === 'string') return structured.reasonCode
    if (typeof structured.messageKey === 'string') return structured.messageKey
  }
  return error instanceof Error ? error.message : typeof error === 'string' ? error : ''
}

const knownCodes = [
  'network_configuration_conflict',
  'network_manual_proxy_invalid',
  'network_proxy_password_required',
  'network_test_unavailable',
  'network_cancelled',
  'network_proxy_unreachable',
  'network_connection',
  'network_proxy_authentication',
  'network_proxy_credentials_unavailable',
  'network_dns',
  'network_fake_ip',
  'network_tls',
  'network_timeout',
  'network_capacity',
  'network_target_invalid',
  'network_target_forbidden',
  'network_directory_invalid',
  'network_directory_not_available',
  'network_provider_authentication',
  'network_provider_forbidden',
  'network_provider_rate_limited',
  'network_provider_unavailable',
  'network_request_incompatible',
  'network_unsupported_proxy',
  'network_unknown',
  'provider_model_discovery_network_failed',
  'provider_model_discovery_authentication_failed',
  'provider_model_discovery_permission_denied',
  'provider_model_discovery_endpoint_not_found',
  'provider_model_discovery_response_invalid',
  'provider_model_discovery_response_too_large',
  'provider_transport_target_forbidden',
  'provider_transport_target_invalid',
] as const

export const networkSettingsErrorCode = (error: unknown): string => {
  const value = knownErrorCode(error)
  // IPC can wrap a safe code in its error prefix. Retain only complete
  // allowlisted tokens; never cache the raw upstream message in the Renderer.
  return knownCodes.find((code) => new RegExp(`(?:^|[^a-z0-9_])${code}(?:$|[^a-z0-9_])`, 'u').test(value)) ?? ''
}

export const isNetworkSettingsError = (error: unknown): boolean => {
  const code = networkSettingsErrorCode(error)
  return (
    code !== '' &&
    ![
      'network_provider_rate_limited',
      'network_provider_unavailable',
      'network_provider_authentication',
      'network_provider_forbidden',
      'provider_model_discovery_authentication_failed',
      'provider_model_discovery_permission_denied',
      'provider_model_discovery_endpoint_not_found',
      'provider_model_discovery_response_invalid',
      'provider_model_discovery_response_too_large',
      'network_directory_invalid',
      'network_directory_not_available',
    ].includes(code)
  )
}

export const networkSettingsErrorMessage = (error: unknown, copy: NetworkErrorCopy): string => {
  const code = networkSettingsErrorCode(error)
  if (code === 'network_configuration_conflict') return copy.conflict
  if (code === 'network_manual_proxy_invalid') return copy.invalid
  if (code === 'network_proxy_password_required') return copy.passwordRequired
  if (code === 'network_test_unavailable') return copy.testUnavailable
  if (code === 'network_cancelled') return copy.cancelled
  if (code === 'network_proxy_unreachable') return copy.proxyUnreachable
  if (code === 'network_connection') return copy.connectionFailed
  if (code === 'network_proxy_authentication') return copy.proxyAuthentication
  if (code === 'network_proxy_credentials_unavailable') return copy.proxyCredentialsUnavailable
  if (code === 'network_dns') return copy.dns
  if (code === 'network_fake_ip') return copy.fakeIp
  if (code === 'network_tls') return copy.tls
  if (code === 'network_timeout') return copy.timeout
  if (code === 'network_capacity') return copy.capacity
  if (code === 'network_target_invalid') return copy.targetInvalid
  if (code === 'network_target_forbidden') return copy.targetForbidden
  if (code === 'provider_transport_target_invalid') return copy.targetInvalid
  if (code === 'provider_transport_target_forbidden') return copy.targetForbidden
  if (code === 'network_directory_invalid') return copy.directoryInvalid
  if (code === 'network_directory_not_available') return copy.directoryUnavailable
  if (code === 'network_provider_authentication') return copy.providerAuthentication
  if (code === 'network_provider_forbidden') return copy.providerForbidden
  if (code === 'network_provider_rate_limited') return copy.providerRateLimited
  if (code === 'network_provider_unavailable') return copy.providerUnavailable
  if (code === 'network_request_incompatible') return copy.requestIncompatible
  if (code === 'network_unsupported_proxy') return copy.unsupportedProxy
  return copy.failed
}

export const networkTestResultMessage = (
  result: NetworkTestResult,
  copy: Readonly<{
    passed: string
    cancelled: string
    failed: string
  }>,
): string => {
  if (result.status === 'passed') return copy.passed
  if (result.reasonCode === 'network_cancelled') return copy.cancelled
  return copy.failed
}
