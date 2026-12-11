import { describe, expect, it, vi } from 'vitest'

import {
  canvasHasImageMaskSelection,
  clearImageMaskHistory,
  commitImageMaskStroke,
  emptyImageMaskHistory,
  normalizeImageMaskPoint,
  paintImageAnnotationCanvas,
  paintImageMaskCanvas,
  redoImageMaskStroke,
  undoImageMaskStroke,
  type ImageMaskStroke,
} from './imageMaskModel'

const brush: ImageMaskStroke = {
  tool: 'brush',
  size: 0.08,
  points: [
    { x: 0.25, y: 0.5 },
    { x: 0.75, y: 0.5 },
  ],
}

const eraser: ImageMaskStroke = {
  tool: 'eraser',
  size: 0.04,
  points: [{ x: 0.5, y: 0.5 }],
}

const rectangle: ImageMaskStroke = {
  tool: 'rectangle',
  size: 0.02,
  points: [
    { x: 0.1, y: 0.2 },
    { x: 0.6, y: 0.8 },
  ],
}

const arrow: ImageMaskStroke = {
  tool: 'arrow',
  size: 0.02,
  points: [
    { x: 0.1, y: 0.2 },
    { x: 0.6, y: 0.8 },
  ],
}

const text: ImageMaskStroke = {
  tool: 'text',
  size: 0.04,
  points: [{ x: 0.3, y: 0.4 }],
  text: '重点区域',
}

const createCanvasContext = (): CanvasRenderingContext2D =>
  ({
    save: vi.fn(),
    restore: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    fillText: vi.fn(),
    globalCompositeOperation: 'source-over',
    lineCap: 'butt',
    lineJoin: 'miter',
    lineWidth: 1,
    strokeStyle: '',
    fillStyle: '',
    font: '',
    textBaseline: 'alphabetic',
  }) as unknown as CanvasRenderingContext2D

describe('image mask history', () => {
  it('commits normalized strokes and supports undo, redo, and clear', () => {
    const committed = commitImageMaskStroke(emptyImageMaskHistory, brush)
    expect(committed.strokes).toEqual([brush])

    const undone = undoImageMaskStroke(committed)
    expect(undone.strokes).toEqual([])
    expect(undone.redoStack).toEqual([brush])

    expect(redoImageMaskStroke(undone).strokes).toEqual([brush])
    expect(clearImageMaskHistory()).toEqual(emptyImageMaskHistory)
  })

  it('clamps pointer coordinates to the image bounds', () => {
    expect(
      normalizeImageMaskPoint(35, 95, {
        left: 10,
        top: 20,
        width: 100,
        height: 50,
      }),
    ).toEqual({ x: 0.25, y: 1 })
  })
})

describe('image mask painting semantics', () => {
  it('exports brush strokes as transparent edit areas and eraser strokes as preserved areas', () => {
    const context = createCanvasContext()

    paintImageMaskCanvas(context, 1000, 500, [brush], 'transparent-edit-mask')
    expect(context.fillRect).toHaveBeenCalledWith(0, 0, 1000, 500)
    expect(context.globalCompositeOperation).toBe('destination-out')
    expect(context.lineWidth).toBe(40)

    paintImageMaskCanvas(context, 1000, 500, [eraser], 'transparent-edit-mask')
    expect(context.globalCompositeOperation).toBe('source-over')
  })

  it('writes rectangle selections into the exported transparent mask', () => {
    const context = createCanvasContext()

    paintImageMaskCanvas(context, 1000, 500, [rectangle], 'transparent-edit-mask')

    expect(context.fillRect).toHaveBeenNthCalledWith(1, 0, 0, 1000, 500)
    const rectangleCall = vi.mocked(context.fillRect).mock.calls[1]
    expect(rectangleCall?.slice(0, 3)).toEqual([100, 100, 500])
    expect(rectangleCall?.[3]).toBeCloseTo(300)
    expect(context.globalCompositeOperation).toBe('destination-out')
  })

  it('keeps arrow and text annotations out of the exported mask', () => {
    const context = createCanvasContext()

    paintImageMaskCanvas(context, 1000, 500, [arrow, text], 'transparent-edit-mask')

    expect(context.fillRect).toHaveBeenCalledTimes(1)
    expect(context.stroke).not.toHaveBeenCalled()
    expect(context.fillText).not.toHaveBeenCalled()
  })

  it('renders arrow and text strokes on the independent annotation canvas', () => {
    const context = createCanvasContext()

    paintImageAnnotationCanvas(context, 1000, 500, [brush, rectangle, arrow, text])

    expect(context.lineTo).toHaveBeenCalled()
    expect(context.stroke).toHaveBeenCalledTimes(1)
    expect(context.fillText).toHaveBeenCalledWith('重点区域', 300, 200)
  })

  it('detects whether the preview contains a selected region', () => {
    const context = {
      getImageData: vi.fn(() => ({ data: new Uint8ClampedArray([0, 0, 0, 0, 1, 2, 3, 80]) })),
    } as unknown as CanvasRenderingContext2D
    expect(canvasHasImageMaskSelection(context, 2, 1)).toBe(true)
  })
})
