import { describe, expect, it } from 'vitest'
import {
  isProjectedVideoDurationValid,
  projectVideoParameters,
  type VideoParameterCapabilities,
  videoParameterSummary,
} from './videoParameterProjection'

const capabilities: VideoParameterCapabilities = {
  supportedRatios: ['adaptive', '16:9', '9:16'],
  supportedResolutions: ['720p', '1080p'],
  durationMin: 4,
  durationMax: 12,
  durationStep: 1,
  allowSmartDuration: true,
}
const values = { aspectRatio: '9:16', resolution: '720p', duration: 5 } as const

describe('actual video parameter projection', () => {
  it('keeps actual complete intent independent of unrelated missing fields and preserves its marker', () => {
    const missing = Object.freeze(['generateAudio', 'watermark', 'referenceImages'])
    const projection = projectVideoParameters(Object.freeze(values), capabilities, 'text_only', missing)
    expect(projection).toMatchObject({ ...values, pendingFields: [], needsConfiguration: false })
    expect(videoParameterSummary(projection, 'text_only')).toBe('9:16 · 720P · 5秒')
    expect(missing).toEqual(['generateAudio', 'watermark', 'referenceImages'])
  })

  it('does not promote the structural ratio/resolution/duration placeholders to recovered history', () => {
    const missing = Object.freeze(['ratio', 'resolution', 'duration'])
    const placeholder = Object.freeze({ aspectRatio: 'adaptive', resolution: '720p', duration: -1 } as const)
    const projection = projectVideoParameters(placeholder, capabilities, 'text_only', missing)
    expect(projection).toMatchObject({
      aspectRatio: undefined,
      resolution: undefined,
      duration: undefined,
      pendingFields: ['ratio', 'resolution', 'duration'],
      needsConfiguration: true,
    })
    expect(videoParameterSummary(projection)).toBe('比例待选 · 分辨率待选 · 时长待选')
    expect(placeholder).toEqual({ aspectRatio: 'adaptive', resolution: '720p', duration: -1 })
    expect(missing).toEqual(['ratio', 'resolution', 'duration'])
  })

  it('represents actual absence without filling a current draft default', () => {
    expect(videoParameterSummary(projectVideoParameters({}, capabilities))).toBe('比例待选 · 分辨率待选 · 时长待选')
  })

  it('keeps known values visible when the historical model is unavailable; that is not permission to submit', () => {
    expect(videoParameterSummary(projectVideoParameters(values, {}, 'text_only', ['modelConfigId']))).toBe(
      '9:16 · 720P · 5秒',
    )
  })

  it('does not normalize unsupported recorded values into the first supported option', () => {
    const projection = projectVideoParameters(
      { aspectRatio: '1:1', resolution: '4k', duration: 20 },
      capabilities,
      'text_only',
    )
    expect(projection.pendingFields).toEqual(['ratio', 'resolution', 'duration'])
    expect(videoParameterSummary(projection)).toBe('比例待选 · 分辨率待选 · 时长待选')
  })

  it.each(['first_frame', 'first_last_frame', 'edit', 'extend'] as const)(
    'keeps a recorded adaptive ratio legal for source-following %s without inventing historical intent',
    (operation) => {
      const sourceCapabilities: VideoParameterCapabilities = {
        ...capabilities,
        supportedRatios: ['adaptive', '16:9', '9:16'],
        inputRules: { frameRatioAdaptive: true, operationRatioFollowsSource: { edit: true, extend: true } },
      }
      const automatic = projectVideoParameters({ ...values, aspectRatio: 'adaptive' }, sourceCapabilities, operation)
      expect(automatic.aspectRatio).toBe('adaptive')
      expect(automatic.pendingFields).not.toContain('ratio')
      expect(projectVideoParameters(values, sourceCapabilities, operation).aspectRatio).toBeUndefined()
      expect(
        projectVideoParameters({ ...values, aspectRatio: 'adaptive' }, sourceCapabilities, operation, ['ratio'])
          .aspectRatio,
      ).toBeUndefined()
    },
  )

  it('does not claim automatic text ratio is legal when the mode-specific capability forbids it', () => {
    expect(
      projectVideoParameters(
        { ...values, aspectRatio: 'adaptive' },
        { ...capabilities, inputRules: { textRatioAdaptive: false } },
        'text_only',
      ).aspectRatio,
    ).toBeUndefined()
  })

  it('preserves the exact edit source-duration sentinel instead of concealing a numeric conflict', () => {
    const sourceCapabilities = { ...capabilities, inputRules: { editDurationFollowsSource: true } }
    expect(projectVideoParameters({ ...values, duration: -1 }, sourceCapabilities, 'edit').duration).toBe(-1)
    expect(projectVideoParameters(values, sourceCapabilities, 'edit').duration).toBeUndefined()
    expect(
      projectVideoParameters({ ...values, duration: -1 }, sourceCapabilities, 'edit', ['duration']).duration,
    ).toBeUndefined()
  })

  it.each([
    { duration: 5, valid: true },
    { duration: -1, valid: true },
    { duration: 0, valid: false },
    { duration: 3, valid: false },
    { duration: 13, valid: false },
    { duration: 5.5, valid: false },
    { duration: Number.NaN, valid: false },
    { duration: Number.POSITIVE_INFINITY, valid: false },
  ])('keeps duration=$duration consistent with the existing integer submission contract', ({ duration, valid }) => {
    expect(isProjectedVideoDurationValid(duration, capabilities)).toBe(valid)
  })

  it('keeps unsupported automatic, unavailable input facts and duration steps blocked', () => {
    expect(isProjectedVideoDurationValid(-1, { ...capabilities, allowSmartDuration: false })).toBe(false)
    expect(isProjectedVideoDurationValid(5, { ...capabilities, inputFactsReady: false })).toBe(false)
    expect(isProjectedVideoDurationValid(5, { ...capabilities, durationStep: 2 })).toBe(false)
    expect(isProjectedVideoDurationValid(6, { ...capabilities, durationStep: 2 })).toBe(true)
  })

  it('does not let source-following policy bypass Main model admission for adaptive ratio or duration', () => {
    const projection = projectVideoParameters(
      { ...values, aspectRatio: 'adaptive', duration: -1 },
      {
        ...capabilities,
        supportedRatios: ['16:9'],
        allowSmartDuration: false,
        inputRules: { operationRatioFollowsSource: { edit: true }, editDurationFollowsSource: true },
      },
      'edit',
    )
    expect(projection.aspectRatio).toBeUndefined()
    expect(projection.duration).toBeUndefined()
    expect(projection.pendingFields).toEqual(['ratio', 'duration'])
  })
})
