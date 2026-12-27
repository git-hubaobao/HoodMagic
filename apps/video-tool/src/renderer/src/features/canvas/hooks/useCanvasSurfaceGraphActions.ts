import { useCallback } from 'react'

import { getCopy } from '../../../i18n'
import { CanvasClipboardError } from '../../../workflow/canvasClipboardModel'
import type { CanvasCommand } from '../../../workflow/canvasCommandModel'
import type { CanvasSurfaceScopes } from '../canvasSurfaceScopes'
import type { CanvasSurfaceProps } from '../canvasSurfaceTypes'
import {
  useCanvasBranchActions,
  useCanvasClipboardActions,
  useCanvasConnectionActions,
  useCanvasGraphChangeActions,
} from './canvasWorkbenchActionHooks'
import { useCanvasStoryboardCreation } from '../storyboard/useCanvasStoryboardCreation'
import { useCanvasSourceCreation } from './useCanvasSourceCreation'
import { useCanvasCommandDispatcher } from './canvasWorkbenchInteractionHooks'
import { useCanvasRunSelectionAction } from './useCanvasRunSelectionAction'
import type { CanvasSurfaceAssetActions } from './useCanvasSurfaceAssetActions'
import { useCanvasSurfaceGraphExtensions } from './useCanvasSurfaceGraphExtensions'
import type { CanvasSurfaceRunActions } from './useCanvasSurfaceRunActions'

type CanvasSurfaceGraphActionsOptions = Readonly<{
  assetActions: CanvasSurfaceAssetActions
  props: CanvasSurfaceProps
  runActions: CanvasSurfaceRunActions
  scopes: CanvasSurfaceScopes
}>

