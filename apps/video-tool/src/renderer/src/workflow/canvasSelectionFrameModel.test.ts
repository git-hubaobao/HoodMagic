import { describe, expect, it } from 'vitest'

import {
  CANVAS_GROUP_FRAME_INSETS,
  CANVAS_GROUP_HANDLE_TITLE_CLEARANCE,
  CANVAS_SELECTION_FRAME_INSETS,
  type CanvasFrameNode,
  type CanvasFrameRect,
  canvasFlowDeltaFromClientDelta,
  canvasToolbarAnchorForFrame,
  deriveCanvasGroupFrames,
  deriveCanvasTemporarySelectionFrame,
  expandCanvasFrameRectWithInsets,
  mergeCanvasNodeVisualBounds,
  resolveCanvasGroupFrameHitZoneObstruction,
  resolveCanvasGroupMemberIds,
  resolveCompleteCanvasGroupSelection,
  toCanvasStageFrameRect,
} from './canvasSelectionFrameModel'

const rect = (left: number, top: number, width: number, height: number): CanvasFrameRect => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
  width,
  height,
})

const frameNode = (id: string, visualBounds: CanvasFrameRect, groupId?: string): CanvasFrameNode => ({
  id,
  ...(groupId ? { groupId } : {}),
  visualBounds,
})

describe('canvas selection frame model', () => {
  it('resolves every member of a group in document order without including other groups', () => {
    const nodes = [
      { id: 'first', groupId: 'portrait' },
      { id: 'outside' },
      { id: 'second', groupId: 'portrait' },
      { id: 'other-group', groupId: 'landscape' },
    ]

    expect(resolveCanvasGroupMemberIds(nodes, 'portrait')).toEqual(['first', 'second'])
  })

  it('recognizes a selection only when it is exactly one complete persisted group', () => {
    const nodes = [
      { id: 'first', groupId: 'portrait' },
      { id: 'second', groupId: 'portrait' },
      { id: 'outside' },
      { id: 'other', groupId: 'landscape' },
    ]

    expect(resolveCompleteCanvasGroupSelection(nodes, new Set(['first', 'second']))).toBe('portrait')
    expect(resolveCompleteCanvasGroupSelection(nodes, new Set(['first']))).toBeUndefined()
    expect(resolveCompleteCanvasGroupSelection(nodes, new Set(['first', 'second', 'outside']))).toBeUndefined()
    expect(resolveCompleteCanvasGroupSelection(nodes, new Set(['first', 'second', 'other']))).toBeUndefined()
  })

  it('includes the visible title above a node when merging visual bounds', () => {
    const body = rect(320, 260, 160, 120)
    const title = rect(340, 226, 108, 18)

    expect(mergeCanvasNodeVisualBounds(body, title)).toEqual(rect(320, 226, 160, 154))
  })

  it('derives permanent group frames from title-inclusive member bounds with compact symmetric screen insets', () => {
    const frames = deriveCanvasGroupFrames([
      frameNode('image-1', mergeCanvasNodeVisualBounds(rect(200, 180, 120, 100), rect(212, 150, 96, 18)), 'portrait'),
      frameNode('video-1', rect(420, 260, 240, 140), 'portrait'),
      frameNode('outside', rect(700, 120, 100, 100)),
    ])

    expect(CANVAS_GROUP_FRAME_INSETS).toEqual({ bottom: 12, left: 12, right: 12, top: 12 })
    expect(frames).toEqual([
      {
        groupId: 'portrait',
        memberIds: ['image-1', 'video-1'],
        rect: rect(188, 138, 484, 274),
      },
    ])
  })

  it('keeps temporary selection frames at separate asymmetric screen-space insets', () => {
    const nodeBounds = rect(200, 180, 120, 100)
    const selectionFrame = expandCanvasFrameRectWithInsets(nodeBounds, CANVAS_SELECTION_FRAME_INSETS)

    expect(CANVAS_SELECTION_FRAME_INSETS).toEqual({ bottom: 18, left: 18, right: 18, top: 28 })
    expect(selectionFrame).toEqual(rect(182, 152, 156, 146))
    expect(selectionFrame.left).toBeLessThanOrEqual(nodeBounds.left - 18)
    expect(selectionFrame.top).toBeLessThanOrEqual(nodeBounds.top - 28)
  })

  it('suppresses the temporary selection frame when the selection is exactly one complete group', () => {
    const nodes = [
      frameNode('first', rect(200, 180, 120, 100), 'portrait'),
      frameNode('second', rect(420, 260, 240, 140), 'portrait'),
      frameNode('outside', rect(700, 120, 100, 100)),
    ]

    expect(deriveCanvasTemporarySelectionFrame(nodes, new Set(['first', 'second']))).toBeUndefined()
    expect(deriveCanvasTemporarySelectionFrame(nodes, new Set(['first', 'outside']))).toEqual(rect(182, 92, 636, 206))
  })

  it('lets an overlapping external node take priority over only the blocked group-frame border hit zone', () => {
    const obstruction = resolveCanvasGroupFrameHitZoneObstruction(
      {
        groupId: 'copied-group',
        memberIds: ['copy'],
        rect: rect(160, 82, 356, 216),
      },
      [
        frameNode('original', rect(100, 100, 320, 180), 'original-group'),
        frameNode('copy', rect(178, 100, 320, 180), 'copied-group'),
      ],
    )

    expect(obstruction).toEqual({ bottom: false, left: true, right: false, top: false })
  })

  it('provides the upper-center frame anchor for the shared batch toolbar', () => {
    expect(canvasToolbarAnchorForFrame(rect(182, 132, 496, 286))).toEqual({ x: 430, y: 132 })
  })

  it('converts client rectangles to stage coordinates without scaling fixed visual padding', () => {
    expect(toCanvasStageFrameRect(rect(182, 132, 496, 286), rect(100, 80, 1200, 800))).toEqual(rect(82, 52, 496, 286))
  })

  it.each([
    [0.5, { x: 80, y: -40 }, { x: 160, y: -80 }],
    [1, { x: 80, y: -40 }, { x: 80, y: -40 }],
    [2, { x: 80, y: -40 }, { x: 40, y: -20 }],
  ])('converts client drag deltas to flow-space deltas at %sx zoom', (zoom, clientDelta, expected) => {
    expect(canvasFlowDeltaFromClientDelta(clientDelta, zoom)).toEqual(expected)
  })

  it('safely rejects non-positive and non-finite zoom factors', () => {
    expect(canvasFlowDeltaFromClientDelta({ x: 40, y: 20 }, 0)).toBeUndefined()
    expect(canvasFlowDeltaFromClientDelta({ x: 40, y: 20 }, -1)).toBeUndefined()
    expect(canvasFlowDeltaFromClientDelta({ x: 40, y: 20 }, Number.NaN)).toBeUndefined()
  })

  it('exposes the six-pixel handle-to-title clearance contract for the frame renderer', () => {
    expect(CANVAS_GROUP_HANDLE_TITLE_CLEARANCE).toBe(6)
  })
})
