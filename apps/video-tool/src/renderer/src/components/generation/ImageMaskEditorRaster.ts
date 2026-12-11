import { type ImageMaskStroke, paintImageMaskCanvas } from './imageMaskModel'

/** Restores a saved PNG mask without letting a new drawing erase its already-selected regions. */
export function selectionFromTransparentMask(image: HTMLImageElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const context = canvas.getContext('2d')
  if (!context) throw Error('image_mask_canvas_unavailable')
  context.drawImage(image, 0, 0)
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
  for (let index = 0; index < pixels.data.length; index += 4) {
    const alpha = 255 - (pixels.data[index + 3] ?? 255)
    pixels.data[index] = 75
    pixels.data[index + 1] = 226
    pixels.data[index + 2] = 156
    pixels.data[index + 3] = Math.round(alpha * 0.58)
  }
  context.putImageData(pixels, 0, 0)
  return canvas
}

export function paintRestoredImageMask(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  strokes: readonly ImageMaskStroke[],
  seed?: HTMLCanvasElement,
): void {
  if (!seed) {
    paintImageMaskCanvas(context, width, height, strokes, 'selection-preview')
    return
  }
  context.clearRect(0, 0, width, height)
  context.drawImage(seed, 0, 0, width, height)
  const layer = document.createElement('canvas')
  layer.width = width
  layer.height = height
  const painter = layer.getContext('2d')
  if (!painter) throw Error('image_mask_canvas_unavailable')
  for (const stroke of strokes) {
    paintImageMaskCanvas(
      painter,
      width,
      height,
      [{ ...stroke, tool: stroke.tool === 'eraser' ? 'brush' : stroke.tool }],
      'selection-preview',
    )
    if (stroke.tool === 'eraser') {
      const pixels = painter.getImageData(0, 0, width, height)
      for (let index = 3; index < pixels.data.length; index += 4)
        if ((pixels.data[index] ?? 0) > 0) pixels.data[index] = 255
      painter.putImageData(pixels, 0, 0)
    }
    context.save()
    context.globalCompositeOperation = stroke.tool === 'eraser' ? 'destination-out' : 'source-over'
    context.drawImage(layer, 0, 0)
    context.restore()
  }
}

export async function exportRestoredImageMask(
  width: number,
  height: number,
  strokes: readonly ImageMaskStroke[],
  seed: HTMLCanvasElement,
): Promise<ArrayBuffer> {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw Error('image_mask_canvas_unavailable')
  paintRestoredImageMask(context, width, height, strokes, seed)
  const pixels = context.getImageData(0, 0, width, height)
  for (let index = 0; index < pixels.data.length; index += 4) {
    pixels.data[index] = 255
    pixels.data[index + 1] = 255
    pixels.data[index + 2] = 255
    pixels.data[index + 3] = (pixels.data[index + 3] ?? 0) > 0 ? 0 : 255
  }
  context.putImageData(pixels, 0, 0)
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((value) => (value ? resolve(value) : reject(Error('image_mask_png_encoding_failed'))), 'image/png'),
  )
  return blob.arrayBuffer()
}
