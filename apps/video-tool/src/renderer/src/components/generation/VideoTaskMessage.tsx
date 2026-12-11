import type { InterfaceLanguage } from '@hoodmagic/storage'
import {
  canCancelVideoTask,
  parseVideoAnnotationPrompt,
  sanitizeVideoTaskAcceptedRecipe,
  type VideoRatio,
  type VideoTask,
} from '@hoodmagic/video-core'
import { Download, XCircle } from 'lucide-react'
import { type JSX, useLayoutEffect, useRef, useState } from 'react'
import { canRegenerateHistoricalVideo } from '../../../../shared/videoHistoryReplay'
import type { OpenChatMediaWindowRequest } from '../../../../shared/ipc/chatMediaWindow'
import { getVideoToolApi } from '../../api'
import type { AddChatResultToCanvasHandler } from '../../features/canvasTransfer/canvasTransferTypes'
import { isTerminalVideoTask, videoGenerationMetadata } from '../../generation/generationMessageStream'
import { getCopy, rendererVideoFailureDetail, videoTaskStatusLabel } from '../../i18n'
import { canvasTransferCopy } from '../../i18n/features/canvasTransfer'
import { loadChatVideoOperation } from '../../views/generation/ChatVideoComposerController'
import { registerMediaWorkspaceOpener } from '../../features/mediaWorkspace/MediaWorkspaceCoordinator'
import { ActionMenu } from '../ActionMenu'
import { StatusBadge } from '../StatusBadge'
import {
  CHAT_CONTENT_MAX_WIDTH,
  type ChatMediaDimensions,
  getChatMediaGeometry,
  resolveChatMediaDimensions,
} from './chatMediaGeometry'
import { GenerationMessageHeader } from './GenerationMessageHeader'
import { H3RegenerationAction, capturedChatH3RegenerationSource } from './H3RegenerationAction'
import { InlineChatVideoPlayer } from './InlineChatVideoPlayer'
import { unifiedVideoPromptReadableText } from './unifiedVideoPromptModel'
export type VideoTaskMessageProps = Readonly<{
  task: VideoTask
  language: InterfaceLanguage
  modelDisplayName?: string
  onCopy: (value: string, label?: string) => Promise<void>
  onDownload: (taskId: string) => Promise<void>
  onCancel: (taskId: string) => Promise<void>
  onDelete?: (taskId: string) => Promise<void>
  onReedit?: () => Promise<void>
  onRegenerate?: () => Promise<void>
  onAddChatResultToCanvas?: AddChatResultToCanvasHandler | undefined
  onError: (message: string) => void
}>
export const getVideoFrameAspectRatio = (ratio: VideoRatio | undefined, dimensions?: ChatMediaDimensions): string => {
  const resolved = resolveChatMediaDimensions({ dimensions, requestedRatio: ratio, defaultRatio: '16:9' })
  return `${resolved.width} / ${resolved.height}`
}
export const getVideoFrameMaxWidth = (ratio: VideoRatio | undefined, dimensions?: ChatMediaDimensions): number =>
  Math.round(getChatMediaGeometry({ dimensions, requestedRatio: ratio, defaultRatio: '16:9' }).width)
