import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { CanvasOperation, WorkflowDocument, WorkflowNodeRun } from '@hoodmagic/video-core'
import { rebaseCanvasOperations } from '@hoodmagic/video-core'
import type { RefObject } from 'react'
import { useEffect, useRef } from 'react'
import type { ChatResultCanvasTransferredEvent } from '../../../../../shared/ipc/chatResultCanvasTransfer'
import type { VideoToolApi } from '../../../../../shared/video'
import { rendererErrorMessage } from '../../../i18n'
import { reconcileWorkflowDocumentEvent, type WorkflowAutosaveQueue } from '../../../workflow/canvasModel'
import { commitHistory, type WorkflowHistory } from '../../../workflow/history'
import {
  type CanvasTransferEventJournal,
  getCanvasTransferEventJournal,
} from '../../canvasTransfer/CanvasTransferEventJournal'
import {
  type CanvasCommandClient,
  type CanvasWorkflowAcknowledgement,
  deriveCanvasOperations,
} from '../application/CanvasCommandClient'
import { getCanvasAnnotationEventJournal } from './CanvasAnnotationEventJournal'
import { integrateCanvasAnnotationHistory, recoverCanvasAnnotationHistory } from './canvasAnnotationHistory'
import { integrateCanvasTransferHistory, mergeCanvasPublication } from './canvasTransferHistory'
import { previewPendingCanvasTransferHistory } from './pendingCanvasTransferHistory'

type UseCanvasWorkflowEventsOptions = Readonly<{
  api: VideoToolApi
  acknowledgeCanvasWorkflow: (acknowledgement: CanvasWorkflowAcknowledgement) => void
  autosave: WorkflowAutosaveQueue
  canvasCommandClient: CanvasCommandClient
  historyRef: RefObject<WorkflowHistory>
  languageRef: RefObject<InterfaceLanguage>
  onError: (message: string) => void
  reconcileSelection: (document: WorkflowDocument) => void
  replaceHistory: (history: WorkflowHistory) => void
  scheduleAutosave: (
    workflow: WorkflowDocument,
    operations?: readonly CanvasOperation[],
    operationBase?: WorkflowDocument,
  ) => void
  upsertRun: (run: WorkflowNodeRun) => void
  workflowId: string
  transferJournal?: CanvasTransferEventJournal
}>

type ApplyCanvasWorkflowDocumentEventOptions = Readonly<
  Pick<
    UseCanvasWorkflowEventsOptions,
    | 'autosave'
    | 'acknowledgeCanvasWorkflow'
    | 'canvasCommandClient'
    | 'historyRef'
    | 'languageRef'
    | 'onError'
    | 'reconcileSelection'
    | 'replaceHistory'
    | 'scheduleAutosave'
  >
>

/** A preceding autosave may have allocated permanent IDs before this transfer. */
export const applyCanvasTransferredDocumentEvent = (
  event: ChatResultCanvasTransferredEvent,
  options: ApplyCanvasWorkflowDocumentEventOptions,
): void => {
  const {
    acknowledgeCanvasWorkflow,
    autosave,
    canvasCommandClient,
    historyRef,
    replaceHistory,
    reconcileSelection,
    scheduleAutosave,
  } = options
  const alreadyLoaded = autosave.getAcknowledgedWorkflow().revision >= event.workflow.revision
  if (!alreadyLoaded) {
    const preceding = canvasCommandClient.acceptInFlightCommandDocumentEvent(event.beforeWorkflow, true)
    if (preceding) acknowledgeCanvasWorkflow(preceding)
  }
  const integrated = integrateCanvasTransferHistory(historyRef.current, autosave.getAcknowledgedWorkflow(), event)
  // Receipt replay is an old semantic event, not an authoritative latest graph.
  if (!alreadyLoaded && autosave.acceptRemote(event.workflow)) canvasCommandClient.reset(event.workflow)
  replaceHistory(integrated.history)
  reconcileSelection(integrated.history.present)
  if (integrated.operationsToSave.length)
    scheduleAutosave(integrated.history.present, integrated.operationsToSave, event.workflow)
}

