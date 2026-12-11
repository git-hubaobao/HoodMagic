import { useEffect } from 'react'
import { rendererErrorMessage } from '../../i18n'
import type { StagedReferenceTrayItem } from '../../image/imageReferenceModel'
import type { GenerateViewProps } from './generateViewContracts'
import type { ImageComposerActionController } from './imageComposerActions'
import { shouldDeferPendingImageReferenceAcceptance } from './imageGenerationModel'
import {
  createImageSubmitLifecycleController,
  type ImageComposerCallbackGenerationGuard,
  type ImageSubmitLifecycleController,
} from './imageSubmitLifecycle'
import type { useImageComposerState } from './useImageComposerState'

type MutableValueRef<T> = { current: T }
type ImageComposerState = ReturnType<typeof useImageComposerState>

type ImageSubmitSideEffects = Readonly<{
  language: GenerateViewProps['language']
  onError: GenerateViewProps['onError']
  onToast: GenerateViewProps['onToast']
  releaseFailedMessage: string
  submittedMessage: string
}>

export const useImageSubmitLifecycleEffect = ({
  actionController,
  callbackGuard,
  cleanupGenerationRef,
  lifecycleControllerRef,
  setImageValidationError,
  setReferencesMustBeStagedAgain,
  sideEffectsRef,
}: Readonly<{
  actionController: ImageComposerActionController
  callbackGuard: ImageComposerCallbackGenerationGuard
  cleanupGenerationRef: MutableValueRef<number>
  lifecycleControllerRef: MutableValueRef<ImageSubmitLifecycleController | null>
  setImageValidationError: ImageComposerState['setImageValidationError']
  setReferencesMustBeStagedAgain: ImageComposerState['setReferencesMustBeStagedAgain']
  sideEffectsRef: MutableValueRef<ImageSubmitSideEffects>
}>): void => {
  useEffect(() => {
    callbackGuard.activate()
    const lifecycleController = createImageSubmitLifecycleController({
      submit: (options) => actionController.submit(options),
      onValidationError: setImageValidationError,
      onResetReferences: () => setReferencesMustBeStagedAgain(false),
      onToast: () => {
        const current = sideEffectsRef.current
        current.onToast(current.submittedMessage, undefined, 'success')
      },
      onError: (error) => {
        const current = sideEffectsRef.current
        console.warn('[quick-generate] image task submission failed', error)
        current.onError(rendererErrorMessage(error, current.language, 'generation.submit'))
      },
    })
    lifecycleControllerRef.current = lifecycleController
    const cleanupGeneration = cleanupGenerationRef.current + 1
    cleanupGenerationRef.current = cleanupGeneration
    return () => {
      callbackGuard.invalidate()
      lifecycleController.dispose()
      if (lifecycleControllerRef.current === lifecycleController) lifecycleControllerRef.current = null
      queueMicrotask(() => {
        if (cleanupGenerationRef.current !== cleanupGeneration) return
        void actionController.dispose().catch(() => undefined)
      })
    }
  }, [
    actionController,
    callbackGuard,
    cleanupGenerationRef,
    lifecycleControllerRef,
    setImageValidationError,
    setReferencesMustBeStagedAgain,
    sideEffectsRef,
  ])
}

export const usePendingImageReferenceAcceptanceEffect = ({
  actionController,
  effectiveImageProfiles,
  imageModelConfigId,
  maxReferenceImages,
  onConsumePendingImageReferences,
  onError,
  onRejectPendingImageReferences,
  pendingImageReferences,
  releaseFailedMessage,
  setImageValidationError,
}: Readonly<{
  actionController: ImageComposerActionController
  effectiveImageProfiles: ImageComposerState['effectiveImageProfiles']
  imageModelConfigId: string
  maxReferenceImages: number
  onConsumePendingImageReferences: NonNullable<GenerateViewProps['onConsumePendingImageReferences']>
  onError: GenerateViewProps['onError']
  onRejectPendingImageReferences: NonNullable<GenerateViewProps['onRejectPendingImageReferences']>
  pendingImageReferences: readonly StagedReferenceTrayItem[]
  releaseFailedMessage: string
  setImageValidationError: ImageComposerState['setImageValidationError']
}>): void => {
  useEffect(() => {
    if (shouldDeferPendingImageReferenceAcceptance(pendingImageReferences, effectiveImageProfiles, true)) return
    const acceptance = actionController.acceptPendingReferences(pendingImageReferences)
    if (acceptance.status === 'accepted') {
      onConsumePendingImageReferences({
        referenceIds: acceptance.referenceIds,
        modelConfigId: imageModelConfigId,
        maxReferenceImages,
      })
      return
    }
    if (acceptance.status !== 'rejected') return

    let active = true
    setImageValidationError('reference_limit')
    void onRejectPendingImageReferences({
      referenceIds: acceptance.referenceIds,
      modelConfigId: imageModelConfigId,
      maxReferenceImages,
    }).catch(() => {
      if (active) onError(releaseFailedMessage)
    })
    return () => {
      active = false
    }
  }, [
    actionController,
    effectiveImageProfiles,
    imageModelConfigId,
    maxReferenceImages,
    onConsumePendingImageReferences,
    onError,
    onRejectPendingImageReferences,
    pendingImageReferences,
    releaseFailedMessage,
    setImageValidationError,
  ])
}
