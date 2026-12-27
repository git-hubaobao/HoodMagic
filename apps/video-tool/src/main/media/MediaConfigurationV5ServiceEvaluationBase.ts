import { isOfficialModelRetired } from './registry/officialModelRetirements'
import { projectVideoOperations } from './registry/videoOperationProjection'
import { officialVideoParameterPolicy, supportsOfficialH3ContextInterpretation, supportsOfficialKlingEditSession, supportsOfficialMiniMaxVideoAgent } from './registry/officialVideoManifests'
import { imageAdvancedOptionKeys } from '@hoodmagic/image-core'
import { supportsAudioVoiceClone, supportsAudioVoiceDesign, canListAudioVoices } from '../features/generation/audio/VoiceResourceCapabilities'
import { musicCreationContract } from '../../shared/musicCreationFields'
import { resolveTextInputPolicy } from './textModelCapabilities'
import type { TextInputPolicyPublicDto } from '../../shared/textInputPolicy'
import { supportsVideoAnnotationEditing } from '../features/generation/video/VideoAnnotationPreparation'
import { createAudioParameterSchemaRegistry } from '../features/generation/audio/AudioParameterSchema'
import { audioIntentForAdapter, audioParameterSchemaForAdapter, isAudioAdapterId, isActiveAudioModel, normalizeAudioExecutionCapabilities, type AudioUpstreamModel } from '../features/generation/audio/AudioProviderAdapter'
import { getVideoModelInputRules, getVideoOutputFormats, miniMaxVideoAgentTemplatesForEndpoint, type VideoGenerationMode } from '@hoodmagic/video-core'
import { AsyncLocalStorage } from 'node:async_hooks'
import { buildImageSizeSelections } from '@hoodmagic/image-core'
import { reconcileProviderConfigurationV5Defaults } from '@hoodmagic/storage'
import type {
  RendererGenerationRuntimeCatalogDto,
  RendererGenerationRuntimeModelDto,
  VideoOperationParameterPolicy,
} from '../../shared/providerConfigurationV5Contracts'
import { mainImageAdapterContract, resolveMainImageSizingCapabilities } from './imageSizingCapabilities'
import { isRunnableVideoConnection } from './installations/ProviderInstallationConnectionScopes'
import { MediaConfigurationV5CatalogValidator } from './MediaConfigurationV5CatalogValidator'
import { MediaConfigurationV5ServiceBase } from './MediaConfigurationV5ServiceBase'
import type {
  AdapterDefinition,
  ConnectionEvaluation,
  CredentialBindingValues,
  CredentialSchema,
  EndpointConfig,
  EndpointSchema,
  MediaConfigurationV5ServiceDependencies,
  MediaKind,
  ModelEvaluation,
  ProviderConfigurationV5Catalog,
  ProviderConfigurationV5CredentialStatusPublicDto,
  ProviderConfigurationV5EndpointStatusPublicDto,
  ProviderConfigurationV5MediaModelConfig,
  ProviderConfigurationV5MediaModelPublicDto,
  ProviderConfigurationV5ProviderConnection,
  ProviderConfigurationV5ProviderProfile,
  ProviderConfigurationV5ProviderProfilePublicDto,
  ProviderConfigurationV5RuntimeCatalogPublicDto,
  ProviderDefinition,
  ProviderModelDiscoveryReadinessResolver,
  RuntimeReadiness,
} from './mediaConfigurationV5Contracts'
import {
  copyBuildStatus,
  copyConfigurationStatus,
  copyConnectionTestSupport,
  copyRuntimeReadiness,
  fail,
  statusFromBinding,
  toCredentialBindingSchema,
  toSafeCapabilityValues,
} from './mediaConfigurationV5Contracts'
import {
  booleanCapability,
  positiveIntegerCapability,
  stringArrayCapability,
} from './mediaConfigurationV5RendererCapabilityValues'
import { GenerationModelResolver } from './runtime/GenerationModelResolver'
import { COMPATIBLE_TEXT_TEMPLATE_ID, resolveManualModelSupport } from './discovery/CompatibleTextModelSupport'
import { ModelSupportRegistry } from './discovery/ModelSupportRegistry'
import type { ModelSurfaceAvailability } from './runtime/ProviderGenerationContracts'

const unavailableSurfaces = (reasonCode: string): ModelSurfaceAvailability => ({
  chat: { state: 'unavailable', reasonCode },
  canvas: { state: 'unavailable', reasonCode },
})

const copySurfaceAvailability = (availability: ModelSurfaceAvailability): ModelSurfaceAvailability => ({
  chat: { ...availability.chat },
  canvas: { ...availability.canvas },
})

type SnapshotCapableModelDiscoveryReadinessResolver = ProviderModelDiscoveryReadinessResolver &
  Readonly<{
    captureSnapshot(): Promise<ProviderModelDiscoveryReadinessResolver>
  }>

