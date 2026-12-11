import { type ComponentProps, type Key, useCallback, useEffect, useRef, useState } from 'react'

import { usePopoverBoundary } from '../../../components/PopoverBoundaryContext'
import {
  constrainPopoverPoint,
  intersectPopoverBoundary,
  popoverAnchorIntersectsBoundary,
  popoverBoundarySize,
} from '../../../components/popoverPosition'
import { CanvasContextMenu } from '../../../components/workflow/CanvasContextMenu'
import { CanvasMultiSelectionToolbar } from '../../../components/workflow/CanvasMultiSelectionToolbar'
import { CanvasPortCreateMenu } from '../../../components/workflow/CanvasPortCreateMenu'
import { CanvasReferencePicker } from '../../../components/workflow/CanvasReferencePicker'
import { CanvasAssetDrawer } from './CanvasAssetDrawer'
import { CanvasGroupFrames } from './CanvasGroupFrames'
import { CanvasNodeComposerLayer } from './CanvasNodeComposerLayer'
import type { CanvasNodeTopToolsComposerPlacement } from './CanvasNodeTopToolsLayer'
import { CanvasNodeTopToolsLayer } from './CanvasNodeTopToolsLayer'

type CanvasStageOverlaysProps = Readonly<{
  assetDrawer?: ComponentProps<typeof CanvasAssetDrawer> | undefined
  contextMenu?: ComponentProps<typeof CanvasContextMenu> | undefined
  groupFrames?: ComponentProps<typeof CanvasGroupFrames> | undefined
  multiSelection?: ComponentProps<typeof CanvasMultiSelectionToolbar> | undefined
  nodeComposer?: Omit<ComponentProps<typeof CanvasNodeComposerLayer>, 'nodeTopToolsRef'> | undefined
  nodeTopTools?: Omit<ComponentProps<typeof CanvasNodeTopToolsLayer>, 'topToolsRef'> | undefined
  portCreate?: ComponentProps<typeof CanvasPortCreateMenu> | undefined
  referencePicker?:
    | Readonly<{
        key: Key
        targetNodeId?: string | undefined
        props: ComponentProps<typeof CanvasReferencePicker>
      }>
    | undefined
}>

