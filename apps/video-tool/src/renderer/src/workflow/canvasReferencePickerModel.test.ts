import { describe, expect, it, vi } from 'vitest'

import {
  captureReferencePickerDragIntent,
  clampReferencePickerPosition,
  clientPointFromReleaseEvent,
  finalizeReferencePickerIntent,
} from './canvasReferencePickerModel'

type ReleaseTargetKind = 'pane' | 'node' | 'control' | 'outside'

const releaseTarget = (kind: ReleaseTargetKind) => ({
  closest: (selector: string): object | null => {
    if (kind === 'outside') return null
    if (kind === 'node' && selector.includes('.react-flow__node')) return {}
    if (kind === 'control' && selector.includes('.react-flow__controls')) return {}
    if (selector === '.react-flow__pane' || selector === '.canvas-stage') return {}
    return null
  },
})

const mouseRelease = (kind: ReleaseTargetKind, x = 240, y = 180) => ({
  clientX: x,
  clientY: y,
  target: releaseTarget(kind),
})

describe('reference picker drag/release intent', () => {
  it.each([
    ['referenceImages', 'Image'],
    ['referenceVideos', 'Video'],
    ['referenceAudios', 'Audio'],
  ] as const)('maps target handle %s to %s', (handleId, mediaType) => {
    expect(
      captureReferencePickerDragIntent({
        token: 7,
        nodeId: 'video-1',
        handleId,
        handleType: 'target',
      }),
    ).toEqual({ token: 7, targetNodeId: 'video-1', targetHandle: handleId, mediaType })
  })

  it.each([
    ['source handle', { nodeId: 'video-1', handleId: 'referenceImages', handleType: 'source' }],
    ['prompt target', { nodeId: 'video-1', handleId: 'prompt', handleType: 'target' }],
    ['missing node', { nodeId: null, handleId: 'referenceImages', handleType: 'target' }],
  ] as const)('rejects %s at ConnectStart', (_label, connection) => {
    expect(captureReferencePickerDragIntent({ token: 1, ...connection })).toBeUndefined()
  })

  it('opens only for a blank release on the real pane and uses the latest viewport transform', () => {
    const drag = captureReferencePickerDragIntent({
      token: 3,
      nodeId: 'video-1',
      handleId: 'referenceVideos',
      handleType: 'target',
    })!
    let transformOffset = 10
    const screenToFlowPosition = vi.fn(({ x, y }: { x: number; y: number }) => ({
      x: x + transformOffset,
      y: y - transformOffset,
    }))
    transformOffset = 40

    const intent = finalizeReferencePickerIntent({
      drag,
      activeToken: 3,
      event: mouseRelease('pane', 320, 260),
      connectionState: { toHandle: null },
      screenToFlowPosition,
    })

    expect(screenToFlowPosition).toHaveBeenCalledExactlyOnceWith({ x: 320, y: 260 })
    expect(intent).toEqual({
      ...drag,
      clientPoint: { x: 320, y: 260 },
      flowPosition: { x: 360, y: 220 },
    })
  })

  it('does not open after a valid handle-to-handle release', () => {
    const drag = captureReferencePickerDragIntent({
      token: 4,
      nodeId: 'video-1',
      handleId: 'referenceImages',
      handleType: 'target',
    })!

    expect(
      finalizeReferencePickerIntent({
        drag,
        activeToken: 4,
        event: mouseRelease('pane'),
        connectionState: { toHandle: { nodeId: 'image-1', id: 'image' } },
        screenToFlowPosition: vi.fn(),
      }),
    ).toBeUndefined()
  })

  it.each(['node', 'control', 'outside'] as const)('does not open for a %s release', (kind) => {
    const drag = captureReferencePickerDragIntent({
      token: 5,
      nodeId: 'video-1',
      handleId: 'referenceAudios',
      handleType: 'target',
    })!
    expect(
      finalizeReferencePickerIntent({
        drag,
        activeToken: 5,
        event: mouseRelease(kind),
        connectionState: { toHandle: null },
        screenToFlowPosition: vi.fn(),
      }),
    ).toBeUndefined()
  })

  it('reads mouse and touch changedTouches[0] release coordinates', () => {
    expect(clientPointFromReleaseEvent({ clientX: 18, clientY: 29 })).toEqual({ x: 18, y: 29 })
    expect(
      clientPointFromReleaseEvent({
        changedTouches: [
          { clientX: 71, clientY: 83 },
          { clientX: 999, clientY: 999 },
        ],
      }),
    ).toEqual({ x: 71, y: 83 })
  })

  it('cancels a stale drag token without reading the viewport', () => {
    const drag = captureReferencePickerDragIntent({
      token: 8,
      nodeId: 'video-1',
      handleId: 'referenceImages',
      handleType: 'target',
    })!
    const screenToFlowPosition = vi.fn()

    expect(
      finalizeReferencePickerIntent({
        drag,
        activeToken: 9,
        event: mouseRelease('pane'),
        connectionState: { toHandle: null },
        screenToFlowPosition,
      }),
    ).toBeUndefined()
    expect(screenToFlowPosition).not.toHaveBeenCalled()
  })
})

describe('reference picker stage clamping', () => {
  const stage = { left: 100, top: 50, width: 600, height: 400 }
  const picker = { width: 200, height: 120 }

  it.each([
    ['center', { x: 400, y: 250 }, { x: 200, y: 140 }],
    ['top', { x: 400, y: 50 }, { x: 200, y: 12 }],
    ['right', { x: 700, y: 250 }, { x: 388, y: 140 }],
    ['bottom', { x: 400, y: 450 }, { x: 200, y: 268 }],
    ['left', { x: 100, y: 250 }, { x: 12, y: 140 }],
    ['top-left', { x: 100, y: 50 }, { x: 12, y: 12 }],
    ['top-right', { x: 700, y: 50 }, { x: 388, y: 12 }],
    ['bottom-right', { x: 700, y: 450 }, { x: 388, y: 268 }],
    ['bottom-left', { x: 100, y: 450 }, { x: 12, y: 268 }],
  ] as const)('clamps a %s release with the exact 12px inset', (_label, point, expected) => {
    const position = clampReferencePickerPosition(point, stage, picker)
    expect(position).toEqual(expected)
    expect(position.x).toBeGreaterThanOrEqual(12)
    expect(position.y).toBeGreaterThanOrEqual(12)
    expect(position.x + picker.width).toBeLessThanOrEqual(stage.width - 12)
    expect(position.y + picker.height).toBeLessThanOrEqual(stage.height - 12)
  })
  it('uses the visible stage/viewport intersection when the stage is clipped', () => {
    const clipped = { left: -100, top: -50, width: 900, height: 650 }
    const point = clampReferencePickerPosition({ x: 799, y: 599 }, clipped, picker, 12, { width: 640, height: 480 })
    expect(point).toEqual({ x: 528, y: 398 })
    expect(clipped.left + point.x + picker.width).toBe(628)
    expect(clipped.top + point.y + picker.height).toBe(468)
  })
})