export const useCanvasSurfaceGraphActions = (options: CanvasSurfaceGraphActionsOptions) => {
  const {
    assetActions,
    props: { api, onError, onToast },
    runActions,
    scopes: { documentView, foundation, runtimeModel },
  } = options
  const { cancelPointer, commitDocument, redo, undo } = documentView
  const {
    applyNodeTransition,
    assetInsertionCoordinatorRef,
    historyRef,
    language,
    languageRef,
    modelOptions: { imageModelOptions, videoModelOptions, textModelOptions },
    mountedRef,
    overlay: { closeMultiSelectionToolbar, portDragRef, selectionGestureActiveRef, setPortCreateMenu },
    panels: { assetBindingTargetRef, setAssetBindingTarget },
    persistenceActions: { autosave, canvasCommandClient, clearSaveTimer, scheduleAutosave },
    persistenceRef,
    reloadingRef,
    reactFlow: { fitView, screenToFlowPosition },
    replaceHistory,
    runtime: { runsRef },
    selectCanvasNodes,
    selection: { nodeControllerRef, reconcileSelection, selectedEdgeIdsRef, selectedNodeIdRef, setSelectedEdgeIds },
    selectionAutosaveGateRef,
    selectionInFlightRef,
    selectionPromiseRef,
    setSelectionInFlight,
  } = foundation
  const {
    currentWorkflowWithAssetStatuses,
    derived: { confirmNodeRemoval, historicalRunNodeIds },
  } = runtimeModel
  const t = getCopy(language).canvas
  const graphChanges = useCanvasGraphChangeActions({
    applyNodeTransition,
    cancelPointer,
    commitDocument,
    historyRef,
    nodeControllerRef,
    persistenceRef,
    selectCanvasNodes,
    selectedEdgeIdsRef,
    selectionGestureActiveRef,
    setSelectedEdgeIds,
  })
  const connection = useCanvasConnectionActions({
    closeCanvasMenu: assetActions.closeCanvasMenu,
    closeReferencePicker: assetActions.closeReferencePicker,
    commitDocument,
    connectionCapabilities: {
      imageModels: imageModelOptions,
      textModels: textModelOptions,
      audioModels: foundation.runtime.audioGenerationState.modelOptions,
      videoModels: videoModelOptions,
    },
    currentWorkflowWithAssetStatuses,
    historyRef,
    languageRef,
    onError,
    persistenceRef,
    portDragRef,
    screenToFlowPosition,
    setPortCreateMenu,
  })
  const branch = useCanvasBranchActions({
    providerRuntimeCatalog: options.props.providerRuntimeCatalog,
    videoGenerationViews: foundation.runtime.videoGenerationViews,
    imageGenerationViews: foundation.runtime.imageGenerationViews,
    onCreatedEditor: (nodeId) => {
      const opener = foundation.canvasElementRef.current
      if (opener) foundation.overlay.openNodeComposer(nodeId, opener, { focusPrimaryControl: true })
    },
    commitDocument,
    historicalRunNodeIds,
    historyRef,
    languageRef,
    onError,
    persistenceRef,
    selectCanvasNodes,
    selectedEdgeIdsRef,
    setSelectedEdgeIds,
  })
  const extensions = useCanvasSurfaceGraphExtensions({
    ...options,
    createEditBranch: branch.createEditBranch,
  })
  const selectRun = useCanvasRunSelectionAction({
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
  })
  const { executeCanvasClipboardCommand: executeCanvasClipboardCommandRaw } = useCanvasClipboardActions({
    commitDocument,
    historyRef,
    nodeControllerRef,
    selectCanvasNodes,
  })
  const executeCanvasClipboardCommand = useCallback(
    (command: Extract<CanvasCommand, { type: 'copy-selection' | 'paste-selection' }>): void => {
      try {
        executeCanvasClipboardCommandRaw(command)
        onToast(command.type === 'copy-selection' ? t.selectionCopied : t.selectionPasted, undefined, 'success')
      } catch (error) {
        console.warn('[magic-canvas] clipboard command failed', error)
        const message =
          error instanceof CanvasClipboardError
            ? error.code === 'empty_selection' || error.code === 'missing_selected_node'
              ? t.clipboardSelectRequired
              : error.code === 'empty_clipboard'
                ? t.clipboardEmpty
                : error.code === 'capacity_exceeded'
                  ? t.clipboardCapacity
                  : error.code === 'commit_rejected'
                    ? t.clipboardRejected
                    : t.clipboardFailed
            : t.clipboardFailed
        onError(message)
      }
    },
    [executeCanvasClipboardCommandRaw, onError, onToast, t],
  )
  const addStoryboard = useCanvasStoryboardCreation(options.props, foundation)
  const addDirector = useCanvasSourceCreation('director', options.props, foundation, commitDocument)
  const addPhotoEditor = useCanvasSourceCreation('photocraft', options.props, foundation, commitDocument)
  const executeCanvasCommand = useCanvasCommandDispatcher({
    addStoryboard,
    addDirector,
    addPhotoEditor,
    addSequence: position => {
      const workflow = historyRef.current.present
      const node = {
        id: `draft-sequence-${crypto.randomUUID()}`, type: 'edit_sequence' as const, position,
        data: { name: languageRef.current === 'zh' ? '时间轴' : 'Timeline', sequence: {
          id: `sequence-${crypto.randomUUID()}`, revision: 0,
          tracks: [{ id: `picture-${crypto.randomUUID()}`, kind: 'video' as const, clips: [] }],
        } },
      }
      commitDocument({ ...workflow, nodes: [...workflow.nodes, node] }, [{ type: 'add_nodes', nodes: [node] }])
    },
    addEmptyAsset: assetActions.addEmptyAsset,
    addAudio: assetActions.addAudio,
    addImage: assetActions.addImage,
    addText: assetActions.addText,
    addVideo: assetActions.addVideo,
    assetBindingTargetRef,
    assetInsertionCoordinatorRef,
    closeMultiSelectionToolbar,
    commitDocument,
    confirmNodeRemoval,
    createEditBranch: branch.createEditBranch,
    duplicateBranch: branch.duplicateBranch,
    ensureCompactSelectionVisible: foundation.viewport.ensureCompactSelectionVisible,
    executeCanvasClipboardCommand,
    fitView,
    historyRef,
    nodeControllerRef,
    openAssetDrawer: assetActions.openAssetDrawer,
    persistenceRef,
    redo,
    runNode: runActions.runNode,
    saveNodeOutput: assetActions.saveNodeOutput,
    selectedEdgeIdsRef,
    selectedNodeIdRef,
    setAssetBindingTarget,
    setSelectedEdgeIds,
    undo,
  })

  return {
    ...branch,
    ...connection,
    executeCanvasCommand,
    ...graphChanges,
    ...extensions.portCreation,
    ...extensions.results,
    selectRun,
  }
}

export type CanvasSurfaceGraphActions = ReturnType<typeof useCanvasSurfaceGraphActions>
