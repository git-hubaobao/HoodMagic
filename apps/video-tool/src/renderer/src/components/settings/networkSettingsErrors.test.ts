import { describe, expect, it } from 'vitest'

import { isNetworkSettingsError, networkSettingsErrorCode, networkSettingsErrorMessage } from './networkSettingsErrors'

const copy = {
  conflict: 'conflict',
  invalid: 'invalid',
  passwordRequired: 'password',
  testUnavailable: 'unavailable',
  cancelled: 'cancelled',
  failed: 'failed',
  proxyUnreachable: 'proxy unreachable',
  connectionFailed: 'direct connection failed',
  proxyAuthentication: 'proxy auth',
  dns: 'dns',
  fakeIp: 'fake ip',
  tls: 'tls',
  timeout: 'timeout',
  targetInvalid: 'invalid target',
  targetForbidden: 'forbidden target',
  capacity: 'capacity',
  proxyCredentialsUnavailable: 'proxy credentials unavailable',
  directoryInvalid: 'directory invalid',
  directoryUnavailable: 'directory unavailable',
  providerAuthentication: 'provider auth',
  providerForbidden: 'provider forbidden',
  providerRateLimited: 'provider rate limited',
  providerUnavailable: 'provider unavailable',
  requestIncompatible: 'request incompatible',
  unsupportedProxy: 'unsupported proxy',
} as const

describe('network settings errors', () => {
  it('maps only known Main error codes to safe local copy', () => {
    expect(networkSettingsErrorMessage('network_configuration_conflict', copy)).toBe('conflict')
    expect(networkSettingsErrorMessage('network_proxy_unreachable', copy)).toBe('proxy unreachable')
    expect(networkSettingsErrorMessage(new Error('raw upstream secret'), copy)).toBe('failed')
  })

  it('identifies provider errors that can send the user to Network settings', () => {
    expect(isNetworkSettingsError('network_proxy_authentication')).toBe(true)
    expect(isNetworkSettingsError('network_dns')).toBe(true)
    expect(isNetworkSettingsError('provider_model_not_found')).toBe(false)
    expect(isNetworkSettingsError('provider_model_discovery_network_failed')).toBe(true)
    expect(isNetworkSettingsError('network_provider_authentication')).toBe(false)
    expect(isNetworkSettingsError('network_directory_invalid')).toBe(false)
    expect(isNetworkSettingsError('network_cancelled')).toBe(true)
  })

  it.each([
    ['network_proxy_unreachable', 'proxy unreachable'],
    ['network_connection', 'direct connection failed'],
    ['network_proxy_authentication', 'proxy auth'],
    ['network_dns', 'dns'],
    ['network_fake_ip', 'fake ip'],
    ['network_tls', 'tls'],
    ['network_timeout', 'timeout'],
    ['network_cancelled', 'cancelled'],
    ['network_target_invalid', 'invalid target'],
    ['network_target_forbidden', 'forbidden target'],
    ['provider_transport_target_invalid', 'invalid target'],
    ['provider_transport_target_forbidden', 'forbidden target'],
    ['network_unsupported_proxy', 'unsupported proxy'],
    ['network_capacity', 'capacity'],
  ])('keeps %s distinct and offers the Network recovery entry', (code, message) => {
    expect(networkSettingsErrorMessage({ messageKey: code, details: { requestId: 'fixture' } }, copy)).toBe(message)
    expect(isNetworkSettingsError(code)).toBe(true)
  })

  it('keeps provider HTTP failures separate from route failures', () => {
    expect(networkSettingsErrorMessage('network_provider_authentication', copy)).toBe('provider auth')
    expect(networkSettingsErrorMessage('network_provider_forbidden', copy)).toBe('provider forbidden')
    expect(networkSettingsErrorMessage('network_provider_rate_limited', copy)).toBe('provider rate limited')
    expect(networkSettingsErrorMessage('network_provider_unavailable', copy)).toBe('provider unavailable')
    expect(networkSettingsErrorMessage('network_request_incompatible', copy)).toBe('request incompatible')
    expect(isNetworkSettingsError('network_provider_forbidden')).toBe(false)
    expect(isNetworkSettingsError('network_request_incompatible')).toBe(true)
  })

  it('accepts structured Main codes and IPC wrappers without retaining raw data or code prefixes', () => {
    expect(networkSettingsErrorMessage({ reasonCode: 'network_proxy_authentication' }, copy)).toBe('proxy auth')
    expect(
      networkSettingsErrorCode(
        new Error("Error invoking remote method 'video-tool:network:save': network_configuration_conflict"),
      ),
    ).toBe('network_configuration_conflict')
    expect(networkSettingsErrorCode(new Error('raw upstream secret'))).toBe('')
    expect(networkSettingsErrorMessage('network_dns_arbitrary_suffix', copy)).toBe('failed')
  })
})
