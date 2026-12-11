import { describe, expect, it } from 'vitest'
import { storyboardColumnDefinition } from '../../../../shared/workbench/storyboardColumnCategories'
import type { StoryboardColumn, StoryboardViewPreferences } from '../../../../shared/workbench/storyboardContracts'
import { storyboardDisplayColumns } from './storyboardDisplayColumns'

const column = (category: Parameters<typeof storyboardColumnDefinition>[0], id: string = category) => ({ ...storyboardColumnDefinition(category), columnId: id, bookId: 'book', revision: 1, generationDefaults: { prompt: '', parameters: {}, contextSelections: [], mediaSelections: [] } }) as StoryboardColumn
const preferences = (ids: string[] = []): StoryboardViewPreferences => ({ columns: ids.map(columnId => ({ columnId, width: 240, hidden: false })), rowHeight: 'media', search: '', sort: 'manual' })
describe('storyboard column display order', () => {
  it('defaults the three parameter controls after all content without changing semantic identity', () => {
    const columns = [column('aspect_ratio'), column('storyboard_image'), column('resolution'), column('visual'), column('duration'), column('audio_reference')]
    expect(storyboardDisplayColumns(columns, preferences()).map(item => item.columnId)).toEqual(['storyboard_image', 'visual', 'audio_reference', 'aspect_ratio', 'resolution', 'duration'])
    expect(columns[0]?.columnId).toBe('aspect_ratio')
  })
  it('keeps parameter controls last even in old saved orders and inserts repeated content before them', () => {
    const columns = [column('storyboard_image', 'first'), column('aspect_ratio'), column('duration'), column('storyboard_image', 'second')]
    expect(storyboardDisplayColumns(columns, preferences(['first','aspect_ratio','duration'])).map(item => item.columnId)).toEqual(['first','second','aspect_ratio','duration'])
    const saved=preferences(['duration','first','second','aspect_ratio'])
    expect(storyboardDisplayColumns(columns, saved).map(item => item.columnId)).toEqual(['first','second','duration','aspect_ratio'])
    expect(storyboardDisplayColumns(columns,saved).find(item=>item.columnId==='first')).toEqual(saved.columns[1])
  })
})
