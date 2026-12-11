import { editMs, editNumber, isEditCueStyle, isEditSettings, isEditTransform, type EditCueStyle, type EditPictureTransform, type EditSequenceSettings } from './editSequenceTiming'
import { hasExactKeys, isNonBlankString, isRecord, isSafeIntegerAtLeast } from './workflowSanitizerPrimitives'

export type EditSequenceOutputPort = 'silentVideo' | 'separatedAudio'
export type EditSequenceOutputRef = Readonly<{ port: EditSequenceOutputPort; operationId: string }>
/** Documentary identity of an original verified during a portable project import. */
export type EditSequenceArchivedOrigin = Readonly<{
  packageId: string
  projectId: string
  workflowId: string
  nodeId: string
}>
export type EditSequenceSource = Readonly<{
  nodeId: string
  /** For named outputs this is the managed content ID, without a library asset. */
  assetId: string
  contentHash: string
  durationMs: number
  output?: EditSequenceOutputRef
  archive?: EditSequenceArchivedOrigin
}>
export const editSequenceSourceKey = (source: EditSequenceSource): string =>
  source.output ? JSON.stringify([source.nodeId, source.output.port, source.output.operationId,
    ...(source.archive ? [source.archive.packageId, source.archive.projectId, source.archive.workflowId, source.archive.nodeId] : [])])
    : JSON.stringify([source.nodeId])
export const editSequenceSourceKind = (port: EditSequenceOutputPort) => port === 'silentVideo' ? 'video' : 'audio'
export type EditSequenceOutputInsert = EditSequenceOutputRef & Readonly<{
  nodeId: string; clipId: string; trackId: string; startMs: number; inMs: number; outMs: number
}>
export type EditSequenceOutputAdopt = Readonly<{ clipId: string; operationId: string }>
/** Public intent. Main resolves the persisted operation into exact source facts. */
export type EditSequenceOutputIntent = Readonly<{ outputInsert: readonly EditSequenceOutputInsert[] }> |
  Readonly<{ outputAdopt: readonly EditSequenceOutputAdopt[] }>
export type EditSequenceClip = Readonly<{
  id: string
  source: EditSequenceSource
  startMs: number
  inMs: number
  outMs: number
  muted: boolean
  transform?: EditPictureTransform
  gain?: number
  fadeInMs?: number
  fadeOutMs?: number
  linkId?: string
  audioOnly?: true
}>
export type EditSequenceCue = Readonly<{ id: string; startMs: number; endMs: number; text: string; style?: EditCueStyle }>
export type EditSequenceTrack = Readonly<{
  id: string
  kind: 'video' | 'audio' | 'subtitle'
  clips: readonly EditSequenceClip[]
  cues?: readonly EditSequenceCue[]
  locked?: boolean
  hidden?: boolean
  muted?: boolean
}>
/** Timings are integer milliseconds; source and timeline intervals are half-open. */
export type EditSequence = Readonly<{ id: string; revision: number; tracks: readonly EditSequenceTrack[]; version?: 2; settings?: EditSequenceSettings }>

const editFields = ['startMs', 'inMs', 'outMs', 'muted'] as const
export type EditSequenceClipPatch = Readonly<{ clipId: string } & Partial<Pick<EditSequenceClip, typeof editFields[number]>>>

