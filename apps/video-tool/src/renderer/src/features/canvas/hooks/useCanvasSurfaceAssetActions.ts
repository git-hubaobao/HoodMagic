import { getCopy } from '../../../i18n'
import { canReplaceWorkflowNodeMaterial } from '@hoodmagic/video-core'
import { useRef } from 'react'
import type { CanvasSurfaceScopes } from '../canvasSurfaceScopes'
import type { CanvasSurfaceProps } from '../canvasSurfaceTypes'
import { useCanvasGeneratorCreationActions } from './canvasWorkbenchActionHooks'
import {
  useCanvasAssetBindingActions,
  useCanvasAssetUploadActions,
  useCanvasBasicNodeCreationActions,
  useCanvasOutputSaveAction,
} from './canvasWorkbenchHooks'
import { useCanvasMenuActions } from './useCanvasMenuActions'
import { useCanvasSurfaceAssetInsertionActions } from './useCanvasSurfaceAssetInsertionActions'

type CanvasSurfaceAssetActionsOptions = Readonly<{
  props: CanvasSurfaceProps
  scopes: CanvasSurfaceScopes
}>

export const useCanvasSurfaceAssetActions = (options: CanvasSurfaceAssetActionsOptions) => {
  const {
    props: { api, initialWorkflow, providerRuntimeCatalog, onError, onRefreshAssets, onToast },
    scopes: { documentView, foundation, runtimeModel },
  } = options
  const { commitDocument } = documentView
  const {
    assetsRef,
    canvasElementRef,
    groupsRef,
    historyRef,
    languageRef,
    modelOptions: { videoDefaults },
    overlay: { setMenuState, setPortCreateMenu },
    panels: {
      assetBindingTargetRef,
      scheduleCanvasNodeFocus,
      setAssetBindingTarget,
      setAssetDrawerVisibility,
      setAssetFilter,
      setAssetSearch,
    },
    persistenceRef,
    reactFlow: { screenToFlowPosition },
    runtime: { audioGenerationState, imageGenerationViews, videoGenerationViews },
    selectCanvasNodes,
    selection: { selectedEdgeIdsRef, setSelectedEdgeIds },
    setDetachingAssetNodeIds,
    setSavingOutputNodeIds,
    setUploadingAssetNodeIds,
  } = foundation
  const {
    derived: { historicalRunNodeIds, runsByNodeId },
  } = runtimeModel
  const t = getCopy(foundation.language).canvas
  const materialHistory = useRef({ audio: audioGenerationState.views, image: imageGenerationViews, video: videoGenerationViews, legacy: runsByNodeId })
  materialHistory.current = { audio: audioGenerationState.views, image: imageGenerationViews, video: videoGenerationViews, legacy: runsByNodeId }
  // Pending file reads and IPC replies must inspect the latest runtime projection.
  const canReplaceMaterial = (nodeId: string): boolean => {
    const node = historyRef.current.present.nodes.find(candidate => candidate.id === nodeId)
    const views = materialHistory.current
    const view = node?.type === 'image_generation' ? views.image.get(nodeId)
      : node?.type === 'audio_generation' ? views.audio.get(nodeId) : views.video.get(nodeId)
    return canReplaceWorkflowNodeMaterial(node, { runs: [...(views.legacy.get(nodeId) ?? []), ...(view?.runs ?? [])], artifacts: view?.artifacts })
  }
  const menu = useCanvasMenuActions({
    canvasElementRef,
    screenToFlowPosition,
    selectCanvasNodes,
    selectedEdgeIdsRef,
    setMenuState,
    setPortCreateMenu,
    setSelectedEdgeIds,
  })
  const basicCreation = useCanvasBasicNodeCreationActions({
    commitDocument,
    historyRef,
    languageRef,
    providerRuntimeCatalog,
    onError,
    selectCanvasNodes,
    selectedEdgeIdsRef,
    setSelectedEdgeIds,
  })
  const generatorCreation = useCanvasGeneratorCreationActions({
    imagePreferences: foundation.settingsRef.current.desktopPreferences,
    commitDocument,
    historicalRunNodeIds,
    historyRef,
    languageRef,
    providerRuntimeCatalog,
    onError,
    selectCanvasNodes,
    selectedEdgeIdsRef,
    setSelectedEdgeIds,
    videoDefaults,
  })
  const binding = useCanvasAssetBindingActions({
    api,
    assetBindingTargetRef,
    assetsRef,
    historyRef,
    canReplaceMaterial,
    labels: { assetBound: t.assetBound, assetDetached: t.assetDetached, assetTypeMismatch: t.assetTypeMismatch },
    languageRef,
    onError,
    onToast,
    selectCanvasNodes,
    setAssetBindingTarget,
    setAssetDrawerVisibility,
    setAssetFilter: (nextFilter) => {
      setAssetFilter((currentFilter) => {
        const mediaFilter = currentFilter === 'Text' ? 'All' : currentFilter
        return typeof nextFilter === 'function' ? nextFilter(mediaFilter) : nextFilter
      })
    },
    setAssetSearch,
    setDetachingAssetNodeIds,
    scheduleCanvasNodeFocus,
    commitDocument,
    textModelOptions: foundation.modelOptions.textModelOptions,
  })
  const { uploadAssetFiles } = useCanvasAssetUploadActions({
    api,
    bindAssetItem: binding.bindAssetItem,
    historyRef,
    canReplaceMaterial,
    activeNodeIdRef: foundation.selection.selectedNodeIdRef,
    groupsRef,
    labels: { assetTypeMismatch: t.assetTypeMismatch },
    languageRef,
    onError,
    onRefreshAssets,
    persistenceRef,
    setUploadingAssetNodeIds,
  })
  // Compatibility callback delegates to the single in-place upload command.
  const uploadContextFiles = (nodeId: string, files: readonly File[], library: import('../../../workflow/canvasAssetSaveTarget').CanvasAssetSaveTarget): Promise<void> => {
    const node = historyRef.current.present.nodes.find(candidate => candidate.id === nodeId)
    const type = node?.type.startsWith('image_') ? 'Image' : node?.type.startsWith('video_') ? 'Video' : node?.type.startsWith('audio_') ? 'Audio' : undefined
    return type ? uploadAssetFiles(nodeId, type, files, library) : Promise.resolve()
  }
  const saveNodeOutput = useCanvasOutputSaveAction({
    api,
    audioGenerationViews: audioGenerationState.views,
    groupsRef,
    historyRef,
    imageGenerationViews,
    initialWorkflowId: initialWorkflow.id,
    languageRef,
    onError,
    onRefreshAssets,
    onToast,
    runsByNodeId,
    setSavingOutputNodeIds,
  })
  const insertion = useCanvasSurfaceAssetInsertionActions({
    addTextDocument: basicCreation.addTextDocument,
    bindAsset: binding.bindAsset,
    centerPosition: menu.centerPosition,
    closeCanvasMenu: menu.closeCanvasMenu,
    props: options.props,
    scopes: options.scopes,
  })

  return {
    ...basicCreation,
    ...binding,
    ...insertion,
    ...generatorCreation,
    ...menu,
    saveNodeOutput,
    uploadAssetFiles,
    uploadContextFiles,
  }
}

export type CanvasSurfaceAssetActions = ReturnType<typeof useCanvasSurfaceAssetActions>
