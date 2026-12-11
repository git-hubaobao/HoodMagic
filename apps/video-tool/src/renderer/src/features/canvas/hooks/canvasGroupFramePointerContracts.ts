import type { CanvasPoint } from '../../../workflow/canvasCommandModel'
import { canvasFlowDeltaFromClientDelta } from '../../../workflow/canvasSelectionFrameModel'

export type CanvasGroupPointerTransaction = Readonly<{
  groupId: string
  memberIds: readonly string[]
  pointerId: number
  startClient: CanvasPoint
  startToolbarAnchor: CanvasPoint
  startPositions: ReadonlyMap<string, CanvasPoint>
  zoom: number
  moved: boolean
  workflowRevision: number
}>

export const createCanvasGroupPointerTransaction = (
  groupId: string,
  memberIds: readonly string[],
  event: PointerEvent,
  zoom: number,
  positionsById: ReadonlyMap<string, CanvasPoint>,
  startToolbarAnchor: CanvasPoint,
  workflowRevision: number,
): CanvasGroupPointerTransaction | undefined => {
  if (memberIds.length === 0 || !Number.isFinite(zoom) || zoom <= 0) return undefined
  const startPositions = new Map<string, CanvasPoint>()
  for (const memberId of memberIds) {
    const position = positionsById.get(memberId)
    if (!position) return undefined
    startPositions.set(memberId, { ...position })
  }
  return {
    groupId,
    memberIds: [...memberIds],
    pointerId: event.pointerId,
    startClient: { x: event.clientX, y: event.clientY },
    startPositions,
    startToolbarAnchor,
    zoom,
    moved: false,
    workflowRevision,
  }
}

export const canvasGroupPointerChanges = (active: CanvasGroupPointerTransaction, event: PointerEvent) => {
  const delta = canvasFlowDeltaFromClientDelta(
    { x: event.clientX - active.startClient.x, y: event.clientY - active.startClient.y },
    active.zoom,
  )
  if (!delta) return undefined
  return active.memberIds.map((id) => {
    const start = active.startPositions.get(id)
    return {
      type: 'position' as const,
      id,
      position: { x: (start?.x ?? 0) + delta.x, y: (start?.y ?? 0) + delta.y },
      dragging: true,
    }
  })
}

/** A second touch must not leave a custom group transaction half-applied. */
export const isAdditionalCanvasGroupPointer = (
  active: CanvasGroupPointerTransaction | undefined,
  event: PointerEvent,
): boolean =>
  Boolean(
    active && active.pointerId !== event.pointerId && (event.pointerType === 'touch' || event.isPrimary === false),
  )

export const canvasGroupPointerToolbarAnchor = (
  active: CanvasGroupPointerTransaction,
  event: PointerEvent,
): CanvasPoint => ({
  x: active.startToolbarAnchor.x + event.clientX - active.startClient.x,
  y: active.startToolbarAnchor.y + event.clientY - active.startClient.y,
})
