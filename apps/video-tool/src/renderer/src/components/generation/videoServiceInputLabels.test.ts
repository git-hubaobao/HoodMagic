import { expect, it } from 'vitest'
import {
  videoParameterCapabilitiesForInputs,
  projectVideoParameters,
  type VideoParameterCapabilities,
} from './videoParameterProjection'
import { videoServiceInputLabels } from './videoServiceInputLabels'
it('derives reviewed Wan first-frame ratio without changing stored draft or model policy', () => {
  const capabilities: VideoParameterCapabilities = {
    supportedRatios: ['16:9', '9:16'],
    parameterPolicies: {
      reference: {
        preferredInputLibrary: 'public_url',
        specializedParameters: [],
        durationSource: 'user',
        resolutionSource: 'user',
        ratioSource: 'user',
        bailianParameters: ['reference'],
      },
    },
  }
  const draft = { aspectRatio: '16:9' as const, resolution: '720p' as const, duration: 5 }
  const derived = videoParameterCapabilitiesForInputs(capabilities, 'reference', {
    bailian: { reference: { firstFrameImageIndex: 0 } },
  })
  expect(projectVideoParameters(draft, derived, 'reference').ratioFromInput).toBe(true)
  expect(draft.aspectRatio).toBe('16:9')
  expect(capabilities.parameterPolicies?.reference?.ratioSource).toBe('user')
  expect(videoParameterCapabilitiesForInputs(capabilities, 'reference', {})).toBe(capabilities)
  expect(
    videoParameterCapabilitiesForInputs(capabilities, 'edit', { bailian: { reference: { firstFrameImageIndex: 0 } } }),
  ).toBe(capabilities)
  const unknown: VideoParameterCapabilities = { supportedRatios: ['16:9'] }
  expect(
    videoParameterCapabilitiesForInputs(unknown, 'reference', { bailian: { reference: { firstFrameImageIndex: 0 } } }),
  ).toBe(unknown)
})
it('keeps actual input order and excludes nonmedia without constructing URLs', () => {
  expect(
    videoServiceInputLabels([
      { kind: 'Video', label: 'Primary' },
      { kind: 'Text', label: 'Prompt' },
      { kind: 'Image', label: 'Mask' },
      { kind: 'Video', label: 'Motion' },
      { kind: 'Audio', label: 'Voice' },
    ]),
  ).toEqual([
    { kind: 'video', label: 'Primary' },
    { kind: 'image', label: 'Mask' },
    { kind: 'video', label: 'Motion' },
    { kind: 'audio', label: 'Voice' },
  ])
})
