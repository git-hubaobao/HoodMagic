import { hasSameWorkflowPersistedContent } from '@hoodmagic/video-core'
import { useCallback, useEffect, useRef } from 'react'

import { getCopy, rendererErrorMessage } from '../../../i18n'
import { createCanvasNodeController } from '../../../workflow/canvasNodeController'
import { createHistory } from '../../../workflow/history'
import { CanvasReloadError, CanvasSurfaceReloadCoordinator } from '../application/CanvasSurfaceReloadCoordinator'
import type { CanvasSurfacePresentationOptions } from '../canvasSurfacePresentationTypes'

export const useCanvasSurfaceReload = ({
  assetActions,
  props: { api, itemId, onError, onToast, onRefreshAssets, queryClient, captureErrorDismissal },
  scopes: { documentView, foundation, runtimeModel },
}: CanvasSurfacePresentationOptions) => {
  const {
    assetInsertionCoordinatorRef,
    canvasViewStateRef,
    historyRef,
    languageRef,
    mountedRef,
    pendingDocumentOperationsRef,
    persistenceActions: { autosave, canvasCommandClient, clearSaveTimer, retainCanvasDraft },
    reactFlow: { getViewport },
    reloadingRef,
    replaceHistory,
    selection: { nodeControllerRef, reconcileSelection, replaceNodeController, selectedNodeIdRef },
    selectionPromiseRef,
    setReloadGeneration,
    setReloadImportedSummaries,
    setReloadPhase,
    uploadingAssetNodeIds,
    detachingAssetNodeIds,
  } = foundation
  const coordinatorRef = useRef(new CanvasSurfaceReloadCoordinator())
  const composingRef = useRef(false)
  const { cancelPointer } = documentView
  const { prepareRuns } = runtimeModel
  // biome-ignore lint/correctness/useExhaustiveDependencies: changing the Canvas item must abort the previous session even when refs are reused.
  useEffect(() => {
    const coordinator = coordinatorRef.current
    const compositionStart = (event: CompositionEvent) => {
      if (event.target instanceof Element && event.target.closest('.canvas-workbench, .canvas-node-composer'))
        composingRef.current = true
    }
    const compositionEnd = () => {
      composingRef.current = false
    }
    document.addEventListener('compositionstart', compositionStart, true)
    document.addEventListener('compositionend', compositionEnd, true)
    return () => {
      coordinator.cancel()
      reloadingRef.current = false
      document.removeEventListener('compositionstart', compositionStart, true)
      document.removeEventListener('compositionend', compositionEnd, true)
    }
  }, [itemId, reloadingRef])

  return useCallback((): Promise<void> => {
    const workflowId = historyRef.current.present.id
    const copy = getCopy(languageRef.current).canvas
    const dismissResolvedError = captureErrorDismissal?.(
      (['zh', 'en'] as const).flatMap((language) => {
        const localized = getCopy(language)
        return [
          localized.canvas.unavailable,
          localized.canvas.reloadTimeout,
          localized.canvas.reloadPending,
          localized.canvas.reloadChanged,
          localized.canvas.reloadComposition,
          localized.rendererErrors.canvasOperationFailed,
        ]
      }),
    )
    let discardedDraft: string | undefined
    return coordinatorRef.current.reload({
      isCurrent: () => mountedRef.current && historyRef.current.present.id === workflowId,
      phase: (phase) => {
        // Lock the UI only after blur has committed the last valid input.
        if (phase === 'preparing') return
        if (phase === 'idle' || phase === 'failed') reloadingRef.current = false
        setReloadPhase(phase)
      },
      prepare: async (signal) => {
        // Blur first so the last input/IME commit joins the ordinary semantic journal.
        if (composingRef.current) throw new CanvasReloadError('composition')
        if (uploadingAssetNodeIds.size || detachingAssetNodeIds.size) throw new CanvasReloadError('pending')
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
        await Promise.resolve()
        if (signal.aborted) return false
        reloadingRef.current = true
        setReloadPhase('preparing')
        while (pendingDocumentOperationsRef.current.size) {
          await Promise.all([...pendingDocumentOperationsRef.current])
          if (signal.aborted) return false
        }
        cancelPointer()
        clearSaveTimer()
        assetActions.closeCanvasMenu()
        assetActions.closeReferencePicker({ restoreFocus: false })
        assetInsertionCoordinatorRef.current.clear()
        if (selectionPromiseRef.current && !(await selectionPromiseRef.current)) throw new CanvasReloadError('pending')
        await autosave.settleInFlight()
        if (signal.aborted) return false
        const snapshot = autosave.getSnapshot()
        if (snapshot.status === 'conflict') {
          // A frozen unknown command may still have committed. Do not discard its identity.
          if (canvasCommandClient.exportPendingCommand()) throw new CanvasReloadError('pending')
          if (!hasSameWorkflowPersistedContent(historyRef.current.present, autosave.getAcknowledgedWorkflow())) {
            if (!window.confirm(copy.reloadDiscardChanges)) return false
            await retainCanvasDraft()
            if (signal.aborted) return false
            discardedDraft = JSON.stringify(historyRef.current.present)
          }
        } else {
          if (snapshot.rejection) throw new CanvasReloadError('pending')
          // The existing client resolves transport uncertainty by the ORIGINAL commandId.
          await autosave.flush(historyRef.current.present)
          if (canvasCommandClient.exportPendingCommand()) throw new CanvasReloadError('pending')
        }
        return !signal.aborted
      },
      read: async (signal) => {
        const outcome = await queryClient.getWorkflow(itemId, { signal })
        if (signal.aborted) return
        if (outcome.status === 'cancelled') throw new CanvasReloadError('changed')
        if (outcome.value.id !== workflowId) throw new CanvasReloadError('changed')
        const [applyRuntime, importedSummaries] = await Promise.all([
          prepareRuns(outcome.value, signal),
          api.listImportedCanvasResults(workflowId),
          onRefreshAssets(),
        ])
        if (signal.aborted) return
        if (!applyRuntime) throw new CanvasReloadError('changed')
        return { workflow: outcome.value, applyRuntime, importedSummaries }
      },
      isStale: ({ workflow }) => workflow.revision < autosave.getAcknowledgedWorkflow().revision,
      commit: ({ workflow, applyRuntime, importedSummaries }) => {
        if (canvasCommandClient.exportPendingCommand()) throw new CanvasReloadError('pending')
        if (discardedDraft !== undefined) {
          if (discardedDraft !== JSON.stringify(historyRef.current.present)) throw new CanvasReloadError('changed')
        } else if (!hasSameWorkflowPersistedContent(historyRef.current.present, autosave.getAcknowledgedWorkflow())) {
          throw new CanvasReloadError('changed')
        }
        const viewport = getViewport()
        const selectedIds = new Set(
          nodeControllerRef.current.flowNodes.filter((node) => node.selected).map((node) => node.id),
        )
        const nextController = createCanvasNodeController(
          workflow.nodes,
          workflow.nodes.some((node) => node.id === selectedNodeIdRef.current) ? selectedNodeIdRef.current : undefined,
        )
        // Only publish once every required read has succeeded and the save is settled.
        autosave.reset(workflow)
        canvasCommandClient.reset(workflow)
        replaceHistory(createHistory(workflow))
        replaceNodeController({
          ...nextController,
          flowNodes: nextController.flowNodes.map((node) => ({ ...node, selected: selectedIds.has(node.id) })),
        })
        reconcileSelection(workflow)
        canvasViewStateRef.current = { ...canvasViewStateRef.current, viewport }
        applyRuntime()
        setReloadImportedSummaries(importedSummaries)
        setReloadGeneration((generation) => generation + 1)
      },
      succeeded: () => {
        dismissResolvedError?.()
        onToast(copy.canvasReloaded, undefined, 'success')
      },
      failed: (error) => {
        const message =
          error instanceof CanvasReloadError
            ? error.code === 'composition'
              ? copy.reloadComposition
              : error.code === 'timeout'
                ? copy.reloadTimeout
                : error.code === 'pending'
                  ? copy.reloadPending
                  : copy.reloadChanged
            : rendererErrorMessage(error, languageRef.current, 'canvas.load')
        onError(message)
      },
    })
  }, [
    api,
    assetActions.closeCanvasMenu,
    assetActions.closeReferencePicker,
    assetInsertionCoordinatorRef,
    autosave,
    cancelPointer,
    canvasCommandClient,
    canvasViewStateRef,
    captureErrorDismissal,
    clearSaveTimer,
    getViewport,
    historyRef,
    itemId,
    languageRef,
    mountedRef,
    nodeControllerRef,
    onError,
    onRefreshAssets,
    onToast,
    pendingDocumentOperationsRef,
    prepareRuns,
    queryClient,
    reconcileSelection,
    reloadingRef,
    replaceHistory,
    replaceNodeController,
    retainCanvasDraft,
    selectedNodeIdRef,
    selectionPromiseRef,
    setReloadGeneration,
    setReloadImportedSummaries,
    setReloadPhase,
    uploadingAssetNodeIds,
    detachingAssetNodeIds,
  ])
}
