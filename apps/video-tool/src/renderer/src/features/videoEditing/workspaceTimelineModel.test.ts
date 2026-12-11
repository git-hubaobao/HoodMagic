import { describe, expect, it } from 'vitest'
import { containingFrame, editBoundaryAtCursor, frameAt, framePresentationTime, frameTime, msPerFrame, snapTime } from './workspaceTimelineModel'
import { trimmedWaveform } from './TimelineWaveform'

describe('workspace timeline', () => {
  it('steps by absolute project frame indexes at integer and fractional frame rates', () => {
    for (const rate of [{ numerator: 25, denominator: 1 }, { numerator: 30, denominator: 1 }, { numerator: 30000, denominator: 1001 }]) {
      const frame = msPerFrame(rate)
      let clock = 0
      for (let index = 1; index <= 120; index++) clock = frameTime(frameAt(clock, frame) + 1, frame)
      expect(clock).toBe(Math.floor(120 * frame + 1e-7))
      expect(Math.ceil(frameTime(2, frame) / frame)).toBe(2)
      expect(containingFrame(framePresentationTime(2, frame), frame)).toBe(2)
      expect(editBoundaryAtCursor(framePresentationTime(2, frame), 1000, frame)).toBe(frameTime(2, frame))
    }
  })
  it('snaps to nearby edit edges without rounding away an exact legacy edge', () => {
    expect(snapTime(1006, [1004, 1025], 8, 1000 / 30)).toBe(1004)
    expect(snapTime(1045, [1004, 1025], 8, 1000 / 30)).toBe(1033)
  })
  it('maps trimmed source intervals and retains the maximum when reducing waveform bins', () => {
    const source = { durationMs: 4000, assetId: 'asset', nodeId: 'node', contentHash: 'x' }
    expect(trimmedWaveform([0.1, 0.8, 0.2, 1], { inMs: 1000, outMs: 3000, source })).toEqual([0.8, 0.2])
    expect(trimmedWaveform([0.1, 0.8, 0.2, 1], { inMs: 1000, outMs: 3000, source }, 1)).toEqual([0.8])
  })
})
