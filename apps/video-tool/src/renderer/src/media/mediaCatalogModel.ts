import type { VideoRatio, VideoResolution } from '@hoodmagic/video-core'

import type { ProviderRuntimeCatalogPublicDto, RendererGenerationRuntimeModelDto } from '../../../shared/video'

type RuntimeCatalogModel = RendererGenerationRuntimeModelDto
export type RuntimeCatalogSurface = 'chat' | 'canvas'

/**
 * Renderer receives the final Main-evaluated model row. It must not rebuild
 * readiness from provider, connection, credential, or adapter topology.
 */
export type FlatReadyRuntimeCatalogModel = Readonly<{
  model: RuntimeCatalogModel
}>

const isReadyRuntimeModel = (model: RuntimeCatalogModel, surface?: RuntimeCatalogSurface): boolean =>
  model.readiness === 'ready' && (surface === undefined || model.surfaces[surface] === 'ready')

export const flattenReadyRuntimeCatalogModels = (
  catalog: ProviderRuntimeCatalogPublicDto | undefined,
  mediaKind: RuntimeCatalogModel['mediaKind'],
  surface?: RuntimeCatalogSurface,
): readonly FlatReadyRuntimeCatalogModel[] =>
  catalog?.models
    .filter((model) => model.mediaKind === mediaKind && isReadyRuntimeModel(model, surface))
    .map((model) => ({ model })) ?? []

export const findReadyRuntimeCatalogModel = (
  catalog: ProviderRuntimeCatalogPublicDto | undefined,
  modelConfigId: string,
  mediaKind: RuntimeCatalogModel['mediaKind'],
  surface?: RuntimeCatalogSurface,
): FlatReadyRuntimeCatalogModel | undefined =>
  modelConfigId.trim().length === 0
    ? undefined
    : flattenReadyRuntimeCatalogModels(catalog, mediaKind, surface).find(
        (candidate) => candidate.model.modelConfigId === modelConfigId,
      )

export const runtimeCatalogDefaultModelId = (
  catalog: ProviderRuntimeCatalogPublicDto | undefined,
  mediaKind: RuntimeCatalogModel['mediaKind'],
): string => catalog?.defaults[mediaKind] ?? ''

export const hasUsableRuntimeCatalog = (catalog: ProviderRuntimeCatalogPublicDto | undefined): boolean =>
  catalog?.models.some((model) => isReadyRuntimeModel(model)) === true

export type RuntimeCatalogVideoCapabilities = Readonly<{
  supportsDraft?: boolean
  supportsProviderResources?: boolean
  supportsContextInterpretation?: boolean
  supportsEditSession?: boolean
  preferredInputLibrary?: 'local' | 'public_url'
  parameterPolicies?: Readonly<Partial<Record<import('@hoodmagic/video-core').VideoGenerationMode, import('../../../shared/providerConfigurationV5Contracts').VideoOperationParameterPolicy>>>
  operations?: import('../components/generation/videoOperationModel').VideoOperationProjection['operations']
  annotationEditing?: boolean
  outputFormats?: readonly ('mp4' | 'mov')[]
  inputRules?: import('@hoodmagic/video-core').VideoModelInputRules
  model: string
  supportedResolutions: readonly VideoResolution[]
  supportedRatios: readonly VideoRatio[]
  durationMin: number
  durationMax: number
  allowSmartDuration: boolean
  supportsSeed?: boolean
  supportsWatermark?: boolean
  supportsCameraFixed?: boolean
  supportsAudio: boolean
  supportsWebSearch: boolean
  supportsLastFrame: boolean
  supportsOmniReference: boolean
  supportsFirstFrame: boolean
  supportsFirstLastFrame: boolean
}>

export const runtimeCatalogVideoCapabilities = (
  flat: FlatReadyRuntimeCatalogModel,
): RuntimeCatalogVideoCapabilities | undefined => {
  if (flat.model.mediaKind !== 'video') return undefined
  const values = flat.model.capabilities
  return {
    model: flat.model.display.modelLabel,
    ...(values.parameterPolicies ? { parameterPolicies: values.parameterPolicies } : {}),
    ...(values.preferredInputLibrary ? { preferredInputLibrary: values.preferredInputLibrary } : {}),
    supportsDraft: values.supportsDraft === true,
    supportsProviderResources: values.supportsProviderResources === true,
    supportsContextInterpretation: values.supportsContextInterpretation === true,
    supportsEditSession: values.supportsEditSession === true,
    ...('operations' in values
      ? {
          operations:
            values.operations as import('../components/generation/videoOperationModel').VideoOperationProjection['operations'],
        }
      : {}),
    annotationEditing: values.annotationEditing === true,
    ...('outputFormats' in values ? { outputFormats: values.outputFormats as readonly ('mp4' | 'mov')[] } : {}),
    ...(values.inputRules ? { inputRules: values.inputRules } : {}),
    supportedResolutions: values.supportedResolutions,
    supportedRatios: values.supportedRatios,
    durationMin: values.durationMin,
    durationMax: values.durationMax,
    allowSmartDuration: values.allowSmartDuration,
    supportsAudio: values.supportsAudio,
    supportsSeed: values.supportsSeed ?? false,
    supportsWatermark: values.supportsWatermark ?? false,
    supportsCameraFixed: values.supportsCameraFixed ?? false,
    supportsWebSearch: values.supportsWebSearch,
    supportsLastFrame: values.supportsLastFrame,
    supportsOmniReference: values.supportsOmniReference,
    supportsFirstFrame: values.supportsFirstFrame,
    supportsFirstLastFrame: values.supportsFirstLastFrame,
  }
}
