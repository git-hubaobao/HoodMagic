import type { ImageSizeSelectionOption, MediaKind } from '@hoodmagic/image-core'

export type ProviderCapabilityManifestPublicDto = Readonly<{
  manifestVersion: 1
  registryFingerprint: string
  providerDefinitions: readonly Readonly<{
    id: string
    version: 1
    classification: 'official' | 'compatible' | 'internal'
    labelKey: string
    descriptionKey: string
    connectionSlots: readonly Readonly<{
      slotId: string
      labelKey: string
      mediaKinds: readonly MediaKind[]
      allowedAdapterIds: readonly string[]
      endpointSchemaId: string
      credentialSchemaId: string
      required: boolean
    }>[]
  }>[]
  adapters: readonly Readonly<{
    adapterId: string
    contractVersion: 1
    mediaKind: MediaKind
    supportedProviderDefinitionIds: readonly string[]
    supportedConnectionSlotIds: readonly string[]
    endpointSchemaIds: readonly string[]
    credentialSchemaIds: readonly string[]
    capabilitySchemaId: string
    modelPolicy:
      | Readonly<{ mode: 'official_preset_only'; presetIds: readonly string[] }>
      | Readonly<{
          mode: 'compatible_custom_model'
          upstreamModelPattern: string
          maxLength: number
          capabilityTemplateIds: readonly string[]
        }>
      | Readonly<{
          mode: 'reviewed_preset_or_custom'
          presetIds: readonly string[]
          upstreamModelPattern: string
          maxLength: number
        }>
    connectionTestSupport:
      | Readonly<{ mode: 'unsupported'; reasonCode: string }>
      | Readonly<{ mode: 'non_billable_probe' }>
      | Readonly<{ mode: 'billable_confirmation'; confirmationCopyKey: string }>
    buildStatus:
      | Readonly<{ state: 'supported' }>
      | Readonly<{ state: 'disabled_by_build'; reasonCode: string }>
      | Readonly<{ state: 'retired'; reasonCode: 'model_protocol_retired' }>
  }>[]
  credentialSchemas: readonly Readonly<{
    id: string
    version: 1
    fields: readonly Readonly<{
      key: string
      labelKey: string
      control: 'secret_text' | 'text' | 'select'
      storageClass: 'encrypted' | 'public'
      required: boolean
      minLength?: number
      maxLength: number
      pattern?: string
      autocomplete?: 'off' | 'current-password'
      options?: readonly Readonly<{ value: string; labelKey: string }>[]
    }>[]
  }>[]
  endpointSchemas: readonly Readonly<{
    id: string
    version: 1
    mode: 'fixed_official' | 'regional_official' | 'custom_base_url'
    fields: readonly Readonly<{
      key: string
      labelKey: string
      control: 'text' | 'select'
      required: boolean
      maxLength: number
      options?: readonly Readonly<{ value: string; labelKey: string }>[]
    }>[]
  }>[]
  capabilitySchemas: readonly Readonly<{
    id: string
    version: 1
    mediaKind: MediaKind
    fields: readonly Readonly<{
      key: string
      labelKey: string
      valueType: 'boolean' | 'integer' | 'string' | 'string_array'
      required: boolean
      minimum?: number
      maximum?: number
      options?: readonly Readonly<{ value: string; labelKey: string }>[]
    }>[]
  }>[]
  modelPresets: readonly Readonly<{
    id: string
    providerDefinitionId: string
    adapterId: string
    contractVersion: 1
    upstreamModel: string
    mediaKind: MediaKind
    labelKey: string
    capabilitySchemaId: string
    capabilityValues: Readonly<Record<string, string | number | boolean | readonly string[]>>
    evidence: Readonly<{
      sourceKind: 'official_documentation' | 'captured_contract'
      sourceId: string
      verifiedAt: string
      contractRevision: string
    }>
  }>[]
}>

export type RendererGenerationSurfaceAvailability = 'ready' | 'not_applicable' | 'unavailable'

export type RendererSafeTextCapabilities = Readonly<{
  supportsImageInput: boolean
  maxInputChars: number
  inputPolicy?: import('./textInputPolicy').TextInputPolicyPublicDto
}>

export type RendererSafeImageCapabilities = Readonly<{
  sourceDefinedOutput?: boolean
  promptRequirement?: 'optional' | 'none'
  advancedOptions?: import('@hoodmagic/image-core').ImageAdvancedOptionAvailability
  textToImage: boolean
  referenceImage: boolean
  maskedEdit: boolean
  maxReferenceImages: number
  sizeSelections?: readonly ImageSizeSelectionOption[]
  supportedSizes: readonly string[]
  defaultSize2k?: string
  defaultSize4k?: string
  supportedQualities: readonly ('auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max')[]
  supportedFormats: readonly ('png' | 'jpeg' | 'webp')[]
  maxOutputCount: number
}>

