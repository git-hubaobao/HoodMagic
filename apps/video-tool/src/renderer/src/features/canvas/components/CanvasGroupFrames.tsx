import { resolveWorkflowGroups, type WorkflowDocument } from '@hoodmagic/video-core'
import { useViewport } from '@xyflow/react'
import { GripHorizontal } from 'lucide-react'
import {
  type JSX,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { isCanvasNodeInteractionTarget } from '../../../workflow/canvasNodeInteractionRegion'
import {
  CANVAS_GROUP_HANDLE_TITLE_CLEARANCE,
  type CanvasFrameNode,
  type CanvasGroupFrameHitZoneObstruction,
  deriveCanvasGroupFrames,
  deriveCanvasTemporarySelectionFrame,
  type CanvasGroupFrame as ModelCanvasGroupFrame,
  resolveCanvasGroupFrameHitZoneObstruction,
  resolveCompleteCanvasGroupSelection,
} from '../../../workflow/canvasSelectionFrameModel'
import { canvasMultiSelectionToolbarAnchorForFrame } from '../hooks/canvasGroupFrameToolbarModel'
import type { CanvasGroupFrameActions } from '../hooks/useCanvasGroupFrameActions'
import { CanvasGroupNameEditor, type CanvasGroupNameRenameHandler } from './CanvasGroupNameEditor'

type CanvasGroupFrame = ModelCanvasGroupFrame &
  Readonly<{
    blockedHitZones: CanvasGroupFrameHitZoneObstruction
    selected: boolean
  }>

const sameRect = (
  left: ReturnType<typeof deriveCanvasTemporarySelectionFrame>,
  right: ReturnType<typeof deriveCanvasTemporarySelectionFrame>,
): boolean =>
  left === right ||
  Boolean(
    left &&
      right &&
      left.bottom === right.bottom &&
      left.left === right.left &&
      left.right === right.right &&
      left.top === right.top,
  )

const sameFrames = (left: readonly CanvasGroupFrame[], right: readonly CanvasGroupFrame[]): boolean =>
  left.length === right.length &&
  left.every(
    (frame, index) =>
      frame.groupId === right[index]?.groupId &&
      frame.selected === right[index]?.selected &&
      frame.rect.bottom === right[index]?.rect.bottom &&
      frame.rect.left === right[index]?.rect.left &&
      frame.rect.right === right[index]?.rect.right &&
      frame.rect.top === right[index]?.rect.top &&
      frame.blockedHitZones.bottom === right[index]?.blockedHitZones.bottom &&
      frame.blockedHitZones.left === right[index]?.blockedHitZones.left &&
      frame.blockedHitZones.right === right[index]?.blockedHitZones.right &&
      frame.blockedHitZones.top === right[index]?.blockedHitZones.top,
  )

const rectLocal = (rect: DOMRect, stage: DOMRect) => ({
  left: rect.left - stage.left,
  top: rect.top - stage.top,
  right: rect.right - stage.left,
  bottom: rect.bottom - stage.top,
  width: rect.width,
  height: rect.height,
})

const deriveFrames = (
  stage: HTMLElement | null,
  workflow: WorkflowDocument,
  selectedIds: ReadonlySet<string>,
): Readonly<{
  frames: readonly CanvasGroupFrame[]
  temporary?: ReturnType<typeof deriveCanvasTemporarySelectionFrame>
}> => {
  if (!stage) return { frames: [] }
  const stageRect = stage.getBoundingClientRect()
  const elements = new Map(
    [...stage.querySelectorAll<HTMLElement>('.react-flow__node')]
      .map((element) => [element.dataset.id, element] as const)
      .filter(([id]) => Boolean(id)),
  )
  const nodes: CanvasFrameNode[] = workflow.nodes.flatMap((node) => {
    const element = elements.get(node.id)
    if (!element) return []
    const body = rectLocal(element.getBoundingClientRect(), stageRect)
    const titleElement = element.querySelector<HTMLElement>('.workflow-node-title')
    const title = titleElement ? rectLocal(titleElement.getBoundingClientRect(), stageRect) : undefined
    const left = Math.min(body.left, title?.left ?? body.left)
    const top = Math.min(body.top, title?.top ?? body.top)
    const right = Math.max(body.right, title?.right ?? body.right)
    const bottom = Math.max(body.bottom, title?.bottom ?? body.bottom)
    return [
      {
        id: node.id,
        ...(node.groupId ? { groupId: node.groupId } : {}),
        visualBounds: { left, top, right, bottom, width: right - left, height: bottom - top },
      },
    ]
  })
  const completeSelectionGroupId = resolveCompleteCanvasGroupSelection(nodes, selectedIds)
  const frames = deriveCanvasGroupFrames(nodes).map((frame) => ({
    ...frame,
    blockedHitZones: resolveCanvasGroupFrameHitZoneObstruction(frame, nodes),
    selected: completeSelectionGroupId === frame.groupId,
  }))
  const temporary = deriveCanvasTemporarySelectionFrame(nodes, selectedIds)
  return { frames, ...(temporary ? { temporary } : {}) }
}

type CanvasGroupFramesProps = Readonly<{
  actions: CanvasGroupFrameActions
  mutationsDisabled: boolean
  onRenameGroup?: CanvasGroupNameRenameHandler
  resolveGroupName?: (groupId: string) => string
  selectedNodeIds: readonly string[]
  stageRef: RefObject<HTMLDivElement | null>
  workflow: WorkflowDocument
}>

export const CanvasGroupFrames = (props: CanvasGroupFramesProps): JSX.Element | null => {
  const { nodes } = props.workflow
  const hasGroupedNodes = useMemo(() => nodes.some((node) => Boolean(node.groupId)), [nodes])
  // The model derives group membership from nodes (not the groups catalog).
  // With no membership and fewer than two selected nodes, neither frame can
  // exist. Leave the viewport subscription and DOM observers unmounted.
  if (!hasGroupedNodes && props.selectedNodeIds.length < 2) return null
  return <TrackedCanvasGroupFrames {...props} />
}

const TrackedCanvasGroupFrames = ({
  actions,
  mutationsDisabled,
  onRenameGroup,
  resolveGroupName,
  selectedNodeIds,
  stageRef,
  workflow,
}: CanvasGroupFramesProps): JSX.Element | null => {
  const viewport = useViewport()
  const [frames, setFrames] = useState<readonly CanvasGroupFrame[]>([])
  const [temporary, setTemporary] = useState<ReturnType<typeof deriveCanvasTemporarySelectionFrame>>()
  const [draggingGroupId, setDraggingGroupId] = useState<string>()
  const hasFrames = frames.length > 0
  const animationFrameRef = useRef<number | undefined>(undefined)
  const geometryInputsRef = useRef({ selectedNodeIds, viewport, workflow })
  const scheduleGeometryUpdateRef = useRef<() => void>(() => undefined)
  const latest = useRef({ actions, frames, mutationsDisabled, zoom: viewport.zoom })
  latest.current = { actions, frames, mutationsDisabled, zoom: viewport.zoom }
  const blankPointer = useRef<number | undefined>(undefined)
  const suppressPaneClick = useRef(false)
  const blankTouch = useRef(false)
  const captureTarget = useRef<HTMLElement | undefined>(undefined)
  const cancelCapturedPointer = useRef<() => void>(() => undefined)
  const capturedWorkflowRevision = useRef(workflow.revision)

  // Group blanks include non-interactive member surfaces, not just the flow pane.
  // Native controls and editable content continue to own their gestures.
  useLayoutEffect(() => {
    const stage = stageRef.current
    if (!stage || !hasFrames) return
    const down = (event: PointerEvent) => {
      if (blankPointer.current !== undefined) {
        if (blankPointer.current !== event.pointerId) cancelBlank()
        return
      }
      suppressPaneClick.current = false
      blankTouch.current = false
      const target = event.target
      if (!(target instanceof Element) || !stage.contains(target)) return
      const paneTarget = target.matches(
        '.react-flow__pane, .react-flow__selectionpane, .react-flow__nodesselection-rect',
      )
      const memberTarget = target.closest<HTMLElement>('.react-flow__node[data-id]')
      if (!paneTarget && !memberTarget) return
      if (memberTarget && isCanvasNodeInteractionTarget(target)) return
      if (
        event.button !== 0 ||
        event.isPrimary === false ||
        event.shiftKey ||
        event.ctrlKey ||
        event.metaKey ||
        stage.dataset.spacePan === 'true'
      )
        return
      const current = latest.current
      if (current.mutationsDisabled) return
      const bounds = stage.getBoundingClientRect()
      const x = event.clientX - bounds.left,
        y = event.clientY - bounds.top
      const frame = [...current.frames]
        .sort((a, b) => a.rect.width * a.rect.height - b.rect.width * b.rect.height)
        .find(
          (candidate) =>
            (!memberTarget || candidate.memberIds.includes(memberTarget.dataset.id ?? '')) &&
            x >= candidate.rect.left &&
            x <= candidate.rect.right &&
            y >= candidate.rect.top &&
            y <= candidate.rect.bottom,
        )
      if (!frame) return
      const anchor = canvasMultiSelectionToolbarAnchorForFrame(frame.rect, bounds)
      if (!current.actions.startGroupPointer(frame.groupId, frame.memberIds, event, current.zoom, anchor)) return
      event.preventDefault()
      event.stopPropagation()
      blankPointer.current = event.pointerId
      blankTouch.current = event.pointerType === 'touch'
      suppressPaneClick.current = true
      setDraggingGroupId(frame.groupId)
      captureTarget.current = stage
      stage.setPointerCapture(event.pointerId)
    }
    const move = (event: PointerEvent) => {
      if (blankPointer.current !== event.pointerId) return
      event.preventDefault()
      event.stopPropagation()
      latest.current.actions.moveGroupPointer(event)
    }
    const finish = (event: PointerEvent) => {
      if (blankPointer.current !== event.pointerId) return
      event.stopPropagation()
      blankPointer.current = undefined
      if (event.type === 'pointerup') latest.current.actions.stopGroupPointer(event)
      else {
        latest.current.actions.cancelGroupPointer()
        suppressPaneClick.current = false
      }
      setDraggingGroupId(undefined)
      const captured = captureTarget.current
      captureTarget.current = undefined
      if (captured?.hasPointerCapture(event.pointerId)) captured.releasePointerCapture(event.pointerId)
    }
    const cancelBlank = () => {
      const pointerId = blankPointer.current
      if (pointerId === undefined) return
      blankPointer.current = undefined
      blankTouch.current = false
      suppressPaneClick.current = false
      latest.current.actions.cancelGroupPointer()
      setDraggingGroupId(undefined)
      const captured = captureTarget.current
      captureTarget.current = undefined
      if (captured?.hasPointerCapture(pointerId)) captured.releasePointerCapture(pointerId)
    }
    cancelCapturedPointer.current = cancelBlank
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing) cancelBlank()
    }
    // React Flow also listens to legacy mouse/touch starts. Stop the same
    // blank-space gesture there so it cannot create a second selection drag.
    const legacyMouseStart = (event: MouseEvent) => {
      if (blankPointer.current === undefined) return
      event.preventDefault()
      event.stopPropagation()
    }
    const legacyTouch = (event: TouchEvent) => {
      if (!blankTouch.current) return
      if (event.touches.length > 1 || event.type === 'touchcancel') {
        cancelBlank()
        return
      }
      event.preventDefault()
      event.stopPropagation()
      if (event.type === 'touchend' || event.type === 'touchcancel') blankTouch.current = false
    }
    const click = (event: MouseEvent) => {
      if (!suppressPaneClick.current) return
      suppressPaneClick.current = false
      event.stopPropagation()
    }
    stage.addEventListener('mousedown', legacyMouseStart, true)
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel'])
      stage.addEventListener(type, legacyTouch as EventListener, { capture: true, passive: false })
    window.addEventListener('blur', cancelBlank)
    window.addEventListener('keydown', key, true)
    // Intercept before React's root capture dispatch reaches Pane.onPointerDownCapture.
    document.addEventListener('pointerdown', down, true)
    stage.addEventListener('pointermove', move, true)
    stage.addEventListener('pointerup', finish, true)
    stage.addEventListener('pointercancel', finish, true)
    stage.addEventListener('lostpointercapture', finish, true)
    stage.addEventListener('click', click, true)
    return () => {
      stage.removeEventListener('mousedown', legacyMouseStart, true)
      for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel'])
        stage.removeEventListener(type, legacyTouch as EventListener, true)
      window.removeEventListener('blur', cancelBlank)
      window.removeEventListener('keydown', key, true)
      document.removeEventListener('pointerdown', down, true)
      stage.removeEventListener('pointermove', move, true)
      stage.removeEventListener('pointerup', finish, true)
      stage.removeEventListener('pointercancel', finish, true)
      stage.removeEventListener('lostpointercapture', finish, true)
      stage.removeEventListener('click', click, true)
      cancelBlank()
      cancelCapturedPointer.current = () => undefined
    }
  }, [hasFrames, stageRef])

  useLayoutEffect(() => {
    if (mutationsDisabled || capturedWorkflowRevision.current !== workflow.revision) cancelCapturedPointer.current()
    capturedWorkflowRevision.current = workflow.revision
  }, [mutationsDisabled, workflow.revision])

  useLayoutEffect(() => {
    let disposed = false
    let observedStage: HTMLDivElement | null = null
    let observedNodesRoot: HTMLElement | null = null
    const update = (): void => {
      if (disposed || animationFrameRef.current !== undefined) return
      animationFrameRef.current = window.requestAnimationFrame(() => {
        animationFrameRef.current = undefined
        if (disposed) return
        const stage = stageRef.current
        // A child's layout effect can run before the parent stage ref attaches.
        // Bind in RAF, and reconnect only for actual DOM identity changes, never
        // for a projection/selection render inside a native RO delivery.
        if (stage !== observedStage) {
          observer?.disconnect()
          observedStage = stage
          if (stage) observer?.observe(stage)
        }
        const nodesRoot = stage?.querySelector<HTMLElement>('.react-flow__nodes') ?? null
        if (nodesRoot !== observedNodesRoot) {
          mutationObserver?.disconnect()
          observedNodesRoot = nodesRoot
          if (nodesRoot) {
            mutationObserver?.observe(nodesRoot, {
              attributes: true,
              attributeFilter: ['class', 'style'],
              childList: true,
              subtree: true,
            })
          }
        }
        const inputs = geometryInputsRef.current
        const derived = deriveFrames(stage, inputs.workflow, new Set(inputs.selectedNodeIds))
        setFrames((current) => (sameFrames(current, derived.frames) ? current : derived.frames))
        setTemporary((current) => (sameRect(current, derived.temporary) ? current : derived.temporary))
        if (!stage || !nodesRoot) update()
      })
    }
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update)
    const mutationObserver = typeof MutationObserver === 'undefined' ? undefined : new MutationObserver(update)
    scheduleGeometryUpdateRef.current = update
    update()
    window.addEventListener('resize', update)
    return () => {
      disposed = true
      scheduleGeometryUpdateRef.current = () => undefined
      observer?.disconnect()
      mutationObserver?.disconnect()
      if (animationFrameRef.current !== undefined) window.cancelAnimationFrame(animationFrameRef.current)
      animationFrameRef.current = undefined
      window.removeEventListener('resize', update)
    }
  }, [stageRef])

  // Refresh on every commit, including a stage/root replacement using the same
  // ref object. Input changes request measurement; they do not own observers.
  useLayoutEffect(() => {
    geometryInputsRef.current = { selectedNodeIds, viewport, workflow }
    scheduleGeometryUpdateRef.current()
  })

  if (frames.length === 0 && !temporary) return null
  const stageClientRect = stageRef.current?.getBoundingClientRect()
  const groups = resolveWorkflowGroups(workflow)
  return (
    <>
      <div className="canvas-group-backdrops" aria-hidden="true">
        {frames.map((frame) => (
          <div
            key={frame.groupId}
            className="canvas-group-backdrop"
            data-group-id={frame.groupId}
            data-selected={frame.selected ? 'true' : 'false'}
            data-color={groups.find((group) => group.id === frame.groupId)?.color ?? 'neutral'}
            style={{ height: frame.rect.height, left: frame.rect.left, top: frame.rect.top, width: frame.rect.width }}
          />
        ))}
      </div>
      <div className="canvas-group-frames">
        {temporary ? <div aria-hidden="true" className="canvas-selection-frame" style={temporary} /> : null}
        {frames.map((frame) => {
          const toolbarAnchor = canvasMultiSelectionToolbarAnchorForFrame(frame.rect, stageClientRect)
          const groupName = resolveGroupName?.(frame.groupId) ?? frame.groupId
          const openGroupSelection = (): void => {
            actions.openGroupSelection(frame.groupId, frame.memberIds, toolbarAnchor)
            // React Flow can publish its native single-node selection after this overlay click.
            window.setTimeout(() => actions.openGroupSelection(frame.groupId, frame.memberIds, toolbarAnchor), 0)
          }
          const onPointerDown = (event: ReactPointerEvent<HTMLElement>): void => {
            if (mutationsDisabled) {
              event.stopPropagation()
              return
            }
            if (
              actions.startGroupPointer(frame.groupId, frame.memberIds, event.nativeEvent, viewport.zoom, toolbarAnchor)
            ) {
              event.preventDefault()
              event.stopPropagation()
              blankPointer.current = event.pointerId
              blankTouch.current = event.pointerType === 'touch'
              captureTarget.current = event.currentTarget
              suppressPaneClick.current = true
              setDraggingGroupId(frame.groupId)
              event.currentTarget.setPointerCapture(event.pointerId)
            }
          }
          const onPointerMove = (event: ReactPointerEvent<HTMLElement>): void =>
            actions.moveGroupPointer(event.nativeEvent)
          const onPointerUp = (event: ReactPointerEvent<HTMLElement>): void => {
            actions.stopGroupPointer(event.nativeEvent)
            setDraggingGroupId((current) => (current === frame.groupId ? undefined : current))
            if (event.currentTarget.hasPointerCapture(event.pointerId))
              event.currentTarget.releasePointerCapture(event.pointerId)
          }
          const onPointerCancel = (event: ReactPointerEvent<HTMLElement>): void => {
            actions.cancelGroupPointer()
            setDraggingGroupId((current) => (current === frame.groupId ? undefined : current))
            if (event.currentTarget.hasPointerCapture(event.pointerId))
              event.currentTarget.releasePointerCapture(event.pointerId)
          }
          const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>): void => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              openGroupSelection()
              return
            }
            const step = event.shiftKey ? 10 : 1
            const delta =
              event.key === 'ArrowLeft'
                ? { x: -step, y: 0 }
                : event.key === 'ArrowRight'
                  ? { x: step, y: 0 }
                  : event.key === 'ArrowUp'
                    ? { x: 0, y: -step }
                    : event.key === 'ArrowDown'
                      ? { x: 0, y: step }
                      : undefined
            if (!delta) return
            event.preventDefault()
            actions.moveGroupByKeyboard(frame.groupId, frame.memberIds, delta)
          }
          return (
            <div
              className={`canvas-group-frame${frame.selected ? ' is-selected' : ''}`}
              data-dragging={draggingGroupId === frame.groupId ? 'true' : 'false'}
              data-group-id={frame.groupId}
              data-selected={frame.selected ? 'true' : 'false'}
              key={frame.groupId}
              style={{ height: frame.rect.height, left: frame.rect.left, top: frame.rect.top, width: frame.rect.width }}
            >
              <CanvasGroupNameEditor
                groupId={frame.groupId}
                mutationsDisabled={mutationsDisabled}
                name={groupName}
                onSelectGroup={openGroupSelection}
                selected={frame.selected}
                {...(onRenameGroup ? { onRenameGroup } : {})}
              />
              <button
                aria-disabled={mutationsDisabled || undefined}
                aria-label={
                  mutationsDisabled
                    ? `选择编组，${frame.memberIds.length}个节点（只读）`
                    : `选择并移动编组，${frame.memberIds.length}个节点`
                }
                className="canvas-group-frame__handle"
                onClick={(event) => {
                  event.stopPropagation()
                  if (!actions.consumeGroupPointerClick(frame.groupId)) openGroupSelection()
                }}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerCancel}
                onLostPointerCapture={onPointerCancel}
                onKeyDown={onKeyDown}
                title={mutationsDisabled ? '选择编组（当前位置为只读）' : '选择并移动编组'}
                type="button"
              >
                <GripHorizontal aria-hidden="true" size={14} />
              </button>
              {(['top', 'right', 'bottom', 'left'] as const).map((side) => (
                <span
                  aria-hidden="true"
                  className={`canvas-group-frame__hit-zone canvas-group-frame__hit-zone--${side}`}
                  data-blocked={frame.blockedHitZones[side] ? 'true' : 'false'}
                  key={side}
                  onClick={(event) => {
                    event.stopPropagation()
                    if (!actions.consumeGroupPointerClick(frame.groupId)) openGroupSelection()
                  }}
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={onPointerCancel}
                  onLostPointerCapture={onPointerCancel}
                />
              ))}
              <span
                aria-hidden="true"
                className="canvas-group-frame__clearance"
                style={{ top: CANVAS_GROUP_HANDLE_TITLE_CLEARANCE }}
              />
            </div>
          )
        })}
      </div>
    </>
  )
}
