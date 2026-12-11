import { reeditVideoHistory } from './generationHistoryActions'
import { ArrowDown } from 'lucide-react'
import { useRef, useState, type JSX } from 'react'
import { ChatAudioMessageCard } from '../../features/chatAudio/ChatAudioMessageCard'
import { ChatAudioActionDialog, type ChatAudioActionSeed } from '../../features/chatAudio/ChatAudioActionDialog'
import { runtimeImageTaskSupportsMaskedEdit } from '../../app/AppImageState'
import { VideoTaskMessage } from '../../components/generation/VideoTaskMessage'
import { ImageTaskCard } from '../../components/image/ImageTaskCard'
import type { GenerateViewController } from './useGenerateViewController'
import { useChatGenerationSourceFocus } from '../../features/usage/useChatGenerationSourceFocus'
import type { VideoTask } from '@hoodmagic/video-core'

const timelineModelDisplayName = (
  controller: GenerateViewController,
  mediaKind: 'image' | 'video',
  modelConfigId: string | undefined,
): string => {
  const catalog = controller.providerRuntimeCatalog
  // History is display-only: unavailable models still have their own label.
  // Never use the current composer/default or a different media kind.
  const label = catalog.models.find(
    (model) => model.mediaKind === mediaKind && model.modelConfigId === modelConfigId,
  )?.display.modelLabel.trim()
  const retiredLabel = catalog.retiredModels.find(
    (model) => model.mediaKind === mediaKind && model.modelConfigId === modelConfigId,
  )?.label.trim()
  if (label || retiredLabel) return label || retiredLabel || ''
  if (controller.language === 'zh') return mediaKind === 'image' ? '原图片模型' : '原视频模型'
  return mediaKind === 'image' ? 'Original image model' : 'Original video model'
}

const timelineVideoDisplayName = (controller: GenerateViewController, task: VideoTask): string => {
  const modelConfigId = task.modelConfigId ?? task.request?.modelConfigId
  const technicalNames = [modelConfigId, task.upstreamModel, task.request?.model].filter(Boolean)
  const savedLabel = task.model.trim()
  // Some historical tasks preserve a display label separately from technical
  // snapshots. Keep it over a renamed catalog, but never label a technical ID.
  return savedLabel && technicalNames.length > 0 && !technicalNames.includes(savedLabel)
    ? savedLabel
    : timelineModelDisplayName(controller, 'video', modelConfigId)
}

