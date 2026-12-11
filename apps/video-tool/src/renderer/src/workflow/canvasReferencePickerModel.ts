import type { AssetType, WorkflowTargetHandle } from '@hoodmagic/video-core'

export const REFERENCE_PICKER_MEDIA = {
  referenceImages: 'Image',
  referenceVideos: 'Video',
  referenceAudios: 'Audio',
} as const satisfies Partial<Record<WorkflowTargetHandle, AssetType>>

export type ReferencePickerTargetHandle = keyof typeof REFERENCE_PICKER_MEDIA

export type ReferencePickerPoint = Readonly<{ x: number; y: number }>

export type ReferencePickerDragIntent = Readonly<{
  token: number
  targetNodeId: string
  targetHandle: ReferencePickerTargetHandle
  mediaType: AssetType
}>

export type ReferencePickerIntent = ReferencePickerDragIntent &
  Readonly<{
    clientPoint: ReferencePickerPoint
    flowPosition: ReferencePickerPoint
  }>

export type ReferencePickerConnectStart = Readonly<{
  token: number
  nodeId?: string | null
  handleId?: string | null
  handleType?: string | null
}>

export const captureReferencePickerDragIntent = (
  connection: ReferencePickerConnectStart,
): ReferencePickerDragIntent | undefined => {
  if (
    connection.handleType !== 'target' ||
    !connection.nodeId ||
    !connection.handleId ||
    !(connection.handleId in REFERENCE_PICKER_MEDIA)
  ) {
    return undefined
  }
  const targetHandle = connection.handleId as ReferencePickerTargetHandle
  return {
    token: connection.token,
    targetNodeId: connection.nodeId,
    targetHandle,
    mediaType: REFERENCE_PICKER_MEDIA[targetHandle],
  }
}

type ReleaseEventLike = Readonly<{
  clientX?: unknown
  clientY?: unknown
  changedTouches?: ArrayLike<Readonly<{ clientX?: unknown; clientY?: unknown }>>
  target?: unknown
}>

const finitePoint = (x: unknown, y: unknown): ReferencePickerPoint | undefined =>
  typeof x === 'number' && Number.isFinite(x) && typeof y === 'number' && Number.isFinite(y) ? { x, y } : undefined

export const clientPointFromReleaseEvent = (event: unknown): ReferencePickerPoint | undefined => {
  if (!event || typeof event !== 'object') return undefined
  const candidate = event as ReleaseEventLike
  const changedTouch = candidate.changedTouches?.[0]
  return changedTouch
    ? finitePoint(changedTouch.clientX, changedTouch.clientY)
    : finitePoint(candidate.clientX, candidate.clientY)
}

type ClosestTarget = Readonly<{ closest: (selector: string) => unknown }>

const isClosestTarget = (value: unknown): value is ClosestTarget =>
  Boolean(
    value &&
      typeof value === 'object' &&
      'closest' in value &&
      typeof (value as { closest?: unknown }).closest === 'function',
  )

const BLOCKED_RELEASE_SELECTOR =
  '.react-flow__node, .react-flow__controls, button, input, select, textarea, [role="button"]'

export const isReferencePickerPaneRelease = (target: unknown): boolean => {
  if (!isClosestTarget(target)) return false
  if (target.closest(BLOCKED_RELEASE_SELECTOR)) return false
  return Boolean(target.closest('.react-flow__pane') && target.closest('.canvas-stage'))
}

export type FinalizeReferencePickerIntentInput = Readonly<{
  drag: ReferencePickerDragIntent
  activeToken: number
  event: unknown
  connectionState: Readonly<{ toHandle?: unknown }>
  screenToFlowPosition: (point: ReferencePickerPoint) => ReferencePickerPoint
}>

export const finalizeReferencePickerIntent = ({
  drag,
  activeToken,
  event,
  connectionState,
  screenToFlowPosition,
}: FinalizeReferencePickerIntentInput): ReferencePickerIntent | undefined => {
  if (drag.token !== activeToken || connectionState.toHandle) return undefined
  const releaseEvent = event as ReleaseEventLike
  if (!isReferencePickerPaneRelease(releaseEvent?.target)) return undefined
  const clientPoint = clientPointFromReleaseEvent(event)
  if (!clientPoint) return undefined
  return {
    ...drag,
    clientPoint,
    flowPosition: screenToFlowPosition(clientPoint),
  }
}

export type ReferencePickerStageRect = Readonly<{
  left: number
  top: number
  width: number
  height: number
}>

export type ReferencePickerSize = Readonly<{ width: number; height: number }>

const clamp = (value: number, minimum: number, maximum: number): number =>
  Math.min(Math.max(value, minimum), Math.max(minimum, maximum))

export const clampReferencePickerPosition = (
  clientPoint: ReferencePickerPoint,
  stageRect: ReferencePickerStageRect,
  pickerSize: ReferencePickerSize,
  inset = 12,
  viewport?: Readonly<{ width: number; height: number }>,
): ReferencePickerPoint => ({
  x: clamp(
    clientPoint.x - stageRect.left - pickerSize.width / 2,
    Math.max(0, -stageRect.left) + inset,
    Math.min(stageRect.width, viewport ? viewport.width - stageRect.left : stageRect.width) - pickerSize.width - inset,
  ),
  y: clamp(
    clientPoint.y - stageRect.top - pickerSize.height / 2,
    Math.max(0, -stageRect.top) + inset,
    Math.min(stageRect.height, viewport ? viewport.height - stageRect.top : stageRect.height) -
      pickerSize.height -
      inset,
  ),
})
