import { useChatTimeline } from './useChatTimeline'
import type { ChatGenerationTimelineEntry } from '../../generation/generationTimeline'
import { readCachedChatVideoDraft } from './useVideoComposerState'
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { useChatAudioController } from '../../features/chatAudio/useChatAudioController'
import { chatAudioError } from '../../features/chatAudio/chatAudioUi'
import { generationSourceFocus } from '../../features/usage/GenerationSourceFocus'
import { useTemplateTextTarget } from '../../features/templates/useTemplateTextTarget'
import { useChatVideoComposerController } from './ChatVideoComposerController'
import {
  buildGenerationDerivedState,
  createGenerationInputActions,
  createImageGenerationActions,
  createVideoGenerationActions,
  flattenReadyRuntimeCatalogModels,
  type GenerateViewProps,
  getCopy,
  type ProviderRuntimeCatalogPublicDto,
  type StagedReferenceTrayItem,
} from './generateViewControllerPolicy'
import {
  useGenerationTimeline,
  useImageComposerRuntime,
  useImageComposerState,
  useVideoComposerState,
} from './generateViewControllerState'

export * from './generateViewPublic'

const emptyProviderRuntimeCatalog: ProviderRuntimeCatalogPublicDto = {
  schemaVersion: 1,
  models: [],
  retiredModels: [],
  defaults: {},
}
const emptyPendingImageReferences: readonly StagedReferenceTrayItem[] = []
const ignoreAddImageArtifactToCanvas = (): void => undefined
const ignorePendingImageReferenceConsumption = (): void => undefined
const ignorePendingImageReferenceRejection = async (): Promise<void> => undefined

