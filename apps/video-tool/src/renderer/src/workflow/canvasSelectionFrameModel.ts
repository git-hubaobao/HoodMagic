export type CanvasFrameInsets = Readonly<{
  bottom: number
  left: number
  right: number
  top: number
}>

/** Fixed screen-space breathing room for a mixed multi-selection frame. */
export const CANVAS_SELECTION_FRAME_INSETS: CanvasFrameInsets = Object.freeze({
  bottom: 18,
  left: 18,
  right: 18,
  top: 28,
})

/** Compact screen-space padding encloses titles; group controls live outside the frame. */
export const CANVAS_GROUP_FRAME_INSETS: CanvasFrameInsets = Object.freeze({
  bottom: 12,
  left: 12,
  right: 12,
  top: 12,
})
export const CANVAS_GROUP_HANDLE_TITLE_CLEARANCE = 6
export const CANVAS_GROUP_HANDLE_TOP_OUTSET = 28
export const CANVAS_GROUP_FRAME_HIT_ZONE_INSET = 24
export const CANVAS_GROUP_FRAME_HIT_ZONE_OUTSET = 6
export const CANVAS_GROUP_FRAME_HIT_ZONE_THICKNESS = 12
export const CANVAS_MULTI_SELECTION_TOOLBAR_OFFSET = 12
export const CANVAS_GROUP_TOOLBAR_HANDLE_CLEARANCE = 6
export const CANVAS_GROUP_TOOLBAR_ANCHOR_OFFSET =
  CANVAS_GROUP_HANDLE_TOP_OUTSET - CANVAS_MULTI_SELECTION_TOOLBAR_OFFSET + CANVAS_GROUP_TOOLBAR_HANDLE_CLEARANCE

export type CanvasFramePoint = Readonly<{
  x: number
  y: number
}>

/** A DOMRect-compatible rectangle expressed in Client or Stage pixel coordinates. */
export type CanvasRectLike = Readonly<{
  bottom: number
  height: number
  left: number
  right: number
  top: number
  width: number
}>

export type CanvasFrameRect = CanvasRectLike

export type CanvasGroupMember = Readonly<{
  id: string
  groupId?: string
}>

export type CanvasFrameNode = CanvasGroupMember &
  Readonly<{
    visualBounds: CanvasRectLike
  }>

export type CanvasGroupFrame = Readonly<{
  groupId: string
  memberIds: readonly string[]
  rect: CanvasFrameRect
}>

export type CanvasGroupFrameSide = 'top' | 'right' | 'bottom' | 'left'

export type CanvasGroupFrameHitZoneObstruction = Readonly<Record<CanvasGroupFrameSide, boolean>>

const isFiniteRectangle = (rect: CanvasRectLike): boolean =>
  Number.isFinite(rect.left) &&
  Number.isFinite(rect.right) &&
  Number.isFinite(rect.top) &&
  Number.isFinite(rect.bottom) &&
  Number.isFinite(rect.width) &&
  Number.isFinite(rect.height)

const frameRect = (left: number, top: number, right: number, bottom: number): CanvasFrameRect => ({
  left,
  top,
  right,
  bottom,
  width: right - left,
  height: bottom - top,
})

export const mergeCanvasVisualBounds = (
  bounds: readonly (CanvasRectLike | undefined | null)[],
): CanvasFrameRect | undefined => {
  const visibleBounds = bounds.filter((candidate): candidate is CanvasRectLike =>
    Boolean(candidate && isFiniteRectangle(candidate)),
  )
  if (visibleBounds.length === 0) return undefined
  return frameRect(
    Math.min(...visibleBounds.map((candidate) => candidate.left)),
    Math.min(...visibleBounds.map((candidate) => candidate.top)),
    Math.max(...visibleBounds.map((candidate) => candidate.right)),
    Math.max(...visibleBounds.map((candidate) => candidate.bottom)),
  )
}

/**
 * Keeps title and preview rectangles in the node's visual boundary without making
 * the geometry model depend on DOM querying or React Flow.
 */
export const mergeCanvasNodeVisualBounds = (
  nodeBounds: CanvasRectLike,
  ...visibleDescendantBounds: readonly (CanvasRectLike | undefined | null)[]
): CanvasFrameRect => {
  const merged = mergeCanvasVisualBounds([nodeBounds, ...visibleDescendantBounds])
  if (!merged) {
    throw new Error('Canvas node visual bounds must contain a finite node rectangle.')
  }
  return merged
}

