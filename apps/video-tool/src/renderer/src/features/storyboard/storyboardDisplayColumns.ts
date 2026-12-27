import type { StoryboardColumn, StoryboardViewPreferences } from '../../../../shared/workbench/storyboardContracts'
import { storyboardCreativeView } from '../../../../shared/workbench/storyboardLayout'

/** New books use the canonical order. A saved layout only controls presentation. */
export function storyboardDisplayColumns(columns: readonly StoryboardColumn[], preferences: StoryboardViewPreferences, variant: 'main' | 'canvas' = 'main'): StoryboardViewPreferences['columns'] {
  return storyboardCreativeView(columns, preferences, variant).columns
}
