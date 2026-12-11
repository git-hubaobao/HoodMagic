import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { RefObject } from 'react'
import { useCallback, useEffect } from 'react'

import type { TextGenerationNodeViewDto, VideoToolApi } from '../../../../../shared/video'
import { getCopy, rendererErrorMessage } from '../../../i18n'
import { createCanvasRunCommandId } from '../../../workflow/canvasWorkflowLoader'
import { requireTextSelectionRevision } from '../../../workflow/textGenerationState'
import { claimGenerationNotification } from '../../../components/generation/generationNotificationDedup'
import { textNodeRunPresentation } from '../../../components/workflow/textNodeRunPresentation'

type TextLifecycleApi = Pick<
  VideoToolApi,
  'cancelTextGeneration' | 'pinTextArtifact' | 'resumeTextAutoSelection' | 'retryTextGeneration'
> & Partial<Pick<VideoToolApi, 'recoverTextGenerationOutput'>>

type UseCanvasTextLifecycleActionsOptions = Readonly<{
  api: TextLifecycleApi
  languageRef: RefObject<InterfaceLanguage>
  loadRuns: () => Promise<void>
  onError: (message: string) => void
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
  textGenerationViews: ReadonlyMap<string, TextGenerationNodeViewDto>
  workflowId: string
}>

export const useCanvasTextLifecycleActions = ({
  api,
  languageRef,
  loadRuns,
  onError,
  onToast,
  textGenerationViews,
  workflowId,
}: UseCanvasTextLifecycleActionsOptions) => {
  useEffect(() => {
    for (const view of textGenerationViews.values()) {
      const run = view.runs[0]
      if (!run || !['submission_unknown', 'failed', 'materialization_pending'].includes(run.status) && run.textAdoption !== 'storage_pending') continue
      const identity = `text:${workflowId}:${run.id}:${run.status}:${run.textAdoption ?? ''}:${run.error?.textDiagnostic?.stage ?? ''}:${run.error?.code ?? ''}`
      if (!claimGenerationNotification(identity)) continue
      const zh = languageRef.current === 'zh', stage = run.error?.textDiagnostic?.stage
      onError(run.textAdoption === 'storage_pending'
        ? zh ? '结果已生成，正文保存未完成，请从节点历史恢复本地保存。' : 'The result was generated, but its body could not be saved. Recover the local save from node history.'
        : stage === 'http_response'
          ? zh ? '服务返回错误，本次未取得可用文本，请从节点历史查看详情。' : 'The service returned an error and no usable text. Open node history for details.'
          : stage === 'stream_parse' || stage === 'stream_terminal'
            ? zh ? '已收到响应，但文本读取未完成，请从节点历史查看详情。' : 'A response was received, but reading the text did not complete. Open node history for details.'
            : zh
        ? run.status === 'submission_unknown' ? '文本生成未能确认结果，请从节点历史查看任务详情。' : '文本生成未完成，请从节点历史查看任务详情。'
        : run.status === 'submission_unknown' ? 'The text generation result could not be confirmed. Open node history for task details.' : 'Text generation did not complete. Open node history for task details.')
    }
  }, [textGenerationViews, onError, languageRef, workflowId])
  const cancelTextGeneration = useCallback(
    async (nodeId: string): Promise<void> => {
      const run = textGenerationViews
        .get(nodeId)
        ?.runs.find((candidate) => textNodeRunPresentation([candidate]).canCancel)
      if (!run) return
      try {
        await api.cancelTextGeneration({
          runId: run.id,
          commandId: createCanvasRunCommandId(),
        })
        await loadRuns()
      } catch (error) {
        onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
      }
    },
    [api, languageRef, loadRuns, onError, textGenerationViews],
  )

  const retryTextGeneration = useCallback(
    async (nodeId: string): Promise<void> => {
      const run = textGenerationViews
        .get(nodeId)
        ?.runs.find((candidate) =>
          ['cancelled', 'failed', 'interrupted', 'submission_unknown'].includes(candidate.status),
        )
      if (!run) return
      try {
        await api.retryTextGeneration({
          sourceRunId: run.id,
          commandId: createCanvasRunCommandId(),
        })
        await loadRuns()
      } catch (error) {
        onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
      }
    },
    [api, languageRef, loadRuns, onError, textGenerationViews],
  )

  const copyTextGeneration = useCallback(
    async (nodeId: string): Promise<void> => {
      const text = textGenerationViews.get(nodeId)?.activeText
      if (!text) return
      try {
        await navigator.clipboard.writeText(text)
        onToast(getCopy(languageRef.current).common.copied, undefined, 'success')
      } catch (error) {
        onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
      }
    },
    [languageRef, onError, onToast, textGenerationViews],
  )

  const cancelTextRun = useCallback(
    async (runId: string): Promise<void> => {
      try {
        await api.cancelTextGeneration({ runId, commandId: createCanvasRunCommandId() })
        await loadRuns()
      } catch (error) {
        onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
      }
    },
    [api, languageRef, loadRuns, onError],
  )

  const retryTextRun = useCallback(
    async (runId: string): Promise<void> => {
      try {
        await api.retryTextGeneration({
          sourceRunId: runId,
          commandId: createCanvasRunCommandId(),
        })
        await loadRuns()
      } catch (error) {
        onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
      }
    },
    [api, languageRef, loadRuns, onError],
  )

  const recoverTextRun = useCallback(async (runId: string): Promise<void> => {
    try {
      if (!api.recoverTextGenerationOutput) throw new Error('Local output recovery unavailable')
      await api.recoverTextGenerationOutput({ runId, commandId: createCanvasRunCommandId() })
      await loadRuns()
    } catch (error) {
      onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
    }
  }, [api, languageRef, loadRuns, onError])

  const pinTextArtifact = useCallback(
    async (nodeId: string, runId: string, artifactId: string): Promise<void> => {
      try {
        await api.pinTextArtifact({
          commandId: createCanvasRunCommandId(),
          workflowId,
          nodeId,
          runId,
          artifactId,
          expectedSelectionRevision: requireTextSelectionRevision(textGenerationViews.get(nodeId)),
        })
        await loadRuns()
      } catch (error) {
        onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
      }
    },
    [api, languageRef, loadRuns, onError, textGenerationViews, workflowId],
  )

  const resumeTextAutoSelection = useCallback(
    async (nodeId: string): Promise<void> => {
      try {
        await api.resumeTextAutoSelection({
          commandId: createCanvasRunCommandId(),
          workflowId,
          nodeId,
          expectedSelectionRevision: requireTextSelectionRevision(textGenerationViews.get(nodeId)),
        })
        await loadRuns()
      } catch (error) {
        onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
      }
    },
    [api, languageRef, loadRuns, onError, textGenerationViews, workflowId],
  )

  return {
    cancelTextGeneration,
    cancelTextRun,
    copyTextGeneration,
    pinTextArtifact,
    resumeTextAutoSelection,
    retryTextGeneration,
    retryTextRun,
    recoverTextRun,
  }
}
