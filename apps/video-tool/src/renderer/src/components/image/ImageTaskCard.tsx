import { PencilLine, RotateCcw, XCircle } from 'lucide-react'
import { type CSSProperties, type JSX, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { getVideoToolApi } from '../../api'
import { imageGenerationMetadata, isTerminalImageTask } from '../../generation/generationMessageStream'
import { formatMessage, getCopy } from '../../i18n'
import { presentImageTask } from '../../image/imageTaskPresentation'
import { ActionMenu } from '../ActionMenu'
import {
  CHAT_CONTENT_MAX_WIDTH,
  type ChatMediaDimensions,
  getChatMediaGalleryGeometry,
  getChatMediaGeometry,
} from '../generation/chatMediaGeometry'
import { GenerationMessageHeader } from '../generation/GenerationMessageHeader'
import type { ImageTaskCardProps } from './ImageTaskCardContracts'
import { ImageStreamingPreview } from './ImageStreamingPreview'
import { ImageLayerPreview } from './ImageLayerPreview'
import { ImageTaskCardAvailableOutput } from './ImageTaskCardOutputs'
import { createImageTaskCardActionController } from './imageTaskCardActions'
import { canvasTransferCopy } from '../../i18n/features/canvasTransfer'

export type { ImageTaskCardProps } from './ImageTaskCardContracts'
export { createImageTaskCardActionController, type ImageTaskCardActionController } from './imageTaskCardActions'

export function ImageTaskCard({
  task,
  artifacts,
  language,
  onCancel,
  onDelete,
  onUsePromptAgain,
  onEditPromptAndResend,
  onRegenerate,
  onDownloadArtifact,
  onStageArtifactReference,
  onAddArtifactToCanvas,
  onAddChatResultToCanvas,
  maskedEditEnabled = false,
  modelDisplayName,
  onToast,
  onError,
}: ImageTaskCardProps): JSX.Element {
  const localized = getCopy(language)
  const copy = {
    ...localized.generate.image,
    messageStream: localized.generate.messageStream,
  }
  const presentation = presentImageTask(task, artifacts, language)
  const metadata = imageGenerationMetadata(task, language)
  if (modelDisplayName) metadata[0] = modelDisplayName
  const terminal = isTerminalImageTask(task)
  const [pendingActions, setPendingActions] = useState<ReadonlySet<string>>(() => new Set())
  const galleryRef = useRef<HTMLUListElement>(null)
  const [availableWidth, setAvailableWidth] = useState(CHAT_CONTENT_MAX_WIDTH)
  const [decodedDimensions, setDecodedDimensions] = useState<ReadonlyMap<string, ChatMediaDimensions>>(() => new Map())
  const openingRef = useRef(new Set<string>())
  const controller = useMemo(
    () =>
      createImageTaskCardActionController((actionKey, pending) =>
        setPendingActions((current) => {
          const next = new Set(current)
          if (pending) next.add(actionKey)
          else next.delete(actionKey)
          return next
        }),
      ),
    [],
  )
  const taskLabel = formatMessage(copy.taskLabel, {
    status: presentation.statusLabel,
  })
  const cancelPending = pendingActions.has(`cancel:${presentation.taskId}`)
  const deletePending = pendingActions.has(`delete:${presentation.taskId}`)
  const canvasActivationRef = useRef(new Set<string>())
  const regeneratePending = useRef(false)
  const workspaceItemId = task.request.origin.kind === 'chat' ? task.request.origin.workspaceItemId : undefined
  const openHistory = () => {
    if (!workspaceItemId) return
    window.dispatchEvent(
      new CustomEvent('hoodmagic:open-task-history', {
        detail: { workspaceItemId, taskId: task.id },
      }),
    )
  }
  const openMediaWindow = async (artifactId: string, initialMode: 'preview' | 'edit') => {
    const key = `window:${artifactId}`
    if (openingRef.current.has(key)) return
    const api = getVideoToolApi()
    if (!workspaceItemId || !api?.openChatMediaWindow) {
      onError(
        language === 'zh'
          ? '无法打开此素材窗口，请确认原聊天项目仍可用。'
          : 'Cannot open this media window. Check that the original Chat project is available.',
      )
      return
    }
    openingRef.current.add(key)
    setPendingActions((current) => new Set([...current, key]))
    try {
      await api.openChatMediaWindow({
        workspaceItemId,
        source: { kind: 'image_artifact', artifactId },
        initialMode,
      })
    } catch {
      onError(
        language === 'zh'
          ? '素材窗口打开失败，请从任务历史检查原件。'
          : 'Could not open the media window. Check the original in task history.',
      )
    } finally {
      openingRef.current.delete(key)
      setPendingActions((current) => {
        const next = new Set(current)
        next.delete(key)
        return next
      })
    }
  }
  const hasOutputs = presentation.outputs.length > 0
  useLayoutEffect(() => {
    if (!hasOutputs) return
    const element = galleryRef.current
    if (!element) return
    const measure = () => {
      const width = element.getBoundingClientRect().width
      if (width > 0) setAvailableWidth(width)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [hasOutputs])
  const geometry = getChatMediaGalleryGeometry(
    presentation.outputs.map((output) => ({
      ...(output.kind === 'available' ? { dimensions: output.artifact } : {}),
      decodedDimensions: decodedDimensions.get(output.kind === 'available' ? output.artifact.id : output.artifactId),
      requestedRatio: task.request.parameterSelection?.aspectRatio ?? task.request.size,
    })),
    availableWidth,
  )
  // The shared transfer can use a completed partial result, not an unregistered
  // artifact. Legacy insertion still waits for the whole task to finish.
  const addArtifactToCanvas = (artifactId: string): void => {
    if (canvasActivationRef.current.has(artifactId)) return
    canvasActivationRef.current.add(artifactId)
    try {
      if (onAddChatResultToCanvas) {
        const output = presentation.outputs.find((candidate) => candidate.kind === 'available' && candidate.artifact.id === artifactId)
        if (!workspaceItemId || output?.kind !== 'available' || output.artifact.taskId !== task.id ||
          !task.result?.artifactIds.includes(artifactId)) {
          onError(language === 'zh' ? '无法确认此结果的来源，请在任务历史中检查。' : 'Could not verify the result’s source. Check task history.')
          return
        }
        onAddChatResultToCanvas({
          source: { kind: 'image_artifact', workspaceItemId, taskId: task.id, artifactId },
          mediaKind: 'image',
          title: `${canvasTransferCopy(language).imageResult} ${output.displayIndex}`,
          previewUrl: output.artifact.fileUrl,
        })
      } else onAddArtifactToCanvas(artifactId)
    } finally { queueMicrotask(() => canvasActivationRef.current.delete(artifactId)) }
  }

  return (
    <article className="image-task-card generation-message-entry" data-compact-message="image" aria-label={taskLabel}>
      <GenerationMessageHeader
        prompt={presentation.prompt}
        language={language}
        metadata={metadata.slice(0, 3)}
        className="image-task-card__header"
        promptClassName="image-task-card__prompt"
        status={
          presentation.status !== 'succeeded' ? (
            <span className={`status-badge status-${presentation.status}`}>{presentation.statusLabel}</span>
          ) : undefined
        }
      />
      {task.status === 'running' ? <ImageStreamingPreview selector={{ taskId: task.id }} chinese={language === 'zh'} /> : null}
      <ImageLayerPreview artifacts={artifacts.filter(artifact => artifact.taskId === task.id && task.result?.artifactIds.includes(artifact.id))} chinese={language === 'zh'} />
      {presentation.outputs.length > 0 ? (
        <ul
          ref={galleryRef}
          className="image-task-card__outputs generation-media-gallery"
          data-gallery-overflow={geometry.overflows}
        >
          {presentation.outputs.map((output, index) =>
            output.kind === 'available' ? (
              <li
                key={output.outputId}
                data-artifact-id={output.artifact.id}
                style={
                  {
                    '--chat-media-width': `${geometry.items[index]?.width}px`,
                    '--chat-media-height': `${geometry.items[index]?.height}px`,
                  } as CSSProperties
                }
              >
                <ImageTaskCardAvailableOutput
                  key={output.outputId}
                  output={output}
                  language={language}
                  pendingActions={pendingActions}
                  controller={controller}
                  geometry={
                    geometry.items[index] ?? getChatMediaGeometry({ requestedRatio: task.request.size, availableWidth })
                  }
                  onOpenPreview={(artifactId) => void openMediaWindow(artifactId, 'preview')}
                  maskedEditEnabled={maskedEditEnabled}
                  onEditImage={(artifactId) => void openMediaWindow(artifactId, 'edit')}
                  onNaturalDimensions={(artifactId, dimensions) =>
                    setDecodedDimensions((current) => {
                      const previous = current.get(artifactId)
                      if (previous?.width === dimensions.width && previous?.height === dimensions.height) return current
                      const next = new Map(current)
                      next.set(artifactId, dimensions)
                      return next
                    })
                  }
                  onDownloadArtifact={onDownloadArtifact}
                  onStageArtifactReference={onStageArtifactReference}
                  onAddArtifactToCanvas={addArtifactToCanvas}
                  canvasActionDisabled={onAddChatResultToCanvas ?
                    !workspaceItemId || !task.result?.artifactIds.includes(output.artifact.id) :
                    output.actionsDisabled}
                  onToast={onToast}
                  onError={onError}
                />
              </li>
            ) : (
              <li
                key={output.key}
                data-artifact-id={output.artifactId}
                style={
                  {
                    '--chat-media-width': `${geometry.items[index]?.width}px`,
                    '--chat-media-height': `${geometry.items[index]?.height}px`,
                  } as CSSProperties
                }
              >
                <div className="image-task-card__output image-task-card__output--missing">
                  <p>
                    {formatMessage(copy.outputLabel, { index: output.displayIndex })}: {output.label}
                  </p>
                </div>
              </li>
            ),
          )}
        </ul>
      ) : (
        <p className="image-task-card__empty">{presentation.emptyMessage}</p>
      )}

      {presentation.partialMessage !== undefined ? (
        <output className="image-task-card__partial">{presentation.partialMessage}</output>
      ) : null}
      {presentation.errorMessage !== undefined ? (
        <p className="error-line image-task-card__error" role="alert">
          {presentation.errorMessage}
        </p>
      ) : null}
      <footer className="image-task-card__actions generation-message-entry__actions">
        {presentation.canCancel ? (
          <button
            aria-busy={cancelPending}
            className="secondary-button"
            disabled={cancelPending}
            onClick={() => {
              void controller.cancel(presentation.taskId, onCancel).catch(() => undefined)
            }}
            type="button"
          >
            <XCircle aria-hidden="true" size={16} />
            <span>{copy.cancel}</span>
          </button>
        ) : null}
        {terminal ? (
          <button className="secondary-button" onClick={() => onEditPromptAndResend(presentation.prompt)} type="button">
            <PencilLine aria-hidden="true" size={16} />
            <span>{language === 'zh' ? '重新编辑' : 'Re-edit'}</span>
          </button>
        ) : null}
        {presentation.status === 'submission_unknown' ? (
          <button className="secondary-button" type="button" onClick={openHistory} disabled={!workspaceItemId}>
            {language === 'zh' ? '检查任务状态' : 'Check task status'}
          </button>
        ) : null}
        {terminal && presentation.status !== 'submission_unknown' && onRegenerate ? (
          <button
            className="secondary-button"
            disabled={pendingActions.has('regenerate')}
            type="button"
            onClick={() => {
              if (regeneratePending.current) return
              regeneratePending.current = true
              setPendingActions((current) => new Set([...current, 'regenerate']))
              void onRegenerate()
                .catch(() =>
                  onError(
                    language === 'zh'
                      ? '无法再次生成，请检查原模型与素材是否可用。'
                      : 'Cannot generate again. Check the original model and references.',
                  ),
                )
                .finally(() => {
                  regeneratePending.current = false
                  setPendingActions((current) => {
                    const next = new Set(current)
                    next.delete('regenerate')
                    return next
                  })
                })
            }}
          >
            <RotateCcw size={16} />
            {language === 'zh' ? '再次生成' : 'Generate again'}
          </button>
        ) : null}
        <ActionMenu
          iconOnly
          label={language === 'zh' ? '消息更多操作' : 'More message actions'}
          items={[
            { id: 'prompt', label: copy.usePromptAgain, onSelect: () => onUsePromptAgain(presentation.prompt) },
            {
              id: 'history',
              label: language === 'zh' ? '在任务历史中查看' : 'View in task history',
              disabled: !workspaceItemId,
              onSelect: openHistory,
            },
            ...(terminal && onDelete
              ? [
                  {
                    id: 'delete',
                    label: copy.messageStream.delete,
                    danger: true,
                    disabled: deletePending,
                    onSelect: () => {
                      if (window.confirm(copy.messageStream.confirmDelete))
                        void controller
                          .delete(presentation.taskId, onDelete)
                          .catch(() => onError(localized.tasks.errors.delete))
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
