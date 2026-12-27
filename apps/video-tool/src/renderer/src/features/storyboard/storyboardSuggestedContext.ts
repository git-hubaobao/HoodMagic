import { storyboardContextText } from '../../../../shared/workbench/storyboardContext'
import type { RendererGenerationRuntimeModelDto } from '../../../../shared/providerConfigurationV5Contracts'
import type { StoryboardCell, StoryboardCellDraft, StoryboardDocument, StoryboardPromptRole } from '../../../../shared/workbench/storyboardContracts'

/** Suggestions are captured as explicit stable identities, never a live "previous row" dependency. */
export function suggestedStoryboardContext(
  cell: StoryboardCell,
  document: StoryboardDocument,
  model?: RendererGenerationRuntimeModelDto,
): Pick<StoryboardCellDraft, 'contextSelections' | 'mediaSelections'> {
  const target = document.columns.find(column => column.columnId === cell.columnId && !column.deletedAt)
  if (!target || document.book.deletedAt || !document.rows.some(row => row.rowId === cell.rowId && !row.deletedAt))
    return { contextSelections: [], mediaSelections: [] }
  const targetRole = target.binding.kind === 'prompt' ? target.binding.role : undefined
  const roles: readonly StoryboardPromptRole[] = target.kind === 'image'
    ? target.binding.kind === 'reference' && target.binding.role === 'scene' ? ['scene_prompt']
      : target.binding.kind === 'reference' && target.binding.role === 'subject' ? ['subject_prompt']
      : ['style', 'visual', 'storyboard_visual', 'action', 'composition', 'camera']
    : target.kind === 'video' ? ['style', 'visual', 'storyboard_video', 'action', 'composition', 'camera', 'additional']
    : target.kind === 'motion' ? ['visual', 'storyboard_visual', 'action', 'composition']
    : target.kind === 'text' && (targetRole === 'visual' || targetRole === 'storyboard_visual') ? ['style', 'action', 'composition']
    : target.kind === 'audio' && model?.mediaKind === 'audio'
      ? model.capabilities.audioIntent === 'speech' ? ['dialogue']
        : ['text_to_sound', 'video_to_sound'].includes(model.capabilities.audioIntent) ? ['sound'] : []
      : []
  const ordered = document.columns.filter(column => !column.deletedAt).slice().sort((a, b) => {
    const order = (column: typeof a) => column.binding.kind === 'prompt' || column.binding.kind === 'reference' ? column.binding.semanticOrder : 0
    return order(a) - order(b) || a.columnId.localeCompare(b.columnId)
  })
  const contextSelections: string[] = [], mediaSelections: string[] = []
  const acceptsImages = model?.mediaKind === 'image' ? model.capabilities.referenceImage
    : model?.mediaKind === 'text' && model.capabilities.supportsImageInput
  const suggestImages = acceptsImages && (target.kind === 'image' || target.kind === 'text' && (targetRole === 'visual' || targetRole === 'storyboard_visual'))
  const rowCells = new Map(document.cells.filter(item => item.rowId === cell.rowId && item.cellId !== cell.cellId).map(item => [item.columnId, item]))
  for (const column of ordered) {
    const source = rowCells.get(column.columnId)
    if (!source) continue
    if (column.binding.kind === 'prompt' && roles.includes(column.binding.role) &&
      (source.value.kind === 'text' || source.value.kind === 'motion') && source.value.text.trim())
      contextSelections.push(source.cellId)
    if (target.kind === 'motion' && column.binding.kind === 'parameter' && column.binding.parameterKey === 'durationSeconds' &&
      storyboardContextText(source, column, document.book)) contextSelections.push(source.cellId)
    if (suggestImages && (source.value.kind === 'media' || source.value.kind === 'motion')) {
      const slots = source.value.slots.filter(slot => slot.selectedVersionId && ['subject', 'scene'].includes(slot.role))
        .slice().sort((a, b) => a.order - b.order || a.slotId.localeCompare(b.slotId))
      mediaSelections.push(...slots.map(slot => slot.slotId))
    }
  }
  return { contextSelections: contextSelections.slice(0, 200), mediaSelections: mediaSelections.slice(0, 100) }
}

/** A saved or edited draft, including an explicit empty selection, is never replaced by defaults. */
export function initialStoryboardContextDraft(
  cell: StoryboardCell,
  document: StoryboardDocument,
  model?: RendererGenerationRuntimeModelDto,
): StoryboardCellDraft | undefined {
  if (cell.draftRevision !== 0 || cell.draft.prompt || cell.draft.contextSelections.length || cell.draft.mediaSelections.length)
    return undefined
  const suggested = suggestedStoryboardContext(cell, document, model)
  return suggested.contextSelections.length || suggested.mediaSelections.length ? { ...cell.draft, ...suggested } : undefined
}
