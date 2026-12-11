import type { InterfaceLanguage } from '@hoodmagic/storage'
import { useCallback, useRef } from 'react'

import type { VideoGenerationNodeViewDto, VideoToolApi } from '../../../../shared/video'
import { rendererErrorMessage } from '../../i18n'
import { createCanvasRunCommandId } from '../../workflow/canvasWorkflowLoader'
import {
  getVideoGenerationV2Api,
  isActiveVideoGenerationRun,
  isRetryableVideoGenerationRun,
  requireVideoSelectionRevision,
} from '../../workflow/videoGenerationState'

export type VideoActionSingleFlight = Readonly<{
  run(key: string, action: () => Promise<void>): Promise<void>
}>

export const createVideoActionSingleFlight = (): VideoActionSingleFlight => {
  const pending = new Map<string, Promise<void>>()
  return {
    run: (key, action) => {
      const existing = pending.get(key)
      if (existing) return existing
      const operation = Promise.resolve()
        .then(action)
        .finally(() => {
          if (pending.get(key) === operation) pending.delete(key)
        })
      pending.set(key, operation)
      return operation
    },
  }
}

const requireVideoGenerationV2Api = (api: VideoToolApi) => {
  const videoApi = getVideoGenerationV2Api(api)
  if (!videoApi) throw new Error('Video generation runtime V2 is unavailable.')
  return videoApi
}

export const useVideoGenerationActions = ({
  api,
  views,
  workflowId,
  refresh,
  language,
  onError,
}: Readonly<{
  api: VideoToolApi
  views: ReadonlyMap<string, VideoGenerationNodeViewDto>
  workflowId: string
  refresh(): Promise<void>
  language: InterfaceLanguage
  onError(message: string): void
}>) => {
  const perform = useCallback(
    async (action: () => Promise<unknown>): Promise<void> => {
      try {
        await action()
        await refresh()
      } catch (error) {
        onError(rendererErrorMessage(error, language, 'canvas.operation'))
      }
    },
    [language, onError, refresh],
  )
  const singleFlightRef = useRef<VideoActionSingleFlight>(createVideoActionSingleFlight())
  const cancelVideoRun = useCallback(
    (runId: string): Promise<void> =>
      singleFlightRef.current.run(`cancel:${runId}`, () =>
        perform(() =>
          requireVideoGenerationV2Api(api).cancelVideoGeneration({ commandId: createCanvasRunCommandId(), runId }),
        ),
      ),
    [api, perform],
  )
  const retryVideoRun = useCallback(
    (runId: string): Promise<void> =>
      singleFlightRef.current.run(`retry:${runId}`, () =>
        perform(() =>
          requireVideoGenerationV2Api(api).retryVideoGeneration({
            commandId: createCanvasRunCommandId(),
            sourceRunId: runId,
          }),
        ),
      ),
    [api, perform],
  )
  const reconcileVideoRun = useCallback(
    (runId: string): Promise<void> =>
      singleFlightRef.current.run(`reconcile:${runId}`, () =>
        perform(() =>
          requireVideoGenerationV2Api(api).reconcileVideoGenerationResult({
            commandId: createCanvasRunCommandId(),
            sourceRunId: runId,
          }),
        ),
      ),
    [api, perform],
  )
  const cancelVideoGeneration = useCallback(
    async (nodeId: string): Promise<void> => {
      const run = views.get(nodeId)?.runs.find(isActiveVideoGenerationRun)
      if (run) await cancelVideoRun(run.id)
    },
    [cancelVideoRun, views],
  )
  const retryVideoGeneration = useCallback(
    async (nodeId: string): Promise<void> => {
      const run = views.get(nodeId)?.runs.find(isRetryableVideoGenerationRun)
      if (run) await retryVideoRun(run.id)
    },
    [retryVideoRun, views],
  )
  const pinVideoArtifact = useCallback(
    (nodeId: string, runId: string, artifactId: string): Promise<void> =>
      singleFlightRef.current.run(`pin:${nodeId}:${runId}:${artifactId}`, () =>
        perform(() =>
          requireVideoGenerationV2Api(api).pinVideoArtifact({
            commandId: createCanvasRunCommandId(),
            workflowId,
            nodeId,
            runId,
            artifactId,
            expectedSelectionRevision: requireVideoSelectionRevision(views.get(nodeId)),
          }),
        ),
      ),
    [api, perform, views, workflowId],
  )
  const resumeVideoAutoSelection = useCallback(
    (nodeId: string): Promise<void> =>
      singleFlightRef.current.run(`resume:${nodeId}`, () =>
        perform(() =>
          requireVideoGenerationV2Api(api).resumeVideoAutoSelection({
            commandId: createCanvasRunCommandId(),
            workflowId,
            nodeId,
            expectedSelectionRevision: requireVideoSelectionRevision(views.get(nodeId)),
          }),
        ),
      ),
    [api, perform, views, workflowId],
  )

  return {
    cancelVideoGeneration,
    cancelVideoRun,
    reconcileVideoRun,
    pinVideoArtifact,
    resumeVideoAutoSelection,
    retryVideoGeneration,
    retryVideoRun,
  }
}
