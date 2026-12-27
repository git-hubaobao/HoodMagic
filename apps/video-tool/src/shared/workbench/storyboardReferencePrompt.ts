import { storyboardColumnCategory, type StoryboardColumnCategory } from './storyboardColumnCategories'
import type { StoryboardCell, StoryboardColumn, StoryboardDocument } from './storyboardContracts'

const pairedPrompts: Partial<Record<StoryboardColumnCategory, StoryboardColumnCategory>> = {
  storyboard_visual_reference: 'storyboard_visual_prompt',
  subject_reference: 'subject_prompt',
  scene_reference: 'scene_prompt',
  audio_reference: 'sound_description',
  video_reference: 'storyboard_video_prompt',
}

/** Resolve without writing a draft. Main freezes the same source and its revision at submission. */
export function storyboardReferencePrompt(
  cell: StoryboardCell, column: StoryboardColumn, document: StoryboardDocument,
  readCell?: (cellId: string) => StoryboardCell | undefined,
) {
  if (cell.draft.prompt || cell.draft.promptCleared || !column.binding) return
  const category = storyboardColumnCategory(column)
  const paired = category && pairedPrompts[category]
  if (!paired) return
  const sourceColumn = document.columns.find(item => !item.deletedAt && item.binding && storyboardColumnCategory(item) === paired)
  if (!sourceColumn) return
  const saved = document.cells.find(item => item.rowId === cell.rowId && item.columnId === sourceColumn.columnId)
  if (!saved) return
  const source = readCell?.(saved.cellId) ?? saved
  if (source.value.kind !== 'text' || !source.value.text.trim()) return
  // An explicit @ reference already contributes this text to the invocation.
  if (cell.draft.contextSelections.includes(source.cellId) || cell.draft.references?.some(ref =>
    ref.source.kind === 'storyboard_context' && ref.source.cellId === source.cellId)) return
  return { source, prompt: source.value.text }
}
