import type { WorkflowTextGenerationNode } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import {
  constrainCanvasNodeOverlaySize,
  resolveCanvasNodeComposerFlowNodeBoundsForNode,
  resolveCanvasNodeComposerScreenNodeBounds,
  resolveCanvasNodeComposerScreenPosition,
  resolveCanvasNodeTopToolsScreenPosition,
} from './canvasNodeComposerPosition'

const screenStage = { height: 800, width: 1200 }
const composerPanel = { height: 280, width: 640 }

const textNode: WorkflowTextGenerationNode = {
  id: 'text-1',
  type: 'text_generation',
  position: { x: 240, y: 360 },
  data: {
    label: 'Text',
    prompt: 'Draft a concise brief.',
    documentText: 'Current copy',
    generationPrompt: 'Draft a concise brief.',
    providerId: 'provider-1',
    model: 'text-model',
    temperature: 0.7,
    maxTokens: 512,
  },
}

describe('resolveCanvasNodeComposerScreenNodeBounds', () => {
  it('converts flow bounds through the active viewport without changing the Composer CSS size', () => {
    const node = { height: 144, width: 256, x: 120, y: 80 }
    const compact = resolveCanvasNodeComposerScreenNodeBounds({ node, viewport: { x: 0, y: 0, zoom: 0.4 } })
    const normal = resolveCanvasNodeComposerScreenNodeBounds({ node, viewport: { x: 0, y: 0, zoom: 1 } })
    const expanded = resolveCanvasNodeComposerScreenNodeBounds({ node, viewport: { x: 0, y: 0, zoom: 2 } })

    expect(compact).toEqual({ height: 57.6, left: 48, top: 32, width: 102.4 })
    expect(normal).toEqual({ height: 144, left: 120, top: 80, width: 256 })
    expect(expanded).toEqual({ height: 288, left: 240, top: 160, width: 512 })
    expect(composerPanel).toEqual({ height: 280, width: 640 })
  })

  it('keeps default Canvas node geometry when React Flow has not measured the node yet', () => {
    const bounds = resolveCanvasNodeComposerFlowNodeBoundsForNode({ node: textNode })

    expect(bounds).toMatchObject({ x: 240, y: 360 })
    expect(bounds.width).toBeGreaterThan(0)
    expect(bounds.height).toBeGreaterThan(0)
  })
})

describe('resolveCanvasNodeComposerScreenPosition', () => {
  it('caps oversize overlays in CSS pixels before computing narrow-stage horizontal centering', () => {
    const stage = { height: 180, width: 240 }
    const panel = constrainCanvasNodeOverlaySize({ width: 700, height: 430 }, stage)
    expect(panel).toEqual({ width: 216, height: 156 })
    const position = resolveCanvasNodeComposerScreenPosition({
      node: { left: 80, top: 40, width: 40, height: 60 },
      panel,
      stage,
    })
    expect(position.left).toBeGreaterThanOrEqual(12)
    expect(position.left + panel.width).toBeLessThanOrEqual(stage.width - 12)
    expect(position.top + panel.height).toBeLessThanOrEqual(stage.height - 12)
  })
  it('clamps a below-node Composer against the left stage edge', () => {
    const position = resolveCanvasNodeComposerScreenPosition({
      node: { height: 144, left: 120, top: 80, width: 256 },
      panel: composerPanel,
      stage: screenStage,
    })

    expect(position).toEqual({ left: 12, placement: 'bottom', top: 236 })
  })

  it('centers a below-node Composer when its horizontal bounds fit the stage', () => {
    const position = resolveCanvasNodeComposerScreenPosition({
      node: { height: 144, left: 480, top: 80, width: 256 },
      panel: composerPanel,
      stage: screenStage,
    })

    expect(position).toEqual({ left: 288, placement: 'bottom', top: 236 })
  })

  it('preserves client-space alignment when the stage has a nonzero physical origin', () => {
    const stageOrigin = { left: 96, top: 48 }
    const node = resolveCanvasNodeComposerScreenNodeBounds({
      node: { height: 144, width: 144, x: 384, y: 112 },
      viewport: { x: 0, y: 0, zoom: 1 },
    })
    const position = resolveCanvasNodeComposerScreenPosition({ node, panel: composerPanel, stage: screenStage })
    const nodeClient = {
      bottom: stageOrigin.top + node.top + node.height,
      center: stageOrigin.left + node.left + node.width / 2,
    }
    const composerClient = {
      center: stageOrigin.left + position.left + composerPanel.width / 2,
      top: stageOrigin.top + position.top,
    }

    expect(position).toEqual({ left: 136, placement: 'bottom', top: 268 })
    expect(composerClient.center).toBe(nodeClient.center)
    expect(composerClient.top - nodeClient.bottom).toBe(12)
  })

  it('flips above a bottom-edge node while keeping the panel inside the stage', () => {
    const position = resolveCanvasNodeComposerScreenPosition({
      node: { height: 144, left: 480, top: 600, width: 256 },
      panel: composerPanel,
      stage: screenStage,
    })

    expect(position).toEqual({ left: 288, placement: 'top', top: 308 })
  })

  it('clamps both axes when neither side can fully contain the Composer', () => {
    const position = resolveCanvasNodeComposerScreenPosition({
      node: { height: 144, left: 192, top: 144, width: 256 },
      panel: { height: 300, width: 640 },
      stage: { height: 400, width: 640 },
    })

    expect(position).toEqual({ left: 12, placement: 'clamped', top: 12 })
  })
})