const isSnapshotCapableModelDiscoveryReadinessResolver = (
  resolver: ProviderModelDiscoveryReadinessResolver,
): resolver is SnapshotCapableModelDiscoveryReadinessResolver =>
  typeof (resolver as Partial<SnapshotCapableModelDiscoveryReadinessResolver>).captureSnapshot === 'function'

export abstract class MediaConfigurationV5ServiceEvaluationBase extends MediaConfigurationV5ServiceBase {
  private readonly catalogValidator: MediaConfigurationV5CatalogValidator
  private readonly generationModelResolver: GenerationModelResolver
  private readonly supportRegistry: ModelSupportRegistry
  private readonly transactionModelDiscoveryReadinessResolver = new AsyncLocalStorage<
    ProviderModelDiscoveryReadinessResolver | undefined
  >()

  constructor(dependencies: MediaConfigurationV5ServiceDependencies) {
    super(dependencies)
    this.catalogValidator = new MediaConfigurationV5CatalogValidator(this.registry)
    // Support metadata is immutable for this service. Runtime surface availability
    // remains live: GenerationModelResolver queries the registry on every resolve.
    this.generationModelResolver = new GenerationModelResolver(this.modelSupportDescriptors, this.registry.protocolAvailability)
    this.supportRegistry = new ModelSupportRegistry(this.modelSupportDescriptors)
  }

  protected override assertCatalogIntegrity(catalog: ProviderConfigurationV5Catalog): true {
    return this.catalogValidator.assertCatalogIntegrity(catalog)
  }

  protected override async transactCatalog(
    mutator: (
      catalog: ProviderConfigurationV5Catalog,
    ) => ProviderConfigurationV5Catalog | Promise<ProviderConfigurationV5Catalog>,
  ): Promise<ProviderConfigurationV5Catalog> {
    const resolver = this.modelDiscoveryReadinessResolver
    let transactionResolver = resolver
    if (resolver && isSnapshotCapableModelDiscoveryReadinessResolver(resolver)) {
      try {
        transactionResolver = await resolver.captureSnapshot()
      } catch {
        return fail('media_configuration_storage_failed')
      }
    }
    return super.transactCatalog((catalog) =>
      this.transactionModelDiscoveryReadinessResolver.run(transactionResolver, () => mutator(catalog)),
    )
  }

  /** One discovery read per projection, never a cross-call readiness cache. */
  private async withProjectionDiscoverySnapshot<T>(operation: () => Promise<T>): Promise<T> {
    const resolver = this.modelDiscoveryReadinessResolver
    if (this.transactionModelDiscoveryReadinessResolver.getStore() || !resolver ||
        !isSnapshotCapableModelDiscoveryReadinessResolver(resolver)) return operation()
    let snapshot: ProviderModelDiscoveryReadinessResolver
    try { snapshot = await resolver.captureSnapshot() } catch { return fail('media_configuration_storage_failed') }
    return this.transactionModelDiscoveryReadinessResolver.run(snapshot, operation)
  }

  protected validateEndpointConfig(schema: EndpointSchema, value: unknown): EndpointConfig {
    return this.catalogValidator.validateEndpointConfig(schema, value)
  }

  protected endpointStatus(
    schema: EndpointSchema,
    endpointConfig: EndpointConfig,
  ): ProviderConfigurationV5EndpointStatusPublicDto {
    return this.catalogValidator.endpointStatus(schema, endpointConfig)
  }

  protected validateCredentialValues(schema: CredentialSchema, value: unknown): CredentialBindingValues {
    return this.catalogValidator.validateCredentialValues(schema, value)
  }

  protected validateModelInput(
    definition: ProviderDefinition,
    adapter: AdapterDefinition,
    raw: Record<string, unknown>,
  ) {
    return this.catalogValidator.validateModelInput(definition, adapter, raw)
  }

  protected async projectRuntimeCatalog(
    catalog: ProviderConfigurationV5Catalog,
  ): Promise<ProviderConfigurationV5RuntimeCatalogPublicDto> {
    return this.withProjectionDiscoverySnapshot(() => this.projectRuntimeCatalogSnapshot(catalog))
  }

