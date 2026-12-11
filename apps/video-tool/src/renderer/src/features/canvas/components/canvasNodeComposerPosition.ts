import type { WorkflowDocument } from '@hoodmagic/video-core'

import { defaultCanvasNodeSize } from '../../../workflow/canvasNodeGeometry'

export type CanvasNodeComposerScreenAnchor = Readonly<{
  left: number
  top: number
}>

export type CanvasNodeComposerScreenPlacement = 'bottom' | 'clamped' | 'top'

export type CanvasNodeComposerScreenPosition = CanvasNodeComposerScreenAnchor &
  Readonly<{
    placement: CanvasNodeComposerScreenPlacement
  }>

export type CanvasGeneratorNode = Extract<WorkflowDocument['nodes'][number], { type: `${string}_generation` }>

export type CanvasNodeComposerScreenSize = Readonly<{
  height: number
  width: number
}>

export type CanvasNodeComposerScreenViewport = Readonly<{
  x: number
  y: number
  zoom: number
}>

export type CanvasNodeComposerScreenNodeBounds = Readonly<{
  height: number
  left: number
  top: number
  width: number
}>

export type CanvasNodeComposerFlowNodeBounds = Readonly<{
  height: number
  width: number
  x: number
  y: number
}>

const NODE_COMPOSER_GAP = 12
const NODE_COMPOSER_STAGE_MARGIN = 12

const clamp = (value: number, minimum: number, maximum: number): number => Math.min(Math.max(value, minimum), maximum)

const hasScreenBounds = (size: CanvasNodeComposerScreenSize): boolean => size.width > 0 && size.height > 0

/** Actual stage overlays apply these same CSS caps; placement must use the capped dimensions too. */
export const constrainCanvasNodeOverlaySize = (
  panel: CanvasNodeComposerScreenSize,
  stage: CanvasNodeComposerScreenSize,
): CanvasNodeComposerScreenSize =>
  hasScreenBounds(stage)
    ? {
        width: Math.min(panel.width, Math.max(0, stage.width - NODE_COMPOSER_STAGE_MARGIN * 2)),
        height: Math.min(panel.height, Math.max(0, stage.height - NODE_COMPOSER_STAGE_MARGIN * 2)),
      }
    : panel

const resolveCanvasNodeComposerScreenLeft = ({
  node,
  panel,
  stage,
}: Readonly<{
  node: CanvasNodeComposerScreenNodeBounds
  panel: CanvasNodeComposerScreenSize
  stage: CanvasNodeComposerScreenSize
}>): number => {
  const constrainedPanel = constrainCanvasNodeOverlaySize(panel, stage)
  const centeredLeft = node.left + node.width / 2 - constrainedPanel.width / 2
  if (!hasScreenBounds(stage)) return centeredLeft
  return clamp(
    centeredLeft,
    NODE_COMPOSER_STAGE_MARGIN,
    Math.max(NODE_COMPOSER_STAGE_MARGIN, stage.width - constrainedPanel.width - NODE_COMPOSER_STAGE_MARGIN),
  )
}

export const resolveCanvasNodeComposerScreenNodeBounds = ({
  node,
  viewport,
}: Readonly<{
  node: CanvasNodeComposerFlowNodeBounds
  viewport: CanvasNodeComposerScreenViewport
}>): CanvasNodeComposerScreenNodeBounds => ({
  height: node.height * viewport.zoom,
  left: viewport.x + node.x * viewport.zoom,
  top: viewport.y + node.y * viewport.zoom,
  width: node.width * viewport.zoom,
})

export const resolveCanvasNodeComposerScreenAnchor = ({
  node,
}: Readonly<{
  node: CanvasNodeComposerScreenNodeBounds
}>): CanvasNodeComposerScreenAnchor => ({
  left: node.left + node.width / 2,
  top: node.top + node.height + NODE_COMPOSER_GAP,
})

