import { applyEditTimeline, DEFAULT_EDIT_SETTINGS, editSequenceSourceKey, patchEditSequence, sanitizeEditTimelineIntent,
  type EditSequence, type EditSequenceClipPatch, type EditTimelineIntent } from '@hoodmagic/video-core'
import type { EditProjectAssetReference } from '../../shared/ipc/editProjectAssets'
import type { EditProject } from '../../shared/ipc/editProjects'
import { creativeFingerprint } from '../creative/CreativeStore'
import type { StoredProject } from './EditProjectService'

type Mix = { muted?: boolean; gain?: number; fadeInMs?: number; fadeOutMs?: number }
export type EditAssembly = {
  editProjectId: string; expectedRevision: number; width?: number; height?: number; fps?: number
  clips: (Mix & { contentId: string; startMs: number; inMs?: number; outMs?: number; track?: number })[]
  subtitles?: { startMs: number; endMs: number; text: string }[]
}

export const assemblySelection = (input: EditAssembly, canvas: EditProject['canvas']) =>
  creativeFingerprint([input, canvas ?? null])

export function checkEditSourceCount(sequence: EditSequence) {
  const sources = sequence.tracks.flatMap(track => track.clips.map(clip => editSequenceSourceKey(clip.source)))
  if (new Set(sources).size > 32) throw new Error('editing_precompose_required')
}

/** Build the entire batch in memory. Store ordinary native commands for portable
 * archives and one timeline snapshot for undo. Never place an unverified source. */
export function compileEditAssembly(project: EditProject, input: EditAssembly, key: string, selected: readonly EditProjectAssetReference[]) {
  const sources = new Map(selected.map(asset => [asset.id, asset]))
  const assets = new Map((project.assets ?? []).map(asset => [asset.id, asset]))
  for (const asset of selected) {
    const prior = assets.get(asset.id)
    if (prior && creativeFingerprint(prior.source) !== creativeFingerprint(asset.source)) throw new Error('editing_asset_changed')
    if (!prior) assets.set(asset.id, asset)
  }
  if (assets.size > 1000) throw new Error('edit_project_asset_limit')
  const initial = project.sequence.settings ?? DEFAULT_EDIT_SETTINGS
  let sequence = project.sequence
  const steps: StoredProject['operations'] = []
  const opId = () => key + ':' + steps.length
  function record(command: Record<string, unknown>, next: EditSequence) {
    const operationId = opId(), editProjectId = project.id
    const fingerprint = { editProjectId, operationId, expectedRevision: sequence.revision, ...command }
    steps.push({ fingerprint, receipt: { editProjectId, operationId, resultingRevision: next.revision } })
    sequence = next
  }
  function apply(edit: EditTimelineIntent, asset?: EditProjectAssetReference) {
    const checked = sanitizeEditTimelineIntent(edit)
    if (!checked) throw new Error('editing_invalid_timeline')
    const createId = (kind: string) => 'edit-' + creativeFingerprint([project.id, opId(), kind])
    record({ type: 'timeline', edit: checked }, applyEditTimeline(sequence, checked, createId, asset))
    return createId
  }
  apply({ kind: 'settings', settings: { width: input.width ?? initial.width, height: input.height ?? initial.height,
    frameRate: input.fps ? { numerator: input.fps, denominator: 1 } : initial.frameRate } })
  record({ type: 'importAssets', selection: assemblySelection(input, project.canvas) }, { ...sequence, revision: sequence.revision + 1 })
  const trackId = (kind: 'video' | 'audio' | 'subtitle', index: number) => {
    const current = sequence.tracks.filter(track => track.kind === kind)[index]
    if (current) {
      if (current.locked || current.hidden || current.muted) throw new Error('editing_track_not_writable')
      return current.id
    }
    if (index > sequence.tracks.filter(track => track.kind === kind).length) throw new Error('editing_track_gap')
    const trackId = 'track-' + creativeFingerprint([key, kind, index])
    apply({ kind: 'track', trackId, trackKind: kind })
    return trackId
  }
  const clips = [...input.clips].sort((a, b) => (a.track ?? 0) - (b.track ?? 0) || a.startMs - b.startMs)
  for (const { contentId, startMs, track = 0, inMs = 0, outMs, ...mix } of clips) {
    const asset = sources.get(contentId)
    if (!asset) throw new Error('editing_source_missing')
    const lane = trackId(asset.kind === 'audio' ? 'audio' : 'video', track)
    const clipId = 'edit-' + creativeFingerprint([project.id, opId(), 'clip'])
    apply({ kind: 'place', assetId: asset.id, trackId: lane, startMs, mode: 'move' }, asset)
    if (inMs || outMs !== undefined) {
      const edits: EditSequenceClipPatch[] = [{ clipId, inMs, ...(outMs !== undefined ? { outMs } : {}) }]
      record({ type: 'patch', edits }, patchEditSequence(sequence, sequence.revision, edits).sequence)
    }
    if (Object.keys(mix).length) apply({ kind: 'clip', clipId, ...mix })
  }
  for (const cue of input.subtitles ?? []) {
    apply({ kind: 'cue', trackId: trackId('subtitle', 0), cueId: 'cue-' + creativeFingerprint([key, steps.length]), cue })
  }
  checkEditSourceCount(sequence)
  return { steps, sequence, assets: [...assets.values()] }
}
