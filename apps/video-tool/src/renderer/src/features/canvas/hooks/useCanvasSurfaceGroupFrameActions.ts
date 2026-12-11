import type { CanvasSurfacePresentationOptions } from '../canvasSurfacePresentationTypes'
import type { CanvasSurfaceFoundation } from './useCanvasSurfaceFoundation'
import { useCanvasGroupFrameActions } from './useCanvasGroupFrameActions'
import { useCanvasGroupNameActions } from './useCanvasGroupNameActions'

export const useCanvasSurfaceGroupFrameActions = ({
  foundation,
  closeNodeComposer,
  mutationsDisabled,
}: Readonly<{
  foundation: CanvasSurfaceFoundation
  closeNodeComposer: (options?: Readonly<{ restoreFocus?: boolean }>) => void
  mutationsDisabled: boolean
}>) => {
  const {
    applyNodeTransition,
    historyRef,
    selectCanvasNodes,
    selection: { nodeControllerRef, selectedEdgeIdsRef, setSelectedEdgeIds },
    overlay: { setMultiSelectionToolbar },
  } = foundation
  return useCanvasGroupFrameActions({
    applyNodeTransition,
    closeNodeComposer,
    historyRef,
    mutationsDisabled,
    nodeControllerRef,
    selectCanvasNodes,
    selectedEdgeIdsRef,
    setMultiSelectionToolbar,
    setSelectedEdgeIds,
    workflowRevision: historyRef.current.present.revision,
  })
}

export const useCanvasSurfaceGroupFramePresentation = (options: CanvasSurfacePresentationOptions) => {
  const {
    scopes: { documentView, foundation, runtimeModel },
  } = options
  const {
    canvasElementRef,
    language,
    overlay: { closeNodeComposer },
    selection: { flowNodes },
  } = foundation
  const { mutationsDisabled, workflow } = runtimeModel
  const groupFrameActions = useCanvasSurfaceGroupFrameActions({ foundation, closeNodeComposer, mutationsDisabled })
  const groupNameActions = useCanvasGroupNameActions({
    commitDocument: documentView.commitDocument,
    historyRef: foundation.historyRef,
    language,
    mutationsDisabled,
  })
  return {
    groupFrames: {
      actions: groupFrameActions,
      mutationsDisabled,
      onRenameGroup: groupNameActions.renameGroup,
      resolveGroupName: groupNameActions.resolveGroupName,
      selectedNodeIds: flowNodes.filter((node) => node.selected).map((node) => node.id),
      stageRef: canvasElementRef,
      workflow,
    },
  }
}
