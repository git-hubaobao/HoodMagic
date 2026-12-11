import type { NetworkConfiguration } from '@hoodmagic/storage'

export const NETWORK_CONFIGURATION_IPC_CHANNELS = {
  get: 'video-tool:network:get',
  save: 'video-tool:network:save',
  test: 'video-tool:network:test',
  cancelTest: 'video-tool:network:cancel-test',
} as const

export type NetworkConfigurationPublicDto = Readonly<{
  version: 1
  mode: NetworkConfiguration['mode']
  revision: number
  manualProxy?: Readonly<{
    protocol: 'http' | 'https'
    host: string
    port: number
    authEnabled: boolean
    hasSavedPassword: boolean
    username?: string
  }>
}>

export type NetworkConfigurationDraft = Readonly<{
  version?: 1
  mode: NetworkConfiguration['mode']
  expectedRevision: number
  manualProxy?: Readonly<{
    protocol: 'http' | 'https'
    host: string
    port: number
    authEnabled: boolean
    username?: string
    passwordAction?: 'keep' | 'replace' | 'clear'
    password?: string
  }>
}>

export type NetworkTestRequest = Readonly<{
  testId: string
  /** Renderer-local draft version. It is never used as the saved configuration revision. */
  draftVersion: number
  draft: NetworkConfigurationDraft
  providerInstallationId?: string
  useSavedProviderCredential: boolean
}>

export type NetworkRouteKind = 'direct' | 'proxy' | 'system'
export type NetworkTestDirectoryProtocol = 'openai' | 'google' | 'bailian' | 'unavailable'

type NetworkTestIdentity = Readonly<{
  providerInstallationId?: string
  useSavedProviderCredential?: boolean
  /** Opaque Main fingerprint of the tested connection and credential snapshot. */
  targetIdentity?: string
  directoryProtocol?: NetworkTestDirectoryProtocol
  /** Persisted revision used by the isolated draft transport, not draftRevision. */
  configurationRevision?: number
  /** Safe per-request transport evidence, present only when Main has it. */
  requestId?: string
  networkRevision?: number
  actualRoute?: 'direct' | 'proxy'
  networkStage?: 'route' | 'dns' | 'connection' | 'request'
}>

export type NetworkTestResult = NetworkTestIdentity &
  (
    | Readonly<{
        testId: string
        draftRevision: number
        status: 'passed'
        connectivity: 'connected'
        authentication: 'not_checked' | 'accepted' | 'rejected'
        directory: 'not_checked' | 'valid' | 'invalid' | 'not_available'
        route: NetworkRouteKind
        targetHost: string
        durationMs: number
      }>
    | Readonly<{
        testId: string
        draftRevision: number
        status: 'failed'
        reasonCode:
          | 'network_proxy_unreachable'
          | 'network_connection'
          | 'network_proxy_authentication'
          | 'network_dns'
          | 'network_fake_ip'
          | 'network_tls'
          | 'network_timeout'
          | 'network_cancelled'
          | 'network_capacity'
          | 'network_configuration_conflict'
          | 'network_proxy_credentials_unavailable'
          | 'network_provider_rate_limited'
          | 'network_provider_unavailable'
          | 'network_request_incompatible'
          | 'network_directory_invalid'
          | 'network_target_invalid'
          | 'network_target_forbidden'
          | 'network_unsupported_proxy'
          | 'network_provider_authentication'
          | 'network_provider_forbidden'
          | 'network_directory_not_available'
          | 'network_unknown'
        route: NetworkRouteKind
        targetHost?: string
        durationMs: number
        httpStatus?: number
      }>
  )

export type NetworkConfigurationIpcApi = Readonly<{
  getNetworkConfiguration: () => Promise<NetworkConfigurationPublicDto>
  saveNetworkConfiguration: (request: NetworkConfigurationDraft) => Promise<NetworkConfigurationPublicDto>
  testNetworkConfiguration: (request: NetworkTestRequest) => Promise<NetworkTestResult>
  cancelNetworkConfigurationTest: (testId: string) => Promise<void>
}>

export const networkConfigurationPublicDto = (
  configuration: NetworkConfiguration,
  hasSavedPassword: boolean,
): NetworkConfigurationPublicDto => ({
  version: 1,
  mode: configuration.mode,
  revision: configuration.revision,
  ...(configuration.manualProxy
    ? {
        manualProxy: {
          protocol: configuration.manualProxy.protocol,
          host: configuration.manualProxy.host,
          port: configuration.manualProxy.port,
          authEnabled: configuration.manualProxy.authEnabled,
          ...(configuration.manualProxy.username !== undefined ? { username: configuration.manualProxy.username } : {}),
          hasSavedPassword,
        },
      }
    : {}),
})
