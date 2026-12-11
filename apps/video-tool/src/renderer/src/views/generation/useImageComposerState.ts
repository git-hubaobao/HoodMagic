import { useRevisionedDraftState } from './useRevisionedDraftState'
import type { ChatVideoDraft } from '@hoodmagic/storage'
import type { CreateImageTaskRequest } from '@hoodmagic/image-core'
import { type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ProviderRuntimeCatalogPublicDto } from '../../../../shared/video'
import {
  projectReadyRuntimeImageProfiles,
  type RuntimeImageModel,
  runtimeImageDefaultModelId,
} from '../../app/AppImageState'
import type { GenerationMediaKind } from '../../image/imageComposerModel'
import {
  type ImageAspectRatioOption,
  type ImageResolutionOption,
  inferImageParameterSelection,
  resolveImageSizeForSelection,
} from '../../image/imageGenerationParameters'
import type { StagedReferenceTrayItem } from '../../image/imageReferenceModel'
import type { PromptTemplateApplyResult, PromptTemplateApplication } from '../PromptTemplateLibraryView'
import { templateOperationNotices } from '../promptTemplateLibraryOperations'
import { getInitialImageDraft, type ImageDraftDefaults, resolveImageDraftForProfiles } from './imageGenerationModel'
import type { ImageComposerValidationCode } from './imageSubmitLifecycle'

export type ImageSizingState = Readonly<{
  size: string
  aspectRatio: ImageAspectRatioOption
  resolutionTier: ImageResolutionOption
  explicitPixels?: boolean
}>

/** Recompile editable intent only; already-submitted tasks own frozen requests. */
export const reconcileImageSizing = (
  current: ImageSizingState,
  resolvedSize: string,
  model: RuntimeImageModel | undefined,
): ImageSizingState => {
  const projected = model
    ? resolveImageSizeForSelection({
        ratio: current.aspectRatio,
        resolution: current.resolutionTier,
        supportedSizes: model.supportedSizes,
        sizeSelections: model.sizeSelections,
        ...(current.resolutionTier === '2k'
          ? model.defaultSize2k
            ? { defaultSize: model.defaultSize2k }
            : {}
          : model.defaultSize4k
            ? { defaultSize: model.defaultSize4k }
            : {}),
      })
    : ''
  if (!current.explicitPixels && projected && current.size !== projected) return { ...current, size: projected }
  // Existing intent (including legacy explicit pixels) survives missing or
  // incompatible capability refreshes. Submission validates it without fallback.
  if (current.size) return current
  const selection = inferImageParameterSelection(resolvedSize, model?.sizeSelections)
  return {
    size: resolvedSize,
    aspectRatio: selection.ratio,
    resolutionTier: selection.resolution,
    explicitPixels: current.explicitPixels ?? false,
  }
}