export type EditSequenceSplitPatch = Readonly<{ clipId: string; splitAtMs: number; newClipId: string }>
export type EditSequenceJoinPatch = Readonly<{ clipId: string; joinWithClipId: string }>
export type EditSequenceSubtitlePatch = Readonly<{
  subtitleTrackId: string
  /** Null removes the (text-only) track. An empty object represents a legacy empty track. */
  subtitle: Readonly<{ cues?: readonly EditSequenceCue[] }> | null
  insertAt?: number
}>
export type EditSequenceInsertPatch = Readonly<{ trackId: string; trackKind: 'video' | 'audio'; insertClip: EditSequenceClip; insertAt?: number }>
export type EditSequenceRemovePatch = Readonly<{ trackId: string; removeClipId: string; removeEmptyTrack?: boolean }>
type EditSequenceReplaceSourcePatch = Readonly<{ clipId: string; source: EditSequenceSource }>
export type EditSequenceBindingChange = EditSequenceInsertPatch | EditSequenceRemovePatch | EditSequenceReplaceSourcePatch
export type EditSequenceBindingPatch = Readonly<{ clipChanges: readonly EditSequenceBindingChange[] }>
export type EditSequencePatch = EditSequenceBindingPatch | EditSequenceClipPatch | EditSequenceSplitPatch | EditSequenceJoinPatch | EditSequenceSubtitlePatch | EditSequenceInsertPatch | EditSequenceRemovePatch

const maxClips = 1000
const maxTicks = 24 * 60 * 60 * 1000
const tick = editMs
const id = (value: unknown): value is string => isNonBlankString(value, 256) && value.trim() === value && !/[\p{Cc}]/u.test(value)
const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value)

const isPort = (port: unknown): port is EditSequenceOutputPort => port === 'silentVideo' || port === 'separatedAudio'
const validSource = (source: unknown): source is EditSequenceSource =>
  isRecord(source) && hasExactKeys(source, ['nodeId', 'assetId', 'contentHash', 'durationMs'], ['output', 'archive']) &&
  id(source.nodeId) && id(source.assetId) && hash(source.contentHash) && tick(source.durationMs) &&
  (!Object.hasOwn(source, 'output') || (isRecord(source.output) && hasExactKeys(source.output, ['port', 'operationId']) &&
    isPort(source.output.port) && id(source.output.operationId))) &&
  (!Object.hasOwn(source, 'archive') || (isRecord(source.output) && isRecord(source.archive) &&
    hasExactKeys(source.archive, ['packageId', 'projectId', 'workflowId', 'nodeId']) &&
    id(source.archive.packageId) && id(source.archive.projectId) && id(source.archive.workflowId) && id(source.archive.nodeId)))

export function sanitizeEditSequenceOutputIntent(value: unknown): readonly [EditSequenceOutputIntent] | undefined {
  if (!Array.isArray(value) || value.length !== 1 || !isRecord(value[0])) return undefined
  const intent = value[0]
  const inserting = hasExactKeys(intent, ['outputInsert'])
  if (!inserting && !hasExactKeys(intent, ['outputAdopt'])) return undefined
  const clips = inserting ? intent.outputInsert : intent.outputAdopt
  if (!Array.isArray(clips) || clips.length < 1 || clips.length > maxClips) return undefined
  const clipIds = new Set<string>()
  for (const clip of clips) {
    if (!isRecord(clip) || !id(clip.clipId) || !id(clip.operationId) || clipIds.has(clip.clipId)) return undefined
    if (inserting ? !hasExactKeys(clip, ['clipId', 'operationId', 'nodeId', 'port', 'trackId', 'startMs', 'inMs', 'outMs']) ||
        !id(clip.nodeId) || !isPort(clip.port) || !id(clip.trackId) || !tick(clip.startMs) || !tick(clip.inMs) ||
        !tick(clip.outMs) || clip.inMs >= clip.outMs || clip.startMs + clip.outMs - clip.inMs > maxTicks
      : !hasExactKeys(clip, ['clipId', 'operationId'])) return undefined
    clipIds.add(clip.clipId)
  }
  return value as unknown as readonly [EditSequenceOutputIntent]
}

