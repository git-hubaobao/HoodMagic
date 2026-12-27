import type { MediaKind } from '@hoodmagic/image-core'
import type { TextModelExecutionPublicDto } from './textModelExecution'

export type ProviderInstallationFieldControl = 'secret_text' | 'text' | 'select'

export type ProviderInstallationSetupFieldPublicDto = Readonly<{
  key: string
  labelKey: string
  control: ProviderInstallationFieldControl
  required: boolean
  advanced?: true
  defaultValue?: string
  options?: readonly Readonly<{ value: string; labelKey: string }>[]
}>

/**
 * A Main-reviewed connection launch context. It describes a user-visible
 * service scope without exposing its adapter, endpoint resolver, credential
 * schema, or protocol implementation.
 */
export type ProviderInstallationConnectionScopePublicDto = Readonly<{
  officialUrlPreset?: string
  id: string
  labelKey: string
  mediaKinds: readonly MediaKind[]
}>

/**
 * This DTO describes user-facing setup inputs only. It deliberately omits
 * profile, connection, schema, adapter, contract, endpoint resolver, and
 * credential-binding identities.
 */
export type ProviderInstallationDefinitionPublicDto = Readonly<{
  manualTemplates?: readonly Readonly<{
    upstreamModelIds?: readonly string[]
    id: string
    version: 1
    mediaKind: 'text' | 'image'
    labelKey: string
  }>[]
  id: string
  displayNameKey: string
  classification: 'official' | 'custom'
  /**
   * Main-owned presentation metadata. It does not expose an adapter,
   * connection, endpoint, or credential identity.
   */
  vendorGroupId: string
  vendorGroupLabelKey: string
  officialUrlPreset?: string
  mediaKinds: readonly MediaKind[]
  setupFields: readonly ProviderInstallationSetupFieldPublicDto[]
  connectionScopes?: readonly ProviderInstallationConnectionScopePublicDto[]
  compatibleProtocols?: readonly Readonly<{
    value: 'seedance_video'
    labelKey: string
  }>[]
}>

export type ProviderInstallationConfigurationStatusPublicDto =
  | Readonly<{ state: 'ready' }>
  | Readonly<{ state: 'incomplete'; missingFieldKeys: readonly string[] }>
  | Readonly<{ state: 'invalid'; reasonCodes: readonly string[] }>

/**
 * The id is an opaque public installation identity. It must never be joined
 * with an internal connection or credential identifier in renderer code.
 */
export type ProviderInstallationEditorDataPublicDto = Readonly<{
  id: string
  displayName: string
  configurationRevision?: string
  editableValues: Readonly<Record<string, string>>
  fieldStatuses: readonly Readonly<{ key: string; configured: boolean }>[]
}>

export type ProviderCredentialUpdate =
  | Readonly<{ action: 'unchanged' }>
  | Readonly<{ action: 'replace'; value: string }>
  | Readonly<{ action: 'clear' }>

export type ProviderInstallationPublicDto = Readonly<{
  serviceScope?: string
  connectionKind?: 'official' | 'custom'
  id: string
  providerDefinitionId: string
  vendorGroupId: string
  displayName: string
  enabled: boolean
  mediaKinds: readonly MediaKind[]
  modelCount: number
  /**
   * Optional until configuration persistence publishes its catalog revision.
   * It is opaque and contains no connection or credential state.
   */
  configurationRevision?: string
  fieldStatuses: readonly Readonly<{
    key: string
    configured: boolean
  }>[]
  configurationStatus: ProviderInstallationConfigurationStatusPublicDto
  lastSync?: Readonly<{
    state: 'succeeded' | 'partial' | 'failed'
    completedAt: string
    reasonCodes: readonly string[]
  }>
}>

export type ProviderSetupOptionPublicDto = Readonly<{
  id: string
  displayNameKey: string
  officialUrlPreset?: string
  mediaKinds: readonly MediaKind[]
}>

export type ProviderInstallationDefinitionsPublicDto = Readonly<{
  setupTemplates?: readonly ProviderSetupOptionPublicDto[]
  protocolOptions?: readonly ProviderSetupOptionPublicDto[]
  registryFingerprint: string
  definitions: readonly ProviderInstallationDefinitionPublicDto[]
}>

/**
 * Values in this request are write-only. They are validated and handed to the
 * Main credential store but are never included in a public response, snapshot,
 * error, or persisted renderer state.
 */
export type UpsertProviderInstallationRequest = Readonly<{
  /** Explicit, idempotent addition on an existing official MiniMax installation. */
  addService?: 'video' | 'audio'
  connectionKind?: 'official' | 'custom'
  registryFingerprint: string
  providerInstallationId?: string
  /**
   * Required for a new installation. Main derives it from an existing opaque
   * installation identity for a rename-only update.
   */
  providerDefinitionId?: string
  /**
   * URL and API key are write-only Main inputs. A saved installation can be
   * renamed by sending its providerInstallationId and displayName alone.
   */
  url?: string
  apiKey?: string
  credentialUpdates?: Readonly<Record<string, ProviderCredentialUpdate>>
  /**
   * A definition-projected Main-safe scope used only to bind this URL/key
   * pair. It is not a protocol, adapter, or credential-sharing selector.
   */
  connectionScope?: string
  displayName?: string
  enabled?: boolean
  /** @deprecated Compatibility-only Main input for existing callers. */
  endpointValues?: Readonly<Record<string, string>>
  /** @deprecated Compatibility-only Main input for existing callers. */
  writeOnlySecretValues?: Readonly<Record<string, string | undefined>>
  /** @deprecated HoodMagic-SD2 is selected by its provider definition. */
  compatibleProtocol?: 'seedance_video'
}>

