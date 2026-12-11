import { projectVideoOperations } from '../../media/registry/videoOperationProjection'
import { getVideoModelInputRules } from '@hoodmagic/video-core'
import { supportsVideoAnnotationEditing } from './video/VideoAnnotationPreparation'
import { audioIntentForAdapter, isAudioAdapterId } from './audio/AudioProviderAdapter'
import type { GenerationModelCapabilities } from '@hoodmagic/generation-core'
import type { CanvasCatalogModelCapability, CanvasGenerationNode, CanvasMediaKind } from '@hoodmagic/video-core'
import { resolveMainImageSizingCapabilities } from '../../media/imageSizingCapabilities'
import { resolveTextInputPolicy } from '../../media/textModelCapabilities'
import type { TextInputPolicyPublicDto } from '../../../shared/textInputPolicy'
import type { ProviderConfigurationV5RuntimeCatalogPublicDto } from '../../media/mediaConfigurationV5Service'
import { createMainImageExecutionConfiguration } from './image/ImageGenerationRequestPreparerSnapshot'

type RuntimeCatalogProfile = ProviderConfigurationV5RuntimeCatalogPublicDto['providerProfiles'][number]
type RuntimeCatalogConnection = ProviderConfigurationV5RuntimeCatalogPublicDto['providerConnections'][number]
type RuntimeCatalogModel = ProviderConfigurationV5RuntimeCatalogPublicDto['mediaModelConfigs'][number]
type RuntimeCatalogRetiredBinding = ProviderConfigurationV5RuntimeCatalogPublicDto['retiredModelBindings'][number]

/** Local extension until the workflow owner projects the same safe policy. */
export type ResolvedCanvasCatalogModelCapability = CanvasCatalogModelCapability & Readonly<{
  textInputPolicy?: TextInputPolicyPublicDto
}>

type ConfiguredRuntimeCatalogModel = Readonly<{
  profile: RuntimeCatalogProfile
  connection: RuntimeCatalogConnection
  model: RuntimeCatalogModel
}>

export type PersistedGenerationModelIdentity = Readonly<{
  mediaKind: CanvasMediaKind
  providerId: string
  modelId: string
  modelConfigId?: string
}>

const booleanCapability = (values: Readonly<Record<string, unknown>>, key: string): boolean => values[key] === true

const nonNegativeIntegerCapability = (values: Readonly<Record<string, unknown>>, key: string): number => {
  const value = values[key]
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0
}

const isRuntimeReady = (model: RuntimeCatalogModel): boolean =>
  model.enabled &&
  model.buildStatus.state === 'supported' &&
  model.configurationStatus.state === 'complete' &&
  model.runtimeReadiness.state === 'ready' &&
  (model.surfaceAvailability === undefined || model.surfaceAvailability.canvas.state === 'ready')

const isConnectionReady = (connection: RuntimeCatalogConnection): boolean =>
  connection.enabled &&
  connection.endpoint.status === 'configured' &&
  connection.credential.complete &&
  connection.credential.usable &&
  connection.configurationStatus.state === 'complete'

const readyConfiguredModels = (
  catalog: ProviderConfigurationV5RuntimeCatalogPublicDto,
): readonly ConfiguredRuntimeCatalogModel[] => {
  const profiles = new Map(catalog.providerProfiles.map((profile) => [profile.id, profile]))
  const connections = new Map(catalog.providerConnections.map((connection) => [connection.id, connection]))
  const result: ConfiguredRuntimeCatalogModel[] = []
  for (const model of catalog.mediaModelConfigs) {
    if (!isRuntimeReady(model)) continue
    const connection = connections.get(model.providerConnectionId)
    if (!connection || !isConnectionReady(connection)) continue
    const profile = profiles.get(connection.providerProfileId)
    if (!profile || !profile.enabled) continue
    result.push({ profile, connection, model })
  }
  return result
}

const selectedVideoModel = (
  node: Extract<CanvasGenerationNode, { type: 'video_generation' }>,
  configured: readonly ConfiguredRuntimeCatalogModel[],
): ConfiguredRuntimeCatalogModel | undefined => {
  const modelConfigId = node.data.modelConfigId
  if (!modelConfigId?.trim()) return undefined
  const matches = configured.filter(
    (candidate) =>
      candidate.model.mediaKind === 'video' &&
      candidate.model.id === modelConfigId &&
      // New V5 nodes may retain a profile id in the compatibility provider
      // field. Historical provider-definition names do not scope the V5 id.
      (!node.data.provider ||
        !configured.some((entry) => entry.profile.id === node.data.provider) ||
        candidate.profile.id === node.data.provider),
  )
  return matches.length === 1 ? matches[0] : undefined
}

