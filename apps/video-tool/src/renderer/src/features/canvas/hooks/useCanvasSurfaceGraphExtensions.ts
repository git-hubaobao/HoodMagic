import type { WorkflowNode } from '@hoodmagic/video-core'
import { useCallback, useMemo } from 'react'

import { defaultAudioGenerationFromCatalog } from '../../../components/workflow/WorkflowNodeComponents'
import { getCopy } from '../../../i18n'
import { defaultCanvasNodeSize } from '../../../workflow/canvasNodeGeometry'
import type { CanvasSurfaceScopes } from '../canvasSurfaceScopes'
import type { CanvasSurfaceProps } from '../canvasSurfaceTypes'
import { useCanvasPortCreationActions } from './canvasWorkbenchActionHooks'
import { useCanvasPendingDelivery, useCanvasResultActions } from './canvasWorkbenchInteractionHooks'
import type { CanvasSurfaceAssetActions } from './useCanvasSurfaceAssetActions'

type CanvasSurfaceGraphExtensionsOptions = Readonly<{
  assetActions: CanvasSurfaceAssetActions
  createEditBranch: Parameters<typeof useCanvasPortCreationActions>[0]['createEditBranch']
  props: CanvasSurfaceProps
  scopes: CanvasSurfaceScopes
}>

export const useCanvasSurfaceGraphExtensions = ({
  assetActions,
  createEditBranch,
  props: { api, itemId, providerRuntimeCatalog, onDownloadTask, onError, onToast },
  scopes: { documentView, foundation, runtimeModel },
}: CanvasSurfaceGraphExtensionsOptions) => {
  const { commitDocument } = documentView
  const {
    delivery: { acknowledgeDelivery, imageArtifacts, pendingDelivery },
    historyRef,
    language,
    languageRef,
    modelOptions: { videoDefaults },
    overlay: { portCreateMenu, setPortCreateMenu },
    persistenceActions: { autosave, canvasCommandClient, clearSaveTimer },
    persistenceRef,
    reconcileNodeController,
    replaceHistory,
    runtime: { audioGenerationState, imageGenerationViews },
    selectCanvasNodes,
    reactFlow: { fitBounds },
    selection: { selectedEdgeIdsRef, setSelectedEdgeIds },
  } = foundation
  const {
    derived: { historicalRunNodeIds },
    upsertRun,
    workflow,
  } = runtimeModel
  const t = getCopy(language).canvas
  const focusInsertedNode = useCallback(
    async (node: WorkflowNode): Promise<void> => {
      const size = defaultCanvasNodeSize(node)
      // fitBounds uses the same logical outer box as selection and connections,
      // and works before React Flow's asynchronous DOM measurement completes.
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (await fitBounds({ ...node.position, ...size }, { padding: 0.4, duration: 220 })) return
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      }
      throw new Error('Canvas viewport is not ready.')
    },
    [fitBounds],
  )
  const audioDefaults = useMemo(
    () => defaultAudioGenerationFromCatalog(providerRuntimeCatalog),
    [providerRuntimeCatalog],
  )
  const portCreation = useCanvasPortCreationActions({
    imagePreferences: foundation.settingsRef.current.desktopPreferences,
    videoGenerationViews: foundation.runtime.videoGenerationViews,
    audioAvailable: audioGenerationState.availability.available,
    audioDefaults,
    commitDocument,
    createEditBranch,
    historicalRunNodeIds,
    historyRef,
    languageRef,
    providerRuntimeCatalog,
    onError,
    persistenceRef,
    portCreateMenu,
    selectCanvasNodes,
    selectedEdgeIdsRef,
    setPortCreateMenu,
    setSelectedEdgeIds,
    videoDefaults,
    workflowNodes: workflow.nodes,
  })
  const results = useCanvasResultActions({
    api,
    audioGenerationViews: audioGenerationState.views,
    centerPosition: assetActions.centerPosition,
    commitDocument,
    historyRef,
    imageGenerationViews,
    language,
    languageRef,
    noDownloadTaskMessage: t.noDownloadTask,
    onDownloadTask,
    onError,
    onToast,
    persistenceRef,
    resultCreatedMessage: t.resultCreated,
    runCancelledMessage: t.runCancelled,
    selectCanvasNodes,
    selectedEdgeIdsRef,
    setSelectedEdgeIds,
    upsertRun,
  })
  useCanvasPendingDelivery({
    acknowledgeDelivery,
    autosave,
    canvasCommandClient,
    clearSaveTimer,
    commitDocument,
    historyRef,
    imageArtifacts,
    itemId,
    languageRef,
    onError,
    pendingDelivery,
    reconcileNodeController,
    replaceHistory,
    selectCanvasNodes,
    focusInsertedNode,
  })

  return { portCreation, results }
}