export const expandCanvasFrameRect = (rect: CanvasRectLike, padding: number): CanvasFrameRect => {
  const inset = Number.isFinite(padding) ? Math.max(0, padding) : 0
  return frameRect(rect.left - inset, rect.top - inset, rect.right + inset, rect.bottom + inset)
}

export const expandCanvasFrameRectWithInsets = (rect: CanvasRectLike, insets: CanvasFrameInsets): CanvasFrameRect => {
  const top = Number.isFinite(insets.top) ? Math.max(0, insets.top) : 0
  const right = Number.isFinite(insets.right) ? Math.max(0, insets.right) : 0
  const bottom = Number.isFinite(insets.bottom) ? Math.max(0, insets.bottom) : 0
  const left = Number.isFinite(insets.left) ? Math.max(0, insets.left) : 0
  return frameRect(rect.left - left, rect.top - top, rect.right + right, rect.bottom + bottom)
}

const rectanglesOverlap = (left: CanvasRectLike, right: CanvasRectLike): boolean =>
  left.left < right.right && left.right > right.left && left.top < right.bottom && left.bottom > right.top

const inwardInset = (size: number): number =>
  Math.min(CANVAS_GROUP_FRAME_HIT_ZONE_INSET, Math.max(0, (size - CANVAS_GROUP_FRAME_HIT_ZONE_THICKNESS) / 2))

export const canvasGroupFrameHitZoneRect = (rect: CanvasRectLike, side: CanvasGroupFrameSide): CanvasFrameRect => {
  const horizontalInset = inwardInset(rect.width)
  const verticalInset = inwardInset(rect.height)
  switch (side) {
    case 'top':
      return frameRect(
        rect.left + horizontalInset,
        rect.top - CANVAS_GROUP_FRAME_HIT_ZONE_OUTSET,
        rect.right - horizontalInset,
        rect.top + CANVAS_GROUP_FRAME_HIT_ZONE_THICKNESS - CANVAS_GROUP_FRAME_HIT_ZONE_OUTSET,
      )
    case 'right':
      return frameRect(
        rect.right - CANVAS_GROUP_FRAME_HIT_ZONE_THICKNESS + CANVAS_GROUP_FRAME_HIT_ZONE_OUTSET,
        rect.top + verticalInset,
        rect.right + CANVAS_GROUP_FRAME_HIT_ZONE_OUTSET,
        rect.bottom - verticalInset,
      )
    case 'bottom':
      return frameRect(
        rect.left + horizontalInset,
        rect.bottom - CANVAS_GROUP_FRAME_HIT_ZONE_THICKNESS + CANVAS_GROUP_FRAME_HIT_ZONE_OUTSET,
        rect.right - horizontalInset,
        rect.bottom + CANVAS_GROUP_FRAME_HIT_ZONE_OUTSET,
      )
    case 'left':
      return frameRect(
        rect.left - CANVAS_GROUP_FRAME_HIT_ZONE_OUTSET,
        rect.top + verticalInset,
        rect.left + CANVAS_GROUP_FRAME_HIT_ZONE_THICKNESS - CANVAS_GROUP_FRAME_HIT_ZONE_OUTSET,
        rect.bottom - verticalInset,
      )
  }
}

/**
 * A group frame sits above the React Flow pane so its boundary remains usable.
 * When independently positioned groups overlap, their frame must yield to the
 * other group's node surface instead of stealing node clicks or port drags.
 */
export const resolveCanvasGroupFrameHitZoneObstruction = (
  frame: CanvasGroupFrame,
  nodes: readonly CanvasFrameNode[],
): CanvasGroupFrameHitZoneObstruction => {
  const memberIds = new Set(frame.memberIds)
  const outsideNodeBounds = nodes.filter((node) => !memberIds.has(node.id)).map((node) => node.visualBounds)
  const isBlocked = (side: CanvasGroupFrameSide): boolean =>
    outsideNodeBounds.some((bounds) => rectanglesOverlap(canvasGroupFrameHitZoneRect(frame.rect, side), bounds))

  return Object.freeze({
    top: isBlocked('top'),
    right: isBlocked('right'),
    bottom: isBlocked('bottom'),
    left: isBlocked('left'),
  })
}

