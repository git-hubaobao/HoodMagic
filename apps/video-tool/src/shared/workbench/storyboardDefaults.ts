import type { StoryboardCellDraft, StoryboardColumnDefinition } from './storyboardContracts'
import { storyboardColumnDefinition } from './storyboardColumnCategories'
export const emptyStoryboardDraft = (): StoryboardCellDraft => ({ prompt: '', parameters: {}, contextSelections: [], mediaSelections: [] })
export const storyboardBaseColumns = (): readonly StoryboardColumnDefinition[] => ['storyboard_image', 'visual', 'camera', 'subject_image', 'sound_description', 'audio_reference', 'aspect_ratio', 'resolution', 'duration'].map(category => storyboardColumnDefinition(category as import('./storyboardColumnCategories').StoryboardColumnCategory))
