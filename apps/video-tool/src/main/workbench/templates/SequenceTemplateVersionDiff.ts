import { editSequenceDurationMs } from '@hoodmagic/video-core'
import type { SequenceTemplateAudioClipTiming, SequenceTemplateChange, SequenceTemplateClipTiming, SequenceTemplateDiffSlot, SequenceTemplateSubtitleCue, SequenceTemplateVersionDiff } from '../../../shared/workbench/templates'
import { isSequenceWorkflowInstanceRecipe, validateSequenceWorkflowInstanceRecipe } from '../../workflows/CanvasSequenceWorkflowInstance'
import type { StoredCanvasTemplateVersion } from './TemplateStoreContracts'

function sequencePreview(version: StoredCanvasTemplateVersion) {
  const requiredSlots = version.summary.requiredSlots
  const { sequence } = validateSequenceWorkflowInstanceRecipe(version.bundle, requiredSlots).data
  const slotByNode = new Map(requiredSlots.map((slot, index) => [slot.nodeId, index]))
  const minDurationBySlot = requiredSlots.map(() => 0)
  const clips: SequenceTemplateClipTiming[] = [], audioClips: SequenceTemplateAudioClipTiming[] = [], subtitleCues: SequenceTemplateSubtitleCue[] = []
  const trackNumber = { video: 0, audio: 0, subtitle: 0 }
  for (const track of sequence.tracks) {
    const number = ++trackNumber[track.kind]
    if (track.kind === 'subtitle') {
      for (const { startMs, endMs, text } of track.cues ?? []) subtitleCues.push({ subtitleTrack: number, startMs, endMs, text })
      continue
    }
    for (const { source, startMs, inMs, outMs, muted } of track.clips) {
      const slotIndex = slotByNode.get(source.nodeId)!
      minDurationBySlot[slotIndex] = Math.max(minDurationBySlot[slotIndex]!, outMs)
      const timing = { slot: slotIndex + 1, startMs, inMs, outMs }
      if (track.kind === 'audio') audioClips.push({ audioTrack: number, ...timing, muted })
      else if (requiredSlots[slotIndex]!.mediaKind === 'image') clips.push({ videoTrack: number, ...timing, mediaKind: 'image' })
      else clips.push({ videoTrack: number, ...timing, muted })
    }
  }
  clips.sort((a, b) => a.startMs - b.startMs)
  audioClips.sort((a, b) => a.startMs - b.startMs || a.audioTrack - b.audioTrack || a.slot - b.slot || a.inMs - b.inMs || a.outMs - b.outMs || Number(a.muted) - Number(b.muted))
  subtitleCues.sort((a, b) => a.startMs - b.startMs || a.subtitleTrack - b.subtitleTrack)
  const slots = requiredSlots.map(({ label, mediaKind }, index): SequenceTemplateDiffSlot => mediaKind === 'image'
    ? { label, mediaKind }
    : { label, minDurationMs: minDurationBySlot[index]!, ...(mediaKind === 'audio' ? { mediaKind } : {}) })
  return { durationMs: editSequenceDurationMs(sequence), clips, slots, audioClips, subtitleCues }
}

function changedPositions<T extends object>(before: readonly T[], after: readonly T[]): SequenceTemplateChange<T>[] {
  const changes: SequenceTemplateChange<T>[] = []
  for (let index = 0; index < Math.max(before.length, after.length); index++) {
    const oldValue = before[index], newValue = after[index]
    // Both projections have fixed fields and key order. Portable object IDs are intentionally absent.
    if (JSON.stringify(oldValue) === JSON.stringify(newValue)) continue
    changes.push({ position: index + 1, ...(oldValue ? { before: oldValue } : {}), ...(newValue ? { after: newValue } : {}) })
  }
  return changes
}

/** Compare chronological positions within each track kind and ordered slot contracts, not asset identities. */
export function compareSequenceTemplateVersions(selected: StoredCanvasTemplateVersion, previous: StoredCanvasTemplateVersion | undefined): SequenceTemplateVersionDiff {
  const toVersion = selected.summary.version
  const range = { fromVersion: toVersion - 1, toVersion }
  if (!previous || selected.bundle.manifest.sequenceAv || previous.bundle.manifest.sequenceAv || !isSequenceWorkflowInstanceRecipe(previous.summary.requiredSlots)) return { ...range, status: 'unavailable' }
  const before = sequencePreview(previous), after = sequencePreview(selected)
  const audioClips = changedPositions(before.audioClips, after.audioClips)
  const subtitleCues = changedPositions(before.subtitleCues, after.subtitleCues)
  return {
    ...range,
    status: 'compared',
    durationMs: { before: before.durationMs, after: after.durationMs },
    clips: changedPositions(before.clips, after.clips),
    slots: changedPositions(before.slots, after.slots),
    ...(audioClips.length ? { audioClips } : {}),
    ...(subtitleCues.length ? { subtitleCues } : {}),
  }
}
