import { useCallback } from 'react'

import { getCopy } from '../../../i18n'
import type { CanvasSurfaceRunActionsOptions } from '../canvasSurfaceRunTypes'
import {
  useCanvasRetryEligibility,
  useCanvasRetryRunCommand,
  useCanvasRunCommand,
  useCanvasRunEligibility,
} from './canvasWorkbenchActionHooks'
import { useCanvasRunPreflightDiagnostics } from './useCanvasRunPreflightDiagnostics'

export const useCanvasSurfaceRunCommands = ({
  props: { api, providerRuntimeCatalog, onError, onToast },
  scopes: { documentView, foundation, runtimeModel },
}: CanvasSurfaceRunActionsOptions) => {
  const {
    historyRef,
    language,
    languageRef,
    persistence,
    persistenceActions: { autosave, clearSaveTimer },
    persistenceRef,
    runtime: {
      audioGenerationState,
      imageGenerationViews,
      imageProfileLoadError,
      imageProfiles,
      imageProfilesLoaded,
      imageProfilesLoadedRef,
      imageProfilesRef,
      runs,
      runsRef,
      textGenerationViews,
      videoGenerationViews,
    },
    runningNodeIds,
    selectionInFlight,
    selectionInFlightRef,
    selectionPromiseRef,
    setImageGenerationViews,
    setVideoGenerationViews,
    setRunningNodeIds,
    setTextGenerationViews,
    settingsRef,
  } = foundation
  const { commitDocument } = documentView
  const { currentWorkflowWithAssetStatuses, loadRuns, upsertRun, workflow } = runtimeModel
  const t = getCopy(language).canvas
  const preflight = useCanvasRunPreflightDiagnostics({ api, persistence, workflow })
  const imageValidationReason = useCallback(
    (code?: string): string => {
      const detail = code ? ` (${code})` : ''
      return languageRef.current === 'zh'
        ? `鍥剧墖鐢熸垚閰嶇疆涓嶅彲鐢紝璇锋鏌ユ彁绀鸿瘝銆佹ā鍨嬪拰鍙傝€冨浘${detail}`
        : `Image generation configuration is unavailable. Check the prompt, model, and references${detail}`
    },
    [languageRef],
  )
  const disabledReasonFor = useCanvasRunEligibility({
    audioGenerationViews: audioGenerationState.views,
    copy: {
      reasons: {
        runConflict: t.reasons.runConflict,
      },
      submittingNode: t.submittingNode,
    },
    currentWorkflowWithAssetStatuses,
    imageGenerationViews,
    preflightDiagnostics: preflight.diagnostics,
    persistenceRef,
    runningNodeIds,
    textGenerationViews,
    videoGenerationViews,
    textModelOptions: foundation.modelOptions.textModelOptions,
    videoModelOptions: foundation.modelOptions.videoModelOptions,
    language,
  })
  const runNodeCommand = useCanvasRunCommand({
    api,
    autosave,
    clearSaveTimer,
    commitDocument,
    currentWorkflowWithAssetStatuses,
    disabledReasonFor,
    historyRef,
    languageRef,
    loadRuns,
    onError,
    onToast,
    runStartedLabel: t.runStarted,
    submissionInFlightLabel: t.submittingNode,
    setImageGenerationViews,
    setVideoGenerationViews,
    setRunningNodeIds,
    setTextGenerationViews,
    videoGenerationViews,
  })
  const runNode = useCallback((nodeId: string): Promise<boolean> => runNodeCommand(nodeId), [runNodeCommand])
  const retryRun = useCanvasRetryRunCommand({
    api,
    autosave,
    clearSaveTimer,
    historyRef,
    imageProfileLoadError,
    imageProfilesLoadedRef,
    imageProfilesRef,
    imageValidationReason,
    loadRuns,
    providerRuntimeCatalog,
    onError,
    onToast,
    persistenceRef,
    runStartedLabel: t.runStarted,
    runningNodeIds,
    runsRef,
    selectionInFlightRef,
    selectionPromiseRef,
    setRunningNodeIds,
    settingsRef,
    upsertRun,
  })
  const retryDisabledReasonFor = useCanvasRetryEligibility({
    imageProfileLoadError,
    imageProfiles,
    imageProfilesLoaded,
    imageValidationReason,
    language,
    providerRuntimeCatalog,
    persistence,
    runningNodeIds,
    runs,
    selectionInFlight,
  })

  return { disabledReasonFor, retryDisabledReasonFor, retryRun, runNode }
}
