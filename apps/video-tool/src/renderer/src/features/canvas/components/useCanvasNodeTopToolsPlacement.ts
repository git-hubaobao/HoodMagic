import { type RefObject, useMemo } from 'react'

import {
  defaultCanvasNodeComposerScreenSize,
  defaultCanvasNodeTopToolsScreenSize,
  resolveCanvasNodeComposerScreenPosition,
  resolveCanvasNodeTopToolsScreenPosition,
  type CanvasGeneratorNode,
  type CanvasNodeComposerScreenPosition,
  type CanvasNodeComposerScreenSize,
} from './canvasNodeComposerPosition'
import type { CanvasNodeComposerStageRef } from './canvasNodeComposerInteraction'
import { useCanvasNodeOverlayGeometry, useObservedCanvasOverlaySize } from './useCanvasNodeOverlayGeometry'

export type CanvasNodeTopToolsPlacement = Readonly<{
  position: CanvasNodeComposerScreenPosition
  repositionToken: string
  stageSize: CanvasNodeComposerScreenSize
}>

export const useCanvasNodeTopToolsPlacement = ({
  hasComposer,
  measuredComposerPosition,
  node,
  stageRef,
  topToolsRef,
}: Readonly<{
  hasComposer: boolean
  measuredComposerPosition?: CanvasNodeComposerScreenPosition | undefined
  node: CanvasGeneratorNode
  stageRef: CanvasNodeComposerStageRef
  topToolsRef: RefObject<HTMLElement | null>
}>): CanvasNodeTopToolsPlacement => {
  const topToolsFallback = useMemo(() => defaultCanvasNodeTopToolsScreenSize(), [])
  const topToolsSize = useObservedCanvasOverlaySize(topToolsRef, topToolsFallback)
  const { screenNode, stageSize, viewport } = useCanvasNodeOverlayGeometry({ node, stageRef })
  const composer = hasComposer
    ? (measuredComposerPosition ??
      resolveCanvasNodeComposerScreenPosition({
        node: screenNode,
        panel: defaultCanvasNodeComposerScreenSize(node),
        stage: stageSize,
      }))
    : undefined
  const position = resolveCanvasNodeTopToolsScreenPosition({
    ...(composer ? { composer } : {}),
    node: screenNode,
    stage: stageSize,
    tools: topToolsSize,
  })
  return {
    position,
    repositionToken: `${viewport.x}:${viewport.y}:${viewport.zoom}:${position.left}:${position.top}`,
    stageSize,
  }
}