function validCues(value: unknown, cueIds: Set<string>, v2 = false): value is readonly EditSequenceCue[] {
  if (!Array.isArray(value) || value.length + cueIds.size > maxClips) return false
  for (const cue of value) {
    if (!isRecord(cue) || !hasExactKeys(cue, ['id', 'startMs', 'endMs', 'text'], v2 ? ['style'] : []) ||
        Object.hasOwn(cue, 'style') && !isEditCueStyle(cue.style) || !id(cue.id) || cueIds.has(cue.id) ||
        !tick(cue.startMs) || !tick(cue.endMs) || cue.startMs >= cue.endMs ||
        typeof cue.text !== 'string' || cue.text.length > 500 || !cue.text.trim() || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(v2 ? cue.text.replace(/\n/g, '') : cue.text)) return false
    cueIds.add(cue.id)
  }
  const ordered = [...value].sort((a, b) => a.startMs - b.startMs)
  return ordered.every((cue, index) => index === 0 || ordered[index - 1]!.endMs <= cue.startMs)
}

const validClip = (clip: unknown, v2 = false): clip is EditSequenceClip => {
  if (!isRecord(clip) || !hasExactKeys(clip, ['id', 'source', ...editFields], v2 ? ['transform','gain','fadeInMs','fadeOutMs','linkId','audioOnly'] : []) || !id(clip.id) ||
      !tick(clip.startMs) || !tick(clip.inMs) || !tick(clip.outMs) || clip.inMs >= clip.outMs ||
      clip.startMs + clip.outMs - clip.inMs > maxTicks || typeof clip.muted !== 'boolean') return false
  if (['fadeInMs', 'fadeOutMs'].some(field => Object.hasOwn(clip, field) && !editMs(clip[field])) ||
      Object.hasOwn(clip, 'transform') && !isEditTransform(clip.transform) || Object.hasOwn(clip, 'gain') && !editNumber(clip.gain, 0, 1) ||
      Object.hasOwn(clip, 'linkId') && !id(clip.linkId) || Object.hasOwn(clip, 'audioOnly') && clip.audioOnly !== true) return false
  const source = clip.source
  return validSource(source) && source.durationMs >= clip.outMs
}

export function sanitizeEditSequence(value: unknown): EditSequence | undefined {
  if (!isRecord(value)) return undefined
  const v2 = value.version === 2
  if (!hasExactKeys(value, v2 ? ['id', 'revision', 'tracks', 'version', 'settings'] : ['id', 'revision', 'tracks']) ||
      v2 && !isEditSettings(value.settings) || !id(value.id) ||
      !isSafeIntegerAtLeast(value.revision, 0) || !Array.isArray(value.tracks) || value.tracks.length < 1 ||
      value.tracks.length > 32) return undefined
  const trackIds = new Set<string>()
  const clipIds = new Set<string>()
  const cueIds = new Set<string>()
  const sources = new Map<string, EditSequenceSource>()
  const pictureClips: EditSequenceClip[] = []
  const groups = new Map<string, { kind: EditSequenceTrack['kind']; clip: EditSequenceClip }[]>()
  const noCollision = (clips: EditSequenceClip[]) => [...clips].sort((a, b) => a.startMs - b.startMs).every((clip, i, sorted) =>
    i === 0 || clip.startMs >= sorted[i - 1]!.startMs + sorted[i - 1]!.outMs - sorted[i - 1]!.inMs)
  for (const track of value.tracks) {
    if (!isRecord(track) || !hasExactKeys(track, ['id', 'kind', 'clips'], v2 ? ['cues','locked','hidden','muted'] : ['cues']) || !id(track.id) || trackIds.has(track.id) ||
        (track.kind !== 'video' && track.kind !== 'audio' && track.kind !== 'subtitle') || !Array.isArray(track.clips) ||
        track.clips.length + clipIds.size > maxClips ||
        ['locked','hidden','muted'].some(field => Object.hasOwn(track, field) && typeof track[field] !== 'boolean') ||
        (v2 && track.kind === 'subtitle' && track.clips.length > 0) ||
        (Object.hasOwn(track, 'cues') && (track.kind !== 'subtitle' || track.clips.length > 0 || !validCues(track.cues, cueIds, v2)))) return undefined
    trackIds.add(track.id)
    for (const clip of track.clips) {
      if (!validClip(clip, v2) || clipIds.has(clip.id) || (clip.transform && track.kind !== 'video') || (clip.audioOnly && track.kind !== 'audio') ||
          (clip.source.output && editSequenceSourceKind(clip.source.output.port) !== track.kind)) return undefined
      clipIds.add(clip.id)
      const key = editSequenceSourceKey(clip.source)
      const source = sources.get(key)
      if (source && (source.assetId !== clip.source.assetId || source.contentHash !== clip.source.contentHash ||
          source.durationMs !== clip.source.durationMs)) return undefined
      sources.set(key, clip.source)
      if (!v2 && track.kind === 'video') pictureClips.push(clip)
      if (clip.linkId) groups.set(clip.linkId, [...groups.get(clip.linkId) ?? [], { kind: track.kind, clip }])
    }
    if (v2 && track.kind === 'video' && !noCollision(track.clips)) return undefined
  }
  if (!v2 && !noCollision(pictureClips)) return undefined
  for (const group of groups.values()) {
    const video = group.find(item => item.kind === 'video')?.clip
    const audio = group.find(item => item.kind === 'audio')?.clip
    if (group.length !== 2 || !video?.muted || !audio?.audioOnly || video.startMs !== audio.startMs || video.inMs !== audio.inMs ||
        video.outMs !== audio.outMs || editSequenceSourceKey(video.source) !== editSequenceSourceKey(audio.source)) return undefined
  }
  return value as unknown as EditSequence
}

