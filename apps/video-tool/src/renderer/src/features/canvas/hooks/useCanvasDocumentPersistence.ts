import type { CanvasRecoveryDraft, CanvasRecoveryTemplateDraft } from '../../../../../shared/ipc/canvasRecovery'
import { CanvasRecoveryClient } from '../application/CanvasRecoveryClient'
import { workspaceLeaveBarrier } from '../../../app/WorkspaceLeaveBarrier'
import type { CanvasOperation, WorkflowDocument } from '@hoodmagic/video-core'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { useCallback, useMemo, useEffect, useRef } from 'react'

import type { VideoToolApi } from '../../../../../shared/video'
import {
  flushWorkflowOnDispose,
  isOfflinePersistenceError,
  WorkflowAutosaveQueue,
  type CanvasWorkflowAcknowledgement,
  type WorkflowAutosaveSnapshot,
  type WorkflowSelectionAutosaveGate,
} from '../../../workflow/canvasModel'
import type { WorkflowHistory } from '../../../workflow/history'
import { CanvasCommandClient, CanvasCommandRejectedError } from '../application/CanvasCommandClient'
import type { SequencePatch } from '../application/sequenceEditorModel'
import { correctRejectedCanvasReference } from '../application/canvasRejectedReference'
import { waitForCanvasPersistence } from './canvasPersistenceWait'

type UseCanvasDocumentPersistenceOptions = Readonly<{
  api: VideoToolApi
  historyRef: RefObject<WorkflowHistory>
  initialWorkflow: WorkflowDocument
  restoredRecovery?: CanvasRecoveryDraft
  mountedRef: RefObject<boolean>
  onCanvasAcknowledged: (acknowledgement: CanvasWorkflowAcknowledgement) => void
  persistenceRef: RefObject<WorkflowAutosaveSnapshot>
  saveTimerRef: RefObject<number | undefined>
  selectionAutosaveGateRef: RefObject<WorkflowSelectionAutosaveGate>
  selectionPromiseRef: RefObject<Promise<boolean> | undefined>
  setPersistence: Dispatch<SetStateAction<WorkflowAutosaveSnapshot>>
  onReferenceRejected?: (workflow: WorkflowDocument, nodeId?: string) => void
}>

