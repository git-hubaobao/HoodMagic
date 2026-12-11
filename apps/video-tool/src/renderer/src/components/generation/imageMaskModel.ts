export type ImageMaskTool = 'brush' | 'eraser' | 'rectangle' | 'arrow' | 'text'

export type NormalizedImageMaskPoint = Readonly<{
  x: number
  y: number
}>

export type ImageMaskStroke = Readonly<{
  tool: ImageMaskTool
  size: number
  points: readonly NormalizedImageMaskPoint[]
  text?: string
}>

export type ImageMaskHistory = Readonly<{
  strokes: readonly ImageMaskStroke[]
  redoStack: readonly ImageMaskStroke[]
}>

export type ImageMaskPaintMode = 'selection-preview' | 'transparent-edit-mask'

export const emptyImageMaskHistory: ImageMaskHistory = {
  strokes: [],
  redoStack: [],
}

const clampUnit = (value: number): number => Math.min(1, Math.max(0, value))

export const normalizeImageMaskPoint = (
  clientX: number,
  clientY: number,
  bounds: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
): NormalizedImageMaskPoint => ({
  x: clampUnit(bounds.width > 0 ? (clientX - bounds.left) / bounds.width : 0),
  y: clampUnit(bounds.height > 0 ? (clientY - bounds.top) / bounds.height : 0),
})

export const commitImageMaskStroke = (history: ImageMaskHistory, stroke: ImageMaskStroke): ImageMaskHistory => {
  if (stroke.points.length === 0) return history
  return {
    strokes: [...history.strokes, stroke],
    redoStack: [],
  }
}

export const undoImageMaskStroke = (history: ImageMaskHistory): ImageMaskHistory => {
  const stroke = history.strokes.at(-1)
  if (stroke === undefined) return history
  return {
    strokes: history.strokes.slice(0, -1),
    redoStack: [stroke, ...history.redoStack],
  }
}

export const redoImageMaskStroke = (history: ImageMaskHistory): ImageMaskHistory => {
  const stroke = history.redoStack[0]
  if (stroke === undefined) return history
  return {
    strokes: [...history.strokes, stroke],
    redoStack: history.redoStack.slice(1),
  }
}

export const clearImageMaskHistory = (): ImageMaskHistory => emptyImageMaskHistory

const paintStroke = (
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  stroke: ImageMaskStroke,
  mode: ImageMaskPaintMode,
): void => {
  const firstPoint = stroke.points[0]
  if (firstPoint === undefined) return

  if (stroke.tool === 'arrow' || stroke.tool === 'text') return

  const paintsSelection = stroke.tool === 'brush' || stroke.tool === 'rectangle'
  context.globalCompositeOperation = paintsSelection
    ? mode === 'transparent-edit-mask'
      ? 'destination-out'
      : 'source-over'
    : mode === 'transparent-edit-mask'
      ? 'source-over'
      : 'destination-out'
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.lineWidth = Math.max(1, stroke.size * Math.min(width, height))
  context.strokeStyle = mode === 'transparent-edit-mask' ? '#ffffff' : 'rgba(75, 226, 156, 0.58)'
  context.fillStyle = context.strokeStyle

  if (stroke.tool === 'rectangle') {
    const lastPoint = stroke.points.at(-1) ?? firstPoint
    const left = Math.min(firstPoint.x, lastPoint.x) * width
    const top = Math.min(firstPoint.y, lastPoint.y) * height
    const rectangleWidth = Math.abs(lastPoint.x - firstPoint.x) * width
    const rectangleHeight = Math.abs(lastPoint.y - firstPoint.y) * height
    context.fillRect(left, top, rectangleWidth, rectangleHeight)
    return
  }

  if (stroke.points.length === 1) {
    context.beginPath()
    context.arc(firstPoint.x * width, firstPoint.y * height, context.lineWidth / 2, 0, Math.PI * 2)
    context.fill()
    return
  }

  context.beginPath()
  context.moveTo(firstPoint.x * width, firstPoint.y * height)
  for (const point of stroke.points.slice(1)) {
    context.lineTo(point.x * width, point.y * height)
  }
  context.stroke()
}

const paintArrow = (
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  stroke: ImageMaskStroke,
): void => {
  const start = stroke.points[0]
  const end = stroke.points.at(-1)
  if (start === undefined || end === undefined) return

  const startX = start.x * width
  const startY = start.y * height
  const endX = end.x * width
  const endY = end.y * height
  const angle = Math.atan2(endY - startY, endX - startX)
  const headLength = Math.max(12, Math.min(width, height) * 0.025)

  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.lineWidth = Math.max(2, stroke.size * Math.min(width, height) * 0.45)
  context.strokeStyle = '#ffce47'
  context.beginPath()
  context.moveTo(startX, startY)
  context.lineTo(endX, endY)
  context.lineTo(endX - headLength * Math.cos(angle - Math.PI / 6), endY - headLength * Math.sin(angle - Math.PI / 6))
  context.moveTo(endX, endY)
  context.lineTo(endX - headLength * Math.cos(angle + Math.PI / 6), endY - headLength * Math.sin(angle + Math.PI / 6))
  context.stroke()
}

export const paintImageAnnotationCanvas = (
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  strokes: readonly ImageMaskStroke[],
): void => {
  context.save()
  context.globalCompositeOperation = 'source-over'
  context.clearRect(0, 0, width, height)

  for (const stroke of strokes) {
    if (stroke.tool === 'arrow') {
      paintArrow(context, width, height, stroke)
      continue
    }
    if (stroke.tool !== 'text') continue
    const point = stroke.points[0]
    const text = stroke.text?.trim()
    if (point === undefined || !text) continue
    context.fillStyle = '#ffce47'
    context.font = `600 ${Math.max(16, Math.round(Math.min(width, height) * 0.038))}px sans-serif`
    context.textBaseline = 'top'
    context.fillText(text, point.x * width, point.y * height)
  }

  context.restore()
}

export const paintImageMaskCanvas = (
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  strokes: readonly ImageMaskStroke[],
  mode: ImageMaskPaintMode,
): void => {
  context.save()
  context.globalCompositeOperation = 'source-over'
  context.clearRect(0, 0, width, height)
  if (mode === 'transparent-edit-mask') {
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, width, height)
  }
  for (const stroke of strokes) paintStroke(context, width, height, stroke, mode)
  context.restore()
}

export const canvasHasImageMaskSelection = (
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
): boolean => {
  if (width <= 0 || height <= 0) return false
  const pixels = context.getImageData(0, 0, width, height).data
  for (let index = 3; index < pixels.length; index += 4) {
    if ((pixels[index] ?? 0) > 0) return true
  }
  return false
}

export const exportTransparentEditMask = async (
  width: number,
  height: number,
  strokes: readonly ImageMaskStroke[],
): Promise<ArrayBuffer> => {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (context === null) throw new Error('image_mask_canvas_unavailable')

  paintImageMaskCanvas(context, width, height, strokes, 'transparent-edit-mask')
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result)
      else reject(new Error('image_mask_png_encoding_failed'))
    }, 'image/png')
  })
  return blob.arrayBuffer()
}
