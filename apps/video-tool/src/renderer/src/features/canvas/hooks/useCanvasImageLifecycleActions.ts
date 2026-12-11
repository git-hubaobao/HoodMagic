import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { RefObject } from 'react'
import { useCallback } from 'react'

import type { ImageGenerationNodeViewDto, VideoToolApi } from '../../../../../shared/video'
import { rendererErrorMessage } from '../../../i18n'
import { createCanvasRunCommandId } from '../../../workflow/canvasWorkflowLoader'
import { requireImageSelectionRevision } from '../../../workflow/imageGenerationState'

type ImageLifecycleApi = Pick<
  VideoToolApi,
  'cancelImageGeneration' | 'pinImageArtifact' | 'resumeImageAutoSelection' | 'retryImageGeneration'
>

type UseCanvasImageLifecycleActionsOptions = Readonly<{
  api: ImageLifecycleApi
  imageGenerationViews: ReadonlyMap<string, ImageGenerationNodeViewDto>
  languageRef: RefObject<InterfaceLanguage>
  loadRuns: () => Promise<void>
  onError: (message: string) => void
  workflowId: string
}>

export const useCanvasImageLifecycleActions = ({
  api,
  imageGenerationViews,
  languageRef,
  loadRuns,
  onError,
  workflowId,
}: UseCanvasImageLifecycleActionsOptions) => {
  const cancelImageRun = useCallback(
    async (runId: string): Promise<void> => {
      try {
        await api.cancelImageGeneration({ runId, commandId: createCanvasRunCommandId() })
        await loadRuns()
      } catch (error) {
        onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
      }
    },
    [api, languageRef, loadRuns, onError],
  )

  const retryImageRun = useCallback(
    async (runId: string): Promise<void> => {
      try {
        await api.retryImageGeneration({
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

  const cancelImageGeneration = useCallback(
    async (nodeId: string): Promise<void> => {
      const run = imageGenerationViews
        .get(nodeId)
        ?.runs.find((candidate) => !['cancelled', 'failed', 'interrupted', 'succeeded'].includes(candidate.status))
      if (run) await cancelImageRun(run.id)
    },
    [cancelImageRun, imageGenerationViews],
  )

  const retryImageGeneration = useCallback(
    async (nodeId: string): Promise<void> => {
      const run = imageGenerationViews
        .get(nodeId)
        ?.runs.find((candidate) =>
          ['cancelled', 'failed', 'interrupted', 'submission_unknown'].includes(candidate.status),
        )
      if (run) await retryImageRun(run.id)
    },
    [imageGenerationViews, retryImageRun],
  )

  const pinImageGenerationArtifact = useCallback(
    async (nodeId: string, runId: string, artifactId: string): Promise<void> => {
      try {
        await api.pinImageArtifact({
          commandId: createCanvasRunCommandId(),
          workflowId,
          nodeId,
          runId,
          artifactId,
          expectedSelectionRevision: requireImageSelectionRevision(imageGenerationViews.get(nodeId)),
        })
        await loadRuns()
      } catch (error) {
        onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
      }
    },
    [api, imageGenerationViews, languageRef, loadRuns, onError, workflowId],
  )

  const resumeImageAutoSelection = useCallback(
    async (nodeId: string): Promise<void> => {
      try {
        await api.resumeImageAutoSelection({
          commandId: createCanvasRunCommandId(),
          workflowId,
          nodeId,
          expectedSelectionRevision: requireImageSelectionRevision(imageGenerationViews.get(nodeId)),
        })
        await loadRuns()
      } catch (error) {
        onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
      }
    },
    [api, imageGenerationViews, languageRef, loadRuns, onError, workflowId],
  )

  return {
    cancelImageGeneration,
    cancelImageRun,
    pinImageGenerationArtifact,
    resumeImageAutoSelection,
    retryImageGeneration,
    retryImageRun,
  }
}
