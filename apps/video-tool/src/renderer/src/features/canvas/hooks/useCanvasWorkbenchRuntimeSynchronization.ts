import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { CanvasOperation, WorkflowDocument, WorkflowNodeRun } from '@hoodmagic/video-core'
import type { RefObject } from 'react'
import { useCallback, useEffect, useRef } from 'react'

import type { VideoToolApi } from '../../../../../shared/video'
import { rendererErrorMessage } from '../../../i18n'
import type { WorkflowAutosaveQueue } from '../../../workflow/canvasModel'
import type { WorkflowHistory } from '../../../workflow/history'
import type { CanvasCommandClient, CanvasWorkflowAcknowledgement } from '../application/CanvasCommandClient'
import type { CanvasQueryClient } from '../application/CanvasQueryClient'
import { deferInitialCanvasRuntimeLoad } from './canvasRuntimeHydration'
import type { useCanvasWorkbenchRuntimeState } from './useCanvasWorkbenchRuntimeState'
import { useCanvasWorkflowEvents } from './useCanvasWorkflowEvents'

type RuntimeSynchronizationOptions = Readonly<{
  api: VideoToolApi
  acknowledgeCanvasWorkflow: (acknowledgement: CanvasWorkflowAcknowledgement) => void
  autosave: WorkflowAutosaveQueue
  canvasCommandClient: CanvasCommandClient
  disposePersistence: () => Promise<void>
  historyRef: RefObject<WorkflowHistory>
  languageRef: RefObject<InterfaceLanguage>
  mountedRef: RefObject<boolean>
  onError: (message: string) => void
  queryClient: CanvasQueryClient
  reconcileSelection: (document: WorkflowDocument) => void
  replaceHistory: (history: WorkflowHistory) => void
  runtime: ReturnType<typeof useCanvasWorkbenchRuntimeState>
  scheduleAutosave: (
    workflow: WorkflowDocument,
    operations?: readonly CanvasOperation[],
    operationBase?: WorkflowDocument,
  ) => void
  workflow: WorkflowDocument
  workflowId: string
  suspended?: boolean
}>

export const reportCanvasPersistenceDisposal = async (
  disposePersistence: () => Promise<void>,
  languageRef: Readonly<{ current: InterfaceLanguage }>,
  onError: (message: string) => void,
): Promise<void> => {
  try {
    await disposePersistence()
  } catch (error) {
    onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
  }
}

export const mergeCanvasRunsAfterRead = (
  loaded: readonly WorkflowNodeRun[],
  before: ReadonlyMap<string, WorkflowNodeRun>,
  current: readonly WorkflowNodeRun[],
): WorkflowNodeRun[] => {
  const merged = new Map(loaded.map((run) => [run.id, run]))
  for (const run of current) if (before.get(run.id) !== run) merged.set(run.id, run)
  return [...merged.values()]
}

export const useCanvasWorkbenchRuntimeSynchronization = ({
  api,
  acknowledgeCanvasWorkflow,
  autosave,
  canvasCommandClient,
  disposePersistence,
  historyRef,
  languageRef,
  mountedRef,
  onError,
  queryClient,
  reconcileSelection,
  replaceHistory,
  runtime,
  scheduleAutosave,
  workflow,
  workflowId,
  suspended = false,
}: RuntimeSynchronizationOptions) => {
  const initialRuntimeLoadRef = useRef<Readonly<{ workflowId: string; completed: boolean }> | undefined>(undefined)
  const {
    audioGenerationState: { prepare: prepareAudioGenerationState },
    projectLoadedImageViews,
    projectLoadedTextViews,
    projectLoadedVideoViews,
    replaceRuns,
    runsRef,
    setImageGenerationViews,
    setTextGenerationViews,
    setVideoGenerationViews,
  } = runtime
  const prepareRuns = useCallback(
    async (document: WorkflowDocument, signal?: AbortSignal): Promise<(() => void) | undefined> => {
      const nodes = document.nodes
      const before = new Map(runsRef.current.map((run) => [run.id, run]))
      const textNodeIds = nodes.filter((node) => node.type === 'text_generation').map((node) => node.id)
      const imageNodeIds = nodes.filter((node) => node.type === 'image_generation').map((node) => node.id)
      const videoNodeIds = nodes.filter((node) => node.type === 'video_generation').map((node) => node.id)
      const [outcome, applyAudio] = await Promise.all([
        queryClient.loadRuntime(
          { workflowId, textNodeIds, imageNodeIds, videoNodeIds },
          signal ? { signal } : undefined,
        ),
        prepareAudioGenerationState(nodes, signal),
      ])
      if (outcome.status === 'cancelled' || signal?.aborted || !applyAudio) return
      return () => {
        if (signal?.aborted) return
        // Live completions received while reading outrank the older query.
        replaceRuns(mergeCanvasRunsAfterRead(outcome.value.workflowRuns, before, runsRef.current))
        setTextGenerationViews(() => projectLoadedTextViews(textNodeIds, outcome.value.textViews))
        setImageGenerationViews(() => projectLoadedImageViews(imageNodeIds, outcome.value.imageViews))
        setVideoGenerationViews(() => projectLoadedVideoViews(videoNodeIds, outcome.value.videoViews))
        applyAudio()
      }
    },
    [
      prepareAudioGenerationState,
      projectLoadedImageViews,
      projectLoadedTextViews,
      projectLoadedVideoViews,
      queryClient,
      replaceRuns,
      runsRef,
      setImageGenerationViews,
      setTextGenerationViews,
      setVideoGenerationViews,
      workflowId,
    ],
  )
  const loadRuns = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      try {
        const apply = await prepareRuns(historyRef.current.present, signal)
        if (!apply || signal?.aborted) return
        apply()
      } catch (error) {
        if (!signal?.aborted) onError(rendererErrorMessage(error, languageRef.current, 'canvas.load'))
      }
    },
    [historyRef, languageRef, onError, prepareRuns],
  )

  const upsertRun = useCallback(
    (run: WorkflowNodeRun): void => {
      const current = runsRef.current
      replaceRuns(
        current.some((candidate) => candidate.id === run.id)
          ? current.map((candidate) => (candidate.id === run.id ? run : candidate))
          : [run, ...current],
      )
    },
    [replaceRuns, runsRef],
  )

  useEffect(() => {
    if (suspended) return
    const controller = new AbortController()
    let initialLoad = initialRuntimeLoadRef.current
    if (!initialLoad || initialLoad.workflowId !== workflow.id) {
      initialLoad = { workflowId: workflow.id, completed: false }
      initialRuntimeLoadRef.current = initialLoad
    }
    if (initialLoad.completed) {
      void loadRuns(controller.signal)
      return () => controller.abort()
    }
    const cancelDeferredLoad = deferInitialCanvasRuntimeLoad(workflow.nodes.length, () => {
      initialRuntimeLoadRef.current = { workflowId: workflow.id, completed: true }
      void loadRuns(controller.signal)
    })
    return () => {
      cancelDeferredLoad()
      controller.abort()
    }
  }, [loadRuns, suspended, workflow.id, workflow.nodes.length])

  useCanvasWorkflowEvents({
    api,
    acknowledgeCanvasWorkflow,
    autosave,
    canvasCommandClient,
    historyRef,
    languageRef,
    onError,
    reconcileSelection,
    replaceHistory,
    scheduleAutosave,
    upsertRun,
    workflowId,
  })

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      void reportCanvasPersistenceDisposal(disposePersistence, languageRef, onError)
    }
  }, [disposePersistence, languageRef, mountedRef, onError])

  return { loadRuns, prepareRuns, upsertRun }
}