const selectedNodeModel = (
  node: CanvasGenerationNode,
  configured: readonly ConfiguredRuntimeCatalogModel[],
): ConfiguredRuntimeCatalogModel | undefined => {
  if (node.type === 'image_generation') {
    const modelConfigId = node.data.modelConfigId
    if (!modelConfigId?.trim()) return undefined
    const matches = configured.filter(
      (candidate) => candidate.model.mediaKind === 'image' && candidate.model.id === modelConfigId,
    )
    return matches.length === 1 ? matches[0] : undefined
  }
  if (node.type === 'video_generation') return selectedVideoModel(node, configured)

  const mediaKind = node.type === 'text_generation' ? 'text' : 'audio'
  const modelConfigId = node.data.modelConfigId
  if (!modelConfigId?.trim()) return undefined
  const matches = configured.filter(
    (candidate) => candidate.model.mediaKind === mediaKind && candidate.model.id === modelConfigId &&
      (node.type !== 'audio_generation' || (isAudioAdapterId(candidate.model.adapterId) &&
        (node.data.audioIntent === undefined || node.data.audioIntent === audioIntentForAdapter(candidate.model.adapterId)))),
  )
  return matches.length === 1 ? matches[0] : undefined
}

const retiredBindingForNode = (
  node: CanvasGenerationNode,
  catalog: ProviderConfigurationV5RuntimeCatalogPublicDto,
): RuntimeCatalogRetiredBinding | undefined => {
  const mediaKind = node.type === 'video_generation' ? 'video' : node.type === 'audio_generation' ? 'audio' : undefined
  const modelConfigId = node.data.modelConfigId
  if (!mediaKind || !modelConfigId?.trim()) return undefined
  return catalog.retiredModelBindings.find(
    (binding) => binding.mediaKind === mediaKind && binding.modelConfigId === modelConfigId,
  )
}

const retiredCapability = (
  node: CanvasGenerationNode,
  binding: RuntimeCatalogRetiredBinding,
): CanvasCatalogModelCapability => ({
  providerId:
    node.type === 'image_generation'
      ? node.data.providerProfileId
      : node.type === 'video_generation'
        ? (node.data.provider ?? 'retired')
        : node.data.providerId,
  modelId:
    node.type === 'video_generation'
      ? (node.data.model ?? binding.label)
      : node.type === 'audio_generation' || node.type === 'text_generation'
        ? node.data.model
        : binding.label,
  modelConfigId: binding.modelConfigId,
  outputMediaKind: binding.mediaKind,
  acceptedInputMediaKinds: [],
  executionConfiguration: Object.freeze({
    state: 'retired',
    reasonCode: binding.reasonCode,
    modelConfigId: binding.modelConfigId,
  }),
})

const promptMaterialMentionDialectFor = (
  model: RuntimeCatalogModel,
): CanvasCatalogModelCapability['promptMaterialMentionDialect'] | undefined => {
  if (model.mediaKind === 'video' && booleanCapability(model.capabilityValues, 'supportsOmniReference')) {
    if (model.adapterId === 'bailian.wan') return 'bailian_material'
    return 'seedance_at_material'
  }
  if (model.mediaKind === 'audio' && model.capabilityValues.operation === 'audio_generation') {
    return 'ordered_audio_mentions'
  }
  return undefined
}

const acceptedInputMediaKindsFor = (model: RuntimeCatalogModel): readonly Exclude<CanvasMediaKind, 'text'>[] => {
  if (model.mediaKind === 'text')
    return (model.textInputPolicy ?? resolveTextInputPolicy(model.upstreamModel, model.capabilityValues, {
      adapterId: model.adapterId,
      basicCompatible: model.textCompatibility === 'unverified',
    })).acceptedMediaKinds
  if (model.mediaKind === 'image') return booleanCapability(model.capabilityValues, 'referenceImage') ? ['image'] : []
  if (model.mediaKind === 'video') {
    if (booleanCapability(model.capabilityValues, 'supportsOmniReference')) return ['image', 'video', 'audio']
    if (booleanCapability(model.capabilityValues, 'supportsAvatar')) return ['image', 'audio']
    if (booleanCapability(model.capabilityValues, 'supportsLipSync')) return ['video', 'audio']
    if (booleanCapability(model.capabilityValues, 'supportsMotionControl')) return ['image', 'video']
    if (booleanCapability(model.capabilityValues, 'supportsEdit') || booleanCapability(model.capabilityValues, 'supportsExtend')) return ['image', 'video']
    return booleanCapability(model.capabilityValues, 'supportsFirstFrame') ||
      booleanCapability(model.capabilityValues, 'supportsFirstLastFrame')
      ? ['image']
      : []
  }

  const accepted: Exclude<CanvasMediaKind, 'text'>[] = []
  if (nonNegativeIntegerCapability(model.capabilityValues, 'maxImageReferences') > 0) accepted.push('image')
  if (nonNegativeIntegerCapability(model.capabilityValues, 'maxAudioReferences') > 0) accepted.push('audio')
  if (nonNegativeIntegerCapability(model.capabilityValues, 'maxVideoReferences') > 0) accepted.push('video')
  return accepted
}