export const editSequenceDurationMs = (sequence: EditSequence): number =>
  sequence.tracks.reduce((end, track) => track.clips.reduce((max, clip) =>
    Math.max(max, clip.startMs + clip.outMs - clip.inMs),
    track.cues?.reduce((max, cue) => Math.max(max, cue.endMs), end) ?? end), 0)

export function sanitizeEditSequencePatches(value: unknown): readonly EditSequenceClipPatch[] | undefined {
  if (!Array.isArray(value) || !value.length || value.length > maxClips) return undefined
  const seen = new Set<string>()
  for (const edit of value) {
    if (!isRecord(edit) || !hasExactKeys(edit, ['clipId'], editFields) || !id(edit.clipId) || seen.has(edit.clipId) ||
        Object.keys(edit).length < 2 || editFields.some(field => Object.hasOwn(edit, field) &&
          (field === 'muted' ? typeof edit[field] !== 'boolean' : !tick(edit[field])))) return undefined
    seen.add(edit.clipId)
  }
  return value
}

export function sanitizeEditSequenceCommandPatches(value: unknown): readonly EditSequencePatch[] | undefined {
  const fields = sanitizeEditSequencePatches(value)
  if (fields) return fields
  if (!Array.isArray(value) || !value.length || value.length > maxClips) return undefined
  if (value.length > 1) {
    const ids = new Set<string>()
    const split = isRecord(value[0]) && Object.hasOwn(value[0], 'splitAtMs')
    if (!value.every(edit => {
      if (!isRecord(edit) || !id(edit.clipId) || ids.has(edit.clipId)) return false
      if (split ? !hasExactKeys(edit, ['clipId', 'splitAtMs', 'newClipId']) || !id(edit.newClipId) ||
          edit.newClipId === edit.clipId || !tick(edit.splitAtMs)
        : !hasExactKeys(edit, ['clipId', 'joinWithClipId']) || !id(edit.joinWithClipId) || edit.joinWithClipId === edit.clipId) return false
      ids.add(edit.clipId)
      return true
    })) return undefined
    return value as readonly (EditSequenceSplitPatch | EditSequenceJoinPatch)[]
  }
  const edit: unknown = value[0]
  if (!isRecord(edit)) return undefined
  if (hasExactKeys(edit, ['subtitleTrackId', 'subtitle'], ['insertAt']) && id(edit.subtitleTrackId) &&
      (!Object.hasOwn(edit, 'insertAt') || isSafeIntegerAtLeast(edit.insertAt, 0)) &&
      (edit.subtitle === null || (isRecord(edit.subtitle) && hasExactKeys(edit.subtitle, [], ['cues']) &&
        (!Object.hasOwn(edit.subtitle, 'cues') || validCues(edit.subtitle.cues, new Set())))))
    return [edit as EditSequenceSubtitlePatch]
  if (hasExactKeys(edit, ['trackId', 'trackKind', 'insertClip'], ['insertAt']) && id(edit.trackId) &&
      (edit.trackKind === 'video' || edit.trackKind === 'audio') && validClip(edit.insertClip) &&
      (!Object.hasOwn(edit, 'insertAt') || isSafeIntegerAtLeast(edit.insertAt, 0))) return [edit as EditSequenceInsertPatch]
  if (hasExactKeys(edit, ['trackId', 'removeClipId'], ['removeEmptyTrack']) && id(edit.trackId) && id(edit.removeClipId) &&
      (!Object.hasOwn(edit, 'removeEmptyTrack') || typeof edit.removeEmptyTrack === 'boolean')) return [edit as EditSequenceRemovePatch]
  if (hasExactKeys(edit, ['clipChanges']) && Array.isArray(edit.clipChanges) && edit.clipChanges.length &&
      edit.clipChanges.length <= maxClips && edit.clipChanges.every(change => {
        if (!isRecord(change)) return false
        if (hasExactKeys(change, ['clipId', 'source'])) return id(change.clipId) && validSource(change.source) && Boolean(change.source.output)
        if (!Object.hasOwn(change, 'trackId')) return false
        return Boolean(sanitizeEditSequenceCommandPatches([change]))
      })) return [edit as EditSequenceBindingPatch]
  if (!id(edit.clipId)) return undefined
  if (hasExactKeys(edit, ['clipId', 'splitAtMs', 'newClipId']) && tick(edit.splitAtMs) && id(edit.newClipId) && edit.newClipId !== edit.clipId)
    return [{ clipId: edit.clipId, splitAtMs: edit.splitAtMs, newClipId: edit.newClipId }]
  if (hasExactKeys(edit, ['clipId', 'joinWithClipId']) && id(edit.joinWithClipId) && edit.joinWithClipId !== edit.clipId)
    return [{ clipId: edit.clipId, joinWithClipId: edit.joinWithClipId }]
  return undefined
}