  private async projectRuntimeCatalogSnapshot(
    catalog: ProviderConfigurationV5Catalog,
  ): Promise<ProviderConfigurationV5RuntimeCatalogPublicDto> {
    const connectionEvaluations = new Map<string, ConnectionEvaluation>()
    for (const connection of catalog.providerConnections) {
      const profile = this.requireProfile(catalog, connection.providerProfileId)
      connectionEvaluations.set(connection.id, await this.evaluateConnection(profile, connection))
    }

    const models = await Promise.all(
      catalog.mediaModelConfigs.map(async (model) => {
        const connection = this.requireConnection(catalog, model.providerConnectionId)
        const evaluation = await this.evaluateModel(catalog, model, connectionEvaluations.get(connection.id))
        return this.projectModel(model, evaluation, this.requireProfile(catalog, connection.providerProfileId).providerDefinitionId,
          this.textInputPolicyFor(model, connection))
      }),
    )
    const defaults = this.runtimeDefaults(catalog, new Set(models.flatMap(model =>
      model.runtimeReadiness.state === 'ready' && (model.mediaKind !== 'video' || model.surfaceAvailability?.canvas.state === 'ready') ? [model.id] : [],
    )))
    return {
      version: 5,
      providerProfiles: catalog.providerProfiles.map((profile) => this.projectProfile(profile)),
      providerConnections: catalog.providerConnections.map((connection) => {
        const evaluation = connectionEvaluations.get(connection.id)
        if (!evaluation) return fail('invalid_provider_catalog')
        return {
          id: connection.id,
          providerProfileId: connection.providerProfileId,
          slotId: connection.slotId,
          enabled: connection.enabled,
          endpoint: { ...evaluation.endpoint },
          credential: {
            fields: evaluation.credential.fields.map((field) => ({ ...field })),
            complete: evaluation.credential.complete,
            usable: evaluation.credential.usable,
            ...(evaluation.credential.reason === undefined ? {} : { reason: evaluation.credential.reason }),
          },
          configurationStatus: copyConfigurationStatus(evaluation.configurationStatus),
        }
      }),
      mediaModelConfigs: models,
      retiredModelBindings: catalog.retiredModelBindings.map((binding) => ({
        modelConfigId: binding.modelConfigId,
        mediaKind: binding.mediaKind,
        label: binding.label,
        reasonCode: binding.reasonCode,
      })),
      defaults,
    }
  }

  protected async projectRendererGenerationRuntimeCatalog(
    catalog: ProviderConfigurationV5Catalog,
  ): Promise<RendererGenerationRuntimeCatalogDto> {
    return this.withProjectionDiscoverySnapshot(() => this.projectRendererGenerationRuntimeCatalogSnapshot(catalog))
  }

  private async projectRendererGenerationRuntimeCatalogSnapshot(
    catalog: ProviderConfigurationV5Catalog,
  ): Promise<RendererGenerationRuntimeCatalogDto> {
    const connectionEvaluations = new Map<string, ConnectionEvaluation>()
    for (const connection of catalog.providerConnections) {
      const profile = this.requireProfile(catalog, connection.providerProfileId)
      connectionEvaluations.set(connection.id, await this.evaluateConnection(profile, connection))
    }

    const models = await Promise.all(
      catalog.mediaModelConfigs.map(async (model) => {
        const connection = this.requireConnection(catalog, model.providerConnectionId)
        const profile = this.requireProfile(catalog, connection.providerProfileId)
        const evaluation = await this.evaluateModel(catalog, model, connectionEvaluations.get(connection.id))
        // Removal retains the original catalog binding for history and explicit
        // restore. Generation selectors consume only the live projection.
        if (evaluation.runtimeReadiness.state === 'unavailable' &&
          evaluation.runtimeReadiness.reasonCode === 'model_removed') return undefined
        // Settings retain the unavailable original record. Generation menus must
        // not manufacture an audio operation or let one invalid old binding
        // prevent all other reviewed media contracts from being projected.
        if (evaluation.runtimeReadiness.state !== 'ready' && model.mediaKind === 'audio' &&
          (!isAudioAdapterId(model.adapterId) || !isActiveAudioModel(model.adapterId, model.upstreamModel))) return undefined
        return this.projectRendererModel(model, profile.name, evaluation, profile.providerDefinitionId,
          this.textInputPolicyFor(model, connection), connection.endpointConfig)
      }),
    )
    const defaults = this.runtimeDefaults(catalog, new Set(models.flatMap(model =>
      model?.readiness === 'ready' && (model.mediaKind !== 'video' || model.surfaces.canvas === 'ready') ? [model.modelConfigId] : [],
    )))
    const projectedDefaults: Partial<Record<MediaKind | 'speech' | 'music' | 'video_to_sound' | 'text_to_sound', string>> = {}
    if (defaults.defaultTextModelId) projectedDefaults.text = defaults.defaultTextModelId
    if (defaults.defaultImageModelId) projectedDefaults.image = defaults.defaultImageModelId
    if (defaults.defaultVideoModelId) projectedDefaults.video = defaults.defaultVideoModelId
    if (defaults.defaultAudioModelId) projectedDefaults.audio = defaults.defaultAudioModelId
    for (const [intent, key] of [
      ['speech', 'defaultSpeechModelId'], ['music', 'defaultMusicModelId'],
      ['video_to_sound', 'defaultVideoToSoundModelId'], ['text_to_sound', 'defaultTextToSoundModelId'],
    ] as const) {
      if (defaults[key]) projectedDefaults[intent] = defaults[key]
    }
    // Older V5 catalogs carried one audio default. Project it only into its
    // reviewed intent when no mode-specific choice exists.
    if (defaults.defaultAudioModelId) {
      const legacy = catalog.mediaModelConfigs.find(model => model.id === defaults.defaultAudioModelId)
      if (legacy && isAudioAdapterId(legacy.adapterId)) {
        const intent = audioIntentForAdapter(legacy.adapterId)
        projectedDefaults[intent] ??= legacy.id
      }
    }
    return {
      schemaVersion: 1,
      models: models.filter((model): model is RendererGenerationRuntimeModelDto => model !== undefined),
      defaults: projectedDefaults,
      retiredModels: catalog.retiredModelBindings.map((binding) => ({
        modelConfigId: binding.modelConfigId,
        mediaKind: binding.mediaKind,
        label: binding.label,
        state: 'retired' as const,
      })),
    }
  }