export const useCanvasDocumentPersistence = ({
  api,
  historyRef,
  initialWorkflow,
  restoredRecovery,
  mountedRef,
  onCanvasAcknowledged,
  persistenceRef,
  saveTimerRef,
  selectionAutosaveGateRef,
  selectionPromiseRef,
  setPersistence,
  onReferenceRejected,
}: UseCanvasDocumentPersistenceOptions) => {
  const editEpoch = useRef(0)
  const updatePersistence = useCallback(
    (snapshot: WorkflowAutosaveSnapshot): void => {
      persistenceRef.current = snapshot
      if (mountedRef.current) setPersistence(snapshot)
    },
    [mountedRef, persistenceRef, setPersistence],
  )

  const canvasCommandClient = useMemo(() => {
    const client = new CanvasCommandClient(api, initialWorkflow)
    if (restoredRecovery?.pendingCommand) client.restorePendingCommand(restoredRecovery.pendingCommand)
    return client
  }, [api, initialWorkflow, restoredRecovery])
  const retainedTemplate = useRef<CanvasRecoveryTemplateDraft | undefined>(restoredRecovery?.templateDraft)
  const recovery = useMemo(() => new CanvasRecoveryClient(api, restoredRecovery?.sessionId, restoredRecovery?.draftRevision), [api, initialWorkflow.id, restoredRecovery])
  const saveFormalDocument = useCallback(async (workflow: WorkflowDocument, expectedRevision: number) => {
    try {
      return await canvasCommandClient.saveAcknowledgement(workflow, expectedRevision)
    } catch (failure) {
      if (onReferenceRejected && failure instanceof CanvasCommandRejectedError && ['canvas_reference_invalid', 'canvas_frame_dependency_invalid'].includes(failure.rejection.code) && (failure.rejection.edgeId || (failure.rejection.nodeId && failure.rejection.field))) {
        const corrected = correctRejectedCanvasReference(autosave.getAcknowledgedWorkflow(), workflow, historyRef.current.present, failure.rejection)
        if (corrected) {
          onReferenceRejected(corrected, failure.rejection.nodeId)
          canvasCommandClient.discardStagedOperations()
          autosave.enqueue(corrected)
        }
      }
      throw failure
    }
  }, [canvasCommandClient, historyRef, onReferenceRejected])
  const autosave = useMemo(
    () =>
      new WorkflowAutosaveQueue(initialWorkflow, saveFormalDocument, {
        isOfflineError: isOfflinePersistenceError,
        hasPendingCommand: () => Boolean(canvasCommandClient.exportPendingCommand()) || canvasCommandClient.hasStagedSequenceOutput(),
        onSnapshotChange: updatePersistence,
        onAcknowledged: onCanvasAcknowledged,
      }),
    [saveFormalDocument, canvasCommandClient, initialWorkflow, onCanvasAcknowledged, updatePersistence],
  )

  const acknowledgeCanvasWorkflow = useCallback(
    (acknowledgement: CanvasWorkflowAcknowledgement): void => {
      autosave.acceptAcknowledgement(acknowledgement)
    },
    [autosave],
  )

  const clearSaveTimer = useCallback((): void => {
    if (saveTimerRef.current === undefined) return
    window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = undefined
  }, [saveTimerRef])

  const scheduleAutosave = useCallback(
    (workflow: WorkflowDocument, operations?: readonly CanvasOperation[], operationBase?: WorkflowDocument): void => {
      clearSaveTimer()
      if (!mountedRef.current) return
      editEpoch.current++
      if (persistenceRef.current.status === 'conflict') return
      if (selectionAutosaveGateRef.current.defer(workflow, operations, operationBase)) return
      if (operations && operationBase) canvasCommandClient.stage(operationBase, workflow, operations)
      else canvasCommandClient.discardStagedOperations()
      autosave.enqueue(workflow)
    },
    [autosave, canvasCommandClient, clearSaveTimer, mountedRef, persistenceRef, selectionAutosaveGateRef],
  )

  const submitSequenceOutput = useCallback(async (base: WorkflowDocument, patch: SequencePatch): Promise<void> => {
    if (!mountedRef.current || historyRef.current.present !== base || persistenceRef.current.status !== 'idle' ||
      selectionPromiseRef.current) throw new Error('canvas_sequence_changed')
    clearSaveTimer()
    editEpoch.current++
    canvasCommandClient.stageSequenceOutput(base, patch)
    try {
      await autosave.flush(base)
    } catch (error) {
      // A definitive rejection left the timeline untouched and needs no draft recovery.
      if (error instanceof CanvasCommandRejectedError && historyRef.current.present === base) autosave.reset(base)
      throw error
    }
  }, [autosave, canvasCommandClient, clearSaveTimer, historyRef, mountedRef, persistenceRef, selectionPromiseRef])

  const disposePersistence = useCallback(async (_allowDecision = false): Promise<void> => {
    clearSaveTimer()
    await waitForCanvasPersistence(async (assertWaiting) => {
      if (selectionPromiseRef.current) await Promise.allSettled([selectionPromiseRef.current])
      assertWaiting()
      await autosave.settleInFlight()
      // A timed-out leave must not later submit a new flush from a stale visit.
      // The original command remains owned by the autosave queue until it settles.
      assertWaiting()
      if (autosave.getSnapshot().status === 'conflict') throw new Error('Canvas save conflict.')
      await flushWorkflowOnDispose(autosave, () => historyRef.current.present)
      assertWaiting()
      if (autosave.getSnapshot().status === 'conflict') throw new Error('Canvas save conflict.')
    })
  }, [autosave, clearSaveTimer, historyRef, selectionPromiseRef])

  const prepareAssistantSelection = useCallback(async () => {
    clearSaveTimer()
    const epoch = editEpoch.current
    return waitForCanvasPersistence(async assertWaiting => {
      if (selectionPromiseRef.current && !await selectionPromiseRef.current) throw new Error('canvas_selection_save_failed')
      assertWaiting()
      if (!mountedRef.current || editEpoch.current !== epoch) throw new Error('canvas_selection_changed')
      await autosave.settleInFlight()
      assertWaiting()
      if (!mountedRef.current || editEpoch.current !== epoch) throw new Error('canvas_selection_changed')
      if (autosave.getSnapshot().status === 'conflict') throw new Error('canvas_selection_conflict')
      const workflow = await autosave.flush(historyRef.current.present)
      assertWaiting()
      if (!mountedRef.current || editEpoch.current !== epoch) throw new Error('canvas_selection_changed')
      if (autosave.getSnapshot().status !== 'idle') throw new Error('canvas_selection_save_failed')
      return { workflow, editEpoch: epoch, assignments: autosave.getLastAcknowledgement().nodeIdentityAssignments }
    })
  }, [autosave, clearSaveTimer, historyRef, mountedRef, selectionPromiseRef])

  const readAssistantSelectionEpoch = useCallback(() => editEpoch.current, [])

  useEffect(() => workspaceLeaveBarrier.register({
    id: `canvas:${initialWorkflow.id}`,
    prepare: async (reason) => { if (reason !== 'settings-close') await disposePersistence(true) },
  }), [initialWorkflow.id, disposePersistence])

  const restorationStarted = useRef(false)
  useEffect(() => {
    if (!restoredRecovery || restorationStarted.current) return
    restorationStarted.current = true
    const draft = historyRef.current.present
    scheduleAutosave(draft)
    void autosave.flush(draft).catch(() => {
      // The queue publishes the save failure. Existing recovery files remain intact.
    })
  }, [autosave, historyRef, restoredRecovery, scheduleAutosave])

  const retainCanvasDraft = useCallback(async (templateDraft?: CanvasRecoveryTemplateDraft): Promise<void> => {
    if (templateDraft) retainedTemplate.current = structuredClone(templateDraft)
    const draft = structuredClone(historyRef.current.present)
    const receipt = await recovery.checkpoint(draft, autosave.getSnapshot().acknowledgedRevision, canvasCommandClient.exportPendingCommand(), retainedTemplate.current)
    if (!receipt || receipt.workflowId !== draft.id) throw new Error('canvas_recovery_not_confirmed')
    if (!retainedTemplate.current && !canvasCommandClient.exportPendingCommand()) {
      // Closing a completed template removes only the exact already-saved copy.
      // Newer Canvas edits fail Main's full content/revision comparison and remain.
      await recovery.confirm(receipt, autosave.getSnapshot().acknowledgedRevision)
    }
  }, [autosave, canvasCommandClient, historyRef, recovery])

  const clearRetainedTemplateDraft = useCallback(async (): Promise<void> => {
    retainedTemplate.current = undefined
    await retainCanvasDraft()
  }, [retainCanvasDraft])

  const reportHistoryIdentityConflict = useCallback(
    (error: Error): void => {
      clearSaveTimer()
      autosave.reportConflict(error)
    },
    [autosave, clearSaveTimer],
  )

  return {
    autosave,
    acknowledgeCanvasWorkflow,
    submitSequenceOutput,
    canvasCommandClient,
    clearSaveTimer,
    disposePersistence,
    prepareAssistantSelection,
    readAssistantSelectionEpoch,
    retainCanvasDraft,
    clearRetainedTemplateDraft,
    reportHistoryIdentityConflict,
    scheduleAutosave,
  }
}