const getTaskVideoSrc = (task: VideoTask): string | undefined => task.localFileUrl ?? task.videoUrl
const getTaskReadablePrompt = (task: VideoTask, prompt: string, chinese: boolean): string => {
  const requestBindings = task.request?.annotationPrompt
  // History bindings belong to their exact authored snapshot, never another prompt.
  const recipe = requestBindings === undefined ? sanitizeVideoTaskAcceptedRecipe(task.acceptedRecipe) : undefined
  const annotationPrompt =
    requestBindings === undefined
      ? recipe?.inputSnapshot.prompt === prompt
        ? recipe.configurationSnapshot.annotationPrompt
        : undefined
      : parseVideoAnnotationPrompt(requestBindings)
  return unifiedVideoPromptReadableText(prompt, annotationPrompt?.bindings ?? [], [], chinese)
}
export function VideoTaskMessage({
  task,
  language,
  modelDisplayName,
  onCopy,
  onDownload,
  onCancel,
  onDelete,
  onReedit,
  onRegenerate,
  onAddChatResultToCanvas,
  onError,
}: VideoTaskMessageProps): JSX.Element {
  const copy = getCopy(language)
  const videoSrc = getTaskVideoSrc(task)
  const prompt = task.request?.prompt ?? task.prompt ?? '-'
  const readablePrompt = getTaskReadablePrompt(task, prompt, language === 'zh')
  const metadata = videoGenerationMetadata(task, language)
  if (modelDisplayName) metadata[0] = modelDisplayName
  const canCancel = canCancelVideoTask(task)
  const terminal = isTerminalVideoTask(task)
  const downloadLabel = task.localSaveStatus === 'failed' ? copy.generate.retryLocalSave : copy.generate.download
  const [pendingAction, setPendingAction] = useState<string>()
  const articleRef = useRef<HTMLElement>(null)
  const [availableWidth, setAvailableWidth] = useState(CHAT_CONTENT_MAX_WIDTH)
  const pendingRef = useRef(new Set<string>())
  const taskLabel = `${copy.tasks.task}: ${videoTaskStatusLabel(task.status, language)}`
  const workspaceItemId =
    task.conversationId ?? (task.origin?.kind === 'quick_generate' ? task.origin.conversationId : undefined)
  const openHistory = () => {
    if (!workspaceItemId) return
    window.dispatchEvent(
      new CustomEvent('hoodmagic:open-task-history', {
        detail: { workspaceItemId, taskId: task.id },
      }),
    )
  }
  useLayoutEffect(() => {
    const element = articleRef.current
    if (!element) return
    const measure = () => {
      const width = element.getBoundingClientRect().width
      if (width > 0) setAvailableWidth(width)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const run = async (key: string, action: () => Promise<void>, fallback: string): Promise<void> => {
    if (pendingRef.current.has(key)) return
    pendingRef.current.add(key)
    setPendingAction(key)
    try {
      await action()
    } catch {
      onError(fallback)
    } finally {
      pendingRef.current.delete(key)
      setPendingAction((current) => (current === key ? undefined : current))
    }
  }
  const openMediaWindow = (initialMode: 'preview' | 'edit') => {
    void run(
      'window',
      async () => {
        const api = getVideoToolApi()
        if (!workspaceItemId || !api?.openChatMediaWindow) throw new Error('Media window unavailable')
        const intent: OpenChatMediaWindowRequest = {
          workspaceItemId,
          source: { kind: 'video_task', taskId: task.id },
          initialMode,
        }
        const opener = typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
          ? document.activeElement : null
        const releaseOpener = registerMediaWorkspaceOpener(intent, opener, {
          previewEditAllowed: task.mode !== 'extend',
        })
        try { await api.openChatMediaWindow(intent) }
        finally { releaseOpener() }
      },
      language === 'zh'
        ? '素材窗口打开失败，请从任务历史检查原项目与原件。'
        : 'Could not open the media window. Check the original project and media in task history.',
    )
  }
  const videoResultActions = (
    <>
      <button
        aria-busy={pendingAction === 'download'}
        aria-label={downloadLabel}
        title={downloadLabel}
        className="secondary-button generation-media-download"
        disabled={pendingAction === 'download'}
        onClick={() => void run('download', () => onDownload(task.id), copy.tasks.errors.download)}
        type="button"
      >
        <Download aria-hidden="true" size={16} />
      </button>
      {task.status === 'succeeded' && workspaceItemId ? (
        <ActionMenu
          iconOnly
          label={language === 'zh' ? '视频更多操作' : 'More video actions'}
          items={[
            {
              id: 'edit',
              label: language === 'zh' ? '编辑视频' : 'Edit video',
              disabled: pendingAction === 'window',
              onSelect: () => openMediaWindow('edit'),
            },
            {
              id: 'extend',
              label: language === 'zh' ? '延长视频' : 'Extend video',
              onSelect: () =>
                loadChatVideoOperation({
                  context: { surface: 'chat', conversationId: workspaceItemId },
                  operation: 'extend',
                  modelConfigId: task.modelConfigId,
                  primarySource: { kind: 'video_task', taskId: task.id },
                  previewUrl: videoSrc,
                  chinese: language === 'zh',
                }),
            },
            ...(onAddChatResultToCanvas && videoSrc
              ? [
                  {
                    id: 'canvas',
                    label: canvasTransferCopy(language).title,
                    onSelect: () =>
                      onAddChatResultToCanvas({
                        source: { kind: 'video_task', workspaceItemId, taskId: task.id },
                        mediaKind: 'video',
                        title: canvasTransferCopy(language).videoResult,
                      }),
                  },
                ]
              : []),
          ]}
        />
      ) : null}
    </>
  )
  return (
    <article
      ref={articleRef}
      aria-label={taskLabel}
      className="dream-task-card generation-message-entry"
      data-compact-message="video"
      data-video-ratio={task.request?.ratio}
    >
      <GenerationMessageHeader
        prompt={readablePrompt}
        language={language}
        metadata={metadata.slice(0, 4)}
        status={task.status !== 'succeeded' ? <StatusBadge language={language} status={task.status} /> : undefined}
      />
      {videoSrc ? (
        <InlineChatVideoPlayer
          taskId={task.id}
          src={videoSrc}
          language={language}
          requestedRatio={task.request?.ratio}
          availableWidth={availableWidth}
          resultActions={videoResultActions}
          onOpenPreview={() => openMediaWindow('preview')}
        />
      ) : (
        <div className="video-placeholder">
          {task.status === 'unknown'
            ? language === 'zh'
              ? '视频任务的受理状态未知，请先检查任务状态。'
              : 'Video task acceptance is unknown. Check its status before submitting again.'
            : task.status === 'succeeded'
              ? language === 'zh'
                ? '视频原件不可用，请在任务历史中检查原件或本地保存状态。'
                : 'The original video is unavailable. Check the original and local-save status in task history.'
              : terminal
                ? language === 'zh'
                  ? '此任务未取得可用的视频结果。'
                  : 'This task has no available video result.'
                : (task.progress ?? copy.generate.taskPending)}
        </div>
      )}

      {task.error && task.status !== 'succeeded' ? (
        <p className="error-line" role="alert">
          {rendererVideoFailureDetail(task.error, language)}
        </p>
      ) : null}
      {task.localSaveStatus === 'pending' ? (
        <output aria-live="polite" className="task-local-save-status">
          {copy.generate.savingResultLocally}
        </output>
      ) : task.localSaveStatus === 'failed' ? (
        <p className="error-line task-local-save-status" role="alert">
          {copy.generate.localSaveFailed}
        </p>
      ) : null}
      <footer className="task-actions generation-message-entry__actions">
        <H3RegenerationAction source={capturedChatH3RegenerationSource(task)} language={language} disabled={!!pendingAction} />
        {canCancel ? (
          <button
            className="secondary-button"
            disabled={pendingAction === 'cancel'}
            onClick={() => void run('cancel', () => onCancel(task.id), copy.tasks.errors.cancel)}
            type="button"
          >
            <XCircle aria-hidden="true" size={16} />
            {copy.generate.cancel}
          </button>
        ) : null}
        {task.status === 'unknown' || (task.status === 'failed' && !canRegenerateHistoricalVideo(task)) ? (
          <button className="secondary-button" type="button" disabled={!workspaceItemId} onClick={openHistory}>
            {language === 'zh' ? '检查任务状态' : 'Check task status'}
          </button>
        ) : null}
        {task.localSaveStatus === 'failed' && videoSrc ? (
          <button
            className="secondary-button"
            disabled={pendingAction === 'download'}
            onClick={() => void run('download', () => onDownload(task.id), copy.tasks.errors.download)}
            type="button"
          >
            {copy.generate.retryLocalSave}
          </button>
        ) : null}
        {onReedit ? (
          <button
            className="secondary-button"
            disabled={pendingAction === 'reedit'}
            type="button"
            onClick={() =>
              void run('reedit', onReedit, language === 'zh' ? '无法恢复历史配方' : 'Cannot restore historical recipe')
            }
          >
            {language === 'zh' ? '重新编辑' : 'Re-edit'}
          </button>
        ) : null}
        {canRegenerateHistoricalVideo(task) && onRegenerate ? (
          <button
            className="secondary-button"
            disabled={pendingAction === 'regenerate'}
            type="button"
            onClick={() =>
              void run(
                'regenerate',
                onRegenerate,
                language === 'zh'
                  ? '无法再次生成，请检查原模型与素材是否可用。'
                  : 'Cannot generate again. Check the original model and references.',
              )
            }
          >
            {language === 'zh' ? '再次生成' : 'Generate again'}
          </button>
        ) : null}
        <ActionMenu
          iconOnly
          label={language === 'zh' ? '消息更多操作' : 'More message actions'}
          items={[
            {
              id: 'history',
              label: language === 'zh' ? '在任务历史中查看' : 'View in task history',
              disabled: !workspaceItemId,
              onSelect: openHistory,
            },
            {
              id: 'prompt',
              label: language === 'zh' ? '复制提示词' : 'Copy prompt',
              disabled: pendingAction === 'prompt',
              onSelect: () => void run('prompt', () => onCopy(prompt), copy.tasks.errors.copy),
            },
            ...(terminal && onDelete
              ? [
                  {
                    id: 'delete',
                    label: copy.generate.messageStream.delete,
                    danger: true,
                    disabled: pendingAction === 'delete',
                    onSelect: () => {
                      if (window.confirm(copy.generate.messageStream.confirmDelete))
                        void run('delete', () => onDelete(task.id), copy.tasks.errors.delete)
                    },
                  },
                ]
              : []),
          ]}
        />
      </footer>
    </article>
  )
}