export const resolveCanvasNodeComposerScreenPosition = ({
  node,
  panel,
  stage,
}: Readonly<{
  node: CanvasNodeComposerScreenNodeBounds
  panel: CanvasNodeComposerScreenSize
  stage: CanvasNodeComposerScreenSize
}>): CanvasNodeComposerScreenPosition => {
  const anchor = resolveCanvasNodeComposerScreenAnchor({ node })
  const left = resolveCanvasNodeComposerScreenLeft({ node, panel, stage })
  if (!hasScreenBounds(stage)) return { left, placement: 'bottom', top: anchor.top }

  const bottomTop = anchor.top
  const topTop = node.top - NODE_COMPOSER_GAP - panel.height
  const bottomFits = bottomTop + panel.height <= stage.height - NODE_COMPOSER_STAGE_MARGIN
  const topFits = topTop >= NODE_COMPOSER_STAGE_MARGIN
  if (bottomFits) return { left, placement: 'bottom', top: bottomTop }
  if (topFits) return { left, placement: 'top', top: topTop }

  const belowSpace = Math.max(0, stage.height - NODE_COMPOSER_STAGE_MARGIN - (node.top + node.height))
  const aboveSpace = Math.max(0, node.top - NODE_COMPOSER_STAGE_MARGIN)
  const preferredTop = belowSpace >= aboveSpace ? bottomTop : topTop
  return {
    left,
    placement: 'clamped',
    top: clamp(
      preferredTop,
      NODE_COMPOSER_STAGE_MARGIN,
      Math.max(NODE_COMPOSER_STAGE_MARGIN, stage.height - panel.height - NODE_COMPOSER_STAGE_MARGIN),
    ),
  }
}

export const resolveCanvasNodeComposerFlowNodeBoundsForNode = ({
  measuredHeight,
  measuredWidth,
  node,
  positionAbsolute,
}: Readonly<{
  measuredHeight?: number | undefined
  measuredWidth?: number | undefined
  node: CanvasGeneratorNode
  positionAbsolute?: Readonly<{ x: number; y: number }> | undefined
}>): CanvasNodeComposerFlowNodeBounds => {
  const fallbackSize = defaultCanvasNodeSize(node)
  return {
    height: measuredHeight ?? fallbackSize.height,
    width: measuredWidth ?? fallbackSize.width,
    x: positionAbsolute?.x ?? node.position.x,
    y: positionAbsolute?.y ?? node.position.y,
  }
}

export const resolveCanvasNodeTopToolsScreenPosition = ({
  composer,
  node,
  stage,
  tools,
}: Readonly<{
  composer?: CanvasNodeComposerScreenPosition | undefined
  node: CanvasNodeComposerScreenNodeBounds
  stage: CanvasNodeComposerScreenSize
  tools: CanvasNodeComposerScreenSize
}>): CanvasNodeComposerScreenPosition => {
  const left = resolveCanvasNodeComposerScreenLeft({ node, panel: tools, stage })
  const topTop = node.top - NODE_COMPOSER_GAP - tools.height
  const bottomTop = node.top + node.height + NODE_COMPOSER_GAP
  if (!hasScreenBounds(stage)) {
    if (!composer) return { left, placement: 'top', top: topTop }
    const composerIsAboveNode = composer.placement === 'top' || composer.top < node.top
    return composerIsAboveNode ? { left, placement: 'bottom', top: bottomTop } : { left, placement: 'top', top: topTop }
  }

  const minimumTop = NODE_COMPOSER_STAGE_MARGIN
  const maximumTop = Math.max(minimumTop, stage.height - tools.height - NODE_COMPOSER_STAGE_MARGIN)
  if (!composer) {
    const topFits = topTop >= minimumTop
    const bottomFits = bottomTop <= maximumTop
    if (topFits) return { left, placement: 'top', top: topTop }
    if (bottomFits) return { left, placement: 'bottom', top: bottomTop }
    const aboveSpace = Math.max(0, node.top - NODE_COMPOSER_STAGE_MARGIN)
    const belowSpace = Math.max(0, stage.height - NODE_COMPOSER_STAGE_MARGIN - (node.top + node.height))
    const preferredTop = aboveSpace >= belowSpace ? topTop : bottomTop
    return { left, placement: 'clamped', top: clamp(preferredTop, minimumTop, maximumTop) }
  }

  const composerIsAboveNode = composer.placement === 'top' || composer.top < node.top
  const placement = composerIsAboveNode ? 'bottom' : 'top'
  const preferredTop = composerIsAboveNode ? bottomTop : topTop
  if (preferredTop >= minimumTop && preferredTop <= maximumTop) return { left, placement, top: preferredTop }
  return { left, placement: 'clamped', top: clamp(preferredTop, minimumTop, maximumTop) }
}

export const defaultCanvasNodeComposerScreenSize = (node: CanvasGeneratorNode): CanvasNodeComposerScreenSize => {
  if (node.type === 'video_generation') return { height: 300, width: 700 }
  if (node.type === 'audio_generation')
    return {
      height: node.data.audioIntent === 'music' ? 430 : node.data.audioIntent === 'speech' ? 340 : 260,
      width: 700,
    }
  if (node.type === 'text_generation') return { height: 300, width: 700 }
  return { height: 280, width: 700 }
}

export const defaultCanvasNodeTopToolsScreenSize = (): CanvasNodeComposerScreenSize => ({
  height: 46,
  width: 132,
})
