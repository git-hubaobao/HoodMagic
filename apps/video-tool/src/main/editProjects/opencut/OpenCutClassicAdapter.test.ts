import { createHash } from 'node:crypto'
import { DEFAULT_EDIT_TRANSFORM, type EditSequenceTrack } from '@hoodmagic/video-core'
import { expect, it } from 'vitest'
import type { EditProject } from '../../../shared/ipc/editProjects'
import { classicMediaProof, prepareClassicExchange } from './OpenCutClassicAdapter'

// Synthetic DTOs for policy tests only. Real media and upstream commands are in the opt-in suite.
const bytes = Buffer.from('fixture')
const contentHash = createHash('sha256').update(bytes).digest('hex')
const assetId = `${contentHash}.mp4`
const source = { assetId, contentHash, durationMs: 2000, nodeId: `edit-asset-${createHash('sha256').update(assetId).digest('hex')}` }
const clip = { id: 'clip', source, startMs: 0, inMs: 200, outMs: 1800, muted: false }
const main = { id: 'main', kind: 'video', clips: [clip] } as const
const proofs = [classicMediaProof(assetId, bytes)]
const date = '2026-01-01T00:00:00.000Z'
function project(...tracks: EditSequenceTrack[]): EditProject {
  const settings = { width: 320, height: 180, frameRate: { numerator: 25, denominator: 1 } }
  return { id: 'edit', name: 'Fixture', revision: 3, canUndo: true, canRedo: false, createdAt: date, updatedAt: date,
    assets: [{ id: assetId, kind: 'video', name: 'video.mp4', hasAudio: false, source }],
    sequence: { id: 'edit', version: 2, revision: 3, settings, tracks: tracks.length ? tracks : [main] } }
}
function fixture() {
  const native = project()
  const { document, media, planReturn } = prepareClassicExchange(native, proofs)
  const tracks = document.scenes[0]!.tracks
  const element = tracks.main.elements[0]!
  const trim = (duration: number) => {
    element.name += ' (left)'
    element.trimEnd += element.duration - duration
    element.duration = duration
    document.metadata.duration = duration
  }
  return { native, document, media, tracks, element, trim, planReturn, plan: () => planReturn(native, document, media, 'op') }
}

it('retains source identity and times, reverses visual stacking and discloses caption layout differences', () => {
  const native = project(main, { ...main, id: 'overlay', clips: [{ ...clip, id: 'other' }] },
    { id: 'text', kind: 'subtitle', clips: [], cues: [{ id: 'cue', text: '字\n幕', startMs: 201, endMs: 800 }] })
  const probe = prepareClassicExchange(native, proofs)
  const { tracks } = probe.document.scenes[0]!
  expect(tracks.main.elements[0]).toMatchObject({ mediaId: assetId, duration: 192000, trimStart: 24000, trimEnd: 24000, sourceDuration: 240000 })
  expect(tracks.overlay.map(t => t.id)).toEqual(['text', 'overlay'])
  expect(tracks.overlay[0]!.elements[0]).toMatchObject({ startTime: 24120, duration: 71880, params: { content: '字\n幕' } })
  expect(probe.warnings).toEqual(['caption_layout_not_equivalent'])
  expect(probe.planReturn(native, JSON.parse(JSON.stringify(probe.document)), probe.media, 'op')).toBeUndefined()
})

it('plans a single native revision-bound mute or out trim without mutating the project', () => {
  const a = fixture(), b = fixture()
  a.tracks.main.muted = true
  expect(a.plan()).toEqual({ type: 'timeline', editProjectId: 'edit', expectedRevision: 3, operationId: 'op', edit: { kind: 'track', trackId: 'main', muted: true } })
  b.trim(144000)
  expect(b.plan()).toEqual({ type: 'patch', editProjectId: 'edit', expectedRevision: 3, operationId: 'op', edits: [{ clipId: 'clip', outMs: 1400 }] })
  expect(b.native).toEqual(project())
})

it('rejects unverified, unbound or unsupported originals on projection', () => {
  const p = project()
  for (const bad of [[], [...proofs, ...proofs], [classicMediaProof(assetId, Buffer.from('different'))]])
    expect(() => prepareClassicExchange(p, bad)).toThrow(/media_inventory|original_missing_or_changed/)
  expect(() => prepareClassicExchange({ ...p, assets: [] }, [])).toThrow('unbound_source')
  expect(() => prepareClassicExchange({ ...p, assets: [{ ...p.assets![0]!, hasAudio: true }] }, proofs)).toThrow('embedded_audio')
  expect(() => prepareClassicExchange({ ...p, revision: 4 }, proofs)).toThrow('requires_native_v2')
})

