type Point = Readonly<{ x: number; y: number }>
type GuideNode = Readonly<{
  id: string
  position: Point
  measured?: Readonly<{ width?: number; height?: number }>
  width?: number
  height?: number
  hidden?: boolean
  parentId?: string
}>
type Bounds = Readonly<{ left: number; top: number; right: number; bottom: number }>
export type CanvasAlignmentGuide = Readonly<{ axis: 'x' | 'y'; at: number; from: number; to: number }>

const MAX_CANDIDATE_NODES = 512
const SNAP_HINT_PX = 5
const GUIDE_NEIGHBOR_PX = 320

function bounds(node: GuideNode): Bounds | undefined {
  const width = node.measured?.width ?? node.width
  const height = node.measured?.height ?? node.height
  // This stage uses top-level graph nodes; relative child coordinates are not comparable.
  if (node.hidden || node.parentId || width === undefined || height === undefined || width <= 0 || height <= 0
    || ![node.position.x, node.position.y, width, height].every(Number.isFinite)) return
  return { left: node.position.x, top: node.position.y, right: node.position.x + width, bottom: node.position.y + height }
}

const anchors = (from: number, to: number) => [from, (from + to) / 2, to]
const gap = (a: number, b: number, c: number, d: number) => Math.max(a - d, c - b, 0)

/** Pure visual hint. Never snaps or rewrites coordinates; React Flow and the
 * native pointer-stop semantic transaction remain the only mutation owners. */
export function canvasAlignmentGuides(moving: readonly GuideNode[], nodes: readonly GuideNode[], zoom: number): CanvasAlignmentGuide[] {
  if (!Number.isFinite(zoom) || zoom <= 0 || !moving.length || moving.length > MAX_CANDIDATE_NODES) return []
  const movingIds = new Set(moving.map(node => node.id))
  const selection = moving.reduce<Bounds | undefined>((acc, node) => {
    const next = bounds(node)
    if (!next) return acc
    return acc ? {
      left: Math.min(acc.left, next.left), top: Math.min(acc.top, next.top),
      right: Math.max(acc.right, next.right), bottom: Math.max(acc.bottom, next.bottom),
    } : next
  }, undefined)
  if (!selection) return []
  const xAnchors = anchors(selection.left, selection.right), yAnchors = anchors(selection.top, selection.bottom)
  const threshold = SNAP_HINT_PX / zoom, neighbor = GUIDE_NEIGHBOR_PX / zoom
  let xGuide: CanvasAlignmentGuide | undefined, yGuide: CanvasAlignmentGuide | undefined
  let xError = Number.POSITIVE_INFINITY, yError = Number.POSITIVE_INFINITY
  for (const node of nodes.slice(0, MAX_CANDIDATE_NODES)) {
    if (movingIds.has(node.id)) continue
    const target = bounds(node)
    if (!target) continue
    if (gap(selection.top, selection.bottom, target.top, target.bottom) <= neighbor) {
      for (const at of anchors(target.left, target.right)) for (const movingX of xAnchors) {
        const diff = Math.abs(movingX - at)
        if (diff <= threshold && diff < xError) {
          xError = diff
          xGuide = { axis: 'x', at, from: Math.min(selection.top, target.top), to: Math.max(selection.bottom, target.bottom) }
        }
      }
    }
    if (gap(selection.left, selection.right, target.left, target.right) <= neighbor) {
      for (const at of anchors(target.top, target.bottom)) for (const movingY of yAnchors) {
        const diff = Math.abs(movingY - at)
        if (diff <= threshold && diff < yError) {
          yError = diff
          yGuide = { axis: 'y', at, from: Math.min(selection.left, target.left), to: Math.max(selection.right, target.right) }
        }
      }
    }
  }
  return [...(xGuide ? [xGuide] : []), ...(yGuide ? [yGuide] : [])]
}
