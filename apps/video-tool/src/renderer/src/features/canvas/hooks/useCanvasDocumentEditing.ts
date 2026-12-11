import { reduceCanvasOperations, type CanvasOperation, type WorkflowDocument } from '@hoodmagic/video-core'
import type { RefObject } from 'react'
import { useCallback, useRef } from 'react'

import { storyboardCanvasGraphIdentity } from '../storyboard/storyboardCanvasSaveBarrier'
import type { WorkflowAutosaveSnapshot } from '../../../workflow/canvasModel'
import type { CanvasNodeController } from '../../../workflow/canvasNodeController'
import {
  commitHistory,
  isSequenceHistoryPatch,
  rebaseCanvasHistoryOperations,
  redoHistory,
  sequenceHistoryPatch,
  undoHistory,
  type WorkflowHistory,
} from '../../../workflow/history'

export class CanvasHistoryIdentityConflictError extends Error {
  readonly cause: unknown

  constructor(cause: unknown) {
    super('Canvas history identity conflict: the historical operation journal cannot prove the target node identities.')
    this.name = 'CanvasHistoryIdentityConflictError'
    this.cause = cause
  }
}

export const historyPersistenceOperations = (
  operationBase: WorkflowDocument,
  target: WorkflowDocument,
  historicalOperations: readonly CanvasOperation[],
): readonly CanvasOperation[] => {
  try {
    return rebaseCanvasHistoryOperations(operationBase, target, historicalOperations)
  } catch (error) {
    throw new CanvasHistoryIdentityConflictError(error)
  }
}

type UseCanvasDocumentEditingOptions = Readonly<{
  cancelPointer: () => void
  beforeRemovingStoryboardNodes?: (current: WorkflowDocument, next: WorkflowDocument) => Promise<void> | undefined
  onStoryboardSaveError?: (error: unknown) => void
  mountedRef?: RefObject<boolean>
  historyRef: RefObject<WorkflowHistory>
  nodeControllerRef: RefObject<CanvasNodeController>
  persistenceRef: RefObject<WorkflowAutosaveSnapshot>
  reloadingRef?: RefObject<boolean>
  reconcileNodeController: (history?: WorkflowHistory) => CanvasNodeController
  reconcileSelection: (document: WorkflowDocument) => void
  reportHistoryIdentityConflict: (error: CanvasHistoryIdentityConflictError) => void
  replaceHistory: (history: WorkflowHistory) => void
  scheduleAutosave: (
    workflow: WorkflowDocument,
    operations?: readonly CanvasOperation[],
    operationBase?: WorkflowDocument,
  ) => void
}>