export type VideoOperationParameterPolicy = Readonly<{
  minimaxParameters?: readonly ('promptExpansionMode' | 'videoAgent')[]
  videoAgentTemplates?: readonly Readonly<{ id: string; labelZh: string; labelEn: string; requiresImage: boolean; requiresText: boolean }>[]
  klingParameters?: readonly ('multiShot' | 'audio' | 'elements')[]
  klingAudioModes?: readonly ('native' | 'original' | 'off')[]
  klingElementReferenceTypes?: readonly ('image_refer' | 'video_refer')[]
  promptSource?: 'user' | 'none'
  bailianParameters?: readonly ('promptExtend' | 'negativePrompt' | 'shotType' | 'audioSetting' | 'style' | 'retalk' | 'vace' | 'reference' | 'emojiPreset' | 'emo' | 'livePortrait' | 'animateAnyone')[]
  preferredInputLibrary: 'local' | 'public_url'
  specializedParameters: readonly ('avatarQuality' | 'motionQuality' | 'motionOrientation' | 'keepOriginalSound' | 'lipSync')[]
  durationSource: 'user' | 'audio' | 'video' | 'provider'
  resolutionSource: 'user' | 'source'
  ratioSource: 'user' | 'source'
  durationOptions?: readonly number[]
  resolutionOptions?: readonly import('@hoodmagic/video-core').VideoResolution[]
}>
export type RendererSafeVideoCapabilities = Readonly<{
  parameterPolicies?: Readonly<Partial<Record<import('@hoodmagic/video-core').VideoGenerationMode, VideoOperationParameterPolicy>>>
  supportsDraft?: boolean
  supportsProviderResources?: boolean
  supportsContextInterpretation?: boolean
  supportsEditSession?: boolean
  preferredInputLibrary?: 'local' | 'public_url'
  operations?: Readonly<Partial<Record<import('@hoodmagic/video-core').VideoGenerationMode, 'ready' | 'unsupported' | 'unintegrated'>>>
  annotationEditing?: boolean
  outputFormats?: readonly ('mp4' | 'mov')[]
  inputRules?: import('@hoodmagic/video-core').VideoModelInputRules
  supportsSeed?: boolean
  supportsWatermark?: boolean
  supportsCameraFixed?: boolean
  supportedResolutions: readonly ('360p' | '540p' | '480p' | '512p' | '720p' | '768p' | '1080p' | '2k' | '4k')[]
  supportedRatios: readonly ('16:9' | '9:16' | '1:1' | '4:3' | '3:4' | '21:9' | 'adaptive')[]
  durationMin: number
  durationMax: number
  allowSmartDuration: boolean
  supportsAudio: boolean
  supportsWebSearch: boolean
  supportsLastFrame: boolean
  supportsOmniReference: boolean
  supportsFirstFrame: boolean
  supportsFirstLastFrame: boolean
}>

export type RendererSafeAudioCapabilities = Readonly<{
  /** Main-reviewed creation intent, never inferred from a remote model name. */
  audioIntent: 'speech' | 'music' | 'video_to_sound' | 'text_to_sound'
  /** Display affordance only; Main revalidates the exact binding and reference policy. */
  promptReferenceMode?: 'ordered_audio_mentions'
  referencePolicy?: import('@hoodmagic/image-core').AudioReferencePolicy
  musicInputModes?: readonly ('description' | 'lyrics' | 'auto_lyrics')[]
  lyricsUsesDescription?: boolean
  supportsInstrumental?: boolean
  /** Main-reviewed exact music-cover adapter; display names never grant helper access. */
  supportsCoverPreprocess?: boolean
  supportsVoiceClone?: boolean
  supportsVoiceDesign?: boolean
  canListVoices?: boolean
  parameterSchema?: import('./ipc/audioParameterSchema').AudioModelParameterSchemaProjection
  maxInputChars: number
}>

export type RendererGenerationRuntimeModelDto =
  | Readonly<{
      modelConfigId: string
      mediaKind: 'text'
      display: Readonly<{ groupLabel: string; modelLabel: string }>
      capabilities: RendererSafeTextCapabilities
      readiness: 'ready' | 'unavailable'
      surfaces: Readonly<{ chat: RendererGenerationSurfaceAvailability; canvas: RendererGenerationSurfaceAvailability }>
    }>
  | Readonly<{
      modelConfigId: string
      mediaKind: 'image'
      display: Readonly<{ groupLabel: string; modelLabel: string }>
      capabilities: RendererSafeImageCapabilities
      readiness: 'ready' | 'unavailable'
      surfaces: Readonly<{ chat: RendererGenerationSurfaceAvailability; canvas: RendererGenerationSurfaceAvailability }>
    }>
  | Readonly<{
      modelConfigId: string
      mediaKind: 'video'
      display: Readonly<{ groupLabel: string; modelLabel: string }>
      capabilities: RendererSafeVideoCapabilities
      readiness: 'ready' | 'unavailable'
      surfaces: Readonly<{ chat: RendererGenerationSurfaceAvailability; canvas: RendererGenerationSurfaceAvailability }>
    }>
  | Readonly<{
      modelConfigId: string
      mediaKind: 'audio'
      display: Readonly<{ groupLabel: string; modelLabel: string }>
      capabilities: RendererSafeAudioCapabilities
      readiness: 'ready' | 'unavailable'
      surfaces: Readonly<{ chat: RendererGenerationSurfaceAvailability; canvas: RendererGenerationSurfaceAvailability }>
    }>

