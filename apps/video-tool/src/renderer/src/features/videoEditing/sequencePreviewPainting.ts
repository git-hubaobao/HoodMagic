import { DEFAULT_EDIT_CUE_STYLE, DEFAULT_EDIT_TRANSFORM, type EditSequenceCue, type EditPictureTransform } from '@hoodmagic/video-core'

/** Crop fractions cut pixels off the source edges. The remaining picture is then fit
 * inside the output. Space outside this rectangle stays transparent for lower layers. */
export function previewPictureGeometry(width: number, height: number, sourceWidth: number, sourceHeight: number,
  transform: EditPictureTransform = DEFAULT_EDIT_TRANSFORM) {
  const { crop } = transform
  const sourceX = Math.floor(sourceWidth * crop.left)
  const sourceY = Math.floor(sourceHeight * crop.top)
  const croppedWidth = Math.max(1, Math.floor(sourceWidth * (1 - crop.left - crop.right)))
  const croppedHeight = Math.max(1, Math.floor(sourceHeight * (1 - crop.top - crop.bottom)))
  const fit = Math.min(width / croppedWidth, height / croppedHeight) * transform.scale
  return { sourceX, sourceY, croppedWidth, croppedHeight, width: croppedWidth * fit, height: croppedHeight * fit,
    centerX: width * (.5 + transform.x), centerY: height * (.5 + transform.y), radians: transform.rotation * Math.PI / 180,
    opacity: transform.opacity }
}

export function drawPreviewPicture(context: CanvasRenderingContext2D, image: CanvasImageSource,
  sourceWidth: number, sourceHeight: number, transform?: EditPictureTransform) {
  const { width, height } = context.canvas
  if (!(sourceWidth > 0 && sourceHeight > 0)) return
  const g = previewPictureGeometry(width, height, sourceWidth, sourceHeight, transform)
  context.save()
  context.translate(g.centerX, g.centerY)
  context.rotate(g.radians)
  context.globalAlpha = g.opacity
  context.drawImage(image, g.sourceX, g.sourceY, g.croppedWidth, g.croppedHeight, -g.width / 2, -g.height / 2, g.width, g.height)
  context.restore()
}

export function wrapPreviewCaption(text: string, width: number, measure: (text: string) => number) {
  const words = new Intl.Segmenter(undefined, { granularity: 'word' })
  const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  return text.split(/\r?\n/u).flatMap(paragraph => {
    const lines: string[] = []
    let line = ''
    const append = (part: string) => {
      if (line && measure(line + part) > width) { lines.push(line.trimEnd()); line = '' }
      line += line ? part : part.trimStart()
    }
    for (const { segment } of words.segment(paragraph)) {
      if (measure(segment) <= width) append(segment)
      else for (const part of graphemes.segment(segment)) append(part.segment)
    }
    return [...lines, line.trimEnd()]
  })
}

export function drawPreviewCaptions(context: CanvasRenderingContext2D, cues: readonly EditSequenceCue[]) {
  const { width, height } = context.canvas
  const marginX = width * .05
  let bottom = height * .95
  context.save()
  context.textBaseline = 'bottom'
  context.lineJoin = 'round'
  context.strokeStyle = '#000000'
  // Multiple simultaneous tracks stack rather than painting over each other's text.
  for (const cue of [...cues].reverse()) {
    const { size, align, color } = cue.style ?? DEFAULT_EDIT_CUE_STYLE
    const fontSize = Math.max(1, Math.round(height * size))
    context.font = `${fontSize}px "Microsoft YaHei", sans-serif`
    context.textAlign = align
    context.lineWidth = Math.max(1, fontSize * .2)
    context.fillStyle = color
    const x = align === 'left' ? marginX : align === 'right' ? width - marginX : width / 2
    const lines = wrapPreviewCaption(cue.text, width - marginX * 2, text => context.measureText(text).width)
    for (const line of lines.reverse()) {
      context.strokeText(line, x, bottom)
      context.fillText(line, x, bottom)
      bottom -= fontSize * 1.2
    }
  }
  context.restore()
}
