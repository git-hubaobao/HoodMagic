import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { storyboardColumnDefinition } from '../../../../shared/workbench/storyboardColumnCategories'
import type { StoryboardCell, StoryboardColumn } from '../../../../shared/workbench/storyboardContracts'
import { StoryboardParameterCell, storyboardParameterOptions } from './StoryboardParameterCell'
import type { StoryboardEditorController } from './StoryboardEditorController'
import { VIDEO_RATIO_CATALOG, STORYBOARD_RESOLUTION_CATALOG, videoResolutionOptions } from '../../../../shared/videoParameterCatalog'

const column = (category: Parameters<typeof storyboardColumnDefinition>[0]) => ({ ...storyboardColumnDefinition(category), bookId: 'book', columnId: category, revision: 1, generationDefaults: { prompt: '', parameters: {}, contextSelections: [], mediaSelections: [] } }) as StoryboardColumn
describe('model independent storyboard requirements', () => {
  it('offers exactly integers 4 through 30 without a model', () => {
    const options = storyboardParameterOptions(column('duration'), 'zh')
    expect(options.map(option => JSON.parse(option.value))).toEqual(Array.from({ length: 27 }, (_, i) => i + 4))
    expect(storyboardParameterOptions(column('aspect_ratio'), 'zh').map(option => JSON.parse(option.value))).toEqual(VIDEO_RATIO_CATALOG)
    expect(storyboardParameterOptions(column('resolution'), 'en').map(option => JSON.parse(option.value))).toEqual(STORYBOARD_RESOLUTION_CATALOG)
    expect(storyboardParameterOptions(column('resolution'), 'zh').map(option => option.label)).toEqual(['480P', '720P', '2K', '4K'])
    expect(videoResolutionOptions(['768p', '512p', '2k'])).toEqual(['480p', '720p', '1080p', '4k', '512p', '768p', '2k'])
  })
  it('keeps historical 1080p visible without reinterpreting it as 2k', () => {
    const editValue = vi.fn(), controller = { getDefaults: () => ({ defaults: { configuration: {} } }), editValue } as unknown as StoryboardEditorController
    const cell = { cellId: 'cell', rowId: 'row', value: { kind: 'scalar', value: '1080p' } } as StoryboardCell
    const markup = renderToStaticMarkup(<StoryboardParameterCell cell={cell} column={column('resolution')} controller={controller} language="zh" />)
    expect(markup).toContain('1080p')
    expect(markup).toContain('需调整')
    expect(editValue).not.toHaveBeenCalled()
  })
  it.each([-1, 2, 31])('retains historical duration %s without writes on mount', value => {
    const editValue = vi.fn(), controller = { getDefaults: () => ({ defaults: { configuration: {} } }), editValue } as unknown as StoryboardEditorController
    const cell = { cellId: 'cell', rowId: 'row', value: { kind: 'scalar', value } } as StoryboardCell
    const markup = renderToStaticMarkup(<StoryboardParameterCell cell={cell} column={column('duration')} controller={controller} language="zh" />)
    expect(markup).toContain('需调整')
    expect(markup).toContain(value === -1 ? '自动时长' : String(value))
    expect(editValue).not.toHaveBeenCalled()
  })
})
