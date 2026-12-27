import type { StoryboardCellDraft, StoryboardColumnDefinition } from './storyboardContracts'
import { STORYBOARD_COLUMN_CATEGORIES, storyboardColumnDefinition } from './storyboardColumnCategories'
export const emptyStoryboardDraft = (): StoryboardCellDraft => ({ prompt: '', parameters: {}, contextSelections: [], mediaSelections: [] })
export const storyboardBaseColumns = (): readonly StoryboardColumnDefinition[] => STORYBOARD_COLUMN_CATEGORIES.map(category => storyboardColumnDefinition(category))
