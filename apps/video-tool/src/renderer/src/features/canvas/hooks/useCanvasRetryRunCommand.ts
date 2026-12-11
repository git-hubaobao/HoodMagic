import type { VideoToolSettings } from '@hoodmagic/storage'
import type { WorkflowDocument, WorkflowNodeRun } from '@hoodmagic/video-core'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { useCallback } from 'react'

import type { ProviderRuntimeCatalogPublicDto, VideoToolApi } from '../../../../../shared/video'
import type { RuntimeImageProfile } from '../../../app/AppImageState'
import { rendererErrorMessage } from '../../../i18n'
import {
  isWorkflowRevisionConflict,
  submitRetryWithPreflight,
  type WorkflowAutosaveSnapshot,
} from '../../../workflow/canvasModel'
import { createCanvasRunCommandId } from '../../../workflow/canvasWorkflowLoader'
import type { WorkflowHistory } from '../../../workflow/history'
import { type CanvasRetryEligibilityContext, canvasRetryDisabledReason } from './useCanvasRetryEligibility'

type RetryRunApi = Pick<VideoToolApi, 'retryWorkflowRun'>

type RetryRunAutosave = Readonly<{
  flush: (workflow: WorkflowDocument) => Promise<WorkflowDocument>
  reportConflict: (error: unknown) => void
}>

type UseCanvasRetryRunCommandOptions = Readonly<{
  api: RetryRunApi
  autosave: RetryRunAutosave
  clearSaveTimer: () => void
  historyRef: RefObject<WorkflowHistory>
  imageProfileLoadError: string | undefined
  imageProfilesLoadedRef: RefObject<boolean>
  imageProfilesRef: RefObject<readonly RuntimeImageProfile[]>
  imageValidationReason: (code?: string) => string
  loadRuns: () => Promise<void>
  providerRuntimeCatalog: ProviderRuntimeCatalogPublicDto
  onError: (message: string) => void
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
  persistenceRef: RefObject<WorkflowAutosaveSnapshot>
  runStartedLabel: string
  runningNodeIds: ReadonlySet<string>
  runsRef: RefObject<readonly WorkflowNodeRun[]>
  selectionInFlightRef: RefObject<boolean>
  selectionPromiseRef: RefObject<Promise<boolean> | undefined>
  setRunningNodeIds: Dispatch<SetStateAction<Set<string>>>
  settingsRef: RefObject<VideoToolSettings>
  upsertRun: (run: WorkflowNodeRun) => void
}>

export const useCanvasRetryRunCommand = ({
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
  runStartedLabel,
  runningNodeIds,
  runsRef,
  selectionInFlightRef,
  selectionPromiseRef,
  setRunningNodeIds,
  settingsRef,
  upsertRun,
}: UseCanvasRetryRunCommandOptions) =>
  useCallback(
    async (sourceRun: WorkflowNodeRun): Promise<boolean> => {
      const eligibilityContext = (): CanvasRetryEligibilityContext => ({
        imageProfileLoadError,
        imageProfiles: imageProfilesRef.current,
        imageProfilesLoaded: imageProfilesLoadedRef.current,
        imageValidationReason,
        language: settingsRef.current.interfaceLanguage,
        providerRuntimeCatalog,
        persistence: persistenceRef.current,
        runs: runsRef.current,
        selectionInFlight: selectionInFlightRef.current,
      })
      const reason = canvasRetryDisabledReason(eligibilityContext(), sourceRun, runningNodeIds.has(sourceRun.nodeId))
      if (reason) {
        onError(reason)
        return false
      }

      setRunningNodeIds((current) => new Set(current).add(sourceRun.nodeId))
      clearSaveTimer()
      try {
        const retried = await submitRetryWithPreflight({
          getDisabledReason: () => canvasRetryDisabledReason(eligibilityContext(), sourceRun, false),
          waitForSelection: async () => selectionPromiseRef.current,
          flush: () => autosave.flush(historyRef.current.present),
          submit: (acknowledged) =>
            api.retryWorkflowRun({
              workflowId: sourceRun.workflowId,
              runId: sourceRun.id,
              expectedRevision: acknowledged.revision,
              commandId: createCanvasRunCommandId(),
            }),
        })
        upsertRun(retried)
        onToast(runStartedLabel, undefined, 'success')
        return true
      } catch (error) {
        if (isWorkflowRevisionConflict(error)) autosave.reportConflict(error)
        void loadRuns()
        onError(rendererErrorMessage(error, settingsRef.current.interfaceLanguage, 'workflow.run'))
        return false
      } finally {
        setRunningNodeIds((current) => {
          const next = new Set(current)
          next.delete(sourceRun.nodeId)
          return next
        })
      }
    },
    [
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
      runStartedLabel,
      runningNodeIds,
      runsRef,
      selectionInFlightRef,
      selectionPromiseRef,
      setRunningNodeIds,
      settingsRef,
      upsertRun,
    ],
  )
