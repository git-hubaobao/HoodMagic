import { useReactFlow } from '@xyflow/react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { useCanvasCommandDelivery } from '../../../workflow/canvasCommandDelivery'
import { type WorkflowAutosaveSnapshot, WorkflowSelectionAutosaveGate } from '../../../workflow/canvasModel'
import type { CanvasNodeTransition } from '../../../workflow/canvasNodeController'
import { createCanvasAssetInsertionCoordinator, readCanvasViewState } from '../../../workflow/canvasWorkflowLoader'
import { commitHistory, createHistory, type WorkflowHistory } from '../../../workflow/history'
import { getCanvasTransferEventJournal } from '../../canvasTransfer/CanvasTransferEventJournal'
import { deriveCanvasOperations } from '../application/CanvasCommandClient'
import { movedCanvasNodeBatch } from '../application/canvasSemanticOperations'
import type { CanvasSurfaceProps, WorkflowFlowEdge, WorkflowFlowNode } from '../canvasSurfaceTypes'
import {
  useCanvasDocumentPersistence,
  useCanvasIdentityAcknowledgement,
  useCanvasModelOptions,
  useCanvasNodeControllerActions,
  useCanvasPanelWidths,
  useCanvasViewportState,
  useCanvasWorkbenchOverlayState,
  useCanvasWorkbenchPanelState,
  useCanvasWorkbenchRuntimeState,
  useCanvasWorkbenchSelectionState,
} from './canvasSurfaceFoundationHooks'
import { previewPendingCanvasTransferHistory } from './pendingCanvasTransferHistory'
import { useCanvasSurfaceActivityState } from './useCanvasSurfaceActivityState'