  protected projectProfile(
    profile: ProviderConfigurationV5ProviderProfile,
  ): ProviderConfigurationV5ProviderProfilePublicDto {
    return {
      ...(profile.connectionKind === undefined ? {} : { connectionKind: profile.connectionKind }),
      id: profile.id,
      providerDefinitionId: profile.providerDefinitionId,
      name: profile.name,
      enabled: profile.enabled,
    }
  }

  private textInputPolicyFor(
    model: ProviderConfigurationV5MediaModelConfig,
    connection: ProviderConfigurationV5ProviderConnection,
  ): TextInputPolicyPublicDto | undefined {
    if (model.mediaKind !== 'text') return undefined
    const explicitProtocol = model.capabilityValues.protocol
    const protocol = explicitProtocol === 'responses' ||
      (explicitProtocol === undefined && connection.endpointConfig.textProtocol === 'responses')
      ? 'responses' : 'chat-completions'
    return resolveTextInputPolicy(model.upstreamModel, model.capabilityValues, {
      ...(connection.endpointConfig.textOutputTokenLimit === undefined ? {} : { connectionMaxOutputTokens: Number(connection.endpointConfig.textOutputTokenLimit) }),
      protocol,
      adapterId: model.adapterId,
      basicCompatible: model.templateId === COMPATIBLE_TEXT_TEMPLATE_ID &&
        model.capabilityValues.supportsImageInput !== true,
    })
  }

  private projectModel(
    model: ProviderConfigurationV5MediaModelConfig,
    evaluation: ModelEvaluation,
    providerDefinitionId: string,
    textInputPolicy?: TextInputPolicyPublicDto,
  ): ProviderConfigurationV5MediaModelPublicDto {
    return {
      id: model.id,
      ...(textInputPolicy ? { textInputPolicy } : {}),
      ...(model.templateId === COMPATIBLE_TEXT_TEMPLATE_ID &&
        resolveManualModelSupport(
          providerDefinitionId,
          model.upstreamModel, COMPATIBLE_TEXT_TEMPLATE_ID, this.supportRegistry,
        )?.evidence.sourceKind === 'protocol_template' ? { textCompatibility: 'unverified' as const } : {}),
      ...(model.catalogSource === undefined ? {} : { catalogSource: model.catalogSource }),
      providerConnectionId: model.providerConnectionId,
      mediaKind: model.mediaKind,
      label: model.label,
      upstreamModel: model.upstreamModel,
      adapterId: model.adapterId,
      contractVersion: model.contractVersion,
      capabilitySchemaId: model.capabilitySchemaId,
      capabilityValues: toSafeCapabilityValues(model.capabilityValues),
      enabled: model.enabled,
      buildStatus: copyBuildStatus(evaluation.buildStatus),
      configurationStatus: copyConfigurationStatus(evaluation.configurationStatus),
      connectionTestSupport: copyConnectionTestSupport(evaluation.connectionTestSupport),
      runtimeReadiness: copyRuntimeReadiness(evaluation.runtimeReadiness),
      surfaceAvailability: copySurfaceAvailability(evaluation.surfaceAvailability),
    }
  }

