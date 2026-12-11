import type { WorkflowNodeRun } from '@hoodmagic/video-core'
import type { RefObject } from 'react'
import { useCallback } from 'react'

import type { VideoToolApi } from '../../../../../shared/video'
import { rendererErrorMessage } from '../../../i18n'

type UseCanvasRunArtifactActionsOptions = Readonly<{
  api: VideoToolApi
  languageRef: RefObject<'en' | 'zh'>
  noDownloadTaskMessage: string
  onDownloadTask: (taskId: string) => Promise<void>
  onError: (message: string) => void
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
  runCancelledMessage: string
  upsertRun: (run: WorkflowNodeRun) => void
}>

export const useCanvasRunArtifactActions = ({
  api,
  languageRef,
  noDownloadTaskMessage,
  onDownloadTask,
  onError,
  onToast,
  runCancelledMessage,
  upsertRun,
}: UseCanvasRunArtifactActionsOptions) => {
  const cancelRun = useCallback(
    async (run: WorkflowNodeRun): Promise<boolean> => {
      try {
        upsertRun(
          await api.cancelWorkflowRun({
            workflowId: run.workflowId,
            runId: run.id,
          }),
        )
        onToast(runCancelledMessage)
        return true
      } catch (error) {
        onError(rendererErrorMessage(error, languageRef.current, 'workflow.run'))
        return false
      }
    },
    [api, languageRef, onError, onToast, runCancelledMessage, upsertRun],
  )

  const downloadRun = useCallback(
    async (run: WorkflowNodeRun): Promise<boolean> => {
      if (!run.taskId) {
        onError(noDownloadTaskMessage)
        return false
      }
      try {
        await onDownloadTask(run.taskId)
        return true
      } catch (error) {
        console.warn('[magic-canvas] run download failed', error)
        onError(rendererErrorMessage(error, languageRef.current, 'download'))
        return false
      }
    },
    [languageRef, noDownloadTaskMessage, onDownloadTask, onError],
  )

  const downloadImageArtifact = useCallback(
    async (artifactId: string): Promise<boolean> => {
      try {
        await api.downloadImageArtifact(artifactId)
        return true
      } catch (error) {
        onError(rendererErrorMessage(error, languageRef.current, 'download'))
        return false
      }
    },
    [api, languageRef, onError],
  )

  return { cancelRun, downloadImageArtifact, downloadRun }
}
