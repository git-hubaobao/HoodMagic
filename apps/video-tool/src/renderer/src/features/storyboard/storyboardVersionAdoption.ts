import type {
  StoryboardCell,
  StoryboardCellVersion,
  StoryboardOperation,
} from '../../../../shared/workbench/storyboardContracts'

/** A history selection appends its original. Never replace a newer or unrelated slot. */
export function storyboardVersionAdoptionOperation(
  cell: StoryboardCell,
  version: StoryboardCellVersion,
  _versions: readonly StoryboardCellVersion[],
): Extract<StoryboardOperation, { kind: 'adoptCellVersion' }> {
  if (version.cellId !== cell.cellId) throw new Error('storyboard_version_missing')
  const operation = { kind: 'adoptCellVersion' as const, cellId: cell.cellId, versionId: version.versionId }
  if (!version.mediaSource || version.value || version.text !== undefined) return operation
  const slots = cell.value.kind === 'media' || cell.value.kind === 'motion' ? cell.value.slots : []
  const adopted = slots.find(slot => slot.selectedVersionId === version.versionId)
  if (adopted) return { ...operation, slotId: adopted.slotId }
  return operation
}
