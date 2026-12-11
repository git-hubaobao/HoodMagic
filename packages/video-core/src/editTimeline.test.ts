import { describe, expect, it } from 'vitest'
import { sanitizeEditSequence, type EditSequence, type EditSequenceClip } from './editSequence'
import { applyEditTimeline, sanitizeEditTimelineIntent, type EditTimelineIntent } from './editTimeline'
import { editSequenceFrameAt, editSequenceFrameTimeMs, evaluateEditSequence } from './editSequenceTiming'

const clip = (id: string, startMs: number, outMs = 5000): EditSequenceClip => ({ id, startMs, inMs: 0, outMs, muted: false,
  source: { nodeId: id, assetId: id, contentHash: 'a'.repeat(64), durationMs: outMs } })
const base: EditSequence = { id: 'legacy', revision: 7, tracks: [{ id: 'main', kind: 'video', clips: [clip('A', 0), clip('B', 5000)] }] }
const edit = (sequence: EditSequence, command: EditTimelineIntent, source?: EditSequenceClip) => applyEditTimeline(sequence, command,
  key => `id-${sequence.revision}-${key}`, source && { kind: 'video', hasAudio: true, source: source.source })

describe('versioned timeline editing', () => {
  it('converts absolute boundaries at 25, 30 and 30000/1001fps without accumulating a rounding error', () => {
    for (const rate of [{ numerator: 25, denominator: 1 }, { numerator: 30, denominator: 1 }, { numerator: 30000, denominator: 1001 }]) {
      const cut = Array.from({ length: 1001 }, (_, i) => editSequenceFrameAt(i * 71, rate))
      expect(cut.slice(1).reduce((total, frame, i) => total + frame - cut[i]!, 0)).toBe(editSequenceFrameAt(71_000, rate))
      expect(editSequenceFrameTimeMs(cut[1]!, rate)).toBeGreaterThanOrEqual(71)
    }
  })
  it('keeps a 30-frame gap or closes it and advances the following shot to frame 120', () => {
    for (const ripple of [false, true]) {
      const next = edit(base, { kind: 'rangeDelete', startMs: 2000, endMs: 3000, trackIds: ['main'], ripple })
      const rate = next.settings!.frameRate
      const [first, continuation, last] = next.tracks[0]!.clips
      expect(first).toMatchObject({ startMs: 0, inMs: 0, outMs: 2000 })
      expect(continuation).toMatchObject({ startMs: ripple ? 2000 : 3000, inMs: 3000, outMs: 5000 })
      expect(editSequenceFrameAt(last!.startMs, rate)).toBe(ripple ? 120 : 150)
      expect(editSequenceFrameAt(last!.startMs + last!.outMs, rate)).toBe(ripple ? 270 : 300)
      for (let frame = 60; frame < 90; frame++) expect(evaluateEditSequence(next, editSequenceFrameTimeMs(frame, rate)).pictures.length).toBe(ripple ? 1 : 0)
    }
    expect(base.tracks[0]!.clips).toHaveLength(2)
  })
  it('distinguishes explicit insert, overwrite and ordinary placement, and composes different tracks only', () => {
    const added = clip('inserted', 0, 1000)
    const place = { kind: 'place', assetId: 'inserted', trackId: 'main', startMs: 1000 } as const
    expect(() => edit(base, { ...place, mode: 'move' }, added)).toThrow(/collision/)
    const insert = edit(base, { ...place, mode: 'insert' }, added)
    expect(insert.tracks[0]!.clips.find(item => item.id === 'B')?.startMs).toBe(6000)
    expect(evaluateEditSequence(insert, 2100).pictures[0]?.sourceMs).toBe(1100)
    const overwrite = edit(base, { ...place, mode: 'overwrite' }, added)
    expect(overwrite.tracks[0]!.clips.find(item => item.id === 'B')?.startMs).toBe(5000)
    expect(evaluateEditSequence(overwrite, 2100).pictures[0]?.sourceMs).toBe(2100)
    const layers = edit(edit(base, { kind: 'track', trackId: 'layer', trackKind: 'video' }), { ...place, trackId: 'layer', mode: 'move' }, added)
    expect(sanitizeEditSequence({ ...layers, version: 3 })).toBeUndefined()
    expect(sanitizeEditSequence({ id: base.id, revision: 3, tracks: layers.tracks })).toBeUndefined()
    expect([999, 1000, 1999, 2000].map(ms => evaluateEditSequence(layers, ms).pictures.map(i => i.clip.source.assetId))).toEqual([
      ['A'], ['A', 'inserted'], ['A', 'inserted'], ['A'],
    ])
  })
  it('routes detached sound once, moves the group atomically and rejects a locked companion', () => {
    const withAudio = edit(base, { kind: 'track', trackId: 'sound', trackKind: 'audio' })
    const detached = edit(withAudio, { kind: 'detach', clipId: 'A', trackId: 'sound' }, base.tracks[0]!.clips[0])
    expect(evaluateEditSequence(detached, 0).audio.map(item => item.track.id)).toEqual(['sound'])
    expect(evaluateEditSequence(edit(detached, { kind: 'move', ids: ['A','B'], deltaMs: 100 }), 0).audio).toEqual([])
    const locked = edit(detached, { kind: 'track', trackId: 'sound', locked: true })
    expect(() => edit(locked, { kind: 'delete', ids: ['A'], ripple: false })).toThrow(/locked/)
    expect(() => edit(locked, { kind: 'move', ids: ['A','B'], deltaMs: 100 })).toThrow(/locked/)
    expect(sanitizeEditTimelineIntent({ kind: 'move', ids: ['A','A'], deltaMs: 10 })).toBeUndefined()
    expect(sanitizeEditTimelineIntent({ kind: 'place', trackId: 'main', source: base.tracks[0]!.clips[0]!.source })).toBeUndefined()
  })
})
