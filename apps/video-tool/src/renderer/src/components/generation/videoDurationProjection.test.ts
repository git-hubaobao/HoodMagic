import { describe, expect, it } from 'vitest'
import { getVideoModelInputRules } from '@hoodmagic/video-core'
import { isVideoDurationValid } from './VideoDurationPicker'
import { projectVideoDurationCapabilities, videoInputSeconds } from './videoDurationProjection'

describe('shared Chat/Canvas output duration projection', () => {
  const wan = {durationMin: 2, durationMax: 30, allowSmartDuration: true, inputRules: getVideoModelInputRules('wan3.0-video')}
  it('deducts actual input video duration from Wan output budget without altering the saved value', () => {
    const capability = projectVideoDurationCapabilities(wan, 'extend', [12.2, 3])
    expect(capability.durationMax).toBe(14)
    expect(isVideoDurationValid(14, capability)).toBe(true)
    expect(isVideoDurationValid(15, capability)).toBe(false)
    expect(wan.durationMax).toBe(30)
  })
  it('applies the same measured input budget to ordinary reference generation', () => {
    const capability = projectVideoDurationCapabilities(wan, 'reference', [8, 7.2])
    expect(capability.durationMax).toBe(14)
    expect(isVideoDurationValid(15, capability)).toBe(false)
    expect(isVideoDurationValid(5, projectVideoDurationCapabilities(wan, 'reference', [undefined]))).toBe(false)
    expect(projectVideoDurationCapabilities(wan, 'text_only', []).durationMax).toBe(30)
  })
  it('keeps Seedance output duration separate from input duration and preserves auto semantics', () => {
    const capability = projectVideoDurationCapabilities({...wan, inputRules: getVideoModelInputRules('doubao-seedance-2-5-260628')}, 'extend', [12.2])
    expect(capability.durationMax).toBe(30)
    expect(isVideoDurationValid(-1, capability)).toBe(true)
  })
  it('keeps an unknown source budget unavailable without inventing a bound or changing the draft', () => {
    const capability = projectVideoDurationCapabilities(wan, 'extend', [undefined])
    expect(capability.durationMax).toBe(30)
    expect(isVideoDurationValid(5, capability)).toBe(false)
    expect(isVideoDurationValid(-1, capability)).toBe(false)
  })
  it('rejects exhausted ranges and nonfinite facts', () => {
    const capability = projectVideoDurationCapabilities(wan, 'extend', [29])
    expect(isVideoDurationValid(2, capability)).toBe(false)
    expect(videoInputSeconds({durationSeconds: Number.NaN})).toBeUndefined()
    expect(videoInputSeconds({durationSeconds: 12.3})).toBe(12.3)
  })
})