function patchClipStructure(sequence: EditSequence, edit: EditSequenceSplitPatch | EditSequenceJoinPatch) {
  const fail = () => new Error(`sequence_clip_range_invalid: ${edit.clipId}`)
  const track = sequence.tracks.find(item => item.clips.some(clip => clip.id === edit.clipId))
  const left = track?.clips.find(clip => clip.id === edit.clipId)
  if (!track || !left || track.kind === 'subtitle') throw fail()
  let clips: readonly EditSequenceClip[]
  let inverse: EditSequenceSplitPatch | EditSequenceJoinPatch
  if ('splitAtMs' in edit) {
    const position = edit.splitAtMs - left.startMs + left.inMs
    if (position <= left.inMs || position >= left.outMs) throw fail()
    const right = { ...left, id: edit.newClipId, startMs: edit.splitAtMs, inMs: position }
    clips = track.clips.flatMap(clip => clip.id === left.id ? [{ ...left, outMs: position }, right] : [clip])
    inverse = { clipId: left.id, joinWithClipId: right.id }
  } else {
    const right = track.clips[track.clips.indexOf(left) + 1]
    if (right?.id !== edit.joinWithClipId || right.startMs !== left.startMs + left.outMs - left.inMs ||
        right.inMs !== left.outMs || editSequenceSourceKey(right.source) !== editSequenceSourceKey(left.source) || right.muted !== left.muted) throw fail()
    clips = track.clips.flatMap(clip => clip.id === left.id ? [{ ...left, outMs: right.outMs }] : clip.id === right.id ? [] : [clip])
    inverse = { clipId: left.id, splitAtMs: right.startMs, newClipId: right.id }
  }
  const next = { ...sequence, revision: sequence.revision + 1, tracks: sequence.tracks.map(item => item === track ? { ...track, clips } : item) }
  if (!sanitizeEditSequence(next)) throw fail()
  return { sequence: next, inverse: [inverse] }
}

