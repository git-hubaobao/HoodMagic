import type { VideoToolSettings } from '@hoodmagic/storage'
import { useMemo } from 'react'
import type { ProviderRuntimeCatalogPublicDto } from '../../../../../shared/video'
import type {
  WorkflowImageModelOption,
  WorkflowTextModelOption,
  WorkflowVideoModelOption,
} from '../../../components/workflow/WorkflowNodeComponents'
import { flattenReadyRuntimeCatalogModels, runtimeCatalogVideoCapabilities } from '../../../media/mediaCatalogModel'
import { canvasVideoDefaults } from '../CanvasVideoDefaults'

export { normalizeVideoNodeParameters } from '../../../workflow/mediaModelCapabilities'

export const useCanvasModelOptions = (
  _settings: VideoToolSettings,
  providerRuntimeCatalog: ProviderRuntimeCatalogPublicDto,
) => {
  const textModelOptions = useMemo<readonly WorkflowTextModelOption[]>(
    () =>
      flattenReadyRuntimeCatalogModels(providerRuntimeCatalog, 'text', 'canvas').flatMap(({ model }) =>
        model.mediaKind === 'text'
          ? [
              {
                id: model.modelConfigId,
                label: model.display.modelLabel,
                menuLabel: `${model.display.groupLabel} · ${model.display.modelLabel}`,
                model: model.display.modelLabel,
                providerId: '',
                supportsImageInput: model.capabilities.supportsImageInput,
                ...(model.capabilities.inputPolicy ? { inputPolicy: model.capabilities.inputPolicy } : {}),
              },
            ]
          : [],
      ),
    [providerRuntimeCatalog],
  )

  const imageModelOptions = useMemo<readonly WorkflowImageModelOption[]>(
    () =>
      flattenReadyRuntimeCatalogModels(providerRuntimeCatalog, 'image', 'canvas').flatMap(({ model }) =>
        model.mediaKind === 'image'
          ? [
              {
                id: model.modelConfigId,
                label: model.display.modelLabel,
                menuLabel: `${model.display.groupLabel} · ${model.display.modelLabel}`,
                providerProfileId: '',
                supportedSizes: model.capabilities.supportedSizes,
                ...(model.capabilities.sizeSelections ? { sizeSelections: model.capabilities.sizeSelections } : {}),
                ...(model.capabilities.defaultSize2k === undefined
                  ? {}
                  : { defaultSize2k: model.capabilities.defaultSize2k }),
                ...(model.capabilities.defaultSize4k === undefined
                  ? {}
                  : { defaultSize4k: model.capabilities.defaultSize4k }),
                supportedQualities: model.capabilities.supportedQualities,
                supportedFormats: model.capabilities.supportedFormats,
                supportsReferenceImages: model.capabilities.referenceImage,
                ...(model.capabilities.sourceDefinedOutput ? { sourceDefinedOutput: true } : {}),
      ...(model.capabilities.promptRequirement ? { promptRequirement: model.capabilities.promptRequirement } : {}),
      ...(model.capabilities.advancedOptions ? { advancedOptions: model.capabilities.advancedOptions } : {}),
                maxReferenceImages: model.capabilities.maxReferenceImages,
                maxOutputCount: model.capabilities.maxOutputCount,
              },
            ]
          : [],
      ),
    [providerRuntimeCatalog],
  )

  const videoModelOptions = useMemo<readonly WorkflowVideoModelOption[]>(
    () =>
      flattenReadyRuntimeCatalogModels(providerRuntimeCatalog, 'video', 'canvas').flatMap((flat) => {
        const capabilities = runtimeCatalogVideoCapabilities(flat)
        if (!capabilities) return []
        return [
          {
            id: flat.model.modelConfigId,
            label: flat.model.display.modelLabel,
            menuLabel: `${flat.model.display.groupLabel} · ${flat.model.display.modelLabel}`,
            model: capabilities.model,
            ...(capabilities.parameterPolicies ? { parameterPolicies: capabilities.parameterPolicies } : {}),
            ...(capabilities.preferredInputLibrary ? { preferredInputLibrary: capabilities.preferredInputLibrary } : {}),
            supportsDraft: capabilities.supportsDraft === true,
            supportsProviderResources: capabilities.supportsProviderResources === true,
            supportsContextInterpretation: capabilities.supportsContextInterpretation === true,
            supportsEditSession: capabilities.supportsEditSession === true,
            ...(capabilities.inputRules ? { inputRules: capabilities.inputRules } : {}),
            operations: capabilities.operations,
            annotationEditing: capabilities.annotationEditing === true,
            ...(capabilities.outputFormats ? { outputFormats: capabilities.outputFormats } : {}),
            supportedResolutions: capabilities.supportedResolutions,
            supportedRatios: capabilities.supportedRatios,
            durationMin: capabilities.durationMin,
            durationMax: capabilities.durationMax,
            allowSmartDuration: capabilities.allowSmartDuration,
            supportsAudio: capabilities.supportsAudio,
            supportsWatermark: capabilities.supportsWatermark ?? false,
            supportsWebSearch: capabilities.supportsWebSearch,
            supportsLastFrame: capabilities.supportsLastFrame,
            supportsSeed: capabilities.supportsSeed ?? false,
            supportsOmniReference: capabilities.supportsOmniReference,
            supportsFirstFrame: capabilities.supportsFirstFrame,
            supportsFirstLastFrame: capabilities.supportsFirstLastFrame,
          },
        ]
      }),
    [providerRuntimeCatalog],
  )

  return useMemo(
    () => ({
      imageModelOptions,
      textModelOptions,
      videoModelOptions,
      videoDefaults: canvasVideoDefaults,
    }),
    [imageModelOptions, textModelOptions, videoModelOptions],
  )
}
