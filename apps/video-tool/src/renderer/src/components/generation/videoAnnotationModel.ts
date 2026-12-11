import type { VideoAnnotationKeyframe, VideoAnnotationObject, VideoAnnotationPoint } from '@hoodmagic/video-core'

export type VideoAnnotationTool = 'select' | 'rectangle' | 'brush' | 'arrow' | 'text' | 'erase'
export type AnnotationHistory = {
  past: readonly (readonly VideoAnnotationKeyframe[])[]
  present: readonly VideoAnnotationKeyframe[]
  future: readonly (readonly VideoAnnotationKeyframe[])[]
}
export const clampUnit = (value: number) => Math.max(0, Math.min(1, value))
export const normalizedPoint = (
  x: number,
  y: number,
  rect: { left: number; top: number; width: number; height: number },
): VideoAnnotationPoint => ({ x: clampUnit((x - rect.left) / rect.width), y: clampUnit((y - rect.top) / rect.height) })
export const annotationBounds = (object: VideoAnnotationObject) => ({
  left: Math.min(...object.points.map((point) => point.x)),
  top: Math.min(...object.points.map((point) => point.y)),
  right: Math.max(...object.points.map((point) => point.x)),
  bottom: Math.max(...object.points.map((point) => point.y)),
})
export function moveAnnotation(object: VideoAnnotationObject, dx: number, dy: number): VideoAnnotationObject {
  const b = annotationBounds(object)
  const x = Math.max(-b.left, Math.min(1 - b.right, dx)),
    y = Math.max(-b.top, Math.min(1 - b.bottom, dy))
  return { ...object, points: object.points.map((point) => ({ x: point.x + x, y: point.y + y })) }
}
export function resizeAnnotation(
  object: VideoAnnotationObject,
  point: VideoAnnotationPoint,
  endpoint = 1,
): VideoAnnotationObject {
  if (object.type === 'brush') {
    const bounds = annotationBounds(object)
    const anchor = endpoint === 0 ? { x: bounds.right, y: bounds.bottom } : { x: bounds.left, y: bounds.top }
    const moving = endpoint === 0 ? { x: bounds.left, y: bounds.top } : { x: bounds.right, y: bounds.bottom }
    return {
      ...object,
      points: object.points.map((old) => ({
        x: clampUnit(anchor.x + ((old.x - anchor.x) * (point.x - anchor.x)) / (moving.x - anchor.x || 0.001)),
        y: clampUnit(anchor.y + ((old.y - anchor.y) * (point.y - anchor.y)) / (moving.y - anchor.y || 0.001)),
      })),
    }
  }
  if (object.type === 'arrow')
    return { ...object, points: object.points.map((old, index) => (index === endpoint ? point : old)) }
  const first = object.points[0]
  if (!first) return object
  if (endpoint === 0 && object.points[1]) return { ...object, points: [point, object.points[1]] }
  const bottom = { x: Math.max(first.x + 0.01, point.x), y: Math.max(first.y + 0.01, point.y) }
  const oldHeight = Math.abs((object.points[1]?.y ?? first.y + 0.05) - first.y)
  return {
    ...object,
    points: [first, { x: clampUnit(bottom.x), y: clampUnit(bottom.y) }],
    ...(object.type === 'text'
      ? {
          fontSize: Math.max(
            0.015,
            Math.min(0.15, ((object.fontSize ?? 0.045) * (bottom.y - first.y)) / Math.max(0.01, oldHeight)),
          ),
        }
      : {}),
  }
}
export function commitAnnotationHistory(
  history: AnnotationHistory,
  next: readonly VideoAnnotationKeyframe[],
): AnnotationHistory {
  if (JSON.stringify(history.present) === JSON.stringify(next)) return history
  return { past: [...history.past, history.present].slice(-75), present: next, future: [] }
}
export const undoAnnotationHistory = (history: AnnotationHistory): AnnotationHistory =>
  history.past.length
    ? {
        past: history.past.slice(0, -1),
        present: history.past.at(-1) ?? [],
        future: [history.present, ...history.future],
      }
    : history
export const redoAnnotationHistory = (history: AnnotationHistory): AnnotationHistory =>
  history.future.length
    ? { past: [...history.past, history.present], present: history.future[0] ?? [], future: history.future.slice(1) }
    : history

export const hasAnnotationContent = (frame: VideoAnnotationKeyframe): boolean =>
  frame.objects.length > 0 || Boolean(frame.description?.trim())

/** Stable entry identity owns descriptions; display timestamps never identify an entry. */
export function upsertAnnotationEntry(
  entries: readonly VideoAnnotationKeyframe[],
  entry: VideoAnnotationKeyframe,
): readonly VideoAnnotationKeyframe[] {
  const index = entries.findIndex((item) => (item.entryId ?? item.frame.id) === (entry.entryId ?? entry.frame.id))
  const next = [...entries]
  if (index < 0) next.push(entry)
  else next[index] = entry
  return next.sort((a, b) => a.frame.timestamp - b.frame.timestamp)
}

export function formatAnnotationLabelTime(seconds: number, precise = false): string {
  const full = formatAnnotationTime(seconds)
  return precise ? full : full.slice(0, -4)
}

export function formatAnnotationTime(seconds: number): string {
  const millis = Math.max(0, Math.round(seconds * 1000))
  return `${String(Math.floor(millis / 60000)).padStart(2, '0')}:${String(Math.floor(millis / 1000) % 60).padStart(2, '0')}.${String(millis % 1000).padStart(3, '0')}`
}
