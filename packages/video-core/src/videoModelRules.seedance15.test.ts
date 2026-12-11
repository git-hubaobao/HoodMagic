import { describe, expect, it } from 'vitest'
import { getReviewedVideoModelCapabilities, getVideoModelInputRules, getVideoModelOperationContract, getVideoOperationAvailability } from './videoModelRules'
import { validateVideoGenerationRequest } from './validation'
import type { VideoGenerationRequest } from './shared/types/videoGeneration'

const model = 'doubao-seedance-1-5-Pro-251215'
// Literal reviewed registry/revision-two evidence plus its two revision-three
// operation flags. A core operation registration must not invent stored keys.
const reviewed = {
  supportedResolutions: ['480p', '720p', '1080p'],
  supportedRatios: ['adaptive', '16:9', '4:3', '1:1', '3:4', '9:16', '21:9'],
  durationMin: 4, durationMax: 12, allowSmartDuration: true,
  supportsAudio: true, supportsWebSearch: false, supportsLastFrame: true,
  supportsOmniReference: false, supportsFirstFrame: true, supportsFirstLastFrame: true,
  supportsWatermark: true, supportsSeed: true, supportsCameraFixed: true,
  supportsEdit: false, supportsExtend: false, videoCapabilityRevision: 3,
}
const image = (role: 'first_frame' | 'last_frame') => ({ type: 'image_url' as const, image_url: { url: `https://isolated.invalid/${role}.png` }, role })
const request = (patch: Partial<VideoGenerationRequest> = {}): VideoGenerationRequest => ({
  model, mode: 'text_only', prompt: 'An isolated scene.', content: [{ type: 'text', text: 'An isolated scene.' }],
  resolution: '720p', ratio: '16:9', duration: 5, generateAudio: true, returnLastFrame: true, seed: 0, ...patch,
})

describe('the exact reviewed Seedance 1.5 Pro core operation contract', () => {
  it('matches every retained capability without adding persistent feature flags', () => {
    expect({ ...getReviewedVideoModelCapabilities(model), videoCapabilityRevision: 3 }).toEqual(reviewed)
    expect(Object.keys(reviewed)).toHaveLength(17)
    expect(getReviewedVideoModelCapabilities('doubao-seedance-2-5-260628')).toMatchObject({
      durationMax: 30, supportsEdit: true, supportsExtend: true, supportsSeed: false, supportsCameraFixed: false,
    })
  })

  it.each(['text_only', 'first_frame', 'first_last_frame'] as const)('registers and strictly validates %s', mode => {
    expect(getVideoOperationAvailability(model, mode)).toBe('ready')
    const frames = mode === 'text_only' ? [] : mode === 'first_frame' ? [image('first_frame')] : [image('first_frame'), image('last_frame')]
    expect(validateVideoGenerationRequest(request({ mode, content: [{ type: 'text', text: 'An isolated scene.' }, ...frames] }))).toEqual({ ok: true })
  })

  it.each(['last_frame', 'reference', 'edit', 'extend', 'avatar', 'lip_sync', 'motion_control'] as const)('does not gain %s from 2.0/2.5 or the output-tail flag', mode => {
    expect(getVideoOperationAvailability(model, mode)).toBe('unsupported')
    expect(validateVideoGenerationRequest(request({ mode, content: [{ type: 'text', text: 'An isolated scene.' }, image('last_frame')] })).ok).toBe(false)
  })

  it.each(['doubao-seedance-1-5-pro-251215', 'doubao-seedance-1-5-Pro', 'doubao-seedance-1-5-Pro-251215-custom'])('does not admit the unreviewed identity %s', name => {
    expect(getVideoModelOperationContract(name)).toBeUndefined()
    expect(getReviewedVideoModelCapabilities(name)).toBeUndefined()
    expect(getVideoOperationAvailability(name, 'text_only')).toBe('unintegrated')
  })

  it('retains strict bounds, explicit frame roles and existing ratio behavior', () => {
    expect(getVideoModelInputRules(model)).toMatchObject({ imageMax: 2, videoMax: 0, audioMax: 0, frameRatioAdaptive: false, textRatioAdaptive: true })
    for (const duration of [4, 12, -1]) expect(validateVideoGenerationRequest(request({ duration })).ok).toBe(true)
    for (const patch of [{ duration: 3 }, { duration: 13 }, { resolution: '4k' as const }, { tools: [{ type: 'web_search' as const }] }]) {
      expect(validateVideoGenerationRequest(request(patch)).ok).toBe(false)
    }
    expect(validateVideoGenerationRequest(request({ mode: 'first_last_frame', content: [image('first_frame'), image('first_frame')] })).ok).toBe(false)
    expect(validateVideoGenerationRequest(request({ mode: 'first_frame', content: [image('last_frame')] })).ok).toBe(false)
    expect(validateVideoGenerationRequest(request({ ratio: 'adaptive' })).ok).toBe(true)
  })
})
