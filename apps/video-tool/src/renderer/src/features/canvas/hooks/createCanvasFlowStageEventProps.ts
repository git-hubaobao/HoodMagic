import type { Dispatch, MutableRefObject, SetStateAction } from 'react'

import type {
  CanvasMultiSelectionToolbarState,
  CanvasPortCreateMenuState,
} from '../../../components/workflow/CanvasOverlays'
import {
  type CanvasFocusTarget,
  type CanvasMenuTarget,
  type CanvasPoint,
  captureCanvasMenuFocusTarget,
} from '../../../workflow/canvasCommandModel'
import { type CanvasConnectionCapabilities, isCanvasConnectionValid } from '../../../workflow/canvasConnectionFeedback'
import type { WorkflowAutosaveSnapshot } from '../../../workflow/canvasModel'
import { expandCanvasSelectionIds } from '../../../workflow/canvasMultiSelectionModel'
import {
  type CanvasNodeController,
  type CanvasNodeTransition,
  transitionCanvasNodes,
} from '../../../workflow/canvasNodeController'
import { isCanvasNodeInteractionTarget } from '../../../workflow/canvasNodeInteractionRegion'
import { hasMultipleCanvasTouches } from '../../../workflow/canvasWorkflowLoader'
import type { WorkflowHistory } from '../../../workflow/history'
import type { CanvasFlowStageProps } from '../components/CanvasFlowStage'
import {
  canvasMultiSelectionToolbarAnchorForNodeSelection,
  openCanvasMultiSelectionToolbar,
} from './canvasGroupFrameToolbarModel'

export type CanvasFlowStageEventProps = Required<
  Pick<
    CanvasFlowStageProps,
    | 'isValidConnection'
    | 'onEdgeContextMenu'
    | 'onMoveStart'
    | 'onNodeClick'
    | 'onNodeContextMenu'
    | 'onNodeDragStart'
    | 'onNodeDragStop'
    | 'onSelectionDragStart'
    | 'onSelectionDragStop'
    | 'onPaneClick'
    | 'onPaneContextMenu'
    | 'onSelectionEnd'
    | 'onSelectionStart'
  >
>

export type CanvasFlowStageEventOptions = Readonly<{
  applyNodeTransition: (transition: CanvasNodeTransition) => void
  cancelPointer: () => void
  canvasElementRef: CanvasFlowStageProps['stageRef']
  closeCanvasMenu: () => void
  closeNodeComposer?: (options?: Readonly<{ restoreFocus?: boolean }>) => void
  closeMultiSelectionToolbar: () => void
  closeReferencePicker: (options?: Readonly<{ restoreFocus: boolean }>) => void
  historyRef: MutableRefObject<WorkflowHistory>
  mutationsDisabled: boolean
  connectionCapabilities: CanvasConnectionCapabilities
  nodeControllerRef: MutableRefObject<CanvasNodeController>
  persistenceRef: MutableRefObject<WorkflowAutosaveSnapshot>
  selectCanvasNodes: (ids: readonly string[], primaryId?: string, openInspector?: boolean) => void
  selectedEdgeIdsRef: MutableRefObject<Set<string>>
  selectionGestureActiveRef: MutableRefObject<boolean>
  selectionToolbarGenerationRef: MutableRefObject<number>
  setMultiSelectionToolbar: Dispatch<SetStateAction<CanvasMultiSelectionToolbarState | undefined>>
  setPortCreateMenu: Dispatch<SetStateAction<CanvasPortCreateMenuState | undefined>>
  setSelectedEdgeIds: Dispatch<SetStateAction<Set<string>>>
  setSelectionGestureActive: Dispatch<SetStateAction<boolean>>
  showCanvasMenu: (target: CanvasMenuTarget, point: CanvasPoint, focus?: CanvasFocusTarget) => void
}>

