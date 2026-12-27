import type { StoryboardColumn, StoryboardViewPreferences } from './storyboardContracts'
import { STORYBOARD_COLUMN_CATEGORIES, storyboardColumnCategory, type StoryboardColumnCategory } from './storyboardColumnCategories'

export const STORYBOARD_COLUMN_WIDTH = { min: 64, max: 1000 } as const
export const STORYBOARD_ROW_HEIGHT = { min: 48, max: 1600, compact: 66, media: 126 } as const
export const STORYBOARD_HEADER_HEIGHT = 40
export const STORYBOARD_RESIZE_THRESHOLD = 3

export const clampStoryboardColumnWidth = (value: number) => Math.round(Math.min(STORYBOARD_COLUMN_WIDTH.max, Math.max(STORYBOARD_COLUMN_WIDTH.min, value)))
export const clampStoryboardRowHeight = (value: number) => Math.round(Math.min(STORYBOARD_ROW_HEIGHT.max, Math.max(STORYBOARD_ROW_HEIGHT.min, value)))

/** Project one column per fixed role. Keep historical and duplicate columns in the document. */
export function storyboardFixedColumns(columns: readonly StoryboardColumn[]): StoryboardColumn[] {
  const byRole = new Map<StoryboardColumnCategory, StoryboardColumn>()
  for (const column of columns) {
    const role = storyboardColumnCategory(column)
    if (!column.deletedAt && role && !byRole.has(role)) byRole.set(role, column)
  }
  return STORYBOARD_COLUMN_CATEGORIES.flatMap(role => byRole.get(role) ?? [])
}

export function storyboardDefaultColumnWidth(column:StoryboardColumn,variant:'main'|'canvas'='main'):number {
  const category = storyboardColumnCategory(column)
  if (variant === 'canvas') return category === 'storyboard_visual_reference' ? 104 : 172
  if (column.binding.kind === 'parameter' || category === 'shot_size') return 120
  if (category === 'storyboard_visual_prompt' || category === 'storyboard_video_prompt') return 320
  if (category === 'camera_motion') return 200
  return column.kind === 'image' ? 192 : 180
}

// The previous upgrade appended the eight new columns after the original nine.
// Only that inherited layout (with or without its appended tail) should reset.
const legacyOrder: readonly StoryboardColumnCategory[] = [
  'storyboard_visual_reference', 'storyboard_visual_prompt', 'camera_motion', 'subject_reference',
  'sound_description', 'audio_reference', 'aspect_ratio', 'resolution', 'duration',
]
const upgradedOrder = [...legacyOrder, ...STORYBOARD_COLUMN_CATEGORIES.filter(role => !legacyOrder.includes(role))]

/** A display projection only. Never changes bindings or semanticOrder. */
export function storyboardCreativeView(columns: readonly StoryboardColumn[], previous?: StoryboardViewPreferences, variant: 'main' | 'canvas' = 'main'): StoryboardViewPreferences {
  const fixed = storyboardFixedColumns(columns)
  const byId = new Map(fixed.map(column => [column.columnId, column]))
  const old = new Map(previous?.columns.filter(item => byId.has(item.columnId)).map(item => [item.columnId, item]))
  const saved = [...old.keys()].map(id => byId.get(id)!)
  const inherited = saved.length >= legacyOrder.length && saved.every((column, index) => storyboardColumnCategory(column) === upgradedOrder[index])
  const ordered = inherited ? fixed : [...saved, ...fixed.filter(column => !old.has(column.columnId))]
  const base: StoryboardViewPreferences = previous ?? { columns: [], rowHeight: variant === 'canvas' ? 'compact' : 'media', search: '', sort: 'manual' }
  return {
    ...base,
    columns: ordered.map(column => ({
      columnId: column.columnId,
      width: old.get(column.columnId)?.width ?? storyboardDefaultColumnWidth(column,variant),
      hidden: old.get(column.columnId)?.hidden ?? (variant === 'canvas' && !['storyboard_visual_reference', 'storyboard_visual_prompt'].includes(storyboardColumnCategory(column) ?? '')),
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
