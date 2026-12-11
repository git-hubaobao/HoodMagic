import type { AssetItem, VideoContentRole } from '@hoodmagic/video-core'
import { formatMessage, rendererErrorMessage } from '../../i18n'
import type { GenerateViewProps } from './generateViewContracts'
import type { buildGenerationDerivedState } from './generationDerivedState'
import type { useImageComposerRuntime } from './useImageComposerRuntime'
import type { useImageComposerState } from './useImageComposerState'
import type { useVideoComposerState } from './useVideoComposerState'
import {
  buildVideoGenerationRequest,
  getAssetTypeFromFile,
  resolveRuntimeVideoDraft,
  toSelectedMedia,
  videoReadinessLabel,
} from './videoGenerationModel'

export function createVideoGenerationActions(
  dependencies: Pick<
    GenerateViewProps,
    'api' | 'language' | 'onError' | 'onRefreshAssets' | 'onRefreshTasks' | 'onToast' | 'workspaceItemId'
  > &
    ReturnType<typeof useImageComposerState> &
    ReturnType<typeof useVideoComposerState> &
    ReturnType<typeof useImageComposerRuntime> &
    ReturnType<typeof buildGenerationDerivedState> &
    Readonly<{
      runtimeVideoModels: ReturnType<typeof import('../../media/mediaCatalogModel').flattenReadyRuntimeCatalogModels>
      providerRuntimeCatalog: import('../../../../shared/video').ProviderRuntimeCatalogPublicDto
      text: ReturnType<typeof import('../../i18n').getCopy>['generate']
    }>,
) {
  const {
    videoGenerationMode,
    frameSelectionRef,
    setFrameTargetRole,
    videoOutputFormat,
    specializedVideoParameters,
    videoAttachments,
    videoReadinessIssue,
    setPrompt,
    prompt,
    model,
    resolution,
    ratio,
    generateAudio,
    useWebSearch,
    seed,
    watermark,
    returnLastFrame,
    workspaceItemId,
    setModel,
    videoModelConfigId,
    setVideoModelConfigId,
    setResolution,
    setRatio,
    duration,
    setDuration,
    setGenerateAudio,
    setUseWebSearch,
    setReturnLastFrame,
    selectedMedia,
    setSelectedMedia,
    setSubmitting,
    videoSubmittingRef,
    setSeed,
    setWatermark,
    setMentionOpen,
    setMentionTab,
    setAssetSearch,
    setUploadingLocal,
    selectedRuntimeVideoModel,
    selectedVideoCapabilities,
    api,
    runtimeVideoModels,
    language,
    providerRuntimeCatalog,
    onError,
    onRefreshAssets,
    onRefreshTasks,
    onToast,
    text,
  } = dependencies

  const frameMode = ['first_frame', 'last_frame', 'first_last_frame'].includes(videoGenerationMode)
  const frameError = () =>
    onError(language === 'zh' ? '请选择首帧或尾帧位置，每次选择一张图片' : 'Choose a frame slot and one image')
  const captureSelection = () => ({ ...frameSelectionRef.current })
  const isCurrentSelection = (captured: ReturnType<typeof captureSelection>) =>
    frameSelectionRef.current.alive &&
    captured.context === frameSelectionRef.current.context &&
    captured.epoch === frameSelectionRef.current.epoch
  const selectFrameTarget = (role: 'first_frame' | 'last_frame') => {
    if (frameMode && videoGenerationMode !== 'first_last_frame' && videoGenerationMode !== role) return
    if (frameSelectionRef.current.role === role) return
    setUploadingLocal(false)
    frameSelectionRef.current = { ...frameSelectionRef.current, role, epoch: frameSelectionRef.current.epoch + 1 }
    setFrameTargetRole(role)
  }
  const applyAssets = (
    incomingAssets: readonly AssetItem[],
    targetRole = frameSelectionRef.current.role,
    newFrameIntent = false,
  ): void => {
    if (frameMode) {
      if (
        !targetRole ||
        (videoGenerationMode !== 'first_last_frame' && videoGenerationMode !== targetRole) ||
        incomingAssets.length !== 1 ||
        incomingAssets[0]?.assetType !== 'Image' ||
        incomingAssets[0].status !== 'Active'
      ) {
        frameError()
        return
      }
      if (newFrameIntent) {
        frameSelectionRef.current.epoch += 1
        setUploadingLocal(false)
      }
      const asset = incomingAssets[0]
      setSelectedMedia((items) => [
        ...items.filter((item) => item.role !== targetRole),
        { ...toSelectedMedia(asset), id: crypto.randomUUID(), role: targetRole },
      ])
      return
    }
    setPrompt((value) => (value.endsWith('@') ? value.slice(0, -1).trimEnd() : value))
    setSelectedMedia((items) => {
      const existingUrls = new Set(items.map((item) => item.url))
      return [
        ...items,
        ...incomingAssets
          .filter((asset) => asset.status === 'Active' && !existingUrls.has(asset.assetUrl))
          .map(toSelectedMedia),
      ]
    })
  }
  const addAssets = (incomingAssets: readonly AssetItem[], targetRole = frameSelectionRef.current.role): void => {
    applyAssets(incomingAssets, targetRole, true)
  }
  const openAssetLibrary = async (): Promise<void> => {
    const captured = captureSelection()
    try {
      await onRefreshAssets()
      if (!isCurrentSelection(captured)) return
      setMentionTab('library')
      setAssetSearch('')
      setMentionOpen(true)
    } catch (error) {
      if (isCurrentSelection(captured)) onError(rendererErrorMessage(error, language, 'generation.import'))
    }
  }
  const openFrameSlot = async (role: 'first_frame' | 'last_frame'): Promise<void> => {
    selectFrameTarget(role)
    // A new picker supersedes an earlier picker even if it targets the same slot.
    frameSelectionRef.current.epoch += 1
    await openAssetLibrary()
  }

  const uploadFilesToAssetLibrary = async (files: File[], captured = captureSelection()): Promise<void> => {
    if (files.length === 0) return
    if (!isCurrentSelection(captured)) return
    if (
      frameMode &&
      (!captured.role || files.length !== 1 || !files[0] || getAssetTypeFromFile(files[0]) !== 'Image')
    ) {
      frameError()
      return
    }
    const uploadableFiles = files
    if (uploadableFiles.length === 0) {
      return
    }

    // A real frame import supersedes an older same-slot intent; focus alone does not.
    // Reference-mode uploads still share their context and append all completed assets.
    const intent = frameMode ? { ...captured, epoch: ++frameSelectionRef.current.epoch } : captured
    setUploadingLocal(true)
    onToast(text.pasteUpload)
    try {
      const uploadedAssets: AssetItem[] = []
      for (const file of uploadableFiles) {
        const assetType = getAssetTypeFromFile(file)
        if (!assetType) {
          onError(
            formatMessage(text.errors.unsupportedType, {
              type: file.name || file.type || text.errors.unknownFileType,
            }),
          )
          continue
        }

        const bytes = await file.arrayBuffer()
        if (!isCurrentSelection(intent)) return
        const result = await api.uploadLocalAssetFile({
          targetLibrary: selectedVideoCapabilities?.preferredInputLibrary ?? 'public_url',
          assetType,
          name: file.name || `clipboard-${Date.now()}`,
          fileName: file.name || `clipboard-${Date.now()}.${assetType === 'Image' ? 'png' : 'bin'}`,
          mimeType: file.type || 'application/octet-stream',
          bytes,
        })

        if (!isCurrentSelection(intent)) return
        if (result.errorMessage) {
          console.warn('[quick-generate] local upload asset creation failed', result.errorMessage)
          onError(rendererErrorMessage(result.errorMessage, language, 'generation.upload'))
        }

        if (result.asset) {
          uploadedAssets.push(result.asset)
        }
      }

      await onRefreshAssets()
      if (!isCurrentSelection(intent)) return
      const activeUploadedAssets = uploadedAssets.filter((asset) => asset.status === 'Active')
      if (activeUploadedAssets.length > 0) {
        applyAssets(activeUploadedAssets, intent.role)
        setMentionOpen(false)
      }
      onToast(activeUploadedAssets.length > 0 ? text.uploadDone : text.uploading)
    } catch (error) {
      if (!isCurrentSelection(intent)) return
      console.warn('[quick-generate] local upload failed', error)
      onError(rendererErrorMessage(error, language, 'generation.upload'))
    } finally {
      if (isCurrentSelection(intent)) setUploadingLocal(false)
    }
  }

  const addAsset = (asset: AssetItem): void => {
    if (frameMode && (!frameSelectionRef.current.role || asset.assetType !== 'Image')) {
      frameError()
      return
    }
    if (asset.status !== 'Active') {
      onError(text.activeOnly)
      return
    }

    addAssets([asset])
    setMentionOpen(false)
  }

  const selectVideoModel = (nextModelConfigId: string): void => {
    frameSelectionRef.current.epoch += 1
    setUploadingLocal(false)
    const entry = runtimeVideoModels.find((candidate) => candidate.model.modelConfigId === nextModelConfigId)
    if (!entry) {
      setVideoModelConfigId('')
      setModel('')
      return
    }
    setVideoModelConfigId(entry.model.modelConfigId)
    setModel(entry.model.display.modelLabel)
    const resolved = resolveRuntimeVideoDraft(
      {
        modelConfigId: entry.model.modelConfigId,
        model: entry.model.display.modelLabel,
        resolution,
        ratio,
        duration: Number(duration),
        generateAudio,
        useWebSearch,
        returnLastFrame,
      },
      providerRuntimeCatalog,
    )
    if (resolved.resolution !== resolution || resolved.ratio !== ratio || String(resolved.duration) !== duration)
      onToast(
        language === 'zh'
          ? '已按所选模型调整不兼容参数，素材草稿已保留'
          : 'Incompatible parameters adjusted for the selected model; draft materials preserved', undefined, 'success',
      )
    if (entry.model.mediaKind === 'video' && !entry.model.capabilities.supportsSeed) setSeed('')
    if (entry.model.mediaKind === 'video' && !entry.model.capabilities.supportsWatermark) setWatermark(false)
    setResolution(resolved.resolution)
    setRatio(resolved.ratio)
    setDuration(String(resolved.duration))
    setGenerateAudio(resolved.generateAudio)
    setUseWebSearch(resolved.useWebSearch)
    setReturnLastFrame(resolved.returnLastFrame)
  }

  const updateRole = (id: string, role: VideoContentRole): void => {
    setSelectedMedia((items) => items.map((item) => (item.id === id ? { ...item, role } : item)))
  }

  const removeMedia = (id: string): void => {
    frameSelectionRef.current.epoch += 1
    setUploadingLocal(false)
    setSelectedMedia((items) => items.filter((item) => item.id !== id))
  }

  const swapVideoFrames = (): void => {
    frameSelectionRef.current.epoch += 1
    setUploadingLocal(false)
    setSelectedMedia((items) =>
      items.map((item) =>
        item.type === 'Image'
          ? {
              ...item,
              role: item.role === 'first_frame' ? 'last_frame' : item.role === 'last_frame' ? 'first_frame' : item.role,
            }
          : item,
      ),
    )
  }

  const submitVideo = async (): Promise<void> => {
    if (videoSubmittingRef.current) return
    if (videoReadinessIssue) {
      onError(videoReadinessLabel(videoReadinessIssue, language === 'zh') ?? text.submitFailed)
      return
    }
    const localReference = (videoGenerationMode === 'text_only' ? [] : selectedMedia).find(
      (item) => (/^asset:\/\/local-/i.test(item.url) && !item.assetId) || item.url.startsWith('file://') || /^[a-z]:\\/i.test(item.url),
    )
    if (localReference) {
      onError(text.errors.localPathMissing)
      return
    }

    if (!selectedRuntimeVideoModel || !selectedVideoCapabilities) {
      onError(text.submitFailed)
      return
    }

    const request = buildVideoGenerationRequest({
      workspaceItemId,
      specializedVideoParameters,
      outputFormat: videoOutputFormat,
      attachments: videoAttachments,
      videoGenerationMode,
      modelConfigId: videoModelConfigId,
      model,
      prompt,
      selectedMedia,
      resolution,
      ratio,
      duration,
      generateAudio,
      seed,
      watermark,
      returnLastFrame,
      useWebSearch,
    })

    const submittedSelection = captureSelection()
    const submittedPromptRevision = dependencies.videoPromptRevisionRef?.current
    const submittedParameterRevision = dependencies.videoDraftRevisionRef?.current
    videoSubmittingRef.current = true
    setSubmitting(true)
    try {
      // Task acceptance is authoritative even if the subsequent list projection fails.
      await api.createVideoTask(request)
      if (
        isCurrentSelection(submittedSelection) &&
        submittedPromptRevision === dependencies.videoPromptRevisionRef?.current &&
        submittedParameterRevision === dependencies.videoDraftRevisionRef?.current
      ) {
        setPrompt('')
        setSelectedMedia([])
      }
      onToast(text.submitted, undefined, 'success')
      try {
        await onRefreshTasks()
      } catch (refreshError) {
        console.warn('[quick-generate] accepted task list refresh failed', refreshError)
        onError(
          language === 'zh'
            ? '任务已提交，但列表刷新失败。请刷新任务列表，不要重复提交。'
            : 'Task accepted, but the list could not refresh. Refresh the task list instead of submitting again.',
        )
      }
    } catch (error) {
      console.warn('[quick-generate] task submission failed', error)
      onError(rendererErrorMessage(error, language, 'generation.submit'))
    } finally {
      videoSubmittingRef.current = false
      if (frameSelectionRef.current.alive) setSubmitting(false)
    }
  }

  return {
    openFrameSlot,
    captureVideoReferenceSelection: captureSelection,
    selectFrameTarget,
    swapVideoFrames,
    addAssets,
    openAssetLibrary,
    uploadFilesToAssetLibrary,
    addAsset,
    selectVideoModel,
    updateRole,
    removeMedia,
    submitVideo,
  }
}