export const useCanvasDocumentEditing = ({
  cancelPointer, beforeRemovingStoryboardNodes, onStoryboardSaveError, mountedRef,
  historyRef, nodeControllerRef, persistenceRef, reloadingRef, reconcileNodeController, reconcileSelection,
  reportHistoryIdentityConflict, replaceHistory, scheduleAutosave,
}: UseCanvasDocumentEditingOptions) => {
  const pendingRemoval = useRef(false)
  const unavailable = () => persistenceRef.current.status === 'conflict' || Boolean(reloadingRef?.current) || mountedRef?.current === false
  const reportSaveError = (error: unknown) => {
    if (mountedRef?.current === false) return
    if (onStoryboardSaveError) onStoryboardSaveError(error)
    else reportHistoryIdentityConflict(new CanvasHistoryIdentityConflictError(error))
  }
  const applyDocument = useCallback((workflow: WorkflowDocument, operations: readonly CanvasOperation[]): boolean => {
    if (persistenceRef.current.status === 'conflict' || reloadingRef?.current || mountedRef?.current === false) return false
    const current = historyRef.current
    if (nodeControllerRef.current.pointer.phase !== 'idle' && current.present.nodes.some(node => !workflow.nodes.some(candidate => candidate.id === node.id))) cancelPointer()
    const committed = commitHistory(current, workflow, operations)
    replaceHistory(committed)
    reconcileNodeController(committed)
    reconcileSelection(committed.present)
    scheduleAutosave(committed.present, operations, current.present)
    return true
  }, [cancelPointer, historyRef, nodeControllerRef, persistenceRef, reloadingRef, mountedRef, reconcileNodeController, reconcileSelection, replaceHistory, scheduleAutosave])

  const commitDocument = useCallback((workflow: WorkflowDocument, operations: readonly CanvasOperation[]): boolean => {
    if (unavailable()) return false
    const base = historyRef.current.present
    let barrier: Promise<void> | undefined
    try { barrier = beforeRemovingStoryboardNodes?.(base, workflow) } catch (error) { reportSaveError(error); return false }
    if (!barrier) return applyDocument(workflow, operations)
    if (pendingRemoval.current) { void barrier.catch(reportSaveError); return false }
    pendingRemoval.current = true
    const identity = storyboardCanvasGraphIdentity(base)
    void barrier.then(() => {
      if (unavailable()) return
      const latest = historyRef.current.present
      if (identity !== storyboardCanvasGraphIdentity(latest)) throw Error('storyboard_canvas_changed_while_saving')
      // Apply against the acknowledged revision, preserving server-owned state.
      applyDocument(reduceCanvasOperations(latest, operations).workflow, operations)
    }).catch(reportSaveError).finally(() => { pendingRemoval.current = false })
    return false
  }, [applyDocument, beforeRemovingStoryboardNodes, historyRef, persistenceRef, reloadingRef, mountedRef, onStoryboardSaveError, reportHistoryIdentityConflict])

  const changeHistory = useCallback((direction: 'undo' | 'redo'): void => {
    if (unavailable() || pendingRemoval.current) return
    const current = historyRef.current
    const batch = direction === 'undo' ? current.pastOperations.at(-1) : current.futureOperations[0]
    if (!batch) return
    const operations = direction === 'undo' ? batch.inverse : batch.forward
    if (operations.some(operation => operation.type === 'edit_text_document' || isSequenceHistoryPatch(operation)) && persistenceRef.current.status !== 'idle') return
    const preview = direction === 'undo' ? undoHistory(current) : redoHistory(current)
    if (preview === current) return
    const apply = () => {
      if (unavailable()) return
      const latest = historyRef.current
      const activeBatch = direction === 'undo' ? latest.pastOperations.at(-1) : latest.futureOperations[0]
      if (!activeBatch) return
      const next = direction === 'undo' ? undoHistory(latest) : redoHistory(latest)
      if (next === latest) return
      let persisted: readonly CanvasOperation[]
      try {
        const patch = sequenceHistoryPatch(latest, direction)
        persisted = patch ? [patch] : historyPersistenceOperations(latest.present, next.present, direction === 'undo' ? activeBatch.inverse : activeBatch.forward)
      }
      catch (error) {
        reportHistoryIdentityConflict(error instanceof CanvasHistoryIdentityConflictError ? error : new CanvasHistoryIdentityConflictError(error))
        return
      }
      if (nodeControllerRef.current.pointer.phase !== 'idle' && latest.present.nodes.some(node => !next.present.nodes.some(candidate => candidate.id === node.id))) cancelPointer()
      replaceHistory(next)
      reconcileNodeController(next)
      reconcileSelection(next.present)
      scheduleAutosave(next.present, persisted, latest.present)
    }
    let barrier: Promise<void> | undefined
    try { barrier = beforeRemovingStoryboardNodes?.(current.present, preview.present) } catch (error) { reportSaveError(error); return }
    if (!barrier) { apply(); return }
    pendingRemoval.current = true
    const identity = storyboardCanvasGraphIdentity(current.present), batchIdentity = JSON.stringify(batch)
    void barrier.then(() => {
      if (unavailable()) return
      const latest = historyRef.current
      const latestBatch = direction === 'undo' ? latest.pastOperations.at(-1) : latest.futureOperations[0]
      if (identity !== storyboardCanvasGraphIdentity(latest.present) || batchIdentity !== JSON.stringify(latestBatch) ||
          current.past.length !== latest.past.length || current.future.length !== latest.future.length)
        throw Error('storyboard_canvas_changed_while_saving')
      apply()
    }).catch(reportSaveError).finally(() => { pendingRemoval.current = false })
  }, [beforeRemovingStoryboardNodes, cancelPointer, historyRef, nodeControllerRef, persistenceRef, reloadingRef, mountedRef, reconcileNodeController, reconcileSelection, replaceHistory, reportHistoryIdentityConflict, onStoryboardSaveError, scheduleAutosave])

  const undo = useCallback(() => changeHistory('undo'), [changeHistory])
  const redo = useCallback(() => changeHistory('redo'), [changeHistory])
  return { commitDocument, redo, undo }
}
