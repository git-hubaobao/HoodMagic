import { useMemo } from 'react'
import type { flattenReadyRuntimeCatalogModels } from '../../media/mediaCatalogModel'
import type { useImageComposerState } from './useImageComposerState'

type ImageComposerState = ReturnType<typeof useImageComposerState>

type SelectionDependencies = Readonly<{
  runtimeVideoModels: ReturnType<typeof flattenReadyRuntimeCatalogModels>
  effectiveImageProfiles: ImageComposerState['effectiveImageProfiles']
  imageModelConfigId: string
  imageProviderProfileId: string
  videoModelConfigId: string
}>

export const useImageComposerRuntimeSelection = ({
  runtimeVideoModels,
  effectiveImageProfiles,
  imageModelConfigId,
  imageProviderProfileId,
  videoModelConfigId,
}: SelectionDependencies) => {
  const enabledImageProfiles = useMemo(
    () => effectiveImageProfiles.filter((profile) => profile.enabled),
    [effectiveImageProfiles],
  )
  const enabledImageModels = useMemo(
    () => enabledImageProfiles.flatMap((profile) => profile.models.map((model) => ({ profile, model }))),
    [enabledImageProfiles],
  )
  const selectedRuntimeVideoModel = runtimeVideoModels.find((entry) => entry.model.modelConfigId === videoModelConfigId)
  const selectedImageEntry = enabledImageModels.find((entry) => entry.model.id === imageModelConfigId)
  const selectedImageProvider =
    selectedImageEntry?.profile ?? enabledImageProfiles.find((profile) => profile.id === imageProviderProfileId)
  const selectedImageModel = selectedImageEntry?.model

  return {
    enabledImageProfiles,
    enabledImageModels,
    selectedRuntimeVideoModel,
    videoSelectionInvalid: selectedRuntimeVideoModel === undefined,
    selectedImageEntry,
    selectedImageProvider,
    selectedImageModel,
    imageSelectionInvalid:
      selectedImageProvider === undefined || !selectedImageProvider.enabled || selectedImageModel === undefined,
    maxReferenceImages: selectedImageModel?.maxReferenceImages ?? 0,
  }
}
