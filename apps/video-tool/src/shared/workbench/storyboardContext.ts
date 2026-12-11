import type { StoryboardBook, StoryboardCell, StoryboardColumn } from './storyboardContracts'

export function isStoryboardContextCell(cell: StoryboardCell, column: StoryboardColumn | undefined): boolean {
  return cell.value.kind === 'text' || cell.value.kind === 'motion' ||
    Boolean(column?.binding.kind === 'parameter' && column.binding.parameterKey === 'durationSeconds' &&
      ['scalar', 'inherited', 'empty'].includes(cell.value.kind))
}

/** Parameter context uses its reviewed semantic binding, never an arbitrary column label or draft. */
export function storyboardContextText(cell: StoryboardCell, column: StoryboardColumn | undefined, book: StoryboardBook): string | undefined {
  if (cell.value.kind === 'text' || cell.value.kind === 'motion') return cell.value.text.trim() ? cell.value.text : undefined
  if (column?.binding.kind !== 'parameter' || column.binding.parameterKey !== 'durationSeconds') return undefined
  const value = cell.value.kind === 'scalar' ? cell.value.value
    : cell.value.kind === 'inherited' ? cell.value.value.mode === 'value' ? cell.value.value.value
      : cell.value.value.mode === 'inherit' ? book.defaults.configuration.durationSeconds : undefined
    : cell.value.kind === 'empty' ? book.defaults.configuration.durationSeconds : undefined
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? `Shot duration: ${value} seconds.` : undefined
}