  private projectRendererModel(
    model: ProviderConfigurationV5MediaModelConfig,
    groupLabel: string,
    evaluation: ModelEvaluation,
    providerDefinitionId: string,
    textInputPolicy?: TextInputPolicyPublicDto,
    endpointConfig?: EndpointConfig,
  ): RendererGenerationRuntimeModelDto {
    const values = toSafeCapabilityValues(model.capabilityValues)
    const readiness = evaluation.runtimeReadiness.state
    const surfaces = {
      chat: evaluation.surfaceAvailability.chat.state,
      canvas: evaluation.surfaceAvailability.canvas.state,
    }
    const display = { groupLabel, modelLabel: model.label }
    if (model.mediaKind === 'text') {
      return {
        modelConfigId: model.id,
        mediaKind: 'text',
        display,
        capabilities: {
          supportsImageInput: booleanCapability(values, 'supportsImageInput'),
          ...(textInputPolicy ? { inputPolicy: textInputPolicy } : {}),
          maxInputChars: positiveIntegerCapability(values, 'maxInputChars', 0),
        },
        readiness,
        surfaces,
      }
    }
    if (model.mediaKind === 'image') {
      const imageSizingValues = values
      const imageSizing = resolveMainImageSizingCapabilities(
        Object.fromEntries(Object.entries(imageSizingValues).filter(([, value]) => value !== undefined)),
        model.adapterId,
        model.upstreamModel,
      )
      const adapterContract = mainImageAdapterContract(model.adapterId, model.upstreamModel)
      if (!adapterContract) {
        throw new TypeError('Image model uses an unsupported provider adapter.')
      }
      return {
        modelConfigId: model.id,
        mediaKind: 'image',
        display,
        capabilities: {
          ...(adapterContract.sourceDefinedOutput ? { sourceDefinedOutput: true } : {}),
          ...(adapterContract.promptRequirement ? { promptRequirement: adapterContract.promptRequirement } : {}),
          advancedOptions: { generation: imageAdvancedOptionKeys(model.adapterId, model.upstreamModel, false).filter(key => !['stream','partialImages'].includes(key) || providerDefinitionId === 'openai' || providerDefinitionId === 'volcengine'), reference: imageAdvancedOptionKeys(model.adapterId, model.upstreamModel, true).filter(key => !['stream','partialImages'].includes(key) || providerDefinitionId === 'openai' || providerDefinitionId === 'volcengine') },
          textToImage: booleanCapability(values, 'textToImage'),
          referenceImage:
            model.adapterId === 'openai.images'
              ? booleanCapability(values, 'referenceImage')
              : adapterContract.supportsReferenceImage,
          maskedEdit:
            model.adapterId === 'openai.images'
              ? booleanCapability(values, 'maskedEdit')
              : adapterContract.supportsMaskedEdit,
          maxReferenceImages:
            model.adapterId === 'openai.images'
              ? Math.min(
                  adapterContract.maxReferenceImages,
                  positiveIntegerCapability(values, 'maxReferenceImages', adapterContract.maxReferenceImages),
                )
              : adapterContract.maxReferenceImages,
          sizeSelections: imageSizing.ok ? buildImageSizeSelections(imageSizing.value) : [],
          supportedSizes: imageSizing.ok ? [...imageSizing.value.supportedSizes] : [],
          ...(imageSizing.ok && imageSizing.value.defaultSize2k !== undefined
            ? { defaultSize2k: imageSizing.value.defaultSize2k }
            : {}),
          ...(imageSizing.ok && imageSizing.value.defaultSize4k !== undefined
            ? { defaultSize4k: imageSizing.value.defaultSize4k }
            : {}),
          supportedQualities: adapterContract.supportedQualities.filter(quality => !['xhigh','max'].includes(quality) || providerDefinitionId === 'openai'),
          supportedFormats: [...adapterContract.supportedFormats],
          maxOutputCount: adapterContract.maxOutputCount,
        },
        readiness,
        surfaces,
      }
    }
    if (model.mediaKind === 'video') {
      const supportedResolutions = stringArrayCapability(values, 'supportedResolutions').filter(
        (value): value is '360p' | '540p' | '480p' | '512p' | '720p' | '768p' | '1080p' | '2k' | '4k' =>
          value === '360p' || value === '540p' || value === '480p' || value === '512p' ||
          value === '720p' ||
          value === '768p' ||
          value === '1080p' ||
          value === '2k' ||
          value === '4k',
      )
      const supportedRatios = stringArrayCapability(values, 'supportedRatios').filter(
        (value): value is '16:9' | '9:16' | '1:1' | '4:3' | '3:4' | '21:9' | 'adaptive' =>
          value === '16:9' ||
          value === '9:16' ||
          value === '1:1' ||
          value === '4:3' ||
          value === '3:4' ||
          value === '21:9' ||
          value === 'adaptive',
      )
      const durationMin = positiveIntegerCapability(values, 'durationMin', 5)
      return {
        modelConfigId: model.id,
        mediaKind: 'video',
        display,
        capabilities: {
          inputRules: getVideoModelInputRules(model.upstreamModel),
          preferredInputLibrary: model.adapterId === 'google.video' ? 'local' : 'public_url',
          parameterPolicies: Object.fromEntries((['text_only', 'first_frame', 'last_frame', 'first_last_frame', 'reference', 'edit', 'extend', 'avatar', 'lip_sync', 'motion_control'] as VideoGenerationMode[]).flatMap<[VideoGenerationMode, VideoOperationParameterPolicy]>(mode => {
            const policy = providerDefinitionId === 'third-party-compatible' ? undefined : officialVideoParameterPolicy(model.upstreamModel, mode)
            if (!policy) return []
            if (providerDefinitionId === 'minimax' && supportsOfficialMiniMaxVideoAgent(model.adapterId, model.upstreamModel)) {
              const templates = miniMaxVideoAgentTemplatesForEndpoint(typeof endpointConfig?.baseUrl === 'string' ? endpointConfig.baseUrl : '').filter(template => mode === 'first_frame' ? template.requiresImage : mode === 'text_only' && !template.requiresImage)
              return [[mode, { ...policy, minimaxParameters: ['videoAgent'] as const, videoAgentTemplates: templates }]]
            }
            return [[mode, policy]]
          })),
          supportsContextInterpretation: providerDefinitionId === 'minimax' && supportsOfficialH3ContextInterpretation(model.adapterId, model.upstreamModel),
          supportsEditSession: providerDefinitionId === 'kling' && supportsOfficialKlingEditSession(model.adapterId, model.upstreamModel),
          supportsProviderResources: false,
          supportsDraft: false,
          operations: projectVideoOperations(model, providerDefinitionId),
          annotationEditing: supportsVideoAnnotationEditing(model),
          outputFormats: providerDefinitionId === 'third-party-compatible' && model.adapterId !== 'volcengine.seedance' ? ['mp4'] : getVideoOutputFormats(model.upstreamModel),
          supportedResolutions,
          supportedRatios,
          durationMin,
          durationMax: Math.max(durationMin, positiveIntegerCapability(values, 'durationMax', durationMin)),
          allowSmartDuration: booleanCapability(values, 'allowSmartDuration'),
          supportsSeed: booleanCapability(values, 'supportsSeed'),
          supportsWatermark: booleanCapability(values, 'supportsWatermark'),
          supportsCameraFixed: booleanCapability(values, 'supportsCameraFixed'),
          supportsAudio: booleanCapability(values, 'supportsAudio'),
          supportsWebSearch: booleanCapability(values, 'supportsWebSearch'),
          supportsLastFrame: booleanCapability(values, 'supportsLastFrame'),
          supportsOmniReference: booleanCapability(values, 'supportsOmniReference'),
          supportsFirstFrame: booleanCapability(values, 'supportsFirstFrame'),
          supportsFirstLastFrame: booleanCapability(values, 'supportsFirstLastFrame'),
        },
        readiness,
        surfaces,
      }
    }
    if (!isAudioAdapterId(model.adapterId) || !isActiveAudioModel(model.adapterId, model.upstreamModel))
      throw new Error('audio_model_adapter_unreviewed')
    const audioIntent = audioIntentForAdapter(model.adapterId)
    const schemaId = audioParameterSchemaForAdapter(model.adapterId)
    return {
      modelConfigId: model.id,
      mediaKind: 'audio',
      display,
      capabilities: {
        audioIntent,
        supportsVoiceClone: supportsAudioVoiceClone(model.adapterId, model.upstreamModel),
        supportsVoiceDesign: providerDefinitionId !== 'third-party-compatible' && supportsAudioVoiceDesign(model.adapterId, model.upstreamModel),
        canListVoices: canListAudioVoices(model.adapterId, model.upstreamModel),
        referencePolicy: normalizeAudioExecutionCapabilities(model.adapterId, values).referencePolicy,
        ...((model.adapterId === 'volcengine.seed-audio' || model.adapterId === 'bailian.qwen-audio') &&
        positiveIntegerCapability(values, 'maxAudioReferences', 0) > 0
          ? { promptReferenceMode: 'ordered_audio_mentions' as const }
          : {}),
        ...(audioIntent === 'music'
          ? (() => { const music = musicCreationContract(model.adapterId, model.upstreamModel); return {
              lyricsUsesDescription: music?.lyricsUsesDescription ?? false,
              supportsInstrumental: music?.supportsInstrumental ?? false,
              supportsCoverPreprocess: model.adapterId === 'minimax.music' && model.upstreamModel === 'music-cover',
              musicInputModes: music?.musicInputModes ?? [],
            } })()
          : {}),
        maxInputChars: positiveIntegerCapability(values, 'maxInputChars', 0),
        parameterSchema: {
          modelConfigId: model.id,
          ...createAudioParameterSchemaRegistry().projectForModel(schemaId, {
            adapterId: model.adapterId,
            capabilities: { parameterSchemaId: schemaId },
            providerConnectionId: model.providerConnectionId,
            upstreamModel: model.upstreamModel as AudioUpstreamModel,
          } as Parameters<ReturnType<typeof createAudioParameterSchemaRegistry>['projectForModel']>[1]),
        },
      },
      readiness,
      surfaces,
    }
  }