export type SetProviderInstallationEnabledRequest = Readonly<{
  registryFingerprint: string
  providerInstallationId: string
  enabled: boolean
}>

export type InspectProviderInstallationRemovalRequest = Readonly<{
  registryFingerprint: string
  providerInstallationId: string
}>

export type ProviderInstallationRemovalInspectionPublicDto = Readonly<{
  providerInstallationId: string
  state: 'allowed' | 'active_execution' | 'recoverable_remote' | 'historical_unknown' | 'recovering' | 'inspection_failed' | 'removal_pending' | 'removed'
  activeTaskCount: number
  historicalUnknownCount: number
  confirmationToken?: string | undefined
}>

export type RemoveProviderInstallationRequest = Readonly<{
  confirmationToken?: string | undefined
  registryFingerprint: string
  providerInstallationId: string
}>

export type RemoveManagedProviderModelRequest = Readonly<{
  registryFingerprint: string
  modelConfigId: string
}>

/**
 * Batch removal is intentionally separate from the single-model request so
 * callers cannot accidentally turn a partial loop of legacy requests into a
 * multi-model mutation. Main validates and publishes this collection as one
 * transaction.
 */
export type RemoveManagedProviderModelsRequest = Readonly<{
  registryFingerprint: string
  modelConfigIds: readonly string[]
}>

/**
 * Restoring clears an explicit user-removal tombstone. A retained managed
 * model is re-exposed with the same identity and remains disabled; an
 * unsupported discovery is re-exposed only as a candidate.
 */
export type RestoreManagedProviderModelRequest = Readonly<{
  registryFingerprint: string
  modelConfigId: string
}>

/**
 * Restore is intentionally explicit about what Main could make visible.
 * `restored_disabled` retains the exact prior model identity but never
 * silently re-enables it. `restored_candidate` is not runnable. `unavailable`
 * leaves the tombstone intact because trusted local materialization is not
 * possible without a later supported sync.
 */
export type RestoreManagedProviderModelResultPublicDto =
  | Readonly<{ state: 'restored_disabled'; modelConfigId: string }>
  | Readonly<{ state: 'restored_candidate'; modelConfigId: string }>
  | Readonly<{
      state: 'unavailable'
      modelConfigId: string
      reasonCode: 'restore_requires_model_sync'
    }>

/**
 * Kept outside the legacy MEDIA_IPC_CHANNELS map so the bounded
 * installation-management facade can share one narrow, stable channel
 * without expanding the unrelated V5 configuration surface.
 */
export const PROVIDER_INSTALLATION_IPC_CHANNELS = {
  inspectProviderInstallationRemoval: 'video-tool:inspect-provider-installation-removal',
  getProviderInstallationEditorData: 'video-tool:get-provider-installation-editor-data',
  cancelProviderModelPreview: 'video-tool:cancel-provider-model-preview',
  renameManagedProviderModel: 'video-tool:rename-managed-provider-model',
  previewProviderModels: 'video-tool:preview-provider-models',
  addSelectedProviderModels: 'video-tool:add-selected-provider-models',
  addManagedProviderModel: 'video-tool:add-managed-provider-model',
  restoreManagedProviderModel: 'video-tool:restore-managed-provider-model',
} as const

/**
 * A manual add is intentionally narrower than the legacy V5 model-creation
 * API. Renderer supplies only an installation identity and a verbatim upstream
 * model ID; Main selects the reviewed preset, adapter, and connection.
 */
export type AddManagedProviderModelRequest = Readonly<{
  registryFingerprint: string
  providerInstallationId: string
  upstreamModel: string
  displayName?: string
  templateId?: string
}>

export type TestProviderInstallationRequest = Readonly<{
  registryFingerprint: string
  providerInstallationId: string
}>

export type ProviderInstallationTestResultPublicDto =
  | Readonly<{ state: 'unsupported'; reasonCode: string }>
  | Readonly<{ state: 'confirmation_required' }>
  | Readonly<{ state: 'unavailable'; reasonCode: string }>
  | Readonly<{ state: 'succeeded' }>
  | Readonly<{ state: 'failed'; reasonCode: string }>

export type ManagedProviderModelMediaKind = MediaKind | 'unclassified'