export const useCanvasSurfaceFoundation = ({
  api,
  assets,
  groups = [],
  initialWorkflow,
  providerRuntimeCatalog,
  onError,
  onToast,
  settings,
}: CanvasSurfaceProps) => {
  const language = settings.interfaceLanguage
  const languageRef = useRef(language)
  languageRef.current = language
  const assetsRef = useRef(assets)
  assetsRef.current = assets
  const groupsRef = useRef(groups)
  groupsRef.current = groups
  const delivery = useCanvasCommandDelivery()
  const canvasElementRef = useRef<HTMLDivElement>(null)
  const selectionInFlightRef = useRef(false)
  const selectionPromiseRef = useRef<Promise<boolean> | undefined>(undefined)
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const modelOptions = useCanvasModelOptions(settings, providerRuntimeCatalog)
  const mountedRef = useRef(true)
  const [initialCanvasViewState] = useState(() => readCanvasViewState(initialWorkflow.id, initialWorkflow.viewport))
  const canvasViewStateRef = useRef(initialCanvasViewState)
  const panelWidthsState = useCanvasPanelWidths({
    canvasViewStateRef,
    language,
    languageRef,
    onError,
    workflowId: initialWorkflow.id,
  })
  const transferJournal = getCanvasTransferEventJournal()
  const [initialTransferHistory] = useState(() =>
    previewPendingCanvasTransferHistory(createHistory(initialWorkflow), transferJournal.pending(initialWorkflow.id)),
  )
  const [history, setHistory] = useState<WorkflowHistory>(() => initialTransferHistory.history)
  const initialTransfersCommitted = useRef(false)
  useEffect(() => {
    // No journal mutation in the initializer: StrictMode may discard its first render.
    if (initialTransfersCommitted.current) return
    initialTransfersCommitted.current = true
    transferJournal.consume(initialTransferHistory.integratedOperationIds)
    // Conflicts remain pending; the mounted event hook owns their single
    // reader-facing report and must not pause ordinary unrelated persistence.
  }, [initialTransferHistory, transferJournal])
  const historyRef = useRef(history)
  const replaceHistory = useCallback((nextHistory: WorkflowHistory): void => {
    historyRef.current = nextHistory
    if (mountedRef.current) setHistory(nextHistory)
  }, [])
  const selection = useCanvasWorkbenchSelectionState({
    initialSelectedNodeId: initialCanvasViewState.selectedNodeId,
    initialWorkflow,
    mountedRef,
  })
  const {
    nodeControllerRef,
    reconcileSelection,
    remapNodeIdentityAssignments,
    replaceNodeController,
    selectedNodeIdRef,
  } = selection
  const runtime = useCanvasWorkbenchRuntimeState({
    api,
    languageRef,
    providerRuntimeCatalog,
    mountedRef,
    workflowId: initialWorkflow.id,
    nodes: history.present.nodes,
    onToast,
    onError,
  })
  const reactFlow = useReactFlow<WorkflowFlowNode, WorkflowFlowEdge>()
  const viewport = useCanvasViewportState({
    canvasViewStateRef,
    languageRef,
    onError,
    selectedNodeId: selection.selectedNodeId,
    selectedNodeIdRef,
    workflowId: initialWorkflow.id,
  })
  const assetInsertionCoordinatorRef = useRef(createCanvasAssetInsertionCoordinator())
  const panels = useCanvasWorkbenchPanelState({
    canvasElementRef,
  })
  const activity = useCanvasSurfaceActivityState()
  const saveTimerRef = useRef<number | undefined>(undefined)
  const selectionAutosaveGateRef = useRef(new WorkflowSelectionAutosaveGate())
  const [persistence, setPersistence] = useState<WorkflowAutosaveSnapshot>({
    status: 'idle',
    acknowledgedRevision: initialWorkflow.revision,
  })
  const persistenceRef = useRef(persistence)

  const { reconcileNodeController, selectCanvasNodes } = useCanvasNodeControllerActions({
    historyRef,
    nodeControllerRef,
    replaceNodeController,
  })

  const overlay = useCanvasWorkbenchOverlayState({ selectCanvasNodes })
  const { remapNodeIdentityAssignments: remapOverlayNodeIdentityAssignments } = overlay
  const { remapNodeIdentityAssignments: remapPanelNodeIdentityAssignments } = panels

  const acknowledgeCanvasIdentity = useCanvasIdentityAcknowledgement({
    historyRef,
    reconcileNodeController,
    reconcileSelection,
    remapNodeIdentityAssignments,
    remapOverlayNodeIdentityAssignments,
    remapPanelNodeIdentityAssignments,
    replaceHistory,
  })

  const onReferenceRejected = useCallback(
    (corrected: import('@hoodmagic/video-core').WorkflowDocument, nodeId?: string) => {
      const previous = historyRef.current
      const next = commitHistory(previous, corrected, deriveCanvasOperations(previous.present, corrected))
      replaceHistory(next)
      reconcileNodeController(next)
      reconcileSelection(corrected)
      const node = corrected.nodes.find((item) => item.id === nodeId)
      const label = node && 'label' in node.data ? node.data.label : node && 'name' in node.data ? node.data.name : ''
      onError(
        languageRef.current === 'zh'
          ? `${label}：此次引用未通过原件或归属校验，已撤回该次连线操作。其他编辑已保留，可继续操作。`
          : `${label}: This reference failed original or ownership validation. The connection attempt was reverted; other edits are retained.`,
      )
    },
    [replaceHistory, reconcileNodeController, reconcileSelection, onError],
  )

  const persistenceActions = useCanvasDocumentPersistence({
    api,
    historyRef,
    initialWorkflow,
    mountedRef,
    onCanvasAcknowledged: acknowledgeCanvasIdentity,
    persistenceRef,
    saveTimerRef,
    selectionAutosaveGateRef,
    selectionPromiseRef,
    setPersistence,
    onReferenceRejected,
  })

  const applyNodeTransition = useCallback(
    (transition: CanvasNodeTransition): void => {
      if (activity.reloadingRef.current) return
      const operationBase = historyRef.current.present
      replaceNodeController(transition.controller)
      if (transition.commit === 'none') return
      replaceHistory(transition.history)
      reconcileSelection(transition.history.present)
      persistenceActions.scheduleAutosave(
        transition.history.present,
        movedCanvasNodeBatch(operationBase, transition.history.present),
        operationBase,
      )
    },
    [
      activity.reloadingRef,
      persistenceActions.scheduleAutosave,
      reconcileSelection,
      replaceHistory,
      replaceNodeController,
    ],
  )

  return {
    ...activity,
    applyNodeTransition,
    assetInsertionCoordinatorRef,
    assetsRef,
    canvasElementRef,
    canvasViewStateRef,
    delivery,
    groupsRef,
    history,
    historyRef,
    initialCanvasViewState,
    language,
    languageRef,
    modelOptions,
    mountedRef,
    overlay,
    panels,
    panelWidthsState,
    persistence,
    persistenceActions,
    persistenceRef,
    providerRuntimeCatalog,
    reactFlow,
    reconcileNodeController,
    replaceHistory,
    runtime,
    selectCanvasNodes,
    selection,
    selectionAutosaveGateRef,
    selectionInFlightRef,
    selectionPromiseRef,
    setImageGenerationViews: runtime.setImageGenerationViews,
    setTextGenerationViews: runtime.setTextGenerationViews,
    setVideoGenerationViews: runtime.setVideoGenerationViews,
    settingsRef,
    viewport,
  }
}

export type CanvasSurfaceFoundation = ReturnType<typeof useCanvasSurfaceFoundation>
