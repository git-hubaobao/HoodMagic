import { specializedVideoIssue } from '../../components/generation/specializedVideoReadiness'
import { type flattenReadyRuntimeCatalogModels, runtimeCatalogVideoCapabilities } from '../../media/mediaCatalogModel'
import type { useImageComposerRuntime } from './useImageComposerRuntime'
import type { useImageComposerState } from './useImageComposerState'
import type { useVideoComposerState } from './useVideoComposerState'
import {
  FIXED_VIDEO_DURATIONS,
  FIXED_VIDEO_RATIOS,
  FIXED_VIDEO_RESOLUTIONS,
  videoMaterialIssue,
  videoModeSupported,
} from './videoGenerationModel'

export function buildGenerationDerivedState(
  state: ReturnType<typeof useImageComposerState> &
    ReturnType<typeof useVideoComposerState> &
    ReturnType<typeof useImageComposerRuntime> &
    Readonly<{ runtimeVideoModels: ReturnType<typeof flattenReadyRuntimeCatalogModels> }>,
) {
  const {
    prompt,
    imagePrompt,
    imageModelConfigId,
    imageSubmitting,
    videoModelConfigId,
    submitting,
    enabledImageModels,
    selectedRuntimeVideoModel,
    videoSelectionInvalid,
    imageSelectionInvalid,
    runtimeVideoModels,
  } = state

  const imageModelOptions = [
    ...enabledImageModels.map(({ model: candidate, profile }) => ({
      value: candidate.id,
      label: candidate.label,
      menuLabel: `${candidate.label} · ${profile.name}`,
    })),
  ]

  const imageModelSelectionValue = enabledImageModels.some((candidate) => candidate.model.id === imageModelConfigId)
    ? imageModelConfigId
    : ''

  const imageModelSelectOptions =
    imageModelSelectionValue.length > 0
      ? imageModelOptions
      : [{ value: '', label: '-', disabled: true }, ...imageModelOptions]

  const selectedVideoCapabilities = selectedRuntimeVideoModel
    ? runtimeCatalogVideoCapabilities(selectedRuntimeVideoModel)
    : undefined

  const parameterPolicy = selectedVideoCapabilities?.parameterPolicies?.[state.videoGenerationMode]
  const videoResolutionOptions = parameterPolicy?.resolutionOptions ? [...parameterPolicy.resolutionOptions] : FIXED_VIDEO_RESOLUTIONS.filter(
    (value) => !['768p', '2k'].includes(value) || selectedVideoCapabilities?.supportedResolutions.includes(value),
  )

  const frameAdaptive =
    selectedVideoCapabilities?.inputRules?.frameRatioAdaptive &&
    ['first_frame', 'first_last_frame'].includes(state.videoGenerationMode)
  const videoRatioOptions = frameAdaptive
    ? ['adaptive' as const]
    : FIXED_VIDEO_RATIOS.filter(
        (ratio) =>
          ratio !== 'adaptive' ||
          state.videoGenerationMode !== 'text_only' ||
          selectedVideoCapabilities?.inputRules?.textRatioAdaptive !== false,
      )

  const videoDurationOptions = selectedVideoCapabilities
    ? [
        ...(selectedVideoCapabilities.allowSmartDuration ? [-1] : []),
        ...Array.from(
          { length: selectedVideoCapabilities.durationMax - selectedVideoCapabilities.durationMin + 1 },
          (_, index) => selectedVideoCapabilities.durationMin + index,
        ),
      ]
    : FIXED_VIDEO_DURATIONS

  const videoModelOptions = runtimeVideoModels.map(({ model: item }) => ({
    value: item.modelConfigId,
    label: item.display.modelLabel,
    menuLabel: `${item.display.modelLabel} · ${item.display.groupLabel}`,
  }))

  const rawVideoModelSelection = videoModelConfigId

  const videoModelSelectionValue = videoModelOptions.some((item) => item.value === rawVideoModelSelection)
    ? rawVideoModelSelection
    : ''

  const videoModelSelectOptions =
    videoModelSelectionValue.length > 0
      ? videoModelOptions
      : [{ value: '', label: '-', disabled: true }, ...videoModelOptions]

  const videoAgentTemplate = parameterPolicy?.videoAgentTemplates?.find(template => template.id === state.specializedVideoParameters?.minimax?.videoAgent?.templateId)
  const videoReadinessIssue =
    videoSelectionInvalid || !selectedVideoCapabilities
      ? 'configuration'
      : !videoModeSupported(state.videoGenerationMode, selectedVideoCapabilities)
        ? 'model'
        : videoAgentTemplate?.requiresText && !prompt.trim() ? 'prompt'
        : videoAgentTemplate && state.videoGenerationMode === 'text_only' && state.selectedMedia.length > 0 ? 'roles'
        : state.specializedVideoParameters?.providerResources?.length && (!selectedVideoCapabilities.supportsProviderResources || state.videoGenerationMode !== 'reference')
          ? 'provider_resources'
        : state.videoGenerationMode === 'reference' && parameterPolicy?.klingParameters?.includes('multiShot') && state.selectedMedia.some(media => media.type === 'Video') && (state.specializedVideoParameters?.kling?.multiShot !== true || state.specializedVideoParameters?.kling?.audio !== 'off') ? 'kling_reference_video'
        : specializedVideoIssue(state.videoGenerationMode, state.specializedVideoParameters ?? {}, parameterPolicy, selectedVideoCapabilities.supportsDraft === true, selectedVideoCapabilities.supportsProviderResources === true, selectedVideoCapabilities.supportsEditSession === true) ?? ((parameterPolicy?.resolutionSource !== 'source' && !(parameterPolicy?.resolutionOptions ?? selectedVideoCapabilities.supportedResolutions).includes(state.resolution)) ||
            (parameterPolicy?.ratioSource !== 'source' && !selectedVideoCapabilities.supportedRatios.includes(state.ratio)) ||
            (frameAdaptive && state.ratio !== 'adaptive') ||
            (state.videoGenerationMode === 'text_only' &&
              state.ratio === 'adaptive' &&
              selectedVideoCapabilities.inputRules?.textRatioAdaptive === false) ||
            ((!parameterPolicy || parameterPolicy.durationSource === 'user') && !(parameterPolicy?.durationOptions ?? videoDurationOptions).includes(Number(state.duration)))
          ? 'parameters'
          : state.seed.trim() &&
              (!selectedVideoCapabilities.supportsSeed ||
                !Number.isInteger(Number(state.seed)) ||
                Number(state.seed) < -1 ||
                Number(state.seed) > 4294967295)
            ? 'seed'
            : state.videoGenerationMode === 'reference' &&
                state.selectedMedia.length === 0 &&
                state.videoAttachments?.length === 1 &&
                !state.uploadingLocal &&
                (state.videoAttachments[0]?.kind === 'web_link'
                  ? selectedVideoCapabilities.inputRules?.supportsWebAttachments
                  : selectedVideoCapabilities.inputRules?.supportsDocumentAttachments)
              ? undefined
              : videoMaterialIssue(
                  state.videoGenerationMode,
                  state.selectedMedia,
                  prompt,
                  state.uploadingLocal,
                  selectedVideoCapabilities?.inputRules,
                  [...(state.specializedVideoParameters?.providerResources ?? []), ...(state.specializedVideoParameters?.officialRegistrations ?? [])],
                  parameterPolicy?.klingParameters?.includes('elements') ? state.specializedVideoParameters?.kling?.elements?.length ?? 0 : 0,
                ))
  const canSubmit = !videoReadinessIssue && !submitting && !videoSelectionInvalid

  const layerPromptOptional = state.imageAdvancedOptions?.layerDecomposition === true && state.imageReferences.length === 1 && state.selectedImageModel?.advancedOptions?.reference.includes('layerDecomposition') === true
  const servicePromptOptional = state.imageReferences.length === 1 && (state.selectedImageModel?.promptRequirement === 'optional' || state.selectedImageModel?.promptRequirement === 'none')
  const promptAllowed = state.selectedImageModel?.promptRequirement !== 'none' || imagePrompt.trim().length === 0
  const canSubmitImage = promptAllowed && (imagePrompt.trim().length > 0 || layerPromptOptional || servicePromptOptional) && !imageSubmitting && !imageSelectionInvalid

  return {
    imageModelOptions,
    imageModelSelectionValue,
    imageModelSelectOptions,
    selectedVideoCapabilities,
    videoResolutionOptions,
    videoRatioOptions,
    videoDurationOptions,
    videoModelOptions,
    rawVideoModelSelection,
    videoModelSelectionValue,
    videoModelSelectOptions,
    videoReadinessIssue,
    canSubmit,
    canSubmitImage,
  }
}