function patchTrackClip(sequence: EditSequence, edit: EditSequenceInsertPatch | EditSequenceRemovePatch) {
  const fail = () => new Error(`sequence_track_clip_invalid: ${edit.trackId}`)
  const index = sequence.tracks.findIndex(track => track.id === edit.trackId)
  const tracks = [...sequence.tracks]
  const track = tracks[index]
  let inverse: EditSequenceInsertPatch | EditSequenceRemovePatch
  if ('insertClip' in edit) {
    if (track && track.kind !== edit.trackKind) throw fail()
    const clips = [...(track?.clips ?? [])]
    const insertAt = edit.insertAt ?? clips.length
    if (insertAt > clips.length) throw fail()
    clips.splice(insertAt, 0, edit.insertClip)
    tracks.splice(track ? index : tracks.length, track ? 1 : 0, { ...track, id: edit.trackId, kind: edit.trackKind, clips })
    inverse = { trackId: edit.trackId, removeClipId: edit.insertClip.id, ...(!track ? { removeEmptyTrack: true } : {}) }
  } else {
    if (!track || track.kind === 'subtitle') throw fail()
    const insertAt = track.clips.findIndex(clip => clip.id === edit.removeClipId)
    if (insertAt < 0) throw fail()
    const clips = [...track.clips]
    const [insertClip] = clips.splice(insertAt, 1)
    if (edit.removeEmptyTrack && (clips.length || index !== tracks.length - 1)) throw fail()
    if (edit.removeEmptyTrack) tracks.splice(index, 1)
    else tracks[index] = { ...track, clips }
    inverse = { trackId: edit.trackId, trackKind: track.kind, insertClip: insertClip!, insertAt }
  }
  const next = { ...sequence, revision: sequence.revision + 1, tracks }
  if (!sanitizeEditSequence(next)) throw fail()
  return { sequence: next, inverse: [inverse] }
}

function patchSubtitleTrack(sequence: EditSequence, edit: EditSequenceSubtitlePatch) {
  const index = sequence.tracks.findIndex(track => track.id === edit.subtitleTrackId)
  const previous = sequence.tracks[index]
  if ((previous && (previous.kind !== 'subtitle' || previous.clips.length)) ||
      (!previous && edit.subtitle === null) ||
      (edit.insertAt !== undefined && (previous || edit.subtitle === null || edit.insertAt > sequence.tracks.length)))
    throw new Error(`sequence_subtitle_track_invalid: ${edit.subtitleTrackId}`)
  const tracks = [...sequence.tracks]
  if (edit.subtitle === null) tracks.splice(index, 1)
  const { cues: _priorCues, ...priorFlags } = previous ?? {}
  if (edit.subtitle !== null) tracks.splice(previous ? index : edit.insertAt ?? tracks.length, previous ? 1 : 0, {
    ...priorFlags, id: edit.subtitleTrackId, kind: 'subtitle', clips: [], ...edit.subtitle,
  })
  const next = { ...sequence, revision: sequence.revision + 1, tracks }
  if (!sanitizeEditSequence(next)) throw new Error(`sequence_subtitle_track_invalid: ${edit.subtitleTrackId}`)
  const inverse: EditSequenceSubtitlePatch = {
    subtitleTrackId: edit.subtitleTrackId, subtitle: previous ? previous.cues ? { cues: previous.cues } : {} : null,
    ...(previous && edit.subtitle === null ? { insertAt: index } : {}),
  }
  return { sequence: next, inverse: [inverse] }
}

