export type Point = { x: number; y: number }
export type Size = { width: number; height: number }
export type Frame = Point & Size
export type StrokePoint = [number, number]

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max))

export function fitScale(view: Size, image: Size) {
  const margin = Math.min(24, view.width / 10, view.height / 10)
  return Math.min((view.width - 2 * margin) / image.width, (view.height - 2 * margin) / image.height)
}

// Keep enough of the image in view to grab it again, even after resizing a panel.
export function imageFrame(view: Size, image: Size, scale: number, pan: Point): Frame {
  function origin(viewLength: number, length: number, offset: number) {
    const visible = Math.min(32, length, viewLength / 2)
    return clamp((viewLength - length) / 2 + offset, visible - length, viewLength - visible)
  }
  const width = image.width * scale, height = image.height * scale
  return { x: origin(view.width, width, pan.x), y: origin(view.height, height, pan.y), width, height }
}

export function zoomPan(view: Size, frame: Frame, anchor: Point, ratio: number) {
  return {
    x: anchor.x - view.width / 2 + (frame.x + frame.width / 2 - anchor.x) * ratio,
    y: anchor.y - view.height / 2 + (frame.y + frame.height / 2 - anchor.y) * ratio,
  }
}

// Crops use pixel edges, including the exclusive right/bottom boundary. Paint and
// text addresses are pixels and must stay inside the document.
export function toImage(point: Point, frame: Frame, image: Size, edge = false): Point {
  function coordinate(value: number, length: number) {
    return edge ? clamp(Math.round(value), 0, length) : clamp(Math.floor(value), 0, length - 1)
  }
  return {
    x: coordinate((point.x - frame.x) * image.width / frame.width, image.width),
    y: coordinate((point.y - frame.y) * image.height / frame.height, image.height),
  }
}

export function cropBounds(a: Point, b: Point): Frame {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) }
}

export function addStrokePoint(points: StrokePoint[], { x, y }: Point) {
  const previous = points.at(-1)
  if (previous && previous[0] === x && previous[1] === y) return
  // Preserve both endpoints of long gestures and keep one command per stroke.
  if (points.length === 1024) {
    for (let i = 1; i < 512; i++) points[i] = points[i * 2]!
    points.length = 512
  }
  points.push([x, y])
}
