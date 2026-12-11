import { useCallback } from 'react'
import type { CanvasPoint } from '../../../workflow/canvasCommandModel'
import type { CanvasSurfaceProps } from '../canvasSurfaceTypes'
import type { CanvasSurfaceFoundation } from '../hooks/useCanvasSurfaceFoundation'
import { acceptStoryboardCreationPublication, assertCurrentStoryboardPublication, integrateStoryboardCreationHistory } from './storyboardCreationHistory'
import { storyboardCreationSession } from './storyboardCreationSession'

export function useCanvasStoryboardCreation(props: CanvasSurfaceProps, foundation: CanvasSurfaceFoundation) {
  return useCallback((position: CanvasPoint): void => {
    if (!foundation.mountedRef.current || foundation.selectionInFlightRef.current || foundation.reloadingRef.current ||
      foundation.persistenceRef.current.status === 'conflict') return
    const workflowId = foundation.historyRef.current.present.id
    const workflowOwnerId = foundation.historyRef.current.present.projectId
    const session = storyboardCreationSession(props.api, workflowId, props.itemId)
    if (session.busy) return
    session.busy = true
    const operation = (async (): Promise<boolean> => {
      const persistence = foundation.persistenceActions
      foundation.selectionInFlightRef.current = true
      foundation.selectionAutosaveGateRef.current.begin()
      foundation.setSelectionInFlight(true)
      try {
        persistence.clearSaveTimer()
        const acknowledged = await persistence.autosave.flush(foundation.historyRef.current.present)
        if (!foundation.mountedRef.current || foundation.historyRef.current.present.id !== workflowId) return false
        if (acknowledged.id !== workflowId || acknowledged.projectId !== workflowOwnerId)
          throw Error('storyboard_canvas_owner_mismatch')
        session.pending ??= {
          request: {
            commandId: crypto.randomUUID(), workspaceItemId: props.itemId, expectedGraphRevision: acknowledged.revision,
            position: { ...position }, title: foundation.languageRef.current === 'zh' ? '新分镜本' : 'New storyboard',
          },
        }
        const pending = session.pending
        const receipt = pending.receipt ?? await props.api.createStoryboardOnCanvas(pending.request)
        if (receipt.workflowId !== workflowId || receipt.workspaceItemId !== props.itemId)
          throw Error('storyboard_canvas_owner_mismatch')
        // A lost graph read or an unmounted view must not discard Main's receipt.
        pending.receipt = receipt
        if (!foundation.mountedRef.current || foundation.historyRef.current.present.id !== workflowId) return false
        const loaded = await props.queryClient.getWorkflow(props.itemId)
        if (loaded.status !== 'ready') throw Error('storyboard_canvas_publication_unknown')
        if (!foundation.mountedRef.current || foundation.historyRef.current.present.id !== receipt.workflowId) return false
        const publication = loaded.value
        assertCurrentStoryboardPublication(persistence.autosave.getAcknowledgedWorkflow(), publication)
        const merged = integrateStoryboardCreationHistory(
          foundation.historyRef.current, acknowledged, publication, receipt, session.integratedOperationIds.has(receipt.operationId), props.itemId,
        )
        if (merged.operationsToSave.length && !foundation.selectionAutosaveGateRef.current.rebase(publication, merged.history.present))
          throw Error('storyboard_canvas_local_merge_conflict')
        if (acceptStoryboardCreationPublication(persistence.autosave, publication))
          persistence.canvasCommandClient.reset(publication)
        foundation.replaceHistory(merged.history)
        foundation.reconcileNodeController(merged.history)
        foundation.selection.reconcileSelection(merged.history.present)
        session.integratedOperationIds.add(receipt.operationId)
        session.pending = undefined
        return true
      } catch (error) {
        const code = (error as { code?: string; message?: string })?.code ?? (error as Error)?.message
        if (foundation.mountedRef.current && foundation.historyRef.current.present.id === workflowId) props.onError(foundation.languageRef.current === 'zh'
          ? `分镜节点创建未完成，已保留原操作。再次创建将继续恢复。${code ? `（${code}）` : ''}`
          : `Storyboard creation is unfinished. The original operation is retained; create again to resume.${code ? ` (${code})` : ''}`)
        return false
      } finally {
        session.busy = false
        foundation.selectionInFlightRef.current = false
        if (foundation.mountedRef.current) foundation.setSelectionInFlight(false)
        foundation.selectionAutosaveGateRef.current.finish(persistence.scheduleAutosave)
      }
    })()
    foundation.selectionPromiseRef.current = operation
    void operation.finally(() => {
      if (foundation.selectionPromiseRef.current === operation) foundation.selectionPromiseRef.current = undefined
    })
  }, [props, foundation])
}
