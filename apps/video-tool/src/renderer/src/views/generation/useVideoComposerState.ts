import { useRevisionedDraftState } from './useRevisionedDraftState'
import type { ChatVideoDraft } from '@hoodmagic/storage'
import type { AssetItem, VideoGenerationMode, VideoRatio, VideoResolution } from '@hoodmagic/video-core'
import { useEffect, useMemo, useRef, useState } from 'react'
import { chatVideoDraftCache } from './ChatVideoDraftCache'
import type { ProviderRuntimeCatalogPublicDto } from '../../../../shared/video'
import type { flattenReadyRuntimeCatalogModels } from '../../media/mediaCatalogModel'
import { runtimeCatalogDefaultModelId } from '../../media/mediaCatalogModel'
import { resolveFixedVideoDuration, resolveRuntimeVideoDraft, type SelectedMedia } from './videoGenerationModel'
import { persistChatVideoReferences, refreshChatVideoReferences, restoreChatVideoReferences } from './chatVideoReferenceIdentity'

export const readCachedChatVideoDraft = (id: string): ChatVideoDraft | undefined => chatVideoDraftCache.read(id)

const initialVideoDraft = Object.freeze({
  resolution: '720p' as const,
  ratio: 'adaptive' as const,
  duration: 5,
  generateAudio: false,
  useWebSearch: false,
})

