import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { CanvasOperation, WorkflowDocument, WorkflowNodeRun } from '@hoodmagic/video-core'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { useCallback } from 'react'

import type { VideoToolApi } from '../../../../../shared/video'
import { rendererErrorMessage } from '../../../i18n'
import {
  isWorkflowRevisionConflict,
  reconcileWorkflowSelectionResponse,
  selectImageNodeRunOutput,
  type WorkflowAutosaveQueue,
  type WorkflowAutosaveSnapshot,
  type WorkflowSelectionAutosaveGate,
} from '../../../workflow/canvasModel'
import type { WorkflowHistory } from '../../../workflow/history'
import type { CanvasCommandClient } from '../application/CanvasCommandClient'

type UseCanvasRunSelectionActionOptions = Readonly<{
  api: Pick<VideoToolApi, 'selectWorkflowRun'>
  autosave: WorkflowAutosaveQueue
  canvasCommandClient: CanvasCommandClient
  clearSaveTimer: () => void
  historyRef: RefObject<WorkflowHistory>
  languageRef: RefObject<InterfaceLanguage>
  mountedRef: RefObject<boolean>
  onError: (message: string) => void
  persistenceRef: RefObject<WorkflowAutosaveSnapshot>
  reloadingRef?: RefObject<boolean>
  reconcileSelection: (workflow: WorkflowDocument) => void
  replaceHistory: (history: WorkflowHistory) => void
  runsRef: RefObject<readonly WorkflowNodeRun[]>
  scheduleAutosave: (
    workflow: WorkflowDocument,
    operations?: readonly CanvasOperation[],
    operationBase?: WorkflowDocument,
  ) => void
  selectionAutosaveGateRef: RefObject<WorkflowSelectionAutosaveGate>
  selectionInFlightRef: RefObject<boolean>
  selectionPromiseRef: RefObject<Promise<boolean> | undefined>
  setSelectionInFlight: Dispatch<SetStateAction<boolean>>
}>

export const useCanvasRunSelectionAction = ({
  api,
  autosave,
  canvasCommandClient,
  clearSaveTimer,
  historyRef,
  languageRef,
  mountedRef,
  onError,
  persistenceRef,
  reloadingRef,
  reconcileSelection,
  replaceHistory,
  runsRef,
  scheduleAutosave,
  selectionAutosaveGateRef,
  selectionInFlightRef,
  selectionPromiseRef,
  setSelectionInFlight,
}: UseCanvasRunSelectionActionOptions) =>
  useCallback(
    (nodeId: string, runId: string, outputId?: string): Promise<boolean> => {
      if (
        persistenceRef.current.status === 'conflict' ||
        reloadingRef?.current ||
        selectionPromiseRef.current ||
        !mountedRef.current
      ) {
        return Promise.resolve(false)
      }

      const operation = (async (): Promise<boolean> => {
        selectionInFlightRef.current = true
        selectionAutosaveGateRef.current.begin()
        setSelectionInFlight(true)
        clearSaveTimer()
        try {
          const base = await autosave.flush(historyRef.current.present)
          const selected = await api.selectWorkflowRun({
            workflowId: base.id,
            nodeId,
            runId,
            expectedRevision: base.revision,
            ...(outputId ? { outputId } : {}),
          })
          if (outputId) {
            selectImageNodeRunOutput(selected, nodeId, runId, outputId, runsRef.current)
          }
          clearSaveTimer()
          const resolution = reconcileWorkflowSelectionResponse(base, historyRef.current.present, selected, nodeId)
          if (resolution.kind === 'conflict') {
            const conflict = new Error(
              'Stale workflow revision: server and local content both changed during version selection.',
            )
            autosave.reportConflict(conflict)
            const current = historyRef.current
            replaceHistory({ ...current, present: resolution.workflow })
            reconcileSelection(resolution.workflow)
            if (mountedRef.current) {
              onError(rendererErrorMessage(conflict, languageRef.current, 'canvas.operation'))
            }
            return false
          }

          if (resolution.shouldSave && !selectionAutosaveGateRef.current.rebase(selected, resolution.workflow)) {
            throw new Error('Canvas selection rebase is missing deferred semantic operations.')
          }
          if (autosave.acceptRemote(selected)) canvasCommandClient.reset(selected)
          const current = historyRef.current
          replaceHistory({ ...current, present: resolution.workflow })
          reconcileSelection(resolution.workflow)
          return true
        } catch (error) {
          clearSaveTimer()
          if (isWorkflowRevisionConflict(error)) {
            autosave.reportConflict(error)
          }
          if (mountedRef.current) {
            if (!isWorkflowRevisionConflict(error)) {
              const retry = canvasCommandClient.getPlannedOperationEnvelope()
              if (retry) {
                scheduleAutosave(retry.workflow, retry.operations, retry.operationBase)
              }
            }
            onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
          }
          return false
        } finally {
          selectionInFlightRef.current = false
          if (mountedRef.current) {
            setSelectionInFlight(false)
          }
          selectionAutosaveGateRef.current.finish(scheduleAutosave)
        }
      })()

      selectionPromiseRef.current = operation
      void operation.finally(() => {
        if (selectionPromiseRef.current === operation) {
          selectionPromiseRef.current = undefined
        }
      })
      return operation
    },
    [
      api,
      autosave,
      canvasCommandClient,
      clearSaveTimer,
      historyRef,
      languageRef,
      mountedRef,
      onError,
      persistenceRef,
      reloadingRef,
      reconcileSelection,
      replaceHistory,
      runsRef,
      scheduleAutosave,
      selectionAutosaveGateRef,
      selectionInFlightRef,
      selectionPromiseRef,
      setSelectionInFlight,
    ],
  )
