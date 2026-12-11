import type { ImageTask } from '@hoodmagic/image-core'
import type { RuntimeImageModel } from '../../app/AppImageState'
import { rendererErrorMessage } from '../../i18n'
import { imageFailureMessage } from '../../image/imageFailurePresentation'
import { submitMaskedImageEditAndWait } from '../../image/maskedImageEditCompletion'
import type { GenerateViewProps } from './generateViewContracts'
import type { buildGenerationDerivedState } from './generationDerivedState'
import type { RuntimeImageSubmissionState } from './imageComposerActions'
import { imageComposerDraftFromTask } from './imageGenerationModel'
import {
  createMaskedImageEditTask,
  inferImageParameterSelection,
  type MaskedImageEditDraft,
  resolveImageSizeForSelection,
  type StagedReferenceTrayItem,
} from './imageGenerationPolicy'
import type { useImageComposerRuntime } from './useImageComposerRuntime'
import type { useImageComposerState } from './useImageComposerState'
import type { useVideoComposerState } from './useVideoComposerState'

const withDefaultSize = (defaultSize: string | undefined): Readonly<{ defaultSize?: string }> =>
  defaultSize === undefined ? {} : { defaultSize }

export function createImageGenerationActions(
  dependencies: Pick<GenerateViewProps, 'api' | 'language' | 'onError' | 'onToast' | 'workspaceItemId'> &
    ReturnType<typeof useImageComposerState> &
    ReturnType<typeof useVideoComposerState> &
    ReturnType<typeof useImageComposerRuntime> &
    ReturnType<typeof buildGenerationDerivedState> &
    Readonly<{
      text: ReturnType<typeof import('../../i18n').getCopy>['generate']
    }>,
) {
  const {
    effectiveImageProfiles,
    imagePromptRef,
    setMediaKind,
    imagePrompt,
    setImagePrompt,
    imageProviderProfileId,
    setImageProviderProfileId,
    imageModelConfigId,
    setImageModelConfigId,
    imageSize,
    imageExplicitPixels,
    setImageSizing,
    aspectRatio,
    resolutionTier,
    imageQuality,
    setImageQuality,
    imageOutputFormat,
    setImageOutputFormat,
    imageOutputCount,
    setImageOutputCount,
    imageAdvancedOptions,
    setImageAdvancedOptions,
    preserveInvalidImageSelectionRef,
    imageReferences,
    setImageValidationError,
    setReferencesMustBeStagedAgain,
    enabledImageModels,
    imageApiRef,
    onImageTaskCreatedRef,
    imageComposerActionController,
    pendingImageReferenceReplacementRef,
    imageSubmitSideEffectsRef,
    imageSubmitLifecycleControllerRef,
    language,
    workspaceItemId,
    onError,
    onToast,
    text,
  } = dependencies

  const applyImageModelDefaults = (nextModel: RuntimeImageModel | undefined): void => {
    setImageModelConfigId(nextModel?.id ?? '')
    const preservedSize =
      imageExplicitPixels && nextModel?.supportedSizes.includes(imageSize)
        ? imageSize
        : nextModel
          ? resolveImageSizeForSelection({
              ratio: aspectRatio,
              resolution: resolutionTier,
              supportedSizes: nextModel.supportedSizes,
              sizeSelections: nextModel.sizeSelections,
              ...withDefaultSize(resolutionTier === '2k' ? nextModel.defaultSize2k : nextModel.defaultSize4k),
            })
          : ''
    const size = preservedSize || imageSize || nextModel?.defaultSize2k || nextModel?.supportedSizes[0] || ''
    const selection =
      imageSize || preservedSize
        ? { ratio: aspectRatio, resolution: resolutionTier }
        : inferImageParameterSelection(size, nextModel?.sizeSelections)
    setImageSizing({
      size,
      aspectRatio: selection.ratio,
      resolutionTier: selection.resolution,
      explicitPixels: imageExplicitPixels,
    })
    if (nextModel) {
      setImageQuality(
        nextModel.supportedQualities.includes(imageQuality)
          ? imageQuality
          : (nextModel.supportedQualities[0] ?? 'auto'),
      )
      setImageOutputFormat(
        nextModel.supportedFormats.includes(imageOutputFormat)
          ? imageOutputFormat
          : (nextModel.supportedFormats[0] ?? 'png'),
      )
      setImageOutputCount(Math.max(1, Math.min(imageOutputCount, nextModel.maxOutputCount)))
    }
    setImageValidationError(undefined)
  }

  const selectImageModel = (modelConfigId: string): void => {
    preserveInvalidImageSelectionRef.current = false
    const entry = enabledImageModels.find((candidate) => candidate.model.id === modelConfigId)
    setImageProviderProfileId(entry?.profile.id ?? '')
    applyImageModelDefaults(entry?.model)
  }

  const focusImageComposer = (): void => {
    globalThis.setTimeout(() => {
      imagePromptRef.current?.focus({ preventScroll: true })
    }, 0)
  }

  const useImagePromptAgain = (nextPrompt: string): void => {
    if (imagePrompt.trim() && imagePrompt !== nextPrompt && !window.confirm(language === 'zh' ? '输入器已有草稿，是否替换提示词？' : 'Replace the existing prompt draft?')) return
    setMediaKind('image')
    setImagePrompt(nextPrompt)
    setImageValidationError(undefined)
    focusImageComposer()
  }

  const editImageTask = async (task: ImageTask): Promise<void> => {
    if ((imagePrompt.trim() || imageReferences.length) && !window.confirm(language === 'zh' ? '输入器已有草稿，是否替换为此历史配方？' : 'Replace the current draft with this historical recipe?')) return
    const revision = dependencies.imageDraftRevisionRef.current
    const recipe = await dependencies.api.getImageTaskRecipe({workspaceItemId, taskId:task.id})
    if (revision !== dependencies.imageDraftRevisionRef.current) {
      if (recipe.references.length) await dependencies.api.releaseImageReferences({referenceIds:recipe.references.map(item=>item.referenceId)})
      onError(language === 'zh' ? '草稿已变化，已保留当前内容，请重新选择编辑。' : 'The draft changed and was preserved. Select re-edit again.')
      return
    }
    await imageComposerActionController.replaceReferences(recipe.references)
    const draft = imageComposerDraftFromTask(task)
    preserveInvalidImageSelectionRef.current = true
    const model = effectiveImageProfiles
      .flatMap((profile) => profile.models)
      .find((item) => item.id === draft.modelConfigId)
    const frozen = task.request.parameterSelection
    const compiled =
      frozen && model
        ? resolveImageSizeForSelection({
            ratio: frozen.aspectRatio,
            resolution: frozen.resolutionTier,
            supportedSizes: model.supportedSizes,
            sizeSelections: model.sizeSelections,
          })
        : ''
    const size = compiled || draft.size
    const parameters = frozen
      ? { ratio: frozen.aspectRatio, resolution: frozen.resolutionTier }
      : inferImageParameterSelection(size, model?.sizeSelections)
    setMediaKind('image')
    setImagePrompt(draft.prompt)
    setImageProviderProfileId(draft.providerProfileId)
    setImageModelConfigId(draft.modelConfigId)
    setImageSizing({
      size,
      aspectRatio: parameters.ratio,
      resolutionTier: parameters.resolution,
      explicitPixels: !frozen,
    })
    setImageQuality(draft.quality)
    setImageOutputFormat(draft.outputFormat)
    setImageOutputCount(draft.count)
    setImageAdvancedOptions(task.request.advancedOptions ?? {})
    setReferencesMustBeStagedAgain(recipe.unavailableReferenceCount > 0)
    if(recipe.unavailableReferenceCount) onError(language === 'zh' ? '已恢复提示词和参数；部分历史素材或蒙版已失效，请重新选择。' : 'Prompt and parameters restored; select unavailable references or masks again.')
    setImageValidationError(undefined)
    focusImageComposer()
  }

  const stageImageArtifact = async (artifactId: string): Promise<void> => {
    const staged = await imageComposerActionController.stageArtifact(artifactId)
    if (!staged) return
    setMediaKind('image')
    setReferencesMustBeStagedAgain(false)
  }

  const submitMaskedImageEdit = async (sourceTask: ImageTask, draft: MaskedImageEditDraft): Promise<void> => {
    setMediaKind('image')
    try {
      const submitApi = imageApiRef.current
      await submitMaskedImageEditAndWait({
        api: submitApi,
        create: () => createMaskedImageEditTask({ api: submitApi, sourceTask, draft }),
        onCreated: (task) => {
          onImageTaskCreatedRef.current(task)
          onToast(text.submitted, undefined, 'success')
        },
        failureMessage: (task) => imageFailureMessage(task.error ?? {}, language),
      })
    } catch (error) {
      const message = rendererErrorMessage(error, language, 'generation.submit')
      onError(message)
      throw new Error(message)
    }
  }

  const stageImageReferenceReplacement = async (
    stage: () => Promise<readonly StagedReferenceTrayItem[]>,
  ): Promise<readonly StagedReferenceTrayItem[]> => {
    const replacement = imageComposerActionController.beginReferenceReplacement()
    const items = await stage()
    pendingImageReferenceReplacementRef.current =
      items.length > 0
        ? {
            replacement,
            incomingReferenceIds: new Set(items.map((item) => item.referenceId)),
          }
        : null
    return items
  }

  const replaceImageReferences = (items: readonly StagedReferenceTrayItem[]): void => {
    const pendingReplacement = pendingImageReferenceReplacementRef.current
    if (pendingReplacement && items.some((item) => pendingReplacement.incomingReferenceIds.has(item.referenceId))) {
      pendingImageReferenceReplacementRef.current = null
      const activeLifecycleController = imageSubmitLifecycleControllerRef.current
      void (async () => {
        try {
          const replacementResult = await pendingReplacement.replacement.replace(items)
          if (!activeLifecycleController || imageSubmitLifecycleControllerRef.current !== activeLifecycleController) {
            return
          }
          if (!replacementResult.ok) {
            setImageValidationError(replacementResult.code)
          }
        } catch (error) {
          if (!activeLifecycleController || imageSubmitLifecycleControllerRef.current !== activeLifecycleController) {
            return
          }
          console.warn('[quick-generate] reference replacement failed', error)
          const current = imageSubmitSideEffectsRef.current
          current.onError(current.releaseFailedMessage)
        }
      })()
      return
    }

    void imageComposerActionController.replaceReferences(items)
  }

  const releaseImageReferences = (referenceIds: readonly string[]): Promise<void> => {
    const pendingReplacement = pendingImageReferenceReplacementRef.current
    if (
      pendingReplacement &&
      referenceIds.some((referenceId) => pendingReplacement.incomingReferenceIds.has(referenceId))
    ) {
      pendingImageReferenceReplacementRef.current = null
    }
    return imageComposerActionController.releaseReferences(referenceIds)
  }

  const submitImage = async (): Promise<void> => {
    setImageValidationError(undefined)
    const imageSubmitLifecycleController = imageSubmitLifecycleControllerRef.current
    if (!imageSubmitLifecycleController) return

    const state: RuntimeImageSubmissionState = {
      advancedOptions: imageAdvancedOptions,
      prompt: imagePrompt,
      providerProfileId: imageProviderProfileId,
      modelConfigId: imageModelConfigId,
      size: imageSize,
      ...(!imageExplicitPixels ? { parameterSelection: { aspectRatio, resolutionTier } } : {}),
      quality: imageQuality,
      outputFormat: imageOutputFormat,
      count: imageOutputCount,
      referenceImages: imageReferences,
      providerProfiles: effectiveImageProfiles,
    }

    await imageSubmitLifecycleController.submit({
      state,
      workspaceItemId,
    })
  }

  return {
    applyImageModelDefaults,
    selectImageModel,
    focusImageComposer,
    useImagePromptAgain,
    editImageTask,
    stageImageArtifact,
    submitMaskedImageEdit,
    stageImageReferenceReplacement,
    replaceImageReferences,
    releaseImageReferences,
    submitImage,
  }
}
