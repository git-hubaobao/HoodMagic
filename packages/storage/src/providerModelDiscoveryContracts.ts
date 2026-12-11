export const PROVIDER_MODEL_DISCOVERY_V1 = 1 as const
export const MAX_PROVIDER_DISCOVERY_COUNT = 100
export const MAX_MODEL_DISCOVERY_COUNT = 1_000
export const MAX_DISCOVERY_REASON_COUNT = 20
export const MAX_DISCOVERY_IDENTIFIER_LENGTH = 200
export const MAX_DISCOVERY_LABEL_LENGTH = 200

export type ProviderModelDiscoveryStrategy = 'remote' | 'builtin' | 'hybrid'
export type ProviderModelSyncState = 'succeeded' | 'partial' | 'failed'
export type ProviderModelRemoteState = 'present' | 'remote_missing_pending' | 'withdrawn'

export type ProviderDiscoveryState = Readonly<{
  providerInstallationId: string
  strategy: ProviderModelDiscoveryStrategy
  lastSyncState: ProviderModelSyncState
  completedAt: string
  reasonCodes: readonly string[]
}>

/**
 * This record deliberately excludes endpoints, credentials, requests, and
 * provider payloads. It is metadata for reconciling a local catalog only.
 */
export type ModelDiscoveryState = Readonly<{
  providerInstallationId: string
  providerConnectionId: string
  adapterId: string
  contractVersion: number
  upstreamModel: string
  displayLabel: string
  modelFamily?: string
  strategy: ProviderModelDiscoveryStrategy
  /**
   * One-way Main scope from the last complete remote directory that observed
   * this model. Builtin and partial results never set it and therefore cannot
   * advance a missing-model confirmation.
   */
  remoteDirectoryScope?: string
  remoteState: ProviderModelRemoteState
  missingConfirmationCount: 0 | 1 | 2
  supported: boolean
  supportDescriptorId?: string
  contractEvidenceRevision?: string
  modelConfigId?: string
  reasonCode?: string
}>

/**
 * A user-originated removal is distinct from an upstream withdrawal. It
 * prevents a later successful directory sync from recreating a locally
 * removed model until the user explicitly restores it. The identity contains
 * no endpoint, credential, request, or provider-response data.
 */
export type ProviderModelDiscoveryRemoval = Readonly<{
  identity: string
  removedAt: string
}>

export type ProviderModelDiscoveryV1 = Readonly<{
  version: 1
  providers: readonly ProviderDiscoveryState[]
  models: readonly ModelDiscoveryState[]
  removedModels?: readonly ProviderModelDiscoveryRemoval[]
}>

export type ProviderModelDiscoveryMergeInput = Readonly<{
  provider: ProviderDiscoveryState
  successfulConnectionIds: readonly string[]
  /**
   * Successful observations only become absence evidence when they come from
   * a complete remote directory with the same opaque scope as the retained
   * model record. The field is optional for compatible storage callers.
   */
  completeRemoteConnectionScopes?: readonly Readonly<{
    providerConnectionId: string
    scope: string
  }>[]
  discoveredModels: readonly ModelDiscoveryState[]
}>
