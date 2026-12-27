import { useCallback, useEffect, useRef, useState } from 'react'

import { canvasNodeTypes } from '../../../components/workflow/WorkflowNodeComponents'
import { getCopy, rendererErrorMessage } from '../../../i18n'
import type { CanvasSurfacePresentationOptions } from '../canvasSurfacePresentationTypes'
import { useCanvasKeyboardNodeActions, useCanvasStageKeyboardActions } from './canvasKeyboardHooks'
import {
  useCanvasInspectorBindingActions,
  useCanvasNodeRunActions,
  useCanvasSelectionActions,
} from './canvasWorkbenchInteractionHooks'
import { useCanvasFlowStageProps } from './useCanvasFlowStageProps'
import { useCanvasSurfaceGroupFramePresentation } from './useCanvasSurfaceGroupFrameActions'
import { useCanvasSurfaceAssetList } from './useCanvasSurfaceAssetList'
import { useCanvasSurfaceReload } from './useCanvasSurfaceReload'
import { useCanvasTextLibrary } from './useCanvasTextLibrary'
import { librarySelectionCatalogWarning, loadLibrarySelectionCatalog, type LibrarySelectionItem } from '../../library/librarySelectionCatalog'
export const useCanvasSurfacePresentation = (options: CanvasSurfacePresentationOptions) => {
  const {
    assetActions,
    graphActions,
    props: { api, assets, onError, onRefreshAssets, settings },
    runActions,
    scopes: { documentView, foundation, runtimeModel },
  } = options
  const {
    applyNodeTransition,
    canvasElementRef,
    historyRef,
    initialCanvasViewState,
    language,
    languageRef,
    modelOptions: { imageModelOptions, videoModelOptions, textModelOptions },
    overlay: {
      closeMultiSelectionToolbar,
      closeNodeComposer,
      selectionGestureActiveRef,
      selectionToolbarGenerationRef,
      setMultiSelectionToolbar,
      setPortCreateMenu,
      setSelectionGestureActive,
      spacePanActive,
    },
    panels: { assetBindingTarget, assetFilter, assetSearch, openInspectorForNode, setRefreshingAssets, setAssetQueryError },
    persistence,
    persistenceRef,
    runtime: { audioGenerationState, imageGenerationViews, runsRef, textGenerationViews },
    selectCanvasNodes,
    selection: { flowNodes, nodeControllerRef, selectedEdgeIdsRef, selectedNodeIdRef, setSelectedEdgeIds },
  } = foundation
  const { cancelPointer, commitDocument } = documentView
  const {
    derived: { selectedNode },
    flowEdges,
    mutationsDisabled,
  } = runtimeModel
  const t = getCopy(language).canvas
  const reloadCanvas = useCanvasSurfaceReload(options)
  const { refreshTextLibraryItems, textLibraryItems } = useCanvasTextLibrary({ api, languageRef, onError })
  const [libraryItems, setLibraryItems] = useState<readonly LibrarySelectionItem[]>([])
  const refreshPending = useRef(false)
  const refreshEpoch = useRef(0)
  const assetsWereVisible = useRef(false)
  useEffect(() => () => {
    refreshEpoch.current += 1
    refreshPending.current = false
    assetsWereVisible.current = false
  }, [])
  const refreshCanvasAssets = useCallback((): void => {
    if (refreshPending.current) return
    refreshPending.current = true
    const epoch = ++refreshEpoch.current
    setRefreshingAssets(true)
    setAssetQueryError(undefined)
    void Promise.allSettled([onRefreshAssets(), refreshTextLibraryItems(), loadLibrarySelectionCatalog(api)])
      .then(results => {
        if (refreshEpoch.current !== epoch) return
        const catalog = results[2]
        if (catalog.status === 'fulfilled') setLibraryItems(catalog.value.items)
        const failure = results.find(result => result.status === 'rejected')
        const message = failure?.status === 'rejected' ? rendererErrorMessage(failure.reason, languageRef.current, 'assets.load') : catalog.status === 'fulfilled' ? librarySelectionCatalogWarning(catalog.value, languageRef.current) : undefined
        setAssetQueryError(message)
        if (message) onError(message)
      })
      .finally(() => {
        if (refreshEpoch.current !== epoch) return
        refreshPending.current = false
        setRefreshingAssets(false)
      })
  }, [api, languageRef, onError, onRefreshAssets, refreshTextLibraryItems, setRefreshingAssets, setAssetQueryError])
  const assetsVisible = foundation.panels.assetDrawerOpen || Boolean(assetActions.referencePickerIntent)
  useEffect(() => {
    const justOpened = assetsVisible && !assetsWereVisible.current
    assetsWereVisible.current = assetsVisible
    if (justOpened) refreshCanvasAssets()
  }, [assetsVisible, refreshCanvasAssets])
  const { libraryCounts, visibleLibraryItems } = useCanvasSurfaceAssetList({
    assetBindingTarget,
    assetFilter,
    assetSearch,
    assets,
    textLibraryItems,
    libraryItems,
  })
  const emptyAssetsLabel =
    assetFilter === 'Image'
      ? t.emptyAssetsImage
      : assetFilter === 'Video'
        ? t.emptyAssetsVideo
        : assetFilter === 'Audio'
          ? t.emptyAssetsAudio
          : assetFilter === 'Text'
            ? language === 'zh'
              ? '暂无文本素材'
              : 'No text-library items'
            : t.emptyAssetsAll
  const selectionActions = useCanvasSelectionActions({
    commitDocument,
    executeCanvasCommand: graphActions.executeCanvasCommand,
    historyRef,
    mutationsDisabled,
    nodeControllerRef,
    setMultiSelectionToolbar,
  })
  const { groupFrames } = useCanvasSurfaceGroupFramePresentation(options)
  const inspectorActionFailureMessage = getCopy(language).inspector.actionFailed
  const nodeRunActions = useCanvasNodeRunActions({
    api,
    cancelRun: graphActions.cancelRun,
    createImageResult: graphActions.createImageResult,
    createResult: graphActions.createResult,
    downloadImageArtifact: graphActions.downloadImageArtifact,
    downloadRun: graphActions.downloadRun,
    failureMessage: inspectorActionFailureMessage,
    retryRun: runActions.retryRun,
    runNode: runActions.runNode,
    runsRef,
    selectRun: graphActions.selectRun,
  })
  const executeNodeKeyboardIntent = useCanvasKeyboardNodeActions({
    audioGenerationViews: audioGenerationState.views,
    cancelAudioRun: runActions.audioGenerationActions.cancelRun,
    cancelImageRun: runActions.cancelImageRun,
    cancelTextRun: runActions.cancelTextRun,
    historyRef,
    imageGenerationViews,
    nodeRunActions,
    onActionError: onError,
    openInspectorForNode,
    pinAudioArtifact: runActions.audioGenerationActions.pin,
    pinImageArtifact: runActions.pinImageGenerationArtifact,
    pinTextArtifact: runActions.pinTextArtifact,
    runsRef,
    selectedNodeIdRef,
    textGenerationViews,
  })
  const handleStageKeyDown = useCanvasStageKeyboardActions({
    canvasElementRef,
    executeCanvasCommand: graphActions.executeCanvasCommand,
    executeNodeKeyboardIntent,
    historyRef,
    mutationsDisabled,
    showCanvasMenu: assetActions.showCanvasMenu,
    stageCenterClientPoint: assetActions.stageCenterClientPoint,
  })
  const inspectorBindingActions = useCanvasInspectorBindingActions({
    commitDocument,
    failureMessage: inspectorActionFailureMessage,
    historyRef,
    openInspectorReferencePicker: assetActions.openInspectorReferencePicker,
    persistenceRef,
  })
  const flowStageProps = useCanvasFlowStageProps({
    applyNodeTransition,
    cancelPointer,
    canvasElementRef,
    closeCanvasMenu: assetActions.closeCanvasMenu,
    closeNodeComposer,
    closeMultiSelectionToolbar,
    closeReferencePicker: assetActions.closeReferencePicker,
    connectionCapabilities: {
      imageModels: imageModelOptions,
      textModels: textModelOptions,
      audioModels: foundation.runtime.audioGenerationState.modelOptions,
      videoModels: videoModelOptions,
    },
    flowEdges,
    flowNodes,
    graphAriaLabel: t.graph,
    handleConnect: graphActions.handleConnect,
    handleConnectEnd: graphActions.handleConnectEnd,
    handleConnectStart: graphActions.handleConnectStart,
    handleDragOver: assetActions.handleDragOver,
    handleDrop: assetActions.handleDrop,
    handleEdgesChange: graphActions.handleEdgesChange,
    handleMoveEnd: documentView.handleCanvasMoveEnd,
    handleNodesChange: graphActions.handleNodesChange,
    historyRef,
    initialViewport: initialCanvasViewState.viewport,
    mutationsDisabled,
    nodeControllerRef,
    nodeTypes: canvasNodeTypes,
    persistenceRef,
    selectCanvasNodes,
    selectedEdgeIdsRef,
    selectionGestureActiveRef,
    selectionToolbarGenerationRef,
    setMultiSelectionToolbar,
    setPortCreateMenu,
    setSelectedEdgeIds,
    setSelectionGestureActive,
    showCanvasMenu: assetActions.showCanvasMenu,
    spacePanActive,
    stageAriaLabel: t.workspace,
    stageOnKeyDown: handleStageKeyDown,
    wheel: settings.desktopPreferences?.wheel,
    theme: settings.desktopPreferences?.followSystem ? 'system' : settings.appearanceTheme,
  })
  return {
    libraryCounts,
    emptyAssetsLabel,
    flowStageProps,
    groupFrames,
    inspectorBindingActions,
    nodeRunActions,
    persistenceLabel: t[persistence.status],
    refreshCanvasAssets,
    refreshTextLibraryItems,
    reloadCanvas,
    selectedNode,
    ...selectionActions,
    visibleLibraryItems,
  }
}
export type CanvasSurfacePresentation = ReturnType<typeof useCanvasSurfacePresentation>
