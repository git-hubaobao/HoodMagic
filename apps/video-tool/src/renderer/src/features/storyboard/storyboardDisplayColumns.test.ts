import { describe, expect, it } from 'vitest'
import { STORYBOARD_COLUMN_CATEGORIES, storyboardColumnDefinition } from '../../../../shared/workbench/storyboardColumnCategories'
import type { StoryboardColumn, StoryboardViewPreferences } from '../../../../shared/workbench/storyboardContracts'
import { storyboardDisplayColumns } from './storyboardDisplayColumns'

const column = (category: Parameters<typeof storyboardColumnDefinition>[0], id: string = category) => ({ ...storyboardColumnDefinition(category), columnId: id, bookId: 'book', revision: 1, generationDefaults: { prompt: '', parameters: {}, contextSelections: [], mediaSelections: [] } }) as StoryboardColumn
const preferences = (ids: string[] = []): StoryboardViewPreferences => ({ columns: ids.map(columnId => ({ columnId, width: 240, hidden: false })), rowHeight: 'media', search: '', sort: 'manual' })
describe('storyboard column display order', () => {
  it('matches the canonical seventeen columns with duration first and the generated prompt last', () => {
    const columns = STORYBOARD_COLUMN_CATEGORIES.map(category => column(category)).reverse()
    const layout = storyboardDisplayColumns(columns, preferences())
    expect(layout.map(item => item.columnId)).toEqual(STORYBOARD_COLUMN_CATEGORIES)
    expect(layout.every(item => !item.hidden)).toBe(true)
  })
  it('repairs both old default layouts and ignores obsolete, deleted and duplicate columns', () => {
    const old = ['storyboard_visual_reference', 'storyboard_visual_prompt', 'camera_motion', 'subject_reference', 'sound_description', 'audio_reference', 'aspect_ratio', 'resolution', 'duration']
    const canonical = STORYBOARD_COLUMN_CATEGORIES.map(category => column(category))
    const columns: StoryboardColumn[] = [
      { ...column('subject_reference', 'removed'), deletedAt: 'before' },
      ...canonical, column('subject_reference', 'duplicate'), { ...column('video_reference', 'compat'), binding: {kind:'record_only'} },
    ]
    for (const ids of [old, [...old, ...STORYBOARD_COLUMN_CATEGORIES.filter(category => !old.includes(category))]]) {
      const saved = preferences(['compat', ...ids, 'removed', 'duplicate'])
      const layout = storyboardDisplayColumns(columns, { ...saved, columns: saved.columns.map(item => ({ ...item, hidden: item.columnId === 'camera_motion' })) })
      expect(layout.map(item => item.columnId)).toEqual(STORYBOARD_COLUMN_CATEGORIES)
      expect(layout[5]).toEqual({columnId:'camera_motion',width:240,hidden:true})
    }
  })
  it('preserves saved widths, visibility and order and appends missing columns by id', () => {
    const columns = [column('storyboard_visual_reference', 'first'), column('aspect_ratio'), column('duration'), column('scene_reference', 'second')]
    const saved = preferences(['duration','first','aspect_ratio'])
    const layout = storyboardDisplayColumns(columns, {...saved, columns: saved.columns.map(item => ({...item, hidden: item.columnId === 'first'}))})
    expect(layout.map(item => item.columnId)).toEqual(['duration','first','aspect_ratio','second'])
    expect(layout[1]).toEqual({columnId: 'first', width: 240, hidden: true})
  })
})