export const applyCanvasWorkflowDocumentEvent = (
  eventWorkflow: WorkflowDocument,
  {
    acknowledgeCanvasWorkflow,
    autosave,
    canvasCommandClient,
    historyRef,
    languageRef,
    onError,
    reconcileSelection,
    replaceHistory,
    scheduleAutosave,
  }: ApplyCanvasWorkflowDocumentEventOptions,
): void => {
  const current = historyRef.current
  const acknowledgement = canvasCommandClient.acceptInFlightCommandDocumentEvent(eventWorkflow)
  if (acknowledgement) {
    acknowledgeCanvasWorkflow(acknowledgement)
    return
  }
  const base = autosave.getAcknowledgedWorkflow()
  const annotationCommand = eventWorkflow.appliedCanvasCommands?.find(
    (record) =>
      record.graphRevision === eventWorkflow.revision &&
      record.commandId.startsWith('video-annotation-') &&
      !current.present.appliedCanvasCommands?.some((previous) => previous.commandId === record.commandId),
  )
  let resolution: ReturnType<typeof reconcileWorkflowDocumentEvent>
  try {
    if (annotationCommand && eventWorkflow.revision > base.revision) {
      const workflow = mergeCanvasPublication(base, current.present, eventWorkflow)
      resolution = {
        kind: 'resolved',
        workflow,
        shouldSave: deriveCanvasOperations(eventWorkflow, workflow).length > 0,
      }
    } else resolution = reconcileWorkflowDocumentEvent(base, current.present, eventWorkflow)
  } catch {
    resolution = { kind: 'conflict', workflow: current.present }
  }
  if (resolution.kind === 'conflict') {
    const conflict = new Error(
      'Stale workflow revision: server and local content both changed before a workflow event was applied.',
    )
    autosave.reportConflict(conflict)
    replaceHistory({ ...current, present: resolution.workflow })
    reconcileSelection(resolution.workflow)
    onError(rendererErrorMessage(conflict, languageRef.current, 'canvas.operation'))
    return
  }
  const planned = canvasCommandClient.getPlannedOperationEnvelope()
  let rebasedOperations: readonly CanvasOperation[] | undefined
  if (resolution.shouldSave) {
    try {
      if (!planned) throw new Error('Local Canvas changes are missing a semantic operation journal.')
      rebasedOperations = rebaseCanvasOperations(eventWorkflow, resolution.workflow, planned.operations)
    } catch {
      const conflict = new Error(
        'Stale workflow revision: local semantic operations could not be rebased onto a workflow event.',
      )
      autosave.reportConflict(conflict)
      replaceHistory({ ...current, present: resolution.workflow })
      reconcileSelection(resolution.workflow)
      onError(rendererErrorMessage(conflict, languageRef.current, 'canvas.operation'))
      return
    }
  }
  if (autosave.acceptRemote(eventWorkflow)) canvasCommandClient.reset(eventWorkflow)
  const materialCommand = eventWorkflow.appliedCanvasCommands?.find(
    (record) =>
      record.graphRevision === eventWorkflow.revision &&
      (record.commandId.startsWith('video-annotation-') ||
        record.commandId.startsWith('canvas-material:') ||
        record.commandId.startsWith('canvas-pick:') ||
        record.commandId.startsWith('project-import:')) &&
      !current.present.appliedCanvasCommands?.some((previous) => previous.commandId === record.commandId),
  )
  if (materialCommand && (materialCommand.commandId.startsWith('video-annotation-') || !resolution.shouldSave)) {
    // Main has already reserved these identities. Redo must restore the same
    // nodes and references, rather than allocate new identities as a user add.
    const operations = deriveCanvasOperations(current.present, resolution.workflow).map((operation) =>
      operation.type === 'add_nodes' ? { ...operation, type: 'restore_nodes' as const } : operation,
    )
    replaceHistory(commitHistory(current, resolution.workflow, operations))
  } else replaceHistory({ ...current, present: resolution.workflow })
  reconcileSelection(resolution.workflow)
  if (resolution.shouldSave && rebasedOperations) {
    scheduleAutosave(resolution.workflow, rebasedOperations, eventWorkflow)
  }
}