export const createCanvasFlowStageEventProps = ({
  applyNodeTransition,
  cancelPointer,
  canvasElementRef,
  closeCanvasMenu,
  closeNodeComposer,
  closeMultiSelectionToolbar,
  closeReferencePicker,
  connectionCapabilities,
  historyRef,
  mutationsDisabled,
  nodeControllerRef,
  persistenceRef,
  selectCanvasNodes,
  selectedEdgeIdsRef,
  selectionGestureActiveRef,
  selectionToolbarGenerationRef,
  setMultiSelectionToolbar,
  setPortCreateMenu,
  setSelectedEdgeIds,
  setSelectionGestureActive,
  showCanvasMenu,
}: CanvasFlowStageEventOptions): CanvasFlowStageEventProps => {
  const openMultiSelectionToolbarForNode = (nodeId: string, point: CanvasPoint): boolean => {
    const node = historyRef.current.present.nodes.find((candidate) => candidate.id === nodeId)
    if (!node) return false
    const selectedIds = expandCanvasSelectionIds(
      historyRef.current.present.nodes,
      new Set(
        nodeControllerRef.current.flowNodes.filter((candidate) => candidate.selected).map((candidate) => candidate.id),
      ),
    )
    if (selectedIds.size < 2 || !selectedIds.has(node.id)) return false
    openCanvasMultiSelectionToolbar(
      setMultiSelectionToolbar,
      historyRef.current.present.nodes,
      selectedIds,
      canvasMultiSelectionToolbarAnchorForNodeSelection(canvasElementRef.current, selectedIds, point),
    )
    return true
  }

  return {
    isValidConnection: (connection) =>
      !mutationsDisabled &&
      isCanvasConnectionValid(
        historyRef.current.present,
        {
          source: connection.source,
          sourceHandle: connection.sourceHandle ?? null,
          target: connection.target,
          targetHandle: connection.targetHandle ?? null,
        },
        connectionCapabilities,
      ),
    onEdgeContextMenu: (event, edge) => {
      event.preventDefault()
      closeMultiSelectionToolbar()
      const target = event.target instanceof Element ? event.target.closest('.react-flow__edge[data-id]') : null
      showCanvasMenu(
        { kind: 'edge', id: edge.id },
        { x: event.clientX, y: event.clientY },
        captureCanvasMenuFocusTarget(target, canvasElementRef.current ?? undefined),
      )
    },
    onMoveStart: () => {
      closeCanvasMenu()
      closeNodeComposer?.({ restoreFocus: false })
      closeMultiSelectionToolbar()
      setPortCreateMenu(undefined)
    },
    onNodeClick: (event, flowNode) => {
      const node = historyRef.current.present.nodes.find((candidate) => candidate.id === flowNode.id)
      if (!node) return
      const target = event.target
      const groupBlank =
        node.groupId &&
        typeof Element !== 'undefined' &&
        target instanceof Element &&
        target.closest('.workflow-node-title') &&
        !isCanvasNodeInteractionTarget(target)
      if (!groupBlank) {
        // React Flow and the content's own click handler retain ordinary node
        // selection/composer behavior. Never close a composer just for groupId.
        if (isCanvasNodeInteractionTarget(target)) {
          closeMultiSelectionToolbar()
          if (node.groupId && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
            // An already-selected member does not make React Flow deselect its
            // siblings. Content clicks are still single-node intent.
            selectCanvasNodes([node.id], node.id)
            selectedEdgeIdsRef.current = new Set()
            setSelectedEdgeIds(new Set())
            return
          }
        }
        const point = {
          x: event.clientX,
          y: event.clientY,
        }
        if (openMultiSelectionToolbarForNode(node.id, point)) return
        setTimeout(() => {
          openMultiSelectionToolbarForNode(node.id, point)
        }, 0)
        return
      }
      event.stopPropagation()
      closeNodeComposer?.({ restoreFocus: false })
      selectedEdgeIdsRef.current = new Set()
      setSelectedEdgeIds(new Set())
      const ids = historyRef.current.present.nodes
        .filter((candidate) => candidate.groupId === node.groupId)
        .map((candidate) => candidate.id)
      selectCanvasNodes(ids, node.id)
      const selectedIds = new Set(ids)
      openCanvasMultiSelectionToolbar(
        setMultiSelectionToolbar,
        historyRef.current.present.nodes,
        selectedIds,
        canvasMultiSelectionToolbarAnchorForNodeSelection(canvasElementRef.current, selectedIds, {
          x: event.clientX,
          y: event.clientY,
        }),
      )
    },
    onNodeContextMenu: (event, flowNode) => {
      event.preventDefault()
      closeNodeComposer?.({ restoreFocus: false })
      closeMultiSelectionToolbar()
      const node = historyRef.current.present.nodes.find((candidate) => candidate.id === flowNode.id)
      if (!node) return
      const target = event.target instanceof Element ? event.target.closest('.react-flow__node[data-id]') : null
      showCanvasMenu(
        { kind: 'node', id: node.id, nodeType: node.type },
        { x: event.clientX, y: event.clientY },
        captureCanvasMenuFocusTarget(target, canvasElementRef.current ?? undefined),
      )
    },
    onNodeDragStart: (event, flowNode) => {
      closeCanvasMenu()
      closeNodeComposer?.({ restoreFocus: false })
      closeMultiSelectionToolbar()
      const node = historyRef.current.present.nodes.find((candidate) => candidate.id === flowNode?.id)
      const memberContentDrag = Boolean(node?.groupId)
      if (memberContentDrag && node) selectCanvasNodes([node.id], node.id)
      applyNodeTransition(
        transitionCanvasNodes(nodeControllerRef.current, historyRef.current, {
          type: 'pointer-start',
          ...(memberContentDrag && node ? { nodeIds: [node.id] } : {}),
        }),
      )
      if (persistenceRef.current.status === 'conflict' || hasMultipleCanvasTouches(event)) cancelPointer()
    },
    onNodeDragStop: (_event, _node, draggedNodes) => {
      applyNodeTransition(
        transitionCanvasNodes(nodeControllerRef.current, historyRef.current, {
          type: 'pointer-stop',
          draggedNodes,
          mutationsDisabled: persistenceRef.current.status === 'conflict',
        }),
      )
    },
    onSelectionDragStart: (event) => {
      closeCanvasMenu()
      closeNodeComposer?.({ restoreFocus: false })
      closeMultiSelectionToolbar()
      applyNodeTransition(
        transitionCanvasNodes(nodeControllerRef.current, historyRef.current, { type: 'pointer-start' }),
      )
      if (persistenceRef.current.status === 'conflict' || hasMultipleCanvasTouches(event)) cancelPointer()
    },
    onSelectionDragStop: (_event, draggedNodes) => {
      applyNodeTransition(
        transitionCanvasNodes(nodeControllerRef.current, historyRef.current, {
          type: 'pointer-stop',
          draggedNodes,
          mutationsDisabled: persistenceRef.current.status === 'conflict',
        }),
      )
      const selectedIds = expandCanvasSelectionIds(
        historyRef.current.present.nodes,
        new Set(draggedNodes.map((node) => node.id)),
      )
      openCanvasMultiSelectionToolbar(
        setMultiSelectionToolbar,
        historyRef.current.present.nodes,
        selectedIds,
        canvasMultiSelectionToolbarAnchorForNodeSelection(canvasElementRef.current, selectedIds, { x: 0, y: 0 }),
      )
    },
    onPaneClick: () => {
      closeCanvasMenu()
      closeNodeComposer?.({ restoreFocus: false })
      closeMultiSelectionToolbar()
      setPortCreateMenu(undefined)
      selectCanvasNodes([])
      selectedEdgeIdsRef.current = new Set()
      setSelectedEdgeIds(new Set())
    },
    onPaneContextMenu: (event) => {
      event.preventDefault()
      closeNodeComposer?.({ restoreFocus: false })
      closeMultiSelectionToolbar()
      showCanvasMenu({ kind: 'pane' }, { x: event.clientX, y: event.clientY }, canvasElementRef.current ?? undefined)
    },
    onSelectionStart: () => {
      selectionGestureActiveRef.current = true
      setSelectionGestureActive(true)
      closeCanvasMenu()
      closeNodeComposer?.({ restoreFocus: false })
      closeMultiSelectionToolbar()
      setPortCreateMenu(undefined)
      closeReferencePicker({ restoreFocus: false })
    },
    onSelectionEnd: (event) => {
      selectionGestureActiveRef.current = false
      setSelectionGestureActive(false)
      const generation = ++selectionToolbarGenerationRef.current
      const fallbackPoint = { x: event.clientX, y: event.clientY }
      window.requestAnimationFrame(() => {
        if (generation !== selectionToolbarGenerationRef.current) return
        const selectedIds = expandCanvasSelectionIds(
          historyRef.current.present.nodes,
          new Set(nodeControllerRef.current.flowNodes.filter((node) => node.selected).map((node) => node.id)),
        )
        const primaryId = nodeControllerRef.current.primarySelectedNodeId ?? selectedIds.values().next().value
        selectCanvasNodes([...selectedIds], primaryId)
        openCanvasMultiSelectionToolbar(
          setMultiSelectionToolbar,
          historyRef.current.present.nodes,
          selectedIds,
          canvasMultiSelectionToolbarAnchorForNodeSelection(canvasElementRef.current, selectedIds, fallbackPoint),
        )
      })
    },
  }
}