export type ManagedProviderModelPublicDto = Readonly<{
  textInputPolicy?: import('./textInputPolicy').TextInputPolicyPublicDto
  textExecution?: TextModelExecutionPublicDto
  textCompatibility?: 'unverified'
  reasonCode?: string
  surfaces?: readonly ('chat' | 'canvas')[]
  /** Main-reviewed creative intent; absent on non-audio and unsupported candidates. */
  audioIntent?: 'speech' | 'music' | 'video_to_sound' | 'text_to_sound'
  id: string
  providerInstallationId: string
  mediaKind: ManagedProviderModelMediaKind
  displayName: string
  upstreamModel: string
  enabled: boolean
  runtimeReadiness: 'ready' | 'unavailable'
  availability: 'available' | 'missing_configuration' | 'not_supported' | 'withdrawn' | 'disabled' | 'retired'
  /**
   * Discovery provenance is descriptive only. It is never proof that a
   * model is executable.
   */
  catalogSource: 'remote' | 'builtin' | 'hybrid' | 'manual'
  supportState: 'supported' | 'unsupported' | 'unclassified'
  lifecycle: 'candidate' | 'managed' | 'removed'
  isDefault: boolean
}>

type SetSingleManagedProviderModelEnabledRequest = Readonly<{
  registryFingerprint: string
  modelConfigId: string
  modelConfigIds?: never
  enabled: boolean
}>

export type SetManagedProviderModelsEnabledRequest = Readonly<{
  registryFingerprint: string
  modelConfigId?: never
  /**
   * The established enable endpoint accepts this batch form as a
   * backwards-compatible extension. Main validates every ID and commits all
   * requested changes in one catalog transaction.
   */
  modelConfigIds: readonly string[]
  enabled: boolean
}>

/**
 * The existing Preload operation supports either one model or an atomic
 * batch. Callers refresh the redacted model catalog after a batch succeeds.
 */
export type SetManagedProviderModelEnabledRequest =
  | SetSingleManagedProviderModelEnabledRequest
  | SetManagedProviderModelsEnabledRequest

export type SetDefaultManagedProviderModelRequest = Readonly<{
  registryFingerprint: string
  mediaKind: MediaKind
  audioIntent?: 'speech' | 'sound' | 'music' | 'video_to_sound' | 'text_to_sound'
  modelConfigId?: string
}>

/**
 * Minimal Main acknowledgement for an idempotent default-selection mutation.
 * It contains no installation, connection, credential, adapter, or endpoint
 * topology.
 */
export type SetDefaultManagedProviderModelResultPublicDto = Readonly<{
  mediaKind: MediaKind
  audioIntent?: 'speech' | 'sound' | 'music' | 'video_to_sound' | 'text_to_sound'
  modelConfigId?: string
}>

export type ProviderModelSyncResultPublicDto = Readonly<{
  providerInstallationId: string
  state: 'succeeded' | 'partial' | 'failed'
  discoveredCount: number
  supportedCount: number
  unsupportedCount: number
  addedCount: number
  updatedCount: number
  withdrawnCount: number
  completedAt: string
  reasonCodes: readonly string[]
}>

export type SyncProviderModelsRequest = Readonly<{
  providerInstallationId: string
}>

export type PreviewProviderModelsRequest = Readonly<{ providerInstallationId: string }>
export type ProviderModelPreviewItemPublicDto = Readonly<{
  /** Display name derived from the locally bound protocol. Never supplied by the directory. */
  protocolLabel?: string
  textCompatibility?: 'unverified'
  /** Main permits these templates for this exact candidate only. */
  allowedTemplates?: readonly string[]
  id: string
  upstreamModel: string
  displayName: string
  mediaKind: ManagedProviderModelMediaKind
  /** Directory evidence only, independent of local runnable support. */
  directory?: Readonly<{
    mediaKind: 'text' | 'image' | 'video' | 'audio' | 'unclassified'
    audioCategory?: 'speech' | 'audio_output' | 'audio_understanding'
    capabilities: readonly string[]
    requestModalities: readonly ('Text' | 'Image' | 'Audio' | 'Video')[]
    responseModalities: readonly ('Text' | 'Image' | 'Audio' | 'Video')[]
  }>
  supportState: 'supported' | 'unsupported' | 'unclassified'
  catalogSource: 'remote' | 'builtin' | 'hybrid'
  alreadyAdded: boolean
  reasonCode?: string
}>
export type ProviderModelPreviewPublicDto = Readonly<{
  providerInstallationId: string
  previewToken: string
  state: 'succeeded' | 'partial' | 'failed'
  items: readonly ProviderModelPreviewItemPublicDto[]
  reasonCodes: readonly string[]
  completedAt: string
}>
export type AddSelectedProviderModelsRequest = Readonly<{
  selectedTemplates?: Readonly<Record<string, string>>
  registryFingerprint: string
  providerInstallationId: string
  previewToken: string
  selectedModelIds: readonly string[]
}>
export type AddSelectedProviderModelsResultPublicDto = Readonly<{
  addedCount: number
  models: readonly ManagedProviderModelPublicDto[]
}>

export type CancelProviderModelPreviewRequest = Readonly<{ providerInstallationId: string; previewToken?: string }>
export type RenameManagedProviderModelRequest = Readonly<{
  registryFingerprint: string
  modelConfigId: string
  displayName: string
}>
