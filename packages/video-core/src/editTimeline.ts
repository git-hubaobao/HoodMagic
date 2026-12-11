import { sanitizeEditSequence, type EditSequence, type EditSequenceClip, type EditSequenceCue, type EditSequenceSource, type EditSequenceTrack } from './editSequence'
import { DEFAULT_EDIT_SETTINGS, EDIT_MAX_MS, editMs, editNumber, editSequenceClipEnd, isEditCueStyle, isEditSettings, isEditTransform,
  type EditPictureTransform, type EditSequenceSettings } from './editSequenceTiming'
import { hasExactKeys, isRecord } from './workflowSanitizerPrimitives'

export type EditTimelineIntent =
  | { kind: 'track'; trackId: string; trackKind?: EditSequenceTrack['kind']; index?: number; locked?: boolean; hidden?: boolean; muted?: boolean }
  | { kind: 'move'; ids: string[]; deltaMs: number; trackId?: string }
  | { kind: 'delete'; ids: string[]; ripple: boolean }
  | { kind: 'rangeDelete'; startMs: number; endMs: number; trackIds: string[]; ripple: boolean }
  | { kind: 'place'; assetId: string; trackId: string; startMs: number; mode: 'move' | 'insert' | 'overwrite' }
  | { kind: 'settings'; settings: EditSequenceSettings }
  | { kind: 'clip'; clipId: string; muted?: boolean; gain?: number; fadeInMs?: number; fadeOutMs?: number; transform?: EditPictureTransform }
  | { kind: 'detach'; clipId: string; trackId: string }
  | { kind: 'cue'; trackId: string; cueId: string; cue: Omit<EditSequenceCue, 'id'> | null }
  | { kind: 'duplicate'; ids: string[]; startMs: number }
export type EditTimelineAsset = { kind: 'image' | 'video' | 'audio'; source: EditSequenceSource; hasAudio?: boolean }
const id = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 256 && value.trim() === value && !/[\p{Cc}]/u.test(value)
const ids = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0 && value.length <= 1000 && value.every(id) && new Set(value).size === value.length
const bool = (value: unknown) => typeof value === 'boolean'
export function sanitizeEditTimelineIntent(value: unknown): EditTimelineIntent | undefined {
  if (!isRecord(value)) return undefined
  const keys = (required: string[], optional: string[] = []) => hasExactKeys(value, ['kind', ...required], optional)
  const opt = (key: string, check: (x: unknown) => boolean) => !Object.hasOwn(value, key) || check(value[key])
  let valid = false
  switch (value.kind) {
    case 'track': valid = keys(['trackId'], ['trackKind', 'index', 'locked', 'hidden', 'muted']) && id(value.trackId) &&
      opt('trackKind', k => k === 'video' || k === 'audio' || k === 'subtitle') && opt('index', i => Number.isInteger(i) && editNumber(i, 0, 31)) &&
      ['locked', 'hidden', 'muted'].every(key => opt(key, bool)); break
    case 'move': valid = keys(['ids', 'deltaMs'], ['trackId']) && ids(value.ids) && Number.isInteger(value.deltaMs) &&
      editNumber(value.deltaMs, -EDIT_MAX_MS, EDIT_MAX_MS) && opt('trackId', id); break
    case 'delete': valid = keys(['ids', 'ripple']) && ids(value.ids) && bool(value.ripple); break
    case 'rangeDelete': valid = keys(['startMs', 'endMs', 'trackIds', 'ripple']) && editMs(value.startMs) && editMs(value.endMs) &&
      value.startMs < value.endMs && ids(value.trackIds) && bool(value.ripple); break
    case 'place': valid = keys(['assetId', 'trackId', 'startMs', 'mode']) && id(value.assetId) && id(value.trackId) && editMs(value.startMs) &&
      (value.mode === 'move' || value.mode === 'insert' || value.mode === 'overwrite'); break
    case 'settings': valid = keys(['settings']) && isEditSettings(value.settings); break
    case 'clip': valid = keys(['clipId'], ['muted', 'gain', 'fadeInMs', 'fadeOutMs', 'transform']) && id(value.clipId) &&
      opt('muted', bool) && opt('gain', x => editNumber(x, 0, 1)) && opt('fadeInMs', editMs) && opt('fadeOutMs', editMs) && opt('transform', isEditTransform); break
    case 'detach': valid = keys(['clipId', 'trackId']) && id(value.clipId) && id(value.trackId); break
    case 'cue': valid = keys(['trackId', 'cueId', 'cue']) && id(value.trackId) && id(value.cueId) && (value.cue === null ||
      isRecord(value.cue) && hasExactKeys(value.cue, ['startMs', 'endMs', 'text'], ['style']) && editMs(value.cue.startMs) &&
      editMs(value.cue.endMs) && value.cue.startMs < value.cue.endMs && typeof value.cue.text === 'string' &&
      (!Object.hasOwn(value.cue, 'style') || isEditCueStyle(value.cue.style))); break
    case 'duplicate': valid = keys(['ids', 'startMs']) && ids(value.ids) && editMs(value.startMs); break
  }
  return valid ? value as EditTimelineIntent : undefined
}