  protected async evaluateConnection(
    profile: ProviderConfigurationV5ProviderProfile,
    connection: ProviderConfigurationV5ProviderConnection,
  ): Promise<ConnectionEvaluation> {
    const endpointSchema = this.requireEndpointSchema(connection.endpointSchemaId)
    const credentialSchema = this.requireCredentialSchema(connection.credentialSchemaId)
    const endpoint = this.endpointStatus(endpointSchema, connection.endpointConfig)
    let credential: ProviderConfigurationV5CredentialStatusPublicDto
    try {
      credential = statusFromBinding(
        await this.credentialStore.bindingStatus(
          connection.credentialBindingId,
          toCredentialBindingSchema(credentialSchema),
        ),
      )
    } catch {
      credential = {
        fields: credentialSchema.fields.map((field) => ({ fieldKey: field.key, configured: false })),
        complete: false,
        usable: false,
      }
    }

    const disabledReasons: string[] = []
    if (!profile.enabled) disabledReasons.push('provider_profile_disabled')
    if (!connection.enabled) disabledReasons.push('provider_connection_disabled')
    if (disabledReasons.length > 0) {
      return {
        endpoint,
        credential,
        configurationStatus: { state: 'invalid', reasonCodes: disabledReasons },
      }
    }
    const missingFieldKeys = [
      ...(endpoint.status === 'configured' ? [] : ['endpoint']),
      ...credential.fields.filter((field) => !field.configured).map((field) => `credential.${field.fieldKey}`),
    ]
    if (missingFieldKeys.length > 0) {
      return {
        endpoint,
        credential,
        configurationStatus: { state: 'incomplete', missingFieldKeys },
      }
    }
    if (!credential.usable) {
      return {
        endpoint,
        credential,
        configurationStatus: { state: 'invalid', reasonCodes: ['credential_unusable'] },
      }
    }
    return { endpoint, credential, configurationStatus: { state: 'complete' } }
  }