export function useImageComposerState({
  providerRuntimeCatalog,
  initialComposerDraft,
  workspaceItemId,
  initialGenerationMode = 'video',
  onGenerationModeChange,
}: Readonly<{
  workspaceItemId?: string
  initialComposerDraft?: ChatVideoDraft['composer']
  providerRuntimeCatalog: ProviderRuntimeCatalogPublicDto
  initialGenerationMode?: GenerationMediaKind | undefined
  onGenerationModeChange?: ((mode: GenerationMediaKind) => void) | undefined
}>) {
  const imageDraftRevisionRef = useRef(0)
  const videoPromptRevisionRef = useRef(0)
  const effectiveImageProfiles = useMemo(
    () => projectReadyRuntimeImageProfiles(providerRuntimeCatalog),
    [providerRuntimeCatalog],
  )

  const imageDefaultModelId = runtimeImageDefaultModelId(providerRuntimeCatalog)

  const composerRef = useRef<HTMLDivElement | null>(null)

  const promptTemplateTriggerRef = useRef<HTMLButtonElement | null>(null)

  const imagePromptRef = useRef<HTMLTextAreaElement | null>(null)

  const initialImageDraftRef = useRef<ImageDraftDefaults | null>(null)

  if (initialImageDraftRef.current === null) {
    initialImageDraftRef.current = getInitialImageDraft(effectiveImageProfiles, imageDefaultModelId)
  }

  const initialImageDraft = initialImageDraftRef.current

  const localAssetInputRef = useRef<HTMLInputElement | null>(null)

  const [mediaKind, updateMediaKind] = useState<GenerationMediaKind>(initialGenerationMode)
  const mediaKindRef = useRef(mediaKind)
  const modeChangeRef = useRef(onGenerationModeChange)
  modeChangeRef.current = onGenerationModeChange
  const setMediaKind = useCallback((value: SetStateAction<GenerationMediaKind>, persist = true) => {
    const next = typeof value === 'function' ? value(mediaKindRef.current) : value
    if (mediaKindRef.current !== next) {
      imageDraftRevisionRef.current += 1
      videoPromptRevisionRef.current += 1
    }
    mediaKindRef.current = next
    updateMediaKind(next)
    if (persist) modeChangeRef.current?.(next)
  }, [])

  const [prompt, setPrompt] = useRevisionedDraftState(initialComposerDraft?.videoPrompt ?? '', videoPromptRevisionRef)

  const [imagePrompt, setImagePrompt] = useRevisionedDraftState(initialComposerDraft?.imagePrompt ?? '', imageDraftRevisionRef)

  const [imageProviderProfileId, setImageProviderProfileId] = useRevisionedDraftState(initialComposerDraft?.image.providerProfileId ?? initialImageDraft.providerProfileId, imageDraftRevisionRef)

  const [imageModelConfigId, setImageModelConfigId] = useRevisionedDraftState(initialComposerDraft?.image.modelConfigId ?? initialImageDraft.modelConfigId, imageDraftRevisionRef)

  const initialModel = effectiveImageProfiles
    .flatMap((profile) => profile.models)
    .find((model) => model.id === initialImageDraft.modelConfigId)
  const initialImageParameterSelection = useRef(
    inferImageParameterSelection(initialImageDraft.size, initialModel?.sizeSelections),
  ).current
  const [imageSizing, setImageSizing] = useRevisionedDraftState<ImageSizingState>(initialComposerDraft ? { size:initialComposerDraft.image.size,aspectRatio:initialComposerDraft.image.aspectRatio,resolutionTier:initialComposerDraft.image.resolutionTier,explicitPixels:initialComposerDraft.image.explicitPixels } : {
    size: initialImageDraft.size,
    aspectRatio: initialImageParameterSelection.ratio,
    resolutionTier: initialImageParameterSelection.resolution,
  }, imageDraftRevisionRef)
  const { size: imageSize, aspectRatio, resolutionTier } = imageSizing
  const setImageSize = useCallback(
    (value: SetStateAction<string>) =>
      setImageSizing((current) => ({ ...current, size: typeof value === 'function' ? value(current.size) : value })),
    [],
  )
  const setAspectRatio = useCallback(
    (value: SetStateAction<ImageAspectRatioOption>) =>
      setImageSizing((current) => ({
        ...current,
        aspectRatio: typeof value === 'function' ? value(current.aspectRatio) : value,
      })),
    [],
  )
  const setResolutionTier = useCallback(
    (value: SetStateAction<ImageResolutionOption>) =>
      setImageSizing((current) => ({
        ...current,
        resolutionTier: typeof value === 'function' ? value(current.resolutionTier) : value,
      })),
    [],
  )

  const [imageQuality, setImageQuality] = useRevisionedDraftState<CreateImageTaskRequest['quality']>(initialComposerDraft?.image.quality ?? initialImageDraft.quality, imageDraftRevisionRef)

  const [imageOutputFormat, setImageOutputFormat] = useRevisionedDraftState<CreateImageTaskRequest['outputFormat']>(
    initialComposerDraft?.image.outputFormat ?? initialImageDraft.outputFormat,
   imageDraftRevisionRef)

  const [imageAdvancedOptions, setImageAdvancedOptions] = useRevisionedDraftState<import('@hoodmagic/image-core').ImageAdvancedOptions>(initialComposerDraft?.image.advancedOptions ?? {}, imageDraftRevisionRef)

  const [imageOutputCount, setImageOutputCount] = useRevisionedDraftState(initialComposerDraft?.image.count ?? initialImageDraft.count, imageDraftRevisionRef)

  const preserveInvalidImageSelectionRef = useRef(!!initialComposerDraft)

  useEffect(() => {
    const resolved = resolveImageDraftForProfiles(
      {
        providerProfileId: imageProviderProfileId,
        modelConfigId: imageModelConfigId,
        size: imageSize,
        quality: imageQuality,
        outputFormat: imageOutputFormat,
        count: imageOutputCount,
      },
      effectiveImageProfiles,
      imageDefaultModelId,
      true,
      preserveInvalidImageSelectionRef.current || Boolean(imageModelConfigId),
    )
    setImageProviderProfileId((value) => (value === resolved.providerProfileId ? value : resolved.providerProfileId))
    setImageModelConfigId((value) => (value === resolved.modelConfigId ? value : resolved.modelConfigId))
    const model = effectiveImageProfiles
      .flatMap((profile) => profile.models)
      .find((item) => item.id === resolved.modelConfigId)
    setImageSizing((current) => reconcileImageSizing(current, resolved.size, model))
    setImageQuality((value) => (value === resolved.quality ? value : resolved.quality))
    setImageOutputFormat((value) => (value === resolved.outputFormat ? value : resolved.outputFormat))
    setImageOutputCount((value) => (value === resolved.count ? value : resolved.count))
  }, [
    imageModelConfigId,
    imageOutputCount,
    imageOutputFormat,
    imageProviderProfileId,
    effectiveImageProfiles,
    imageDefaultModelId,
    imageQuality,
    imageSize,
  ])

  const [imageReferences, setImageReferences] = useRevisionedDraftState<StagedReferenceTrayItem[]>(initialComposerDraft?.image.references ?? [], imageDraftRevisionRef)

  useEffect(() => {
    const onSaved = (event: Event) => {
      const detail = (event as CustomEvent<{ itemId:string; references:StagedReferenceTrayItem[] }>).detail
      if (detail?.itemId !== workspaceItemId) return
      setImageReferences(current => {
        let changed = false
        const next = current.map(reference => {
          const saved = detail.references.find(item => item.referenceId === reference.referenceId)
          if (!saved || saved.retention === reference.retention) return reference
          changed = true
          return saved
        })
        return changed ? next : current
      })
    }
    window.addEventListener('hoodmagic-chat-draft-saved', onSaved)
    return () => window.removeEventListener('hoodmagic-chat-draft-saved', onSaved)
  }, [workspaceItemId])

  const [imageSubmitting, setImageSubmitting] = useState(false)

  const [imageValidationError, setImageValidationError] = useState<ImageComposerValidationCode>()

  const [referencesMustBeStagedAgain, setReferencesMustBeStagedAgain] = useState(false)

  const applyPromptTemplate = useCallback(
    (application: PromptTemplateApplication): PromptTemplateApplyResult => {
      if (application.template.mediaKind === 'image') {
        setMediaKind('image')
        setImagePrompt(application.renderedPrompt)
      } else {
        setMediaKind('video')
        setPrompt(application.renderedPrompt)
      }
      const recommendationFields = Object.keys(
        application.template.recommendedParams,
      ) as PromptTemplateApplyResult['appliedFields']
      return {
        appliedFields: ['prompt'],
        skippedFields: recommendationFields.map((field) => ({
          field,
          reason: 'target_unsupported' as const,
        })),
        notices: templateOperationNotices(application.template.templateType),
      }
    },
    [],
  )

  return {
    imageDraftRevisionRef,
    videoPromptRevisionRef,
    effectiveImageProfiles,
    imageDefaultModelId,
    composerRef,
    promptTemplateTriggerRef,
    imagePromptRef,
    initialImageDraftRef,
    initialImageDraft,
    localAssetInputRef,
    mediaKind,
    setMediaKind,
    prompt,
    setPrompt,
    imagePrompt,
    setImagePrompt,
    imageProviderProfileId,
    setImageProviderProfileId,
    imageModelConfigId,
    setImageModelConfigId,
    imageSize,
    imageExplicitPixels: imageSizing.explicitPixels ?? false,
    setImageSize,
    setImageSizing,
    initialImageParameterSelection,
    aspectRatio,
    setAspectRatio,
    resolutionTier,
    setResolutionTier,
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
    setImageReferences,
    imageSubmitting,
    setImageSubmitting,
    imageValidationError,
    setImageValidationError,
    referencesMustBeStagedAgain,
    setReferencesMustBeStagedAgain,
    applyPromptTemplate,
  }
}