export { getVideoFrameAspectRatio, getVideoFrameMaxWidth } from '../../components/generation/VideoTaskMessage'
export * from './generateViewContracts'
export * from './imageComposerActions'
export * from './imageGenerationModel'
export * from './imageSubmitLifecycle'
export * from './videoGenerationModel'
export function useGenerateViewController({
  api,
  workspaceItemId,
  initialVideoDraft,
  onVideoDraftChange,
  initialGenerationMode,
  onGenerationModeChange,
  language,
  tasks,
  imageTasks,
  imageArtifacts,
  providerRuntimeCatalog,
  pendingImageReferences = emptyPendingImageReferences,
  assets,
  toastMessage,
  errorMessage,
  onDismissError,
  onRefreshTasks,
  onRefreshAssets,
  onToast,
  onError,
  onCopy,
  onDownloadTask,
  onCancelTask,
  onDeleteTask,
  onImageTaskCreated,
  onCancelImageTask,
  onDeleteImageTask,
  onDownloadImageArtifact: downloadImageArtifact,
  onAddImageArtifactToCanvas = ignoreAddImageArtifactToCanvas,
  onAddChatResultToCanvas,
  onConsumePendingImageReferences = ignorePendingImageReferenceConsumption,
  onRejectPendingImageReferences = ignorePendingImageReferenceRejection,
  onOpenPromptTemplates,
}: GenerateViewProps) {
  const text = getCopy(language).generate
  const runtimeCatalog = providerRuntimeCatalog ?? emptyProviderRuntimeCatalog
  const runtimeVideoModels = flattenReadyRuntimeCatalogModels(runtimeCatalog, 'video', 'chat')
  const imageState = useImageComposerState({
    workspaceItemId,
    providerRuntimeCatalog: runtimeCatalog,
    initialGenerationMode,
    initialComposerDraft: (readCachedChatVideoDraft(workspaceItemId) ?? initialVideoDraft)?.composer,
    onGenerationModeChange,
  })
  const chatAudio = useChatAudioController(api, workspaceItemId, imageState.mediaKind === 'audio', runtimeCatalog)
  const modeIntent = useRef(0), modeRef = useRef(imageState.mediaKind)
  modeRef.current = imageState.mediaKind
  const applyMediaKind = useCallback((mode: 'image' | 'video' | 'audio', persist: boolean) => {
    const intent = ++modeIntent.current
    if (modeRef.current !== 'audio' || mode === 'audio') { imageState.setMediaKind(mode, persist); return }
    void chatAudio.drafts.flush().then(() => { if (intent === modeIntent.current) imageState.setMediaKind(mode, persist) }).catch((error) => { if (intent === modeIntent.current) onError(chatAudioError(error, language)) })
  }, [chatAudio.drafts, imageState.setMediaKind, onError, language])
  const setMediaKind = useCallback((mode: 'image' | 'video' | 'audio') => applyMediaKind(mode, true), [applyMediaKind])
  const previousWorkspaceMode = useRef(initialGenerationMode)
  useEffect(() => {
    if (previousWorkspaceMode.current === initialGenerationMode) return
    previousWorkspaceMode.current = initialGenerationMode
    // Native result navigation can change the mode of the already-mounted Chat.
    // Do not remount the composer or echo the workspace's mode back to Main.
    if (initialGenerationMode && initialGenerationMode !== modeRef.current) applyMediaKind(initialGenerationMode, false)
  }, [initialGenerationMode, applyMediaKind])
  const sourceFocus = useSyncExternalStore(generationSourceFocus.subscribe, generationSourceFocus.snapshot, generationSourceFocus.snapshot)
  useEffect(() => {
    if (!sourceFocus || sourceFocus.owner.kind !== 'chat' || sourceFocus.owner.workspaceItemId !== workspaceItemId || sourceFocus.legacyTaskId || !sourceFocus.runId) return
    void chatAudio.messages.focus(sourceFocus.owner.messageId, sourceFocus.runId).catch(() => {})
  }, [sourceFocus, workspaceItemId, chatAudio.messages])
  const composerDraft = useMemo(() => ({
    videoPrompt: imageState.prompt, videoReferences: [], imagePrompt: imageState.imagePrompt,
    image: { advancedOptions:imageState.imageAdvancedOptions, modelConfigId:imageState.imageModelConfigId, providerProfileId:imageState.imageProviderProfileId, size:imageState.imageSize, aspectRatio:imageState.aspectRatio, resolutionTier:imageState.resolutionTier, explicitPixels:imageState.imageExplicitPixels, quality:imageState.imageQuality, outputFormat:imageState.imageOutputFormat, count:imageState.imageOutputCount, references:imageState.imageReferences },
  }), [imageState.prompt,imageState.imagePrompt,imageState.imageModelConfigId,imageState.imageProviderProfileId,imageState.imageSize,imageState.aspectRatio,imageState.resolutionTier,imageState.imageExplicitPixels,imageState.imageQuality,imageState.imageOutputFormat,imageState.imageOutputCount,imageState.imageReferences,imageState.imageAdvancedOptions])
  const videoState = useVideoComposerState({
    workspaceItemId,
    composerDraft,
    assets,
    mediaKind: imageState.mediaKind,
    initialVideoDraft,
    onVideoDraftChange,
    providerRuntimeCatalog: runtimeCatalog,
    runtimeVideoModels,
  })
  const videoPromptRef = useRef<HTMLTextAreaElement>(null)
  const imageTemplateTarget = useTemplateTextTarget(
    { kind: 'chat', workspaceItemId, field: 'imagePrompt' }, imageState.imagePrompt, imageState.setImagePrompt,
    () => imageState.imageDraftRevisionRef.current,
  )
  const videoTemplateTarget = useTemplateTextTarget(
    { kind: 'chat', workspaceItemId, field: `videoPrompt:${videoState.videoGenerationMode}` }, imageState.prompt, imageState.setPrompt,
    () => imageState.videoPromptRevisionRef.current,
  )
  const chatVideoOperation = useChatVideoComposerController({
    conversationId: workspaceItemId,
    modelConfigId: videoState.videoModelConfigId,
    setMode: videoState.setVideoGenerationMode,
    setMediaKind,
  })
  const sourceIdentity = useMemo(() => [tasks, imageTasks], [tasks, imageTasks])
  const sharedHistory = useChatTimeline(api, workspaceItemId, chatAudio.messages, sourceIdentity)
  const retainedFocus = useRef<string | undefined>(undefined)
  if (sourceFocus?.owner.kind === 'chat' && sourceFocus.owner.workspaceItemId === workspaceItemId) retainedFocus.current = sourceFocus.legacyTaskId ?? sourceFocus.owner.messageId
  const timelineEntries = useMemo((): ChatGenerationTimelineEntry[] => {
    const entries: ChatGenerationTimelineEntry[] = []
    for (const entry of sharedHistory.entries) {
      if (entry.kind === 'audio') { const item = chatAudio.history.items.find(item => item.message.id === entry.id); if (item) entries.push({ ...entry, kind: 'audio', item }) }
      else if (entry.kind === 'image') { const task = imageTasks.find(task => task.id === entry.id); if (task) entries.push({ ...entry, kind: 'image', task }) }
      else { const task = tasks.find(task => task.id === entry.id); if (task) entries.push({ ...entry, kind: 'video', task }) }
    }
    const focus = retainedFocus.current
    if (focus && !entries.some(entry => entry.id === focus)) {
      const image = imageTasks.find(task => task.id === focus), video = tasks.find(task => task.id === focus), audio = chatAudio.history.items.find(item => item.message.id === focus)
      if (image) entries.push({ kind: 'image', id: image.id, createdAt: image.createdAt, task: image })
      else if (video) entries.push({ kind: 'video', id: video.id, createdAt: video.createdAt, task: video })
      else if (audio) entries.push({ kind: 'audio', id: audio.message.id, createdAt: audio.message.createdAt, item: audio })
    }
    return entries
  }, [sharedHistory.entries, chatAudio.history.items, imageTasks, tasks, sourceFocus, workspaceItemId])
  const timelineState = useGenerationTimeline({
    entries: timelineEntries,
    loading: sharedHistory.loading,
    workspaceItemId,
    assetSearch: videoState.assetSearch,
    assets,
    imageTasks,
    language,
    tasks,
  })
  const imageRuntime = useImageComposerRuntime({
    ...imageState,
    ...videoState,
    api,
    runtimeVideoModels,
    language,
    onConsumePendingImageReferences,
    onError,
    onImageTaskCreated,
    onRejectPendingImageReferences,
    onToast,
    pendingImageReferences,
    text,
  })
  const derivedState = buildGenerationDerivedState({
    ...imageState,
    ...videoState,
    ...imageRuntime,
    runtimeVideoModels,
  })
  const actionContext = {
    ...imageState,
    ...videoState,
    ...imageRuntime,
    ...derivedState,
    api,
    runtimeVideoModels,
    language,
    providerRuntimeCatalog: runtimeCatalog,
    onError,
    onRefreshAssets,
    onRefreshTasks,
    onToast,
    text,
    workspaceItemId,
  }
  const videoActions = createVideoGenerationActions(actionContext)
  const imageActions = createImageGenerationActions(actionContext)
  const inputActions = createGenerationInputActions({
    ...imageState,
    ...videoState,
    ...derivedState,
    ...videoActions,
    ...imageActions,
  })
  return {
    imageTemplateTarget,
    videoTemplateTarget,
    videoPromptRef,
    chatVideoOperation,
    api,
    workspaceItemId,
    language,
    tasks,
    imageTasks,
    imageArtifacts,
    providerRuntimeCatalog: runtimeCatalog,
    pendingImageReferences,
    assets,
    toastMessage,
    errorMessage,
    onDismissError,
    onRefreshTasks,
    onRefreshAssets,
    onToast,
    onError,
    onCopy,
    onDownloadTask,
    onCancelTask,
    onDeleteTask,
    onImageTaskCreated,
    onCancelImageTask,
    onDeleteImageTask,
    downloadImageArtifact,
    onAddImageArtifactToCanvas,
    onAddChatResultToCanvas,
    onConsumePendingImageReferences,
    onRejectPendingImageReferences,
    onOpenPromptTemplates,
    text,
    runtimeVideoModels,
    ...imageState,
    ...videoState,
    ...timelineState,
    ...imageRuntime,
    ...derivedState,
    ...videoActions,
    ...imageActions,
    ...inputActions,
    chatAudio,
    sharedHistory,
    setMediaKind,
  }
}
export type GenerateViewController = ReturnType<typeof useGenerateViewController>