describe('resolveCanvasNodeTopToolsScreenPosition', () => {
  it('keeps node tools above a below-node Composer while preserving screen-pixel size', () => {
    const tools = { height: 40, width: 132 }
    const position = resolveCanvasNodeTopToolsScreenPosition({
      composer: { left: 12, placement: 'bottom', top: 176 },
      node: { height: 144, left: 40, top: 80, width: 256 },
      stage: screenStage,
      tools,
    })

    expect(position).toEqual({ left: 102, placement: 'top', top: 28 })
    expect(tools).toEqual({ height: 40, width: 132 })
  })

  it('moves node tools below an above-node Composer instead of overlapping it', () => {
    const tools = { height: 40, width: 132 }
    const position = resolveCanvasNodeTopToolsScreenPosition({
      composer: { left: 288, placement: 'top', top: 268 },
      node: { height: 144, left: 480, top: 560, width: 256 },
      stage: screenStage,
      tools,
    })

    expect(position).toEqual({ left: 542, placement: 'bottom', top: 716 })
    expect(tools).toEqual({ height: 40, width: 132 })
  })

  it('places editor-only tools above the node, flips at the top edge, and clamps no-fit stages', () => {
    const tools = { height: 46, width: 132 }

    expect(
      resolveCanvasNodeTopToolsScreenPosition({
        node: { height: 144, left: 480, top: 120, width: 256 },
        stage: screenStage,
        tools,
      }),
    ).toEqual({ left: 542, placement: 'top', top: 62 })
    expect(
      resolveCanvasNodeTopToolsScreenPosition({
        node: { height: 144, left: 480, top: 20, width: 256 },
        stage: screenStage,
        tools,
      }),
    ).toEqual({ left: 542, placement: 'bottom', top: 176 })
    expect(
      resolveCanvasNodeTopToolsScreenPosition({
        node: { height: 144, left: 0, top: 40, width: 256 },
        stage: { height: 100, width: 180 },
        tools,
      }),
    ).toEqual({ left: 36, placement: 'clamped', top: 12 })
  })

  it('keeps top-tool CSS dimensions independent from 0.5, 1, and 2 viewport zoom', () => {
    const flowNode = { height: 144, width: 256, x: 120, y: 120 }
    const tools = { height: 46, width: 132 }
    const positions = [0.5, 1, 2].map((zoom) =>
      resolveCanvasNodeTopToolsScreenPosition({
        node: resolveCanvasNodeComposerScreenNodeBounds({ node: flowNode, viewport: { x: 0, y: 0, zoom } }),
        stage: { height: 1200, width: 1600 },
        tools,
      }),
    )

    expect(tools).toEqual({ height: 46, width: 132 })
    expect(positions.map((position) => position.placement)).toEqual(['bottom', 'top', 'top'])
    expect(positions.map((position) => position.left)).toEqual([58, 182, 430])
  })
})