export function useVideoComposerState({
  providerRuntimeCatalog,
  runtimeVideoModels,
  workspaceItemId,
  mediaKind = 'video',
  initialVideoDraft: initialSavedDraft,
  onVideoDraftChange,
  composerDraft,
  assets = [],
}: Readonly<{
  composerDraft?: ChatVideoDraft['composer']
  assets?: readonly AssetItem[]
  workspaceItemId: string
  mediaKind?: 'image' | 'video' | 'audio'
  initialVideoDraft?: ChatVideoDraft | undefined
  onVideoDraftChange?: ((draft: ChatVideoDraft) => void) | undefined
  providerRuntimeCatalog: ProviderRuntimeCatalogPublicDto
  runtimeVideoModels: ReturnType<typeof flattenReadyRuntimeCatalogModels>
}>) {
  const videoDraftRevisionRef = useRef(0)
  const cacheOwner = useMemo(() => chatVideoDraftCache.acquire(workspaceItemId), [workspaceItemId])
  const savedDraft = cacheOwner.draft ?? initialSavedDraft
  const restoredDraftRef = useRef(savedDraft !== undefined)
  const initialCatalogVideoDefaultId = runtimeCatalogDefaultModelId(providerRuntimeCatalog, 'video')

  const initialCatalogVideoModel = runtimeVideoModels.find(
    (entry) => entry.model.modelConfigId === initialCatalogVideoDefaultId,
  )

  const [videoGenerationMode, setVideoGenerationMode] = useRevisionedDraftState<VideoGenerationMode>(
    savedDraft?.videoGenerationMode ?? 'text_only',
   videoDraftRevisionRef)

  const [model, setModel] = useRevisionedDraftState(initialCatalogVideoModel?.model.display.modelLabel ?? '', videoDraftRevisionRef)

  const [videoModelConfigId, setVideoModelConfigId] = useRevisionedDraftState(
    savedDraft?.modelConfigId ?? initialCatalogVideoModel?.model.modelConfigId ?? '',
   videoDraftRevisionRef)

  const [frameTargetRole, setFrameTargetRole] = useState<'first_frame' | 'last_frame'>()
  const frameSelectionRef = useRef<{
    context: string
    epoch: number
    role?: 'first_frame' | 'last_frame'
    alive: boolean
  }>({ context: '', epoch: 0, alive: true })
  const frameContext = `${workspaceItemId}:${mediaKind}:${videoGenerationMode}:${videoModelConfigId}`
  if (frameSelectionRef.current.context !== frameContext)
    frameSelectionRef.current = { context: frameContext, epoch: frameSelectionRef.current.epoch + 1, alive: true }
  useEffect(() => {
    frameSelectionRef.current.alive = true
    return () => {
      frameSelectionRef.current.alive = false
      frameSelectionRef.current.epoch += 1
    }
  }, [])
  useEffect(() => {
    if (frameSelectionRef.current.context !== frameContext) return
    setFrameTargetRole(undefined)
    setMentionOpen(false)
    setUploadingLocal(false)
  }, [frameContext])

  const [resolution, setResolution] = useRevisionedDraftState<VideoResolution>(savedDraft?.resolution ?? initialVideoDraft.resolution, videoDraftRevisionRef)

  const [ratio, setRatio] = useRevisionedDraftState<VideoRatio>(savedDraft?.ratio ?? initialVideoDraft.ratio, videoDraftRevisionRef)

  const [duration, setDuration] = useRevisionedDraftState(
    String(savedDraft?.duration ?? resolveFixedVideoDuration(initialVideoDraft.duration)),
   videoDraftRevisionRef)

  const [generateAudio, setGenerateAudio] = useRevisionedDraftState<boolean>(
    savedDraft?.generateAudio ?? initialVideoDraft.generateAudio,
   videoDraftRevisionRef)

  const [useWebSearch, setUseWebSearch] = useRevisionedDraftState<boolean>(savedDraft?.useWebSearch ?? initialVideoDraft.useWebSearch, videoDraftRevisionRef)

  const [videoAttachments, setVideoAttachments] = useRevisionedDraftState<
    import('@hoodmagic/video-core').VideoGenerationRequest['attachments']
  >(savedDraft?.attachments ?? [], videoDraftRevisionRef)
  const [specializedVideoParameters, setSpecializedVideoParameters] = useRevisionedDraftState<Pick<import('@hoodmagic/video-core').VideoOperationParameters, 'avatar' | 'lipSync' | 'motionControl' | 'draft' | 'providerResources' | 'officialRegistrations' | 'bailian' | 'kling' | 'minimax'>>(
    { ...(savedDraft?.officialRegistrations ? {officialRegistrations:savedDraft.officialRegistrations} : {}), ...(savedDraft?.minimax ? { minimax: savedDraft.minimax } : {}), ...(savedDraft?.kling ? {kling:savedDraft.kling} : {}), ...(savedDraft?.providerResources ? {providerResources:savedDraft.providerResources} : {}), ...(savedDraft?.bailian ? {bailian:savedDraft.bailian} : {}), ...(savedDraft?.avatar ? { avatar: savedDraft.avatar } : {}), ...(savedDraft?.lipSync ? { lipSync: savedDraft.lipSync } : {}), ...(savedDraft?.motionControl ? { motionControl: savedDraft.motionControl } : {}), ...(savedDraft?.draft !== undefined ? { draft: savedDraft.draft } : {}) },
    videoDraftRevisionRef,
  )
  const [videoOutputFormat, setVideoOutputFormat] = useRevisionedDraftState<'mp4' | 'mov'>(savedDraft?.outputFormat ?? 'mp4', videoDraftRevisionRef)

  const [seed, setSeed] = useRevisionedDraftState(savedDraft?.seed ?? '', videoDraftRevisionRef)

  const [watermark, setWatermark] = useRevisionedDraftState(savedDraft?.watermark ?? false, videoDraftRevisionRef)

  const [returnLastFrame, setReturnLastFrame] = useRevisionedDraftState(savedDraft?.returnLastFrame ?? false, videoDraftRevisionRef)

  const [selectedMedia, setSelectedMedia] = useRevisionedDraftState<SelectedMedia[]>(() =>
    cacheOwner.media ?? restoreChatVideoReferences(savedDraft?.composer?.videoReferences ?? [], assets),
   videoDraftRevisionRef)

  useEffect(() => {
    setSelectedMedia((current) => refreshChatVideoReferences(current, assets))
  }, [assets])

  const [submitting, setSubmitting] = useState(false)
  const videoSubmittingRef = useRef(false)

  const [showAdvanced, setShowAdvanced] = useState(false)

  const [mentionOpen, setMentionOpen] = useState(false)

  const [mentionTab, setMentionTab] = useState<'library' | 'local'>('library')

  const [assetSearch, setAssetSearch] = useState('')

  const [uploadingLocal, setUploadingLocal] = useState(false)

  const [dragActive, setDragActive] = useState(false)

  const catalogVideoHydratedRef = useRef(false)

  useEffect(() => {
    if (catalogVideoHydratedRef.current && videoModelConfigId.length > 0) return
    if (providerRuntimeCatalog.models.length === 0) return
    const shouldHydrateDefault = !catalogVideoHydratedRef.current && videoModelConfigId.length === 0
    const targetModelConfigId = shouldHydrateDefault
      ? runtimeCatalogDefaultModelId(providerRuntimeCatalog, 'video')
      : videoModelConfigId
    const resolved = resolveRuntimeVideoDraft(
      {
        modelConfigId: targetModelConfigId,
        model,
        resolution,
        ratio,
        duration: Number(duration),
        generateAudio,
        useWebSearch,
        returnLastFrame,
      },
      providerRuntimeCatalog,
    )
    catalogVideoHydratedRef.current = true
    if (resolved.modelConfigId !== videoModelConfigId) {
      setVideoModelConfigId(resolved.modelConfigId)
    }
    if (resolved.model !== model) setModel(resolved.model)
    // Persisted user intent must survive contract changes. Existing readiness
    // feedback handles unavailable values; hydration must not silently downgrade.
    if (restoredDraftRef.current) return
    if (resolved.resolution !== resolution) setResolution(resolved.resolution)
    if (resolved.ratio !== ratio) setRatio(resolved.ratio)
    if (String(resolved.duration) !== duration) {
      setDuration(String(resolved.duration))
    }
    if (resolved.generateAudio !== generateAudio) {
      setGenerateAudio(resolved.generateAudio)
    }
    if (resolved.useWebSearch !== useWebSearch) {
      setUseWebSearch(resolved.useWebSearch)
    }
    if (resolved.returnLastFrame !== returnLastFrame) {
      setReturnLastFrame(resolved.returnLastFrame)
    }
  }, [
    duration,
    generateAudio,
    providerRuntimeCatalog,
    model,
    ratio,
    resolution,
    returnLastFrame,
    useWebSearch,
    videoModelConfigId,
  ])

  const ratioContextRef = useRef({ modelConfigId: videoModelConfigId, mode: videoGenerationMode })
  useEffect(() => {
    const previous = ratioContextRef.current
    const changedBySelection = previous.modelConfigId !== videoModelConfigId || previous.mode !== videoGenerationMode
    ratioContextRef.current = { modelConfigId: videoModelConfigId, mode: videoGenerationMode }
    if (restoredDraftRef.current && !changedBySelection) return
    const selected = runtimeVideoModels.find((entry) => entry.model.modelConfigId === videoModelConfigId)?.model
    const rules = selected?.mediaKind === 'video' ? selected.capabilities.inputRules : undefined
    if (rules?.frameRatioAdaptive && ['first_frame', 'first_last_frame'].includes(videoGenerationMode))
      setRatio('adaptive')
    else if (rules?.textRatioAdaptive === false && videoGenerationMode === 'text_only' && ratio === 'adaptive')
      setRatio('16:9')
  }, [runtimeVideoModels, videoModelConfigId, videoGenerationMode, ratio])

  const persistRef = useRef(onVideoDraftChange)
  persistRef.current = onVideoDraftChange
  useEffect(() => {
    if (!cacheOwner.active) return
    const draft: ChatVideoDraft = {
      ...(composerDraft ? { composer: { ...composerDraft, videoReferences: persistChatVideoReferences(selectedMedia) } } : {}),
      ...specializedVideoParameters,
      outputFormat: videoOutputFormat,
      ...(videoAttachments?.length ? { attachments: videoAttachments } : {}),
      videoGenerationMode,
      modelConfigId: videoModelConfigId,
      resolution,
      ratio,
      duration: Number(duration),
      generateAudio,
      useWebSearch,
      returnLastFrame,
      watermark,
      seed,
    }
    cacheOwner.writeDraft(draft)
    persistRef.current?.(draft)
  }, [
    cacheOwner,
    composerDraft,
    selectedMedia,
    videoOutputFormat,
    specializedVideoParameters,
    videoAttachments,
    workspaceItemId,
    videoGenerationMode,
    videoModelConfigId,
    resolution,
    ratio,
    duration,
    generateAudio,
    useWebSearch,
    returnLastFrame,
    watermark,
    seed,
  ])
  useEffect(() => {
    cacheOwner.writeMedia(selectedMedia)
  }, [cacheOwner, selectedMedia])

  const mentionDialogTriggerRef = useRef<HTMLButtonElement | null>(null)

  const mentionInitialFocusRef = useRef<HTMLButtonElement | null>(null)

  const closeReferenceDialog = (): void => {
    frameSelectionRef.current.epoch += 1
    setUploadingLocal(false)
    setMentionOpen(false)
  }

  return {
    videoDraftRevisionRef,
    specializedVideoParameters,
    setSpecializedVideoParameters,
    frameTargetRole,
    setFrameTargetRole,
    frameSelectionRef,
    videoAttachments,
    setVideoAttachments,
    videoOutputFormat,
    setVideoOutputFormat,
    videoGenerationMode,
    setVideoGenerationMode,
    initialCatalogVideoDefaultId,
    initialCatalogVideoModel,
    model,
    setModel,
    videoModelConfigId,
    setVideoModelConfigId,
    resolution,
    setResolution,
    ratio,
    setRatio,
    duration,
    setDuration,
    generateAudio,
    setGenerateAudio,
    useWebSearch,
    setUseWebSearch,
    seed,
    setSeed,
    watermark,
    setWatermark,
    returnLastFrame,
    setReturnLastFrame,
    selectedMedia,
    setSelectedMedia,
    submitting,
    videoSubmittingRef,
    setSubmitting,
    showAdvanced,
    setShowAdvanced,
    mentionOpen,
    setMentionOpen,
    mentionTab,
    setMentionTab,
    assetSearch,
    setAssetSearch,
    uploadingLocal,
    setUploadingLocal,
    dragActive,
    setDragActive,
    catalogVideoHydratedRef,
    mentionDialogTriggerRef,
    mentionInitialFocusRef,
    closeReferenceDialog,
  }
}
