import type { StoryboardColumn, StoryboardViewPreferences } from '../../../../shared/workbench/storyboardContracts'
import { isStoryboardRetiredVideoColumn } from '../../../../shared/workbench/storyboardColumnCategories'
import { storyboardDefaultColumnWidth } from '../../../../shared/workbench/storyboardLayout'

/** Keep content order and all saved dimensions; parameter controls always form the trailing group. */
export function storyboardDisplayColumns(columns: readonly StoryboardColumn[], preferences: StoryboardViewPreferences, variant: 'main' | 'canvas' = 'main'): StoryboardViewPreferences['columns'] {
  const active = columns.filter(column => !column.deletedAt && !isStoryboardRetiredVideoColumn(column))
  const byId = new Map(active.map(column => [column.columnId, column]))
  const saved = preferences.columns.filter(item => byId.has(item.columnId))
  const seen = new Set(saved.map(item => item.columnId))
  const added = active.filter(column => !seen.has(column.columnId)).map(column => ({ columnId: column.columnId, width: storyboardDefaultColumnWidth(column, variant), hidden: false }))
  const content = added.filter(item => byId.get(item.columnId)?.binding.kind !== 'parameter')
  const parameters = added.filter(item => byId.get(item.columnId)?.binding.kind === 'parameter')
  return [...saved.filter(item => byId.get(item.columnId)?.binding.kind !== 'parameter'), ...content,
    ...saved.filter(item => byId.get(item.columnId)?.binding.kind === 'parameter'), ...parameters]
}