const fail = (reason: string): never => { throw new Error(`edit_project_${reason}`) }
const unlocked = (track: EditSequenceTrack) => { if (track.locked) fail('track_locked') }

/** Reduces one authoritatively validated intent. The caller controls IDs, revisions and history. */
export function applyEditTimeline(sequence: EditSequence, edit: EditTimelineIntent, makeId: (key: string) => string,
  asset?: EditTimelineAsset): EditSequence {
  const original = sequence.tracks
  let tracks = [...original]
  let settings = sequence.settings ?? DEFAULT_EDIT_SETTINGS
  const trackFor = (trackId: string) => tracks.find(track => track.id === trackId) ?? fail('track_not_found')
  const itemFor = (clipId: string) => {
    for (const track of tracks) {
      const clip = track.clips.find(clip => clip.id === clipId)
      if (clip) return { track, clip }
    }
    return fail('clip_not_found')
  }
  const replace = (track: EditSequenceTrack, next: EditSequenceTrack) => { tracks[tracks.indexOf(track)] = next }
  const setClips = (track: EditSequenceTrack, clips: EditSequenceClip[]) => replace(track, { ...track, clips })
  const selection = (ids: string[]) => {
    const groupIds = new Set(ids.map(id => itemFor(id).clip.linkId).filter(Boolean))
    return new Set([...ids, ...tracks.flatMap(track => track.clips.filter(clip => clip.linkId && groupIds.has(clip.linkId)).map(clip => clip.id))])
  }
  const removeRange = (start: number, end: number, applies: (track: EditSequenceTrack) => boolean, ripple: boolean) => {
    tracks = tracks.map(track => {
      if (!applies(track)) return track
      let changed = false
      const span = end - start
      const clips = track.clips.flatMap(clip => {
        const tail = editSequenceClipEnd(clip)
        if (tail <= start || !ripple && clip.startMs >= end) return [clip]
        changed = true
        if (clip.startMs >= end) return [{ ...clip, startMs: clip.startMs - span }]
        if (start <= clip.startMs && tail <= end) return []
        if (clip.linkId) return fail('linked_cut_requires_detaching_group')
        const left = clip.startMs < start ? [{ ...clip, outMs: clip.inMs + start - clip.startMs }] : []
        const right = tail > end ? [{ ...clip, id: left.length ? makeId(`range:${clip.id}:${start}:${end}`) : clip.id,
          inMs: clip.inMs + end - clip.startMs, startMs: ripple ? start : end }] : []
        return [...left, ...right]
      })
      const cues = track.cues?.flatMap(cue => {
        if (cue.endMs <= start || !ripple && cue.startMs >= end) return [cue]
        changed = true
        if (cue.startMs >= end) return [{ ...cue, startMs: cue.startMs - span, endMs: cue.endMs - span }]
        const left = cue.startMs < start ? [{ ...cue, endMs: start }] : []
        const right = cue.endMs > end ? [{ ...cue, id: left.length ? makeId(`range:${cue.id}:${start}:${end}`) : cue.id,
          startMs: ripple ? start : end, endMs: ripple ? cue.endMs - span : cue.endMs }] : []
        return [...left, ...right]
      })
      if (!changed) return track
      unlocked(track)
      return { ...track, clips, ...(cues ? { cues } : {}) }
    })
  }
  switch (edit.kind) {
    case 'settings': settings = edit.settings; break
    case 'track': {
      const current = tracks.find(track => track.id === edit.trackId)
      if (current && edit.trackKind) fail('track_already_exists')
      const { trackId, trackKind, index, kind: _kind, ...flags } = edit
      const next = { ...(current ?? { id: trackId, kind: trackKind ?? fail('track_not_found'), clips: [] }), ...flags }
      if (current && index !== undefined) unlocked(current)
      if (current && index === undefined) replace(current, next)
      else {
        if (current) tracks.splice(tracks.indexOf(current), 1)
        tracks.splice(index ?? tracks.length, 0, next)
      }
      break
    }
    case 'move': {
      const selected = selection(edit.ids)
      const destination = edit.trackId === undefined ? undefined : trackFor(edit.trackId)
      const moves = new Map<string, EditSequenceClip[]>()
      for (const track of tracks) for (const clip of track.clips) {
        if (!selected.has(clip.id)) continue
        unlocked(track)
        const to = destination && edit.ids.includes(clip.id) ? destination : track
        unlocked(to)
        if (to.kind !== track.kind) fail('track_kind_mismatch')
        moves.set(to.id, [...moves.get(to.id) ?? [], { ...clip, startMs: clip.startMs + edit.deltaMs }])
      }
      tracks = tracks.map(track => ({ ...track, clips: [...track.clips.filter(clip => !selected.has(clip.id)), ...moves.get(track.id) ?? []] }))
      break
    }
    case 'delete': {
      const selected = selection(edit.ids)
      const ranges = [...selected].map(id => itemFor(id).clip).map(clip => [clip.startMs, editSequenceClipEnd(clip)] as const).sort((a, b) => a[0] - b[0])
      tracks = tracks.map(track => {
        const clips = track.clips.filter(clip => !selected.has(clip.id))
        if (clips.length === track.clips.length) return track
        unlocked(track)
        return { ...track, clips }
      })
      if (edit.ripple) {
        const merged: [number, number][] = []
        for (const [from, to] of ranges) {
          const last = merged.at(-1)
          if (last && last[1] >= from) last[1] = Math.max(last[1], to)
          else merged.push([from, to])
        }
        for (const [from, to] of merged.reverse()) removeRange(from, to, () => true, true)
      }
      break
    }
    case 'rangeDelete': {
      edit.trackIds.forEach(trackFor)
      removeRange(edit.startMs, edit.endMs, track => edit.ripple || edit.trackIds.includes(track.id), edit.ripple)
      break
    }
    case 'place': {
      const resolved = asset ?? fail('asset_unavailable')
      const track = trackFor(edit.trackId)
      unlocked(track)
      if (track.kind !== (resolved.kind === 'audio' ? 'audio' : 'video')) fail('track_kind_mismatch')
      const at = edit.startMs, length = resolved.kind === 'image' ? Math.min(3000, resolved.source.durationMs) : resolved.source.durationMs
      if (edit.mode === 'overwrite') removeRange(at, at + length, item => item.id === track.id, false)
      if (edit.mode === 'insert') tracks = tracks.map(item => {
        let changed = false
        const clips = item.clips.flatMap(clip => {
          if (editSequenceClipEnd(clip) <= at) return [clip]
          changed = true
          if (clip.startMs >= at) return [{ ...clip, startMs: clip.startMs + length }]
          if (clip.linkId) return fail('linked_cut_requires_detaching_group')
          const split = clip.inMs + at - clip.startMs
          return [{ ...clip, outMs: split }, { ...clip, id: makeId(`insert:${clip.id}`), inMs: split, startMs: at + length }]
        })
        const cues = item.cues?.flatMap(cue => {
          if (cue.endMs <= at) return [cue]
          changed = true
          if (cue.startMs >= at) return [{ ...cue, startMs: cue.startMs + length, endMs: cue.endMs + length }]
          return [{ ...cue, endMs: at }, { ...cue, id: makeId(`insert:${cue.id}`), startMs: at + length, endMs: cue.endMs + length }]
        })
        if (!changed) return item
        unlocked(item)
        return { ...item, clips, ...(cues ? { cues } : {}) }
      })
      const target = trackFor(edit.trackId)
      setClips(target, [...target.clips, { id: makeId('clip'), source: resolved.source, startMs: at, inMs: 0, outMs: length, muted: false }])
      break
    }
    case 'clip': {
      const { track, clip } = itemFor(edit.clipId)
      unlocked(track)
      const { clipId: _id, kind: _kind, ...fields } = edit
      setClips(track, track.clips.map(item => item === clip ? { ...clip, ...fields } : item))
      break
    }
    case 'detach': {
      const { track, clip } = itemFor(edit.clipId), to = trackFor(edit.trackId)
      unlocked(track); unlocked(to)
      if (track.kind !== 'video' || to.kind !== 'audio' || clip.linkId || clip.source.output || asset?.kind !== 'video' || asset.hasAudio === false)
        fail('detach_source_invalid')
      const { transform: _transform, ...audio } = clip
      const linkId = makeId('link')
      setClips(track, track.clips.map(item => item === clip ? { ...clip, muted: true, linkId } : item))
      setClips(to, [...to.clips, { ...audio, id: makeId('audio'), audioOnly: true, linkId }])
      break
    }
    case 'cue': {
      const track = trackFor(edit.trackId)
      unlocked(track)
      if (track.kind !== 'subtitle') fail('track_kind_mismatch')
      const cues = (track.cues ?? []).filter(cue => cue.id !== edit.cueId)
      if (edit.cue) cues.push({ ...edit.cue, id: edit.cueId })
      replace(track, { ...track, cues })
      break
    }
    case 'duplicate': {
      const selected = selection(edit.ids)
      const origin = Math.min(...[...selected].map(id => itemFor(id).clip.startMs))
      tracks = tracks.map(track => {
        const clips = track.clips.filter(clip => selected.has(clip.id))
        if (!clips.length) return track
        unlocked(track)
        return { ...track, clips: [...track.clips, ...clips.map(clip => ({ ...clip, id: makeId(`copy:${clip.id}`),
          startMs: edit.startMs + clip.startMs - origin, ...(clip.linkId ? { linkId: makeId(`copy-group:${clip.linkId}`) } : {}) }))] }
      })
      break
    }
  }
  const result: EditSequence = { ...sequence, version: 2, settings, revision: sequence.revision + 1, tracks }
  return sanitizeEditSequence(result) ?? fail('timeline_collision_or_invalid_range')
}