export const useCanvasWorkflowEvents = ({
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
  transferJournal,
}: UseCanvasWorkflowEventsOptions): void => {
  const integratedTransfers = useRef(new Set<string>())
  useEffect(() => {
    const journal = transferJournal ?? getCanvasTransferEventJournal()
    const reportedConflicts = new Set<string>()
    let draining = false
    const report = (operationId: string, error: unknown, live = false) => {
      if (reportedConflicts.has(operationId)) return
      reportedConflicts.add(operationId)
      const conflict = new Error(`Stale workflow revision: ${(error as Error).message}`)
      // A modified already-persisted result only prevents reconstructing its
      // History. It must not disable saving unrelated current Canvas edits.
      if (live) autosave.reportConflict(conflict)
      onError(rendererErrorMessage(conflict, languageRef.current, 'canvas.operation'))
    }
    const consume = (ids: readonly string[]) => {
      for (const id of ids) {
        integratedTransfers.current.add(id)
        reportedConflicts.delete(id)
      }
      journal.consume(ids)
    }
    const drain = () => {
      if (draining) return
      draining = true
      try {
        const pending = journal
          .pending(workflowId)
          .filter((event) => !integratedTransfers.current.has(event.receipt.operationId))
        const loaded = pending.filter((event) => event.workflow.revision <= autosave.getAcknowledgedWorkflow().revision)
        if (loaded.length) {
          const recovered = previewPendingCanvasTransferHistory(historyRef.current, loaded)
          if (recovered.integratedOperationIds.length) {
            replaceHistory(recovered.history)
            reconcileSelection(recovered.history.present)
            consume(recovered.integratedOperationIds)
          }
          for (const conflict of recovered.conflicts) report(conflict.operationId, conflict.error)
        }
        for (const event of pending) {
          const id = event.receipt.operationId
          if (journal.hasConsumed(id) || event.workflow.revision <= autosave.getAcknowledgedWorkflow().revision)
            continue
          try {
            applyCanvasTransferredDocumentEvent(event, {
              acknowledgeCanvasWorkflow,
              autosave,
              canvasCommandClient,
              historyRef,
              languageRef,
              onError,
              reconcileSelection,
              replaceHistory,
              scheduleAutosave,
            })
            consume([id])
          } catch (error) {
            report(id, error, true)
          }
        }
      } finally {
        draining = false
      }
    }
    const unsubscribeJournal = journal.subscribe(drain)
    const unsubscribeTransfer = api.onChatResultCanvasTransferred?.((event) => {
      if (
        event.workflow.id !== workflowId ||
        journal.hasConsumed(event.receipt.operationId) ||
        integratedTransfers.current.has(event.receipt.operationId)
      )
        return
      // Canvas-only mounts still journal the event; root App recording the same
      // event before/after this callback is harmless and operation-idempotent.
      journal.record(event)
      drain()
    })
    const annotationJournal = getCanvasAnnotationEventJournal()
    let annotationAlive = true
    const drainAnnotations = () => {
      const pending = annotationJournal.pending(workflowId)
      const loaded = pending.filter((event) => event.workflow.revision <= autosave.getAcknowledgedWorkflow().revision)
      if (loaded.length) {
        const result = recoverCanvasAnnotationHistory(historyRef.current, loaded)
        replaceHistory(result.history)
        reconcileSelection(result.history.present)
        annotationJournal.consume(result.integrated)
        for (const id of result.conflicts)
          report(id, Error('Saved annotations changed before undo history could be restored.'))
      }
      for (const event of pending.filter(
        (event) =>
          !annotationJournal.hasConsumed(event.receipt.operationId) &&
          event.workflow.revision > autosave.getAcknowledgedWorkflow().revision,
      )) {
        try {
          const result = integrateCanvasAnnotationHistory(historyRef.current, autosave.getAcknowledgedWorkflow(), event)
          if (autosave.acceptRemote(event.workflow)) canvasCommandClient.reset(event.workflow)
          replaceHistory(result.history)
          reconcileSelection(result.history.present)
          annotationJournal.consume([event.receipt.operationId])
          if (result.operationsToSave.length)
            scheduleAutosave(result.history.present, result.operationsToSave, event.workflow)
        } catch (failure) {
          onError(rendererErrorMessage(failure, languageRef.current, 'canvas.operation'))
        }
      }
    }
    const offAnnotations = api.onCanvasVideoAnnotationSaved?.((event) => {
      if (event.workflow.id !== workflowId) return
      annotationJournal.record(event)
      drainAnnotations()
    })
    void api
      .listCanvasVideoAnnotationSaves?.({ workflowId })
      .then((events) => {
        if (!annotationAlive) return
        for (const event of events) annotationJournal.record(event)
        drainAnnotations()
      })
      .catch(() => {
        /* A later live receipt or remount can recover history. */
      })
    const unsubscribeWorkflow = api.onWorkflowEvent((event) => {
      if (event.type === 'document_updated' && event.workflow.id === workflowId) {
        if (
          typeof api.onCanvasVideoAnnotationSaved === 'function' &&
          event.workflow.appliedCanvasCommands?.some(
            (record) =>
              record.graphRevision === event.workflow.revision && record.commandId.startsWith('video-annotation-'),
          )
        )
          return
        applyCanvasWorkflowDocumentEvent(event.workflow, {
          acknowledgeCanvasWorkflow,
          autosave,
          canvasCommandClient,
          historyRef,
          languageRef,
          onError,
          reconcileSelection,
          replaceHistory,
          scheduleAutosave,
        })
        drain()
        return
      }
      if (event.type === 'run_updated' && event.run.workflowId === workflowId) upsertRun(event.run)
    })
    drain()

    return () => {
      annotationAlive = false
      offAnnotations?.()
      unsubscribeWorkflow()
      unsubscribeTransfer?.()
      unsubscribeJournal()
    }
  }, [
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
    transferJournal,
  ])
}
