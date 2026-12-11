import { useInternalNode, useViewport } from '@xyflow/react'
import { type RefObject, useLayoutEffect, useState } from 'react'
import type { CanvasNodeComposerStageRef } from './canvasNodeComposerInteraction'
import {
  type CanvasGeneratorNode,
  type CanvasNodeComposerScreenNodeBounds,
  type CanvasNodeComposerScreenSize,
  type CanvasNodeComposerScreenViewport,
  resolveCanvasNodeComposerFlowNodeBoundsForNode,
  resolveCanvasNodeComposerScreenNodeBounds,
} from './canvasNodeComposerPosition'

const readElementSize = (
  element: HTMLElement | null,
  fallback: CanvasNodeComposerScreenSize,
): CanvasNodeComposerScreenSize => {
  if (!element) return fallback
  const bounds = element.getBoundingClientRect()
  return {
    height: Number.isFinite(bounds.height) && bounds.height > 0 ? bounds.height : fallback.height,
    width: Number.isFinite(bounds.width) && bounds.width > 0 ? bounds.width : fallback.width,
  }
}

const readStageSize = (stage: HTMLElement | null): CanvasNodeComposerScreenSize => ({
  height: stage?.clientHeight ?? 0,
  width: stage?.clientWidth ?? 0,
})

/** Keep the layout snapshot; subscribe and measure outside the current native RO cycle. */
export const observeCanvasResize = (element: HTMLElement | null, update: () => void): (() => void) => {
  let active = true
  let dirty = false
  let frame: number | undefined
  let subscriptionFrame: number | undefined
  let observer: ResizeObserver | undefined
  const flush = (): void => {
    frame = undefined
    if (!active || !dirty) return
    dirty = false
    update()
  }
  const schedule = (): void => {
    if (!active) return
    dirty = true
    if (frame === undefined) frame = window.requestAnimationFrame(flush)
  }
  update()
  if (element && typeof ResizeObserver !== 'undefined') {
    // A layout effect can mount after a deeper node RO via a microtask. Observing
    // its shallower stage immediately would join that in-progress delivery cycle.
    subscriptionFrame = window.requestAnimationFrame(() => {
      subscriptionFrame = undefined
      if (!active) return
      observer = new ResizeObserver(schedule)
      observer.observe(element)
    })
  }
  return () => {
    active = false
    dirty = false
    observer?.disconnect()
    if (subscriptionFrame !== undefined) window.cancelAnimationFrame(subscriptionFrame)
    subscriptionFrame = undefined
    if (frame !== undefined) window.cancelAnimationFrame(frame)
    frame = undefined
  }
}

export const useObservedCanvasOverlaySize = (
  elementRef: RefObject<HTMLElement | null>,
  fallback: CanvasNodeComposerScreenSize,
): CanvasNodeComposerScreenSize => {
  const [size, setSize] = useState<CanvasNodeComposerScreenSize>(fallback)
  const { height, width } = fallback
  useLayoutEffect(() => {
    const element = elementRef.current
    const update = (): void => {
      const next = readElementSize(element, { height, width })
      setSize((current) => (current.height === next.height && current.width === next.width ? current : next))
    }
    return observeCanvasResize(element, update)
  }, [elementRef, height, width])
  return size
}

const useObservedCanvasStageSize = (stageRef: CanvasNodeComposerStageRef): CanvasNodeComposerScreenSize => {
  const [size, setSize] = useState<CanvasNodeComposerScreenSize>(() => readStageSize(stageRef.current))
  useLayoutEffect(() => {
    const stage = stageRef.current
    const update = (): void => {
      const next = readStageSize(stage)
      setSize((current) => (current.height === next.height && current.width === next.width ? current : next))
    }
    return observeCanvasResize(stage, update)
  }, [stageRef])
  return size
}

export const useCanvasNodeOverlayGeometry = ({
  node,
  stageRef,
}: Readonly<{
  node: CanvasGeneratorNode
  stageRef: CanvasNodeComposerStageRef
}>): Readonly<{
  screenNode: CanvasNodeComposerScreenNodeBounds
  stageSize: CanvasNodeComposerScreenSize
  viewport: CanvasNodeComposerScreenViewport
}> => {
  const internalNode = useInternalNode(node.id)
  const viewport = useViewport()
  const nodeBounds = resolveCanvasNodeComposerFlowNodeBoundsForNode({
    measuredHeight: internalNode?.measured.height,
    measuredWidth: internalNode?.measured.width,
    node,
    positionAbsolute: internalNode?.internals.positionAbsolute,
  })
  const stageSize = useObservedCanvasStageSize(stageRef)
  return {
    screenNode: resolveCanvasNodeComposerScreenNodeBounds({ node: nodeBounds, viewport }),
    stageSize,
    viewport,
  }
}