export function GenerationTimelinePane({ controller }: Readonly<{ controller: GenerateViewController }>): JSX.Element {
  useChatGenerationSourceFocus(controller)
  const replayCommands = useRef(new Map<string,string>())
  const commandFor = (id:string) => { let command = replayCommands.current.get(id); if (!command) {command=crypto.randomUUID(); replayCommands.current.set(id,command)} return command }
  const [audioAction, setAudioAction] = useState<ChatAudioActionSeed>()
  const {
    updateMessageScrollState,
    messageAreaRef,
    timeline,
    messageGroups,
    imageArtifacts,
    language,
    onCancelImageTask,
    downloadImageArtifact,
    onAddImageArtifactToCanvas,
    onAddChatResultToCanvas,
    effectiveImageProfiles,
    submitMaskedImageEdit,
    editImageTask,
    onError,
    stageImageArtifact,
    onToast,
    useImagePromptAgain,
    onCancelTask,
    onCopy,
    onDownloadTask,
    showBackToBottom,
    scrollToMessageBottom,
    text,
  } = controller

  return (
    <section className="dream-message-area" onScroll={updateMessageScrollState} ref={messageAreaRef}>
      <section className="dream-results">
        {controller.sharedHistory.error ? <div role="alert">{language === 'zh' ? '历史读取失败' : 'Could not load history'}<button type="button" onClick={() => void controller.sharedHistory.refresh()}>{language === 'zh' ? '重试' : 'Retry'}</button></div> : null}
        {controller.sharedHistory.hasMore ? <button className="secondary-button" type="button" disabled={controller.sharedHistory.loading} onClick={() => {
          const area = messageAreaRef.current, height = area?.scrollHeight ?? 0, top = area?.scrollTop ?? 0
          controller.pinnedToBottomRef.current = false
          void controller.sharedHistory.loadMore().then(() => requestAnimationFrame(() => { if (area) area.scrollTop = top + area.scrollHeight - height }))
        }}>{language === 'zh' ? '加载更早消息' : 'Load earlier messages'}</button> : null}
        {timeline.length > 0
          ? messageGroups.map((group) => (
              <section className="generation-date-group" key={group.key}>
                <h2 className="generation-date-group__heading">{group.label}</h2>
                <div className="generation-date-group__entries">
                  {group.entries.map((entry) => {
                    if (entry.kind === 'audio') return <ChatAudioMessageCard key={`audio:${entry.id}`} api={controller.api} item={entry.item} models={controller.chatAudio.configuration?.models ?? []} language={language} onAction={setAudioAction} onAddChatResultToCanvas={onAddChatResultToCanvas} onReedit={async (runId) => {
                      const recipe = await controller.api.getChatAudioRecipe({workspaceItemId: controller.workspaceItemId, messageId: entry.id, runId})
                      await controller.chatAudio.drafts.load()
                      const current = controller.chatAudio.drafts.getSnapshot()
                      if (current.submission !== 'idle') { controller.onError(language === 'zh' ? '请先确认当前提交结果' : 'Resolve the pending submission first'); return }
                      const draft = current.draft[recipe.mode]
                      if ((draft.prompt.trim() || draft.lyrics.trim() || draft.references.length) && !window.confirm(language === 'zh' ? '输入器已有草稿，是否替换为此历史配方？' : 'Replace the current draft with this historical recipe?')) return
                      controller.chatAudio.drafts.edit(value => ({...value, mode: recipe.mode, [recipe.mode]: recipe.draft}))
                      controller.setMediaKind('audio')
                      if (recipe.unavailableReferenceCount) controller.onError(language === 'zh' ? '已恢复提示词和参数；历史素材引用需重新选择后再生成。' : 'Prompt and parameters restored; select the historical reference materials again before generating.')
                    }} onRefresh={() => controller.sharedHistory.refresh()} onLoadOlder={() => controller.chatAudio.messages.loadOlderAttempts(entry.id)} loadingOlder={controller.chatAudio.history.attemptLoading.has(entry.id)} focusedRunId={controller.chatAudio.history.focusedMessageId === entry.id ? controller.chatAudio.history.focusedRunId : undefined} highlight={controller.chatAudio.history.focusedMessageId === entry.id ? controller.chatAudio.history.highlightedAt : 0} />
                    if (entry.kind === 'image') {
                      return (
                        <div className="generation-source-anchor" data-generation-source-id={entry.task.id} tabIndex={-1} key={`${entry.kind}:${entry.task.id}`}>
                        <ImageTaskCard
                          artifacts={imageArtifacts.filter((artifact) => artifact.taskId === entry.task.id)}
                          key={entry.task.id}
                          language={language}
                          modelDisplayName={timelineModelDisplayName(controller, 'image', entry.task.request.modelConfigId)}
                          onCancel={onCancelImageTask}
                          onDownloadArtifact={downloadImageArtifact}
                          onAddArtifactToCanvas={onAddImageArtifactToCanvas}
                          onAddChatResultToCanvas={onAddChatResultToCanvas}
                          maskedEditEnabled={runtimeImageTaskSupportsMaskedEdit(
                            effectiveImageProfiles,
                            entry.task.request,
                          )}
                          onCreateMaskedEdit={(draft) => submitMaskedImageEdit(entry.task, draft)}
                          onEditPromptAndResend={() => { void editImageTask(entry.task).catch(() => onError(language === 'zh' ? '无法恢复此历史配方' : 'Cannot restore this historical recipe')) }}
                          onRegenerate={async () => { const task = await controller.api.regenerateImageTask({workspaceItemId:controller.workspaceItemId, taskId:entry.task.id, commandId:commandFor(`image:${entry.task.id}`)}); replayCommands.current.delete(`image:${entry.task.id}`); controller.onImageTaskCreated(task); await controller.sharedHistory.refresh() }}
                          onError={onError}
                          onStageArtifactReference={stageImageArtifact}
                          onToast={onToast}
                          onUsePromptAgain={useImagePromptAgain}
                          task={entry.task}
                        />
                        </div>
                      )
                    }

                    return (
                      <div className="generation-source-anchor" data-generation-source-id={entry.task.id} tabIndex={-1} key={`${entry.kind}:${entry.task.id}`}>
                      <VideoTaskMessage
                        key={entry.task.id}
                        language={language}
                        modelDisplayName={timelineVideoDisplayName(controller, entry.task)}
                        onReedit={() => reeditVideoHistory(controller,entry.task)}
                        onRegenerate={async () => { await controller.api.regenerateVideoTask({workspaceItemId:controller.workspaceItemId,taskId:entry.task.id,commandId:commandFor(`video:${entry.task.id}`)}); replayCommands.current.delete(`video:${entry.task.id}`); await controller.onRefreshTasks(); await controller.sharedHistory.refresh() }}
                        onCancel={onCancelTask}
                        onCopy={onCopy}
                        onDownload={onDownloadTask}
                        onError={onError}
                        onAddChatResultToCanvas={onAddChatResultToCanvas}
                        task={entry.task}
                      />
                      </div>
                    )
                  })}
                </div>
              </section>
            ))
          : null}
      </section>
      {audioAction ? <ChatAudioActionDialog key={audioAction.id} seed={audioAction} api={controller.api} language={language} onClose={() => setAudioAction(undefined)} onChanged={() => controller.sharedHistory.refresh()} /> : null}
      {showBackToBottom ? (
        <button className="generation-back-to-bottom" onClick={scrollToMessageBottom} type="button">
          <ArrowDown aria-hidden="true" size={15} />
          <span>{text.messageStream.backToBottom}</span>
        </button>
      ) : null}
    </section>
  )
}
