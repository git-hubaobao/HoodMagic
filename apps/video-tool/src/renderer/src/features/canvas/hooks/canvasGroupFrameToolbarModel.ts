import type { Dispatch, SetStateAction } from 'react'

import type { CanvasMultiSelectionToolbarState } from '../../../components/workflow/CanvasMultiSelectionToolbar'
import type { CanvasPoint } from '../../../workflow/canvasCommandModel'
import { resolveCompleteCanvasGroupSelection } from '../../../workflow/canvasMultiSelectionModel'
import {
  type CanvasRectLike,
  canvasToolbarAnchorForFrame,
  canvasToolbarAnchorForGroupFrame,
  mergeCanvasVisualBounds,
} from '../../../workflow/canvasSelectionFrameModel'

type CanvasToolbarSelectionNode = Readonly<{
  id: string
  groupId?: string
}>

const isFiniteRect = (rect: CanvasRectLike): boolean =>
  Number.isFinite(rect.left) && Number.isFinite(rect.right) && Number.isFinite(rect.top) && Number.isFinite(rect.bottom)

/**
 * Keeps every selection entry point on the same grouping capability contract.
 * Caller-owned actions decide whether to show or close the resulting toolbar.
 */
export const resolveCanvasMultiSelectionToolbarState = (
  nodes: readonly CanvasToolbarSelectionNode[],
  selectedIds: ReadonlySet<string>,
  clientPoint: CanvasPoint,
): CanvasMultiSelectionToolbarState | undefined => {
  if (selectedIds.size < 2) return undefined
  const selectedNodes = nodes.filter((node) => selectedIds.has(node.id))
  if (selectedNodes.length !== selectedIds.size) return undefined
  const selectionGroupId = resolveCompleteCanvasGroupSelection(nodes, selectedIds)
  const canUngroup = selectedNodes.some((node) => Boolean(node.groupId))
  return {
    canGroup: selectionGroupId === undefined,
    canUngroup,
    clientPoint,
    nodeCount: selectedNodes.length,
    ...(selectionGroupId ? { selectionGroupId } : {}),
  }
}

/**
 * Every selection entry point uses the same capability projection and state write.
 * Geometry-specific callers resolve their own anchor and pass it here.
 */
export const openCanvasMultiSelectionToolbar = (
  setToolbar: Dispatch<SetStateAction<CanvasMultiSelectionToolbarState | undefined>>,
  nodes: readonly CanvasToolbarSelectionNode[],
  selectedIds: ReadonlySet<string>,
  clientPoint: CanvasPoint,
): CanvasMultiSelectionToolbarState | undefined => {
  const state = resolveCanvasMultiSelectionToolbarState(nodes, selectedIds, clientPoint)
  setToolbar(state)
  return state
}

/** Uses actual visible node/title bounds rather than React Flow's body-only selection rectangle. */
export const canvasMultiSelectionToolbarAnchorForNodeSelection = (
  stage: HTMLElement | null,
  selectedIds: ReadonlySet<string>,
  fallback: CanvasPoint,
): CanvasPoint => {
  if (!stage) return fallback
  const visibleBounds = [...stage.querySelectorAll<HTMLElement>('.react-flow__node')]
    .filter((node) => selectedIds.has(node.dataset.id ?? ''))
    .flatMap((node) => {
      const body = node.getBoundingClientRect()
      const title = node.querySelector<HTMLElement>('.workflow-node-title')?.getBoundingClientRect()
      return [body, title].filter((rect): rect is DOMRect => Boolean(rect && isFiniteRect(rect)))
    })
  const bounds = mergeCanvasVisualBounds(visibleBounds)
  return bounds ? canvasToolbarAnchorForFrame(bounds) : fallback
}

/** Converts the model's stage-local group-frame anchor into the toolbar's client coordinate system. */
export const canvasMultiSelectionToolbarAnchorForFrame = (
  frame: CanvasRectLike,
  stage: Pick<CanvasRectLike, 'left' | 'top'> | undefined,
): CanvasPoint => {
  const anchor = canvasToolbarAnchorForGroupFrame(frame)
  return {
    x: anchor.x + (stage?.left ?? 0),
    y: anchor.y + (stage?.top ?? 0),
  }
}