  protected assertModelWriteAdmission(
    profile: ProviderConfigurationV5ProviderProfile,
    connection: ProviderConfigurationV5ProviderConnection,
    model: ProviderConfigurationV5MediaModelConfig,
  ): void {
    const support = this.generationModelResolver.resolve(profile, model)
    if (support.reasonCode === 'model_support_evidence_missing' || support.reasonCode === 'model_support_evidence_conflict')
      return fail('model_policy_invalid')
    if (model.mediaKind === 'video' && (!isRunnableVideoConnection(profile, connection) ||
        !support.supported || support.surfaces.canvas.state !== 'ready' ||
        this.registry.adapters.get(model.adapterId, model.contractVersion)?.buildStatus.state !== 'supported'))
      return fail('model_policy_invalid')
  }

  protected async evaluateModel(
    catalog: ProviderConfigurationV5Catalog,
    model: ProviderConfigurationV5MediaModelConfig,
    cachedConnectionEvaluation?: ConnectionEvaluation,
  ): Promise<ModelEvaluation> {
    const connection = this.requireConnection(catalog, model.providerConnectionId)
    const profile = this.requireProfile(catalog, connection.providerProfileId)
    const discoveryReadinessResolver =
      this.transactionModelDiscoveryReadinessResolver.getStore() ?? this.modelDiscoveryReadinessResolver
    const discoveryReadiness = discoveryReadinessResolver
      ? await discoveryReadinessResolver(model)
      : { state: 'ready' as const }
    const removed = discoveryReadiness.state === 'unavailable' && discoveryReadiness.reasonCode === 'model_removed'
    const adapter = this.registry.adapters.get(model.adapterId, model.contractVersion)
    if (!adapter || !this.registry.hasExecutor(model.adapterId, model.contractVersion)) {
      return {
        buildStatus: { state: 'disabled_by_build', reasonCode: 'adapter_executor_missing' },
        configurationStatus: { state: 'invalid', reasonCodes: ['adapter_contract_invalid'] },
        connectionTestSupport: { mode: 'unsupported', reasonCode: 'adapter_contract_invalid' },
        runtimeReadiness: { state: 'unavailable', reasonCode: removed ? 'model_removed' : 'adapter_contract_invalid' },
        surfaceAvailability: unavailableSurfaces(removed ? 'model_removed' : 'adapter_contract_invalid'),
      }
    }
    const connectionEvaluation = cachedConnectionEvaluation ?? (await this.evaluateConnection(profile, connection))
    const buildStatus = isOfficialModelRetired(profile.providerDefinitionId, model.upstreamModel)
      ? { state: 'retired' as const, reasonCode: 'model_protocol_retired' as const }
      : copyBuildStatus(adapter.buildStatus)
    const configurationStatus = copyConfigurationStatus(connectionEvaluation.configurationStatus)
    let runtimeReadiness: RuntimeReadiness
    let surfaceAvailability: ModelSurfaceAvailability
    if (removed) {
      runtimeReadiness = { state: 'unavailable', reasonCode: 'model_removed' }
      surfaceAvailability = unavailableSurfaces('model_removed')
    } else if (buildStatus.state !== 'supported') {
      runtimeReadiness = { state: 'unavailable', reasonCode: buildStatus.reasonCode }
      surfaceAvailability = unavailableSurfaces(buildStatus.reasonCode)
    } else if (model.mediaKind === 'video' && !isRunnableVideoConnection(profile, connection)) {
      runtimeReadiness = { state: 'unavailable', reasonCode: 'official_video_service_required' }
      surfaceAvailability = unavailableSurfaces('official_video_service_required')
    } else if (!model.enabled) {
      runtimeReadiness = { state: 'unavailable', reasonCode: 'model_disabled' }
      surfaceAvailability = unavailableSurfaces('model_disabled')
    } else if (configurationStatus.state === 'invalid') {
      runtimeReadiness = {
        state: 'unavailable',
        reasonCode: configurationStatus.reasonCodes[0] ?? 'configuration_invalid',
      }
      surfaceAvailability = unavailableSurfaces(runtimeReadiness.reasonCode)
    } else if (configurationStatus.state === 'incomplete') {
      runtimeReadiness = { state: 'unavailable', reasonCode: 'configuration_incomplete' }
      surfaceAvailability = unavailableSurfaces('configuration_incomplete')
    } else {
      if (discoveryReadiness.state !== 'ready') {
        return {
          buildStatus,
          configurationStatus,
          connectionTestSupport: copyConnectionTestSupport(adapter.connectionTestSupport),
          runtimeReadiness: { state: 'unavailable', reasonCode: discoveryReadiness.reasonCode },
          surfaceAvailability: unavailableSurfaces(discoveryReadiness.reasonCode),
        }
      }
      const support = this.generationModelResolver.resolve(profile, model)
      surfaceAvailability = support.surfaces
      runtimeReadiness = support.supported && (model.mediaKind !== 'video' || support.surfaces.canvas.state === 'ready')
        ? { state: 'ready' }
        : { state: 'unavailable', reasonCode: support.reasonCode ?? 'model_runtime_unavailable' }
    }
    return {
      buildStatus,
      configurationStatus,
      connectionTestSupport: copyConnectionTestSupport(adapter.connectionTestSupport),
      runtimeReadiness,
      surfaceAvailability,
    }
  }