const projectConfiguredModel = ({
  connection,
  model,
  profile,
}: ConfiguredRuntimeCatalogModel): ResolvedCanvasCatalogModelCapability => {
  const textInputPolicy = model.mediaKind === 'text'
    ? model.textInputPolicy ?? resolveTextInputPolicy(model.upstreamModel, model.capabilityValues, {
      adapterId: model.adapterId,
      protocol: model.capabilityValues.protocol === 'responses' ? 'responses' : 'chat-completions',
      basicCompatible: model.textCompatibility === 'unverified',
    }) : undefined
  const imageSizing =
    model.mediaKind === 'image'
      ? resolveMainImageSizingCapabilities(model.capabilityValues, model.adapterId, model.upstreamModel)
      : undefined
  const executionConfiguration =
    model.mediaKind === 'audio'
      ? Object.freeze({
          modelConfigId: model.id,
          providerConnectionId: connection.id,
          adapterId: model.adapterId,
          contractVersion: model.contractVersion,
          upstreamModel: model.upstreamModel,
          capabilities: model.capabilityValues,
        })
      : model.mediaKind === 'text'
        ? Object.freeze({
            providerId: profile.id,
            model: model.upstreamModel,
            modelConfigId: model.id,
            providerProfileId: profile.id,
            providerConnectionId: connection.id,
            adapterId: model.adapterId,
            contractVersion: model.contractVersion,
            upstreamModel: model.upstreamModel,
            ...(textInputPolicy ? { textInputPolicy } : {}),
          })
        : model.mediaKind === 'image'
          ? createMainImageExecutionConfiguration({
              providerProfileId: profile.id,
              modelConfigId: model.id,
              providerConnectionId: connection.id,
              adapterId: model.adapterId,
              contractVersion: model.contractVersion,
              upstreamModel: model.upstreamModel,
              capabilitySchemaId: model.capabilitySchemaId,
              capabilityValues: model.capabilityValues,
            })
          : undefined

  const promptMaterialMentionDialect = promptMaterialMentionDialectFor(model)
  return {
    providerId: profile.id,
    modelId: model.upstreamModel,
    modelConfigId: model.id,
    outputMediaKind: model.mediaKind,
    ...(textInputPolicy ? { textInputPolicy } : {}),
    ...(model.mediaKind === 'video' ? { annotationEditing: supportsVideoAnnotationEditing(model), videoOperations: projectVideoOperations(model, profile.providerDefinitionId), videoInputRules: getVideoModelInputRules(model.upstreamModel) } : {}),
    ...(model.mediaKind === 'video' && profile.providerDefinitionId === 'bailian' && model.adapterId === 'bailian.wan' && ['wan2.7-r2v','wan2.7-r2v-2026-06-12'].includes(model.upstreamModel) ? { videoFirstFrameRatio: 'adaptive' as const } : {}),
    ...(model.mediaKind === 'video' && profile.providerDefinitionId === 'bailian' && model.adapterId === 'bailian.wan' && ['video-style-transform','emoji-v1','emo-v1','liveportrait','animate-anyone-gen2'].includes(model.upstreamModel) ? { videoPromptRequirement: 'none' as const } : {}),
    acceptedInputMediaKinds: acceptedInputMediaKindsFor(model),
    ...(promptMaterialMentionDialect ? { promptMaterialMentionDialect } : {}),
    ...(imageSizing?.ok ? { imageSizing: imageSizing.value } : {}),
    ...(model.mediaKind === 'image' && model.adapterId === 'kling.image-expand' && model.upstreamModel === 'image-expand' ? { imagePromptRequirement: 'optional' as const } : {}),
    ...(model.mediaKind === 'image' && model.adapterId === 'kling.subject-completion' && model.upstreamModel === 'subject-completion' ? { imagePromptRequirement: 'none' as const } : {}),
    ...(model.mediaKind === 'image' && model.adapterId === 'volcengine.ark-images' && ['doubao-seedream-5-0-pro-260628', 'doubao-seedream-5-0-flash-260915'].includes(model.upstreamModel) ? { imageLayerDecomposition: true } : {}),
    ...(executionConfiguration ? { executionConfiguration } : {}),
  }
}