export const resolveCanvasGroupMemberIds = (nodes: readonly CanvasGroupMember[], groupId: string): readonly string[] =>
  nodes.filter((node) => node.groupId === groupId).map((node) => node.id)

export const resolveCompleteCanvasGroupSelection = (
  nodes: readonly CanvasGroupMember[],
  selectedIds: ReadonlySet<string>,
): string | undefined => {
  if (selectedIds.size === 0) return undefined

  const selectedNodes = nodes.filter((node) => selectedIds.has(node.id))
  if (selectedNodes.length !== selectedIds.size) return undefined

  const groupId = selectedNodes[0]?.groupId
  if (!groupId || selectedNodes.some((node) => node.groupId !== groupId)) return undefined

  const memberIds = resolveCanvasGroupMemberIds(nodes, groupId)
  return memberIds.length === selectedIds.size && memberIds.every((id) => selectedIds.has(id)) ? groupId : undefined
}

export const isCompleteCanvasGroupSelection = (
  nodes: readonly CanvasGroupMember[],
  selectedIds: ReadonlySet<string>,
): boolean => Boolean(resolveCompleteCanvasGroupSelection(nodes, selectedIds))

export const deriveCanvasGroupFrames = (nodes: readonly CanvasFrameNode[]): readonly CanvasGroupFrame[] => {
  const membersByGroupId = new Map<string, CanvasFrameNode[]>()
  for (const node of nodes) {
    if (!node.groupId) continue
    membersByGroupId.set(node.groupId, [...(membersByGroupId.get(node.groupId) ?? []), node])
  }

  return [...membersByGroupId].flatMap(([groupId, members]) => {
    const bounds = mergeCanvasVisualBounds(members.map((member) => member.visualBounds))
    if (!bounds) return []
    return [
      {
        groupId,
        memberIds: members.map((member) => member.id),
        rect: expandCanvasFrameRectWithInsets(bounds, CANVAS_GROUP_FRAME_INSETS),
      },
    ]
  })
}

export const deriveCanvasTemporarySelectionFrame = (
  nodes: readonly CanvasFrameNode[],
  selectedIds: ReadonlySet<string>,
): CanvasFrameRect | undefined => {
  if (selectedIds.size < 2 || isCompleteCanvasGroupSelection(nodes, selectedIds)) return undefined
  const bounds = mergeCanvasVisualBounds(
    nodes.filter((node) => selectedIds.has(node.id)).map((node) => node.visualBounds),
  )
  return bounds ? expandCanvasFrameRectWithInsets(bounds, CANVAS_SELECTION_FRAME_INSETS) : undefined
}

export const canvasToolbarAnchorForFrame = (rect: CanvasRectLike): CanvasFramePoint => ({
  x: rect.left + rect.width / 2,
  y: rect.top,
})

/** Keeps the selected group's toolbar above its upward grip rather than covering the drag target. */
export const canvasToolbarAnchorForGroupFrame = (rect: CanvasRectLike): CanvasFramePoint => ({
  x: rect.left + rect.width / 2,
  y: rect.top - CANVAS_GROUP_TOOLBAR_ANCHOR_OFFSET,
})

/** Converts a Client-pixel frame into the stage-local coordinates used by overlay CSS. */
export const toCanvasStageFrameRect = (rect: CanvasRectLike, stageRect: CanvasRectLike): CanvasFrameRect =>
  frameRect(
    rect.left - stageRect.left,
    rect.top - stageRect.top,
    rect.right - stageRect.left,
    rect.bottom - stageRect.top,
  )

/** Returns undefined for an unusable viewport rather than allowing an invalid drag transaction to start. */
export const canvasFlowDeltaFromClientDelta = (
  clientDelta: CanvasFramePoint,
  zoom: number,
): CanvasFramePoint | undefined => {
  if (!Number.isFinite(zoom) || zoom <= 0 || !Number.isFinite(clientDelta.x) || !Number.isFinite(clientDelta.y)) {
    return undefined
  }
  return {
    x: clientDelta.x / zoom,
    y: clientDelta.y / zoom,
  }
}