  protected async reconcileDefaults(catalog: ProviderConfigurationV5Catalog): Promise<ProviderConfigurationV5Catalog> {
    return { ...catalog, defaults: await this.reconciledDefaults(catalog) }
  }

  // Resolve against this read's evaluated snapshot only. Never persist an automatic
  // fallback over the user's choice during a temporary connection failure.
  private runtimeDefaults(catalog: ProviderConfigurationV5Catalog, ready: ReadonlySet<string>) {
    const defaults = { ...reconcileProviderConfigurationV5Defaults(catalog) }
    for (const key of Object.keys(defaults) as (keyof typeof defaults)[]) {
      if (!ready.has(defaults[key] ?? '')) delete defaults[key]
    }
    const legacy = catalog.mediaModelConfigs.find(model => model.id === defaults.defaultAudioModelId)
    if (legacy && isAudioAdapterId(legacy.adapterId)) {
      const intent = audioIntentForAdapter(legacy.adapterId)
      if (intent === 'music') defaults.defaultMusicModelId ??= legacy.id
      if (intent === 'speech') defaults.defaultSpeechModelId ??= legacy.id
    }
    for (const model of catalog.mediaModelConfigs) {
      if (!model.enabled || !ready.has(model.id)) continue
      if (model.mediaKind === 'text') defaults.defaultTextModelId ??= model.id
      else if (model.mediaKind === 'image') defaults.defaultImageModelId ??= model.id
      else if (model.mediaKind === 'video') defaults.defaultVideoModelId ??= model.id
      else if (isAudioAdapterId(model.adapterId)) {
        const intent = audioIntentForAdapter(model.adapterId)
        if (intent === 'speech') defaults.defaultSpeechModelId ??= model.id
        if (intent === 'music') defaults.defaultMusicModelId ??= model.id
      }
    }
    return defaults
  }

  protected async reconciledDefaults(catalog: ProviderConfigurationV5Catalog) {
    const defaults = { ...reconcileProviderConfigurationV5Defaults(catalog) }
    for (const key of [
      'defaultTextModelId',
      'defaultImageModelId',
      'defaultVideoModelId',
      'defaultAudioModelId',
      'defaultSpeechModelId',
      'defaultSoundModelId',
      'defaultMusicModelId',
      'defaultVideoToSoundModelId',
      'defaultTextToSoundModelId',
    ] as const) {
      const id = defaults[key]
      if (!id) continue
      const model = catalog.mediaModelConfigs.find((candidate) => candidate.id === id)
      if (!model) {
        delete defaults[key]
        continue
      }
      const connection = this.requireConnection(catalog, model.providerConnectionId)
      const modelProfile = this.requireProfile(catalog, connection.providerProfileId)
      const support = this.generationModelResolver.resolve(modelProfile, model)
      if (isOfficialModelRetired(modelProfile.providerDefinitionId, model.upstreamModel) || !model.enabled || !modelProfile.enabled || support.reasonCode === 'model_support_evidence_missing' || support.reasonCode === 'model_support_evidence_conflict') {
        delete defaults[key]
        continue
      }
      const discoveryResolver = this.transactionModelDiscoveryReadinessResolver.getStore() ?? this.modelDiscoveryReadinessResolver
      const discovery = discoveryResolver ? await discoveryResolver(model) : undefined
      if (discovery?.state === 'unavailable' &&
        (discovery.reasonCode === 'model_support_evidence_conflict' || discovery.reasonCode === 'model_removed')) {
        delete defaults[key]
        continue
      }
      if (model.mediaKind === 'video' && (!connection.enabled || !isRunnableVideoConnection(modelProfile, connection)))
        delete defaults[key]
    }
    return defaults
  }
}
