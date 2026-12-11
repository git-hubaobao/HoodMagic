import { useRef } from 'react'
import { releaseStagedImageReferences, stageArtifactImageReference } from '../../image/imageReferenceModel'
import {
  createImageComposerActionController,
  type ImageComposerActionController,
  type ImageReferenceReplacement,
} from './imageComposerActions'
import type { ImageComposerRuntimeDependencies } from './imageComposerRuntimeContracts'
import {
  createImageComposerCallbackGenerationGuard,
  type ImageComposerCallbackGenerationGuard,
  type ImageSubmitLifecycleController,
} from './imageSubmitLifecycle'
import {
  useImageSubmitLifecycleEffect,
  usePendingImageReferenceAcceptanceEffect,
} from './useImageComposerRuntimeEffects'
import { useImageComposerRuntimeSelection } from './useImageComposerRuntimeSelection'

export function useImageComposerRuntime(dependencies: ImageComposerRuntimeDependencies) {
  const {
    api,
    language,
    onToast,
    runtimeVideoModels,
    onConsumePendingImageReferences,
    onError,
    onImageTaskCreated,
    onRejectPendingImageReferences,
    pendingImageReferences,
    text,
    ...state
  } = dependencies
  const {
    effectiveImageProfiles,
    setImagePrompt,
    imageProviderProfileId,
    imageModelConfigId,
    imageReferences,
    setImageReferences,
    setImageSubmitting,
    setImageValidationError,
    setReferencesMustBeStagedAgain,
  } = state
  const { videoModelConfigId } = state

  const {
    enabledImageProfiles,
    enabledImageModels,
    selectedRuntimeVideoModel,
    videoSelectionInvalid,
    selectedImageEntry,
    selectedImageProvider,
    selectedImageModel,
    imageSelectionInvalid,
    maxReferenceImages,
  } = useImageComposerRuntimeSelection({
    runtimeVideoModels,
    effectiveImageProfiles,
    imageModelConfigId,
    imageProviderProfileId,
    videoModelConfigId,
  })

  const imageApiRef = useRef(api)

  imageApiRef.current = api

  const maxReferenceImagesRef = useRef(maxReferenceImages)

  maxReferenceImagesRef.current = maxReferenceImages

  const onImageTaskCreatedRef = useRef(onImageTaskCreated)

  onImageTaskCreatedRef.current = onImageTaskCreated

  const imageComposerCallbackGuardRef = useRef<ImageComposerCallbackGenerationGuard | null>(null)

  if (imageComposerCallbackGuardRef.current === null) {
    imageComposerCallbackGuardRef.current = createImageComposerCallbackGenerationGuard()
  }

  const imageComposerCallbackGuard = imageComposerCallbackGuardRef.current

  const imageComposerActionControllerRef = useRef<ImageComposerActionController | null>(null)

  if (imageComposerActionControllerRef.current === null) {
    imageComposerActionControllerRef.current = createImageComposerActionController({
      preserveDraftReferencesOnDispose: true,
      createImageTask: (request) => imageApiRef.current.createImageTask(request),
      stageArtifactReference: (artifactId) => stageArtifactImageReference(artifactId, imageApiRef.current),
      releaseReferences: (referenceIds) => releaseStagedImageReferences(referenceIds, imageApiRef.current),
      getMaxReferenceImages: () => maxReferenceImagesRef.current,
      getDraftRevision: () => state.imageDraftRevisionRef.current,
      getCallbackGeneration: () => imageComposerCallbackGuard.current(),
      isCallbackGenerationCurrent: (callbackGeneration) => imageComposerCallbackGuard.isCurrent(callbackGeneration),
      runIfCallbackGenerationCurrent: (callbackGeneration, callback) => {
        if (!imageComposerCallbackGuard.isCurrent(callbackGeneration)) return
        callback()
      },
      onReferencesChange: (items) => setImageReferences([...items]),
      onPromptChange: setImagePrompt,
      onTaskCreated: (task) => onImageTaskCreatedRef.current(task),
      onSubmittingChange: setImageSubmitting,
    })
  }

  const imageComposerActionController = imageComposerActionControllerRef.current

  imageComposerActionController.syncReferences(imageReferences)

  const pendingImageReferenceReplacementRef = useRef<Readonly<{
    replacement: ImageReferenceReplacement
    incomingReferenceIds: ReadonlySet<string>
  }> | null>(null)

  const imageSubmitSideEffectsRef = useRef({
    language,
    onError,
    onToast,
    releaseFailedMessage: text.image.releaseFailed,
    submittedMessage: text.submitted,
  })

  imageSubmitSideEffectsRef.current = {
    language,
    onError,
    onToast,
    releaseFailedMessage: text.image.releaseFailed,
    submittedMessage: text.submitted,
  }

  const imageSubmitLifecycleControllerRef = useRef<ImageSubmitLifecycleController | null>(null)

  const imageComposerCleanupGenerationRef = useRef(0)

  useImageSubmitLifecycleEffect({
    actionController: imageComposerActionController,
    callbackGuard: imageComposerCallbackGuard,
    cleanupGenerationRef: imageComposerCleanupGenerationRef,
    lifecycleControllerRef: imageSubmitLifecycleControllerRef,
    setImageValidationError,
    setReferencesMustBeStagedAgain,
    sideEffectsRef: imageSubmitSideEffectsRef,
  })

  const pendingImageReferenceKey = pendingImageReferences.map((reference) => reference.referenceId).join('\u0000')

  usePendingImageReferenceAcceptanceEffect({
    actionController: imageComposerActionController,
    effectiveImageProfiles,
    imageModelConfigId,
    maxReferenceImages,
    onConsumePendingImageReferences,
    onError,
    onRejectPendingImageReferences,
    pendingImageReferences,
    releaseFailedMessage: text.image.releaseFailed,
    setImageValidationError,
  })

  return {
    enabledImageProfiles,
    enabledImageModels,
    selectedRuntimeVideoModel,
    videoSelectionInvalid,
    selectedImageEntry,
    selectedImageProvider,
    selectedImageModel,
    imageSelectionInvalid,
    maxReferenceImages,
    imageApiRef,
    maxReferenceImagesRef,
    onImageTaskCreatedRef,
    imageComposerCallbackGuardRef,
    imageComposerCallbackGuard,
    imageComposerActionControllerRef,
    imageComposerActionController,
    pendingImageReferenceReplacementRef,
    imageSubmitSideEffectsRef,
    imageSubmitLifecycleControllerRef,
    imageComposerCleanupGenerationRef,
    pendingImageReferenceKey,
  }
}
