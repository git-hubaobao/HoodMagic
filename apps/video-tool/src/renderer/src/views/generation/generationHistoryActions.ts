import type { VideoTask } from '@hoodmagic/video-core'
import type { GenerateViewController } from './useGenerateViewController'
import { chatOperationDraftKey, loadChatVideoOperation } from './ChatVideoComposerController'

export async function reeditVideoHistory(controller: GenerateViewController, task: VideoTask): Promise<void> {
  const chinese = controller.language === 'zh'
  if (
    (controller.prompt.trim() || controller.selectedMedia.length || controller.videoAttachments?.length) &&
    !window.confirm(
      chinese ? '输入器已有草稿，是否替换为此历史配方？' : 'Replace the current draft with this historical recipe?',
    )
  )
    return
  const revision = controller.videoDraftRevisionRef.current,
    promptRevision = controller.videoPromptRevisionRef.current
  const restored = await controller.api.getVideoTaskRecipe({
    workspaceItemId: controller.workspaceItemId,
    taskId: task.id,
  })
  const recipe = restored.request
  if (
    revision !== controller.videoDraftRevisionRef.current ||
    promptRevision !== controller.videoPromptRevisionRef.current
  ) {
    controller.onError(
      chinese
        ? '草稿已变化，已保留当前内容，请重新选择编辑。'
        : 'The draft changed and was preserved. Select re-edit again.',
    )
    return
  }
  if (recipe.mode === 'edit' || recipe.mode === 'extend') {
    const key = chatOperationDraftKey(controller.workspaceItemId, recipe.mode)
    const existing = localStorage.getItem(key)
    if (
      existing &&
      !window.confirm(chinese ? '该视频操作已有草稿，是否替换？' : 'Replace the existing video operation draft?')
    )
      return
    const draft = {
      prompt: recipe.prompt,
      modelConfigId: recipe.modelConfigId,
      duration: recipe.duration,
      resolution: recipe.resolution,
      aspectRatio: recipe.ratio,
      outputFormat: recipe.outputFormat ?? 'mp4',
      source: recipe.primarySource,
      direction: recipe.extendDirection ?? 'forward',
      editRange: recipe.editRange,
      annotationDocument: recipe.annotationDocument,
      attachments: recipe.attachments,
      ...(recipe.providerResources ? { providerResources: structuredClone(recipe.providerResources) } : {}),
      ...(recipe.officialRegistrations ? { officialRegistrations: structuredClone(recipe.officialRegistrations) } : {}),
      ...(recipe.bailian ? { bailian: structuredClone(recipe.bailian) } : {}),
      ...(recipe.kling ? { kling: structuredClone(recipe.kling) } : {}),
    }
    localStorage.setItem(key, JSON.stringify(draft))
    if (recipe.primarySource)
      localStorage.setItem(`${key}:${JSON.stringify(recipe.primarySource)}`, JSON.stringify(draft))
    loadChatVideoOperation({
      context: { surface: 'chat', conversationId: controller.workspaceItemId },
      operation: recipe.mode,
      modelConfigId: recipe.modelConfigId,
      ...(recipe.primarySource ? { primarySource: recipe.primarySource } : {}),
      chinese,
    })
    return
  }
  controller.setMediaKind('video')
  controller.setVideoGenerationMode(recipe.mode ?? 'text_only')
  controller.setPrompt(recipe.prompt)
  controller.setVideoModelConfigId(recipe.modelConfigId ?? '')
  controller.setModel(recipe.model)
  controller.setResolution(recipe.resolution)
  controller.setRatio(recipe.ratio)
  controller.setDuration(String(recipe.duration))
  controller.setGenerateAudio(recipe.generateAudio)
  controller.setUseWebSearch(Boolean(recipe.tools?.some((tool) => tool.type === 'web_search')))
  controller.setSeed(recipe.seed === undefined ? '' : String(recipe.seed))
  controller.setWatermark(recipe.watermark ?? false)
  controller.setReturnLastFrame(recipe.returnLastFrame ?? false)
  controller.setSpecializedVideoParameters({
    ...(recipe.minimax ? { minimax: structuredClone(recipe.minimax) } : {}),
    ...(recipe.kling ? { kling: structuredClone(recipe.kling) } : {}),
    ...(recipe.providerResources ? { providerResources: recipe.providerResources } : {}),
    ...(recipe.officialRegistrations ? { officialRegistrations: recipe.officialRegistrations } : {}),
    ...(recipe.bailian ? { bailian: recipe.bailian } : {}),
    ...(recipe.avatar ? { avatar: recipe.avatar } : {}),
    ...(recipe.lipSync
      ? {
          lipSync: Object.fromEntries(
            Object.entries(recipe.lipSync).filter(([key]) => key !== 'detectionId' && key !== 'faceId'),
          ),
        }
      : {}),
    ...(recipe.motionControl ? { motionControl: recipe.motionControl } : {}),
    ...(recipe.draft !== undefined ? { draft: recipe.draft } : {}),
  })
  controller.setVideoOutputFormat(recipe.outputFormat ?? 'mp4')
  controller.setVideoAttachments(recipe.attachments ?? [])
  controller.setSelectedMedia(
    restored.references.flatMap((reference) => {
      const asset = controller.assets.find((asset) => asset.id === reference.assetId && asset.status === 'Active')
      return asset
        ? [
            {
              id: asset.id,
              assetId: asset.id,
              name: asset.name,
              url: asset.assetUrl,
              type: asset.assetType,
              role: reference.role,
              ...(asset.url ? { previewUrl: asset.url } : {}),
            },
          ]
        : []
    }),
  )
  if (restored.unavailableReferenceCount)
    controller.onError(
      chinese
        ? '已恢复提示词和参数；部分历史素材已失效，请重新选择后生成。'
        : 'Prompt and parameters restored; select unavailable historical references again before generating.',
    )
}
