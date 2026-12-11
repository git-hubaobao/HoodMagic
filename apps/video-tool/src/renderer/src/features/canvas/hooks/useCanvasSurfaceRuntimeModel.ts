import { useCallback, useEffect, useMemo } from 'react'

import { useGeneratedAudioReferences } from '../../../components/workflow/WorkflowNodeComponents'
import { getCopy } from '../../../i18n'
import { hasWorkflowCapacityFor, reconcileCanvasAssetStatuses } from '../../../workflow/canvasModel'
import { reconcileFlowEdges } from '../../../workflow/workflowAdapter'
import {
  changedReferenceAssetNodes,
  replaceCanvasNodeBatch,
  synchronizeCanvasAuthoritativeWorkflow,
} from '../application/canvasSemanticOperations'
import type { CanvasSurfaceProps } from '../canvasSurfaceTypes'
import { useCanvasImageEditActions } from './canvasWorkbenchHooks'
import { useCanvasWorkbenchDerivedState, useCanvasWorkbenchRuntimeSynchronization } from './canvasWorkbenchStateHooks'
import { useCanvasMultiSelectionToolbarSynchronization } from './useCanvasMultiSelectionToolbarSynchronization'
import type { CanvasSurfaceDocumentView } from './useCanvasSurfaceDocumentView'
import type { CanvasSurfaceFoundation } from './useCanvasSurfaceFoundation'

type CanvasSurfaceRuntimeModelOptions = Readonly<{
  documentView: CanvasSurfaceDocumentView
  foundation: CanvasSurfaceFoundation
  props: CanvasSurfaceProps
}>

export const useCanvasSurfaceRuntimeModel = ({
  documentView: { cancelPointer, commitDocument },
  foundation,
  props: { api, assets, initialWorkflow, onError, onToast, queryClient },
}: CanvasSurfaceRuntimeModelOptions) => {
  const {
    delivery: { imageArtifacts },
    history,
    historyRef,
    language,
    languageRef,
    mountedRef,
    overlay: { closeMultiSelectionToolbar, multiSelectionToolbar, setMultiSelectionToolbar },
    persistence,
    persistenceActions: {
      autosave,
      acknowledgeCanvasWorkflow,
      canvasCommandClient,
      clearSaveTimer,
      disposePersistence,
      scheduleAutosave,
    },
    replaceHistory,
    reloadPhase,
    runtime,
    selectCanvasNodes,
    selection: { flowEdgesRef, nodeControllerRef, reconcileSelection, selectedEdgeIds, selectedNodeId },
    selectionInFlight,
    setEditingImageNodeId,
    setImageGenerationViews,
  } = foundation
  const {
    audioGenerationState,
    imageGenerationViews,
    imageProfilesRef,
    runs,
    textGenerationViews,
    videoGenerationViews,
  } = runtime
  const t = getCopy(language).canvas
  const flushCanvasWorkflow = useCallback(async () => {
    clearSaveTimer()
    return autosave.flush(historyRef.current.present)
  }, [autosave, clearSaveTimer, historyRef])
  const synchronizeAuthoritativeWorkflow = useCallback(
    (nextWorkflow: CanvasSurfaceProps['initialWorkflow']): boolean => {
      clearSaveTimer()
      return synchronizeCanvasAuthoritativeWorkflow(nextWorkflow, autosave, canvasCommandClient)
    },
    [autosave, canvasCommandClient, clearSaveTimer],
  )
  const { submitImageMaskEdit } = useCanvasImageEditActions({
    api,
    commitDocument,
    copy: {
      maskedEditCompleted: t.maskedEditCompleted,
      maskedEditFailed: t.maskedEditFailed,
      maskedEditUnsupported: t.maskedEditUnsupported,
      runStarted: t.runStarted,
    },
    flushCanvasWorkflow,
    historyRef,
    imageArtifacts,
    imageGenerationViews,
    imageProfilesRef,
    languageRef,
    onToast,
    selectCanvasNodes,
    setEditingImageNodeId,
    setImageGenerationViews,
  })
  const runtimeSynchronization = useCanvasWorkbenchRuntimeSynchronization({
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
    workflow: history.present,
    workflowId: initialWorkflow.id,
    suspended: reloadPhase === 'preparing' || reloadPhase === 'loading',
  })
  const mutationsDisabled =
    persistence.status === 'conflict' || selectionInFlight || reloadPhase === 'preparing' || reloadPhase === 'loading'
  const workflow = useMemo(() => reconcileCanvasAssetStatuses(history.present, assets), [assets, history.present])
  const generatedAudioReferences = useGeneratedAudioReferences(workflow, audioGenerationState.views)
  const currentWorkflowWithAssetStatuses = useCallback(
    () => reconcileCanvasAssetStatuses(historyRef.current.present, assets),
    [assets, historyRef],
  )

  useEffect(() => {
    if (mutationsDisabled || workflow === history.present) return
    const changedNodes = changedReferenceAssetNodes(history.present, workflow)
    // Asset availability is a runtime projection, not a user-edit undo step.
    // Recording it in history makes undo alternate Unknown/Active indefinitely.
    const current = historyRef.current
    replaceHistory({ ...current, present: workflow })
    scheduleAutosave(
      workflow,
      replaceCanvasNodeBatch(
        history.present,
        workflow,
        changedNodes.map((node) => node.id),
      ),
      history.present,
    )
  }, [history.present, historyRef, mutationsDisabled, replaceHistory, scheduleAutosave, workflow])
  useEffect(() => {
    foundation.reconcileNodeController(history)
  }, [foundation.reconcileNodeController, history])
  useCanvasMultiSelectionToolbarSynchronization({
    closeToolbar: closeMultiSelectionToolbar,
    nodeControllerRef,
    setToolbar: setMultiSelectionToolbar,
    toolbar: multiSelectionToolbar,
    workflow,
  })
  useEffect(() => {
    if (mutationsDisabled) cancelPointer()
  }, [cancelPointer, mutationsDisabled])

  const derived = useCanvasWorkbenchDerivedState({
    activeGenerationCount: t.activeGenerationCount,
    audioGenerationViews: audioGenerationState.views,
    confirmGenerationNodeDeletion: t.confirmGenerationNodeDeletion,
    imageGenerationViews,
    language,
    runs,
    selectedNodeId,
    textGenerationViews,
    videoGenerationViews,
    workflow,
  })
  const flowEdges = useMemo(() => {
    const reconciled = reconcileFlowEdges(flowEdgesRef.current, workflow.edges, selectedEdgeIds)
    flowEdgesRef.current = reconciled
    return reconciled
  }, [flowEdgesRef, selectedEdgeIds, workflow.edges])

  return {
    currentWorkflowWithAssetStatuses,
    derived,
    flowEdges,
    flushCanvasWorkflow,
    generatedAudioReferences,
    mutationsDisabled,
    nodeCapacityAvailable: hasWorkflowCapacityFor(workflow, { type: 'add-node' }),
    submitImageMaskEdit,
    synchronizeAuthoritativeWorkflow,
    ...runtimeSynchronization,
    workflow,
  }
}

export type CanvasSurfaceRuntimeModel = ReturnType<typeof useCanvasSurfaceRuntimeModel>