/**
 * The only generation catalog that crosses Main -> Preload -> Renderer.
 * Binding, connection, provider and credential topology intentionally remain
 * Main-only and are resolved again from modelConfigId at command admission.
 */
export type RendererGenerationRuntimeCatalogDto = Readonly<{
  schemaVersion: 1
  models: readonly RendererGenerationRuntimeModelDto[]
  defaults: Readonly<Partial<Record<MediaKind | 'speech' | 'music' | 'video_to_sound' | 'text_to_sound', string>>>
  retiredModels: readonly Readonly<{
    modelConfigId: string
    mediaKind: MediaKind
    label: string
    state: 'retired'
  }>[]
}>

export type ProviderRuntimeCatalogPublicDto = RendererGenerationRuntimeCatalogDto

export type {
  AddManagedProviderModelRequest,
  ManagedProviderModelPublicDto,
  ProviderInstallationDefinitionsPublicDto,
  ProviderInstallationPublicDto,
  ProviderInstallationTestResultPublicDto,
  ProviderModelSyncResultPublicDto,
  RemoveManagedProviderModelRequest,
  RemoveManagedProviderModelsRequest,
  RemoveProviderInstallationRequest,
  SetDefaultManagedProviderModelRequest,
  SetDefaultManagedProviderModelResultPublicDto,
  SetManagedProviderModelEnabledRequest,
  SetProviderInstallationEnabledRequest,
  SyncProviderModelsRequest,
  TestProviderInstallationRequest,
  UpsertProviderInstallationRequest,
} from './providerInstallationContracts'

export type CreateProviderProfileV5Request = Readonly<{
  registryFingerprint: string
  providerDefinitionId: string
  name: string
  enabled?: boolean
}>

export type ConfigureProviderConnectionEndpointRequest = Readonly<{
  registryFingerprint: string
  providerProfileId: string
  slotId: string
  endpointConfig?: Readonly<Record<string, unknown>>
  enabled?: boolean
}>

export type SetProviderConnectionCredentialsRequest = Readonly<{
  registryFingerprint: string
  providerConnectionId: string
  credentialValues: Readonly<Record<string, string | undefined>>
}>

export type CreateMediaModelFromPresetRequest = Readonly<{
  registryFingerprint: string
  providerConnectionId: string
  modelPresetId: string
  enabled?: boolean
}>

export type CreateMediaModelV5Request = Readonly<{
  registryFingerprint: string
  providerProfileId: string
  providerConnectionId: string
  adapterId: string
  label?: string
  upstreamModel: string
  capabilityValues?: Readonly<Record<string, string | number | boolean | readonly string[]>>
  enabled?: boolean
}>

export type SetMediaModelEnabledV5Request = Readonly<{
  registryFingerprint: string
  providerProfileId: string
  modelConfigId: string
  enabled: boolean
}>

export type SetDefaultMediaModelV5Request = Readonly<{
  registryFingerprint: string
  mediaKind: MediaKind
  modelConfigId?: string
}>

export type ExecuteProviderConnectionTestV5Request = Readonly<{
  registryFingerprint: string
  providerProfileId: string
  providerConnectionId: string
  adapterId: string
  contractVersion: 1
}>

export type ProviderConnectionTestResultV5PublicDto =
  | Readonly<{
      state: 'unsupported'
      adapterId: string
      contractVersion: 1
      mediaKind: MediaKind
      reasonCode: string
    }>
  | Readonly<{
      state: 'confirmation_required'
      adapterId: string
      contractVersion: 1
      mediaKind: MediaKind
      confirmationCopyKey: string
    }>
  | Readonly<{
      state: 'unavailable'
      adapterId: string
      contractVersion: 1
      mediaKind: MediaKind
      reasonCode: string
    }>
  | Readonly<{
      state: 'succeeded'
      adapterId: string
      contractVersion: 1
      mediaKind: MediaKind
    }>
  | Readonly<{
      state: 'failed'
      adapterId: string
      contractVersion: 1
      mediaKind: MediaKind
      reasonCode: string
    }>