it('does not flatten native semantics outside the tested mapping', () => {
  const reject = (tracks: EditSequenceTrack[], reason: string) => expect(() => prepareClassicExchange(project(...tracks), proofs)).toThrow(reason)
  for (const patch of [{ transform: { ...DEFAULT_EDIT_TRANSFORM, crop: { ...DEFAULT_EDIT_TRANSFORM.crop, left: .1 } } }, { gain: .5 }, { fadeOutMs: 250 }])
    reject([{ ...main, clips: [{ ...clip, ...patch }] }], 'clip_semantics')
  reject([{ ...main, locked: true }], 'track_flags')
  reject([{ ...main, clips: [{ ...clip, outMs: 1799 }] }], 'frame_boundary')
  reject([{ ...main, id: clip.id }], 'ambiguous_identity')
  reject([main, { id: 'sub', kind: 'subtitle', clips: [], cues: [{ id: 'cc', text: 'T', startMs: 0, endMs: 100,
    style: { size: .05, color: '#ff0000', align: 'left' } }] }], 'styled_caption')
})

it('rejects a stale session even at the same revision, changed bytes, metadata or missing media', () => {
  const { native, planReturn, document, media } = fixture()
  expect(() => planReturn({ ...native, name: 'changed' }, document, media, 'op')).toThrow('stale_project')
  expect(() => planReturn({ ...native, revision: 4 }, document, media, 'op')).toThrow('stale_project')
  for (const patch of [{ name: 'other.mp4' }, { size: 8 }, { sha256: 'a'.repeat(64) }, { duration: 20 }])
    expect(() => planReturn(native, document, [{ ...media[0]!, ...patch }], 'op')).toThrow('media_changed')
  expect(() => planReturn(native, document, [], 'op')).toThrow('media_changed')
  expect(() => planReturn(native, null, media, 'op')).toThrow('invalid_document')
})

const unsupported: Record<string, (f: ReturnType<typeof fixture>) => void> = {
  transition: f => { Object.assign(f.element, { transition: { kind: 'crossfade' } }) },
  retime: f => { Object.assign(f.element, { retime: { rate: 2 } }) },
  effects: f => { Object.assign(f.element, { effects: [{ type: 'blur' }] }) },
  schema: f => { Object.assign(f.document, { version: 32 }) },
  'sub-millisecond trim': f => f.trim(143999),
  'partial last frame': f => f.trim(143880),
  'trim without matching source interval': f => { f.trim(144000); f.element.trimEnd++ },
  'a second change next to a recognized mute': f => { f.tracks.main.muted = true; f.element.mediaId = 'another' },
  'two edits': f => { f.trim(144000); f.tracks.main.muted = true },
  'another scene': f => { f.document.scenes.push(f.document.scenes[0]!) },
}
it.each(Object.keys(unsupported))('rejects %s without a partial command', key => {
  const f = fixture()
  unsupported[key]!(f)
  expect(f.plan).toThrow(/invalid_document|unsupported_delta/)
})


function audioFixture() {
  const wav = Buffer.from('synthetic WAV identity')
  const sha256 = createHash('sha256').update(wav).digest('hex')
  const id = `${sha256}.wav`
  const audioSource = { assetId: id, contentHash: sha256, durationMs: 1400,
    nodeId: `edit-asset-${createHash('sha256').update(id).digest('hex')}` }
  const base = project(main, { id: 'sound', kind: 'audio', clips: [
    { id: 'tone', source: audioSource, startMs: 100, inMs: 200, outMs: 1100, muted: false },
  ] })
  const native: EditProject = { ...base, assets: [...base.assets!, { id, kind: 'audio', name: 'tone.wav', source: audioSource }] }
  const { document, media, planReturn } = prepareClassicExchange(native, [...proofs, classicMediaProof(id, wav)])
  const track = document.scenes[0]!.tracks.audio[0]!, element = track.elements[0]!
  const trim = (duration = 72000) => {
    element.trimEnd += element.duration - duration
    element.duration = duration
    element.name += ' (left)'
  }
  return { native, document, track, element, trim, plan: () => planReturn(native, document, media, 'audio-cut') }
}

it('maps one WAV left split to source out time, not timeline end or visible duration', () => {
  const f = audioFixture()
  expect(f.element).toMatchObject({ id: 'tone', startTime: 12000, trimStart: 24000, duration: 108000, trimEnd: 36000 })
  f.trim()
  expect(f.plan()).toEqual({ type: 'patch', editProjectId: 'edit', expectedRevision: 3, operationId: 'audio-cut',
    edits: [{ clipId: 'tone', outMs: 800 }] })
  expect(f.native.sequence.tracks[1]!.clips[0]).toMatchObject({ startMs: 100, inMs: 200, outMs: 1100 })
})

it.each(['sub-ms', 'trimStart', 'trimEnd', 'move', 'identity', 'mute', 'gain', 'second cut', 'duration'])('rejects WAV %s drift without a partial patch', change => {
  const f = audioFixture()
  f.trim(change === 'sub-ms' ? 71999 : 72000)
  switch (change) {
    case 'trimStart': f.element.trimStart += 120; break
    case 'trimEnd': f.element.trimEnd -= 120; break
    case 'move': f.element.startTime += 120; break
    case 'identity': f.element.id = 'other'; break
    case 'mute': f.track.muted = true; break
    case 'gain': f.element.params.volume = -6; break
    case 'second cut': f.document.scenes[0]!.tracks.main.elements[0]!.duration -= 120; break
    case 'duration': f.document.metadata.duration = 84000; break
  }
  expect(f.plan).toThrow('unsupported_delta')
})