export function patchEditSequence(sequence: EditSequence, expectedRevision: number, edits: unknown): {
  sequence: EditSequence
  inverse: readonly EditSequencePatch[]
} {
  if (sequence.revision !== expectedRevision || !Number.isSafeInteger(sequence.revision + 1))
    throw new Error(`sequence_revision_conflict: ${sequence.id} expected ${expectedRevision}, current ${sequence.revision}`)
  const command = sanitizeEditSequenceCommandPatches(edits)
  if (!command) throw new Error('sequence_patch_invalid')
  const first = command[0]!
  if (command.length > 1 && ('splitAtMs' in first || 'joinWithClipId' in first)) {
    let next = sequence
    const inverse: EditSequencePatch[] = []
    for (const item of command as readonly (EditSequenceSplitPatch | EditSequenceJoinPatch)[]) {
      const result = patchClipStructure(next, item)
      next = { ...result.sequence, revision: sequence.revision }
      inverse.unshift(...result.inverse)
    }
    return { sequence: { ...next, revision: sequence.revision + 1 }, inverse }
  }
  if ('clipChanges' in first) {
    let next = sequence
    const inverse: EditSequenceBindingChange[] = []
    for (const change of first.clipChanges) {
      if ('trackId' in change) {
        const result = patchTrackClip(next, change)
        next = { ...result.sequence, revision: sequence.revision }
        inverse.unshift(...result.inverse)
        continue
      }
      const prior = next.tracks.flatMap(track => track.clips).find(clip => clip.id === change.clipId)
      if (!prior?.source.output || !change.source.output || prior.source.nodeId !== change.source.nodeId ||
          prior.source.output.port !== change.source.output.port)
        throw new Error(`sequence_output_source_conflict: ${change.clipId}`)
      if (prior.outMs > change.source.durationMs) throw new Error(`sequence_output_too_short: ${change.clipId} requires ${prior.outMs} ms, available ${change.source.durationMs} ms`)
      next = { ...next, tracks: next.tracks.map(track => ({ ...track, clips: track.clips.map(clip =>
        clip === prior ? { ...clip, source: change.source } : clip) })) }
      inverse.unshift({ clipId: prior.id, source: prior.source })
    }
    const edited = { ...next, revision: sequence.revision + 1 }
    if (!sanitizeEditSequence(edited)) throw new Error('sequence_output_patch_invalid')
    return { sequence: edited, inverse: [{ clipChanges: inverse }] }
  }
  if ('trackId' in first) return patchTrackClip(sequence, first)
  if ('subtitleTrackId' in first) return patchSubtitleTrack(sequence, first)
  if ('splitAtMs' in first || 'joinWithClipId' in first) return patchClipStructure(sequence, first)
  const parsed = command as readonly EditSequenceClipPatch[]
  const patches = new Map(parsed.map(edit => [edit.clipId, edit]))
  const inverse: EditSequenceClipPatch[] = []
  const next = { ...sequence, revision: sequence.revision + 1, tracks: sequence.tracks.map(track => ({
    ...track, clips: track.clips.map(clip => {
      const edit = patches.get(clip.id)
      if (!edit) return clip
      const { clipId, ...changes } = edit
      inverse.push({ clipId, ...Object.fromEntries(Object.keys(changes).map(key => [key, clip[key as typeof editFields[number]]])) })
      patches.delete(clip.id)
      return { ...clip, ...changes }
    }),
  })) }
  if (patches.size) throw new Error(`sequence_clip_missing: ${[...patches.keys()].join(', ')}`)
  if (!sanitizeEditSequence(next)) throw new Error(`sequence_clip_range_invalid: ${parsed.map(edit => edit.clipId).join(', ')}`)
  return { sequence: next, inverse }
}
