import type { StoryboardColumn, StoryboardViewPreferences } from './storyboardContracts'
import { storyboardColumnCategory, isStoryboardRetiredVideoColumn } from './storyboardColumnCategories'

export const STORYBOARD_COLUMN_WIDTH = { min: 64, max: 1000 } as const
export const STORYBOARD_ROW_HEIGHT = { min: 48, max: 1600, compact: 66, media: 126 } as const
export const STORYBOARD_HEADER_HEIGHT = 40
export const STORYBOARD_RESIZE_THRESHOLD = 3

export const clampStoryboardColumnWidth = (value: number) => Math.round(Math.min(STORYBOARD_COLUMN_WIDTH.max, Math.max(STORYBOARD_COLUMN_WIDTH.min, value)))
export const clampStoryboardRowHeight = (value: number) => Math.round(Math.min(STORYBOARD_ROW_HEIGHT.max, Math.max(STORYBOARD_ROW_HEIGHT.min, value)))

function creativeRank(column: StoryboardColumn): number {
  const category = storyboardColumnCategory(column)
  if (category) return ['storyboard_image', 'visual', 'camera', 'subject_image', 'dialogue', 'sound_description', 'audio_reference', 'video_reference', 'aspect_ratio', 'resolution', 'duration'].indexOf(category)
  return isStoryboardRetiredVideoColumn(column) ? 100 : 110
}

export function storyboardDefaultColumnWidth(column:StoryboardColumn,variant:'main'|'canvas'='main'):number {
  return variant==='canvas'?creativeRank(column)===0?104:172:creativeRank(column)===0?192:creativeRank(column)===1?320:creativeRank(column)===2?200:180
}

/** A display projection only. Never changes bindings or semanticOrder. */
export function storyboardCreativeView(columns: readonly StoryboardColumn[], previous?: StoryboardViewPreferences, variant: 'main' | 'canvas' = 'main'): StoryboardViewPreferences {
  const ordered = [...columns].sort((a,b) => creativeRank(a) - creativeRank(b))
  const old = new Map(previous?.columns.map(column => [column.columnId,column]))
  const base: StoryboardViewPreferences = previous ?? { columns: [], rowHeight: variant === 'canvas' ? 'compact' : 'media', search: '', sort: 'manual' }
  return {
    ...base,
    columns: ordered.map(column => ({
      columnId: column.columnId,
      width: old.get(column.columnId)?.width ?? storyboardDefaultColumnWidth(column,variant),
      hidden: variant === 'canvas' ? ![0,1].includes(creativeRank(column)) : false,
    })),
  }
}

export type StoryboardRowGeometry = Readonly<{ rowId: string; top: number; height: number }>
export type StoryboardTableGeometry = Readonly<{ headerHeight: number; rows: readonly StoryboardRowGeometry[]; totalHeight: number }>

export function storyboardRowGeometry(rowIds: readonly string[], heights: Readonly<Record<string, number>> | undefined, defaultHeight: number): StoryboardTableGeometry {
  let top = 0
  const rows = rowIds.map(rowId => {
    const stored = heights?.[rowId]
    const height = typeof stored === 'number' && Number.isFinite(stored) ? clampStoryboardRowHeight(stored) : defaultHeight
    const row = { rowId, top, height }
    top += height
    return row
  })
  return { headerHeight: STORYBOARD_HEADER_HEIGHT, rows, totalHeight: top }
}

/** First row whose bottom is after a logical offset; returns length below the last row. */
export function storyboardRowAtOffset(rows: readonly StoryboardRowGeometry[], offset: number): number {
  let low = 0, high = rows.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (rows[mid]!.top + rows[mid]!.height <= offset) low = mid + 1
    else high = mid
  }
  return low
}

export function storyboardVisibleRows(geometry: StoryboardTableGeometry, scrollTop: number, viewportHeight: number, buffer = 300): { start: number; end: number } {
  const start = storyboardRowAtOffset(geometry.rows, Math.max(0,scrollTop-buffer))
  const end = Math.min(geometry.rows.length,storyboardRowAtOffset(geometry.rows,scrollTop+Math.max(0,viewportHeight-geometry.headerHeight)+buffer)+1)
  return { start, end }
}

export type StoryboardResizeSession = Readonly<{ kind:'column'|'row'; id:string; initial:number; pointer:number; zoom:number }>
export function storyboardResizeValue(session: StoryboardResizeSession, pointer: number, zoom: number): number | undefined {
  if (!Number.isFinite(zoom) || zoom <= 0 || Math.abs(zoom-session.zoom) > 0.00001) return undefined
  const delta = pointer-session.pointer
  if (Math.abs(delta) <= STORYBOARD_RESIZE_THRESHOLD) return session.initial
  const value = session.initial + delta / zoom
  return session.kind === 'column' ? clampStoryboardColumnWidth(value) : clampStoryboardRowHeight(value)
}