export const CanvasStageOverlays = ({
  assetDrawer,
  contextMenu,
  groupFrames,
  multiSelection,
  nodeComposer,
  nodeTopTools,
  portCreate,
  referencePicker,
}: CanvasStageOverlaysProps) => {
  const topToolsRef = useRef<HTMLFieldSetElement>(null)
  const boundary = usePopoverBoundary()
  const rootsRef = useRef<HTMLDivElement>(null)
  const live = useRef({
    nodeComposer,
    nodeTopTools,
    multiSelection,
    contextMenu,
    portCreate,
    groupFrames,
    referencePicker,
  })
  live.current = { nodeComposer, nodeTopTools, multiSelection, contextMenu, portCreate, groupFrames, referencePicker }
  // Mirror the top-tools layer's presentation guards. It can open independently
  // of prop-based menus, but a bare canvas has no anchored overlay to follow.
  const topToolsMayOpen = Boolean(
    nodeTopTools?.selectedNodeId && nodeTopTools.selectedNodeCount === 1 &&
      !nodeTopTools.editingImageNodeId && !nodeTopTools.selectionGestureActive,
  )
  const hasAnchoredOverlay = Boolean(
    contextMenu || multiSelection || nodeComposer || portCreate || referencePicker || topToolsMayOpen,
  )
  // Passive setup is intentional: the ancestor .canvas-stage ref is attached after
  // descendant layout effects. Never permanently skip tracking a not-yet-attached ref.
  useEffect(() => {
    const stage = boundary?.current
    const roots = rootsRef.current
    if (!hasAnchoredOverlay || !stage || !roots) return
    const selector =
      '.canvas-context-menu, .canvas-port-create-menu, .canvas-reference-picker, .canvas-node-composer, .canvas-node-top-tools, .canvas-multi-selection-toolbar'
    let previous = ''
    let dirty = false
    const closed = new Map<string, unknown>()
    const write = (
      root: HTMLElement,
      property:
        | 'maxWidth'
        | 'maxHeight'
        | 'minWidth'
        | 'minHeight'
        | 'overflow'
        | 'overscrollBehavior'
        | 'left'
        | 'top'
        | 'visibility',
      value: string,
    ) => {
      if (root.style[property] !== value) root.style[property] = value
    }
    const closeInvalid = (kind: string, identity: unknown, invalid: boolean, close: () => void) => {
      if (!invalid) {
        closed.delete(kind)
        return
      }
      if (closed.get(kind) === identity) return
      closed.set(kind, identity)
      close()
    }
    const readAnchors = () => {
      const nodes = [...stage.querySelectorAll<HTMLElement>('.react-flow__node[data-id]')]
      const nodeMap = new Map(nodes.map((node) => [node.dataset.id, node]))
      const current = live.current
      const workflow = current.groupFrames?.workflow ?? current.nodeComposer?.workflow ?? current.nodeTopTools?.workflow
      const selectedIds =
        current.multiSelection?.state.selectionGroupId && workflow
          ? workflow.nodes
              .filter((node) => node.groupId === current.multiSelection?.state.selectionGroupId)
              .map((node) => node.id)
          : (current.groupFrames?.selectedNodeIds ??
            nodes.filter((node) => node.classList.contains('selected')).map((node) => node.dataset.id ?? ''))
      return { current, nodeMap, selectedIds, workflow }
    }
    const update = () => {
      const bounds = intersectPopoverBoundary(stage.getBoundingClientRect(), {
        left: 0,
        top: 0,
        right: window.innerWidth,
        bottom: window.innerHeight,
      })
      const limits = popoverBoundarySize(bounds)
      const { current, nodeMap, selectedIds, workflow } = readAnchors()
      const nodeValid = (id: string): boolean => {
        const node = nodeMap.get(id)
        return Boolean(
          stage.isConnected &&
            node?.isConnected &&
            (!workflow || workflow.nodes.some((node) => node.id === id)) &&
            popoverAnchorIntersectsBoundary(node.getBoundingClientRect(), bounds),
        )
      }
      const pointValid = (point: Readonly<{ x: number; y: number }>) =>
        stage.isConnected &&
        popoverAnchorIntersectsBoundary({ left: point.x, right: point.x, top: point.y, bottom: point.y }, bounds)
      if (current.nodeComposer) {
        const composer = current.nodeComposer
        closeInvalid('composer', composer.activeComposer, !nodeValid(composer.activeComposer.nodeId), () =>
          composer.onClose({ restoreFocus: false }),
        )
      }
      if (current.multiSelection) {
        const selection = current.multiSelection
        closeInvalid(
          'selection',
          selection.state,
          selectedIds.length === 0 || !selectedIds.some(nodeValid),
          selection.onClose,
        )
      }
      if (current.portCreate) {
        const port = current.portCreate
        closeInvalid(
          'port',
          port.state,
          !nodeValid(port.state.originNodeId) || !pointValid(port.state.clientPoint),
          port.onClose,
        )
      }
      if (current.contextMenu) {
        const menu = current.contextMenu
        const target = menu.state.target
        const targetValid =
          target.kind === 'pane'
            ? true
            : target.kind === 'node'
              ? nodeValid(target.id)
              : [...stage.querySelectorAll<HTMLElement>('.react-flow__edge[data-id]')].some(
                  (edge) =>
                    edge.dataset.id === target.id &&
                    popoverAnchorIntersectsBoundary(edge.getBoundingClientRect(), bounds),
                )
        closeInvalid('context', menu.state, !targetValid || !pointValid(menu.state.clientPoint), () =>
          menu.onClose({ restoreFocus: false }),
        )
      }
      if (current.referencePicker) {
        const picker = current.referencePicker
        closeInvalid(
          'reference',
          picker.key,
          !stage.isConnected ||
            limits.width === 0 ||
            limits.height === 0 ||
            (picker.targetNodeId !== undefined && !nodeValid(picker.targetNodeId)),
          picker.props.onClose,
        )
      }
      for (const root of roots.querySelectorAll<HTMLElement>(selector)) {
        // These are untransformed stage overlays, not nodes in the Flow viewport.
        // Preserve their domain anchor semantics; share only the final constraint.
        write(root, 'maxWidth', `${limits.width}px`)
        write(root, 'maxHeight', `${limits.height}px`)
        write(root, 'minWidth', '0px')
        write(root, 'minHeight', '0px')
        write(root, 'overflow', 'auto')
        write(root, 'overscrollBehavior', 'contain')
        if (root.classList.contains('canvas-node-top-tools')) {
          const valid = nodeValid(root.dataset.nodeId ?? '')
          write(root, 'visibility', valid ? '' : 'hidden')
          if (!valid && root.dataset.boundaryAnchorInvalid !== 'true') root.dataset.boundaryAnchorInvalid = 'true'
          if (valid && root.dataset.boundaryAnchorInvalid) delete root.dataset.boundaryAnchorInvalid
        }
        const rect = root.getBoundingClientRect()
        const point = constrainPopoverPoint(rect, bounds, rect)
        if (Math.abs(point.left - rect.left) > 0.5) write(root, 'left', `${root.offsetLeft + point.left - rect.left}px`)
        if (Math.abs(point.top - rect.top) > 0.5) write(root, 'top', `${root.offsetTop + point.top - rect.top}px`)
        const focused = document.activeElement
        if (focused instanceof HTMLElement && focused !== root && root.contains(focused)) {
          const itemRect = focused.getBoundingClientRect()
          const visibleRect = root.getBoundingClientRect()
          if (
            itemRect.top < visibleRect.top ||
            itemRect.bottom > visibleRect.bottom ||
            itemRect.left < visibleRect.left ||
            itemRect.right > visibleRect.right
          )
            focused.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        }
      }
    }
    let frame = 0
    const follow = () => {
      const { current, nodeMap, selectedIds, workflow } = readAnchors()
      const ids = [
        current.nodeComposer?.activeComposer.nodeId,
        current.nodeTopTools?.selectedNodeId,
        ...[...roots.querySelectorAll<HTMLElement>('.canvas-node-top-tools[data-node-id]')].map(
          (root) => root.dataset.nodeId,
        ),
        current.portCreate?.state.originNodeId,
        current.referencePicker?.targetNodeId,
        current.contextMenu?.state.target.kind === 'node' ? current.contextMenu.state.target.id : undefined,
        ...selectedIds,
      ]
      const focused = document.activeElement
      const target = current.contextMenu?.state.target
      const edge =
        target?.kind === 'edge'
          ? [...stage.querySelectorAll<HTMLElement>('.react-flow__edge[data-id]')].find(
              (edge) => edge.dataset.id === target.id,
            )
          : undefined
      const signature = JSON.stringify([
        stage.getBoundingClientRect(),
        stage.isConnected,
        window.innerWidth,
        window.innerHeight,
        workflow?.revision,
        current.contextMenu?.state,
        current.portCreate?.state,
        current.multiSelection?.state,
        current.referencePicker?.key,
        current.referencePicker?.targetNodeId,
        edge?.getBoundingClientRect(),
        focused instanceof HTMLElement && roots.contains(focused) ? focused.getBoundingClientRect() : null,
        ...ids.map((id) => nodeMap.get(id)?.getBoundingClientRect()),
        ...[...roots.querySelectorAll<HTMLElement>(selector)].map((root) => [
          root.getBoundingClientRect(),
          root.scrollHeight,
        ]),
      ])
      if (dirty || signature !== previous) {
        dirty = false
        previous = signature
        update()
      }
      frame = requestAnimationFrame(follow)
    }
    update()
    frame = requestAnimationFrame(follow)
    // Observers only schedule the shared frame; they never resize during RO delivery.
    const observer = new ResizeObserver(() => {
      dirty = true
    })
    observer.observe(stage)
    const contentObserver = new MutationObserver(() => {
      dirty = true
    })
    contentObserver.observe(roots, { childList: true, subtree: true })
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      contentObserver.disconnect()
    }
  }, [boundary, hasAnchoredOverlay])
  const [composerPlacement, setComposerPlacement] = useState<CanvasNodeTopToolsComposerPlacement>()
  const onComposerPlacementChange = useCallback((next: CanvasNodeTopToolsComposerPlacement): void => {
    setComposerPlacement((current) =>
      current?.nodeId === next.nodeId &&
      current.position.left === next.position.left &&
      current.position.top === next.position.top &&
      current.position.placement === next.position.placement
        ? current
        : next,
    )
  }, [])
  return (
    <div
      ref={rootsRef}
      style={{ display: 'contents' }}
      onWheel={(event) => event.stopPropagation()}
      onFocusCapture={(event) => {
        const target = event.target
        if (
          target instanceof HTMLElement &&
          target.closest('.canvas-context-menu, .canvas-port-create-menu, .canvas-reference-picker')
        )
          queueMicrotask(() => {
            // Native focus({preventScroll:true}) completes after focus capture; scroll
            // only once it is finished, so the final keyboard item really is visible.
            if (target.isConnected && document.activeElement === target)
              target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
          })
      }}
    >
      {groupFrames ? <CanvasGroupFrames {...groupFrames} /> : null}
      {multiSelection ? <CanvasMultiSelectionToolbar {...multiSelection} /> : null}
      {referencePicker ? <CanvasReferencePicker key={referencePicker.key} {...referencePicker.props} /> : null}
      {portCreate ? <CanvasPortCreateMenu {...portCreate} /> : null}
      {contextMenu ? <CanvasContextMenu {...contextMenu} /> : null}
      {assetDrawer ? <CanvasAssetDrawer {...assetDrawer} /> : null}
      {nodeTopTools ? (
        <CanvasNodeTopToolsLayer {...nodeTopTools} composerPlacement={composerPlacement} topToolsRef={topToolsRef} />
      ) : null}
      {nodeComposer ? (
        <CanvasNodeComposerLayer
          {...nodeComposer}
          nodeTopToolsRef={topToolsRef}
          onPlacementChange={onComposerPlacementChange}
        />
      ) : null}
    </div>
  )
}
