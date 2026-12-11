import type {
  StoryboardCell,
  StoryboardCellVersion,
  StoryboardOperation,
} from '../../../../shared/workbench/storyboardContracts'

/** Preserve a known original slot; ambiguous multi-material cells keep their other originals. */
export function storyboardVersionAdoptionOperation(
  cell: StoryboardCell,
  version: StoryboardCellVersion,
  versions: readonly StoryboardCellVersion[],
): Extract<StoryboardOperation, { kind: 'adoptCellVersion' }> {
  if (version.cellId !== cell.cellId) throw new Error('storyboard_version_missing')
  const operation = { kind: 'adoptCellVersion' as const, cellId: cell.cellId, versionId: version.versionId }
  if (!version.mediaSource || version.value || version.text !== undefined) return operation
  const slots = cell.value.kind === 'media' || cell.value.kind === 'motion' ? cell.value.slots : []
  const adopted = slots.find(slot => slot.selectedVersionId === version.versionId)
  if (adopted) return { ...operation, slotId: adopted.slotId }
  const historicalSlots = new Set(versions.flatMap(snapshot => {
    if (snapshot.cellId !== cell.cellId || (snapshot.value?.kind !== 'media' && snapshot.value?.kind !== 'motion')) return []
    return snapshot.value.slots.filter(slot => slot.selectedVersionId === version.versionId).map(slot => slot.slotId)
  }))
  const originalSlots = slots.filter(slot => historicalSlots.has(slot.slotId))
  if (originalSlots.length === 1) return { ...operation, slotId: originalSlots[0]!.slotId }
  if (historicalSlots.size) return operation
  if (slots.length === 1) {
    const slot = slots[0]!, selected = versions.find(item => item.cellId === cell.cellId && item.versionId === slot.selectedVersionId)
    const kind = selected?.mediaSource?.mediaKind ?? (slot.role === 'reference_audio' ? 'audio' : slot.role === 'reference_video' ? 'video' : slot.role === 'postproduction' ? undefined : 'image')
    if (kind === version.mediaSource.mediaKind) return { ...operation, slotId: slot.slotId }
  }
  return operation
}