export const resolveGenerationCatalogCapability = (
  node: CanvasGenerationNode,
  catalog: ProviderConfigurationV5RuntimeCatalogPublicDto,
): ResolvedCanvasCatalogModelCapability | undefined => {
  const ready = readyConfiguredModels(catalog)
  const configured = selectedNodeModel(node, ready)
  if (configured) {
    const capability = projectConfiguredModel(configured)
    if (node.type === 'text_generation' && node.data.audioContextProcessing?.mode === 'transcription-required') {
      const service = ready.find(item => item.model.id === node.data.audioContextProcessing?.transcriptionModelConfigId && item.model.mediaKind === 'text')
      const servicePolicy = service ? projectConfiguredModel(service).textInputPolicy : undefined
      // This admits a Main-validated speech dependency to graph compilation.
      // The target model's native input policy remains unchanged.
      if (servicePolicy?.audio.mode === 'native' && !capability.acceptedInputMediaKinds.includes('audio'))
        return { ...capability, acceptedInputMediaKinds: [...capability.acceptedInputMediaKinds, 'audio'] }
    }
    return capability
  }
  const retired = retiredBindingForNode(node, catalog)
  return retired ? retiredCapability(node, retired) : undefined
}

export const resolveGenerationCatalogCapabilityForIdentity = (
  identity: PersistedGenerationModelIdentity,
  catalog: ProviderConfigurationV5RuntimeCatalogPublicDto,
): ResolvedCanvasCatalogModelCapability | undefined => {
  const configured = readyConfiguredModels(catalog).filter(
    (candidate) =>
      candidate.profile.id === identity.providerId &&
      candidate.model.mediaKind === identity.mediaKind &&
      candidate.model.upstreamModel === identity.modelId &&
      (identity.modelConfigId === undefined || candidate.model.id === identity.modelConfigId),
  )
  const [configuredModel] = configured
  if (configured.length === 1 && configuredModel) return projectConfiguredModel(configuredModel)
  const retired =
    identity.modelConfigId === undefined
      ? undefined
      : catalog.retiredModelBindings.find(
          (binding) => binding.modelConfigId === identity.modelConfigId && binding.mediaKind === identity.mediaKind,
        )
  if (!retired) return undefined
  return {
    providerId: identity.providerId,
    modelId: identity.modelId,
    modelConfigId: retired.modelConfigId,
    outputMediaKind: retired.mediaKind,
    acceptedInputMediaKinds: [],
    executionConfiguration: Object.freeze({
      state: 'retired',
      reasonCode: retired.reasonCode,
      modelConfigId: retired.modelConfigId,
    }),
  }
}

/**
 * Compatibility path for runtimes that do not expose a persisted catalog.
 * It derives a narrow catalog-shaped capability strictly from the registered
 * executor and the durable graph node identity.
 */
export const fallbackCatalogCapability = (
  node: CanvasGenerationNode,
  capabilities: GenerationModelCapabilities,
): CanvasCatalogModelCapability | undefined => {
  if (node.type === 'image_generation') {
    return {
      providerId: node.data.providerProfileId,
      modelId: node.data.modelConfigId,
      modelConfigId: node.data.modelConfigId,
      outputMediaKind: 'image',
      acceptedInputMediaKinds: capabilities.acceptedInputMedia.filter(
        (kind): kind is Exclude<CanvasMediaKind, 'text'> => kind !== 'text',
      ),
    }
  }
  const providerId = node.type === 'video_generation' ? node.data.provider : node.data.providerId
  const modelId = node.data.model
  const modelConfigId = node.type === 'video_generation' ? node.data.modelConfigId : node.data.modelConfigId
  if (!providerId || !modelId || !modelConfigId?.trim()) return undefined
  return {
    providerId,
    modelId,
    modelConfigId,
    outputMediaKind: node.type.replace('_generation', '') as CanvasMediaKind,
    acceptedInputMediaKinds: capabilities.acceptedInputMedia.filter(
      (kind): kind is Exclude<CanvasMediaKind, 'text'> => kind !== 'text',
    ),
  }
}
