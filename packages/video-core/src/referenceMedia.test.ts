import { describe, expect, it } from 'vitest'

import * as videoCore from './index'
import { SEEDANCE_2_REFERENCE_CAPABILITIES, getReferenceMediaLimit } from './referenceMedia'

describe('Seedance 2 reference-media capabilities', () => {
  it('exports the exact immutable per-media capability profile', () => {
    expect(SEEDANCE_2_REFERENCE_CAPABILITIES).toEqual({
      Image: { maxCount: 9 },
      Video: {
        maxCount: 3,
        minDurationSeconds: 2,
        maxDurationSeconds: 15,
        maxTotalDurationSeconds: 15,
      },
      Audio: {
        maxCount: 3,
        minDurationSeconds: 2,
        maxDurationSeconds: 15,
        maxTotalDurationSeconds: 15,
      },
      audioRequiresVisualReference: true,
    })
    expect(Object.isFrozen(SEEDANCE_2_REFERENCE_CAPABILITIES)).toBe(true)
    expect(Object.isFrozen(SEEDANCE_2_REFERENCE_CAPABILITIES.Image)).toBe(true)
    expect(Object.isFrozen(SEEDANCE_2_REFERENCE_CAPABILITIES.Video)).toBe(true)
    expect(Object.isFrozen(SEEDANCE_2_REFERENCE_CAPABILITIES.Audio)).toBe(true)
    expect(SEEDANCE_2_REFERENCE_CAPABILITIES).not.toHaveProperty('maxTotalCount')
  })

  it('returns independent limits and exports the API from the package entry point', () => {
    expect(getReferenceMediaLimit('Image')).toBe(9)
    expect(getReferenceMediaLimit('Video')).toBe(3)
    expect(getReferenceMediaLimit('Audio')).toBe(3)
    expect(videoCore).toMatchObject({
      SEEDANCE_2_REFERENCE_CAPABILITIES,
      getReferenceMediaLimit,
    })
  })
})
