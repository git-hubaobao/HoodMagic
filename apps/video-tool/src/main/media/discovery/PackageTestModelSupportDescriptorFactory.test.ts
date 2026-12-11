import { describe, expect, it } from 'vitest'

import { createPackageTestModelSupportDescriptors } from './PackageTestModelSupportDescriptorFactory'

describe('createPackageTestModelSupportDescriptors', () => {
  it('exposes no B12 or B15 fake models outside an explicit package-test runtime', () => {
    const descriptors = createPackageTestModelSupportDescriptors({ b12: false, b15: false })

    expect(descriptors).toStrictEqual([])
    expect(Object.isFrozen(descriptors)).toBe(true)
  })

  it('gives B15 descriptors precedence when it deliberately enables B12 only for its Seed Audio endpoint override', () => {
    const descriptors = createPackageTestModelSupportDescriptors({ b12: true, b15: true })

    expect(descriptors.map((descriptor) => descriptor.id)).toEqual([
      'support.b15-package-test.openai-compatible.text.v1',
      'support.b15-package-test.openai-compatible.image.v1',
    ])
  })

  it('keeps B12 fixture models bounded to its captured contracts and Canvas surfaces', () => {
    const descriptors = createPackageTestModelSupportDescriptors({ b12: true, b15: false })

    expect(descriptors).toEqual([
      expect.objectContaining({
        id: 'support.b12-package-test.openai-compatible.text.v1',
        upstreamModelIds: ['b15-text-model'],
        adapterId: 'openai.chat-completions',
        mediaKind: 'text',
        requiredSurfaces: ['canvas'],
      }),
      expect.objectContaining({
        id: 'support.b12-package-test.openai-compatible.image.v1',
        upstreamModelIds: ['b15-image-model'],
        adapterId: 'openai.images',
        mediaKind: 'image',
        requiredSurfaces: ['chat', 'canvas'],
      }),
      expect.objectContaining({
        id: 'support.b12-package-test.volcengine.video.v1',
        providerDefinitionId: 'volcengine',
        upstreamModelIds: ['doubao-seedance-2-0-260128'],
        adapterId: 'volcengine.seedance',
        mediaKind: 'video',
        requiredSurfaces: ['canvas'],
        capabilityValues: {
          supportedResolutions: ['720p'],
          supportedRatios: ['16:9'],
          durationMin: 5,
          durationMax: 5,
          supportsAudio: false,
          supportsWebSearch: false,
          supportsLastFrame: false,
        },
        evidence: expect.objectContaining({
          sourceId: 'b12-package-test-fake-provider-contract.v1',
          contractRevision: 'b12-package-test-fake-provider-video-contract.v1',
        }),
      }),
    ])
  })

  it('adds only B15 text and image contract descriptors because audio and video use reviewed presets', () => {
    const descriptors = createPackageTestModelSupportDescriptors({ b12: false, b15: true })

    expect(descriptors).toHaveLength(2)
    expect(descriptors.map((descriptor) => descriptor.id)).toEqual([
      'support.b15-package-test.openai-compatible.text.v1',
      'support.b15-package-test.openai-compatible.image.v1',
    ])
    for (const descriptor of descriptors) {
      expect(descriptor.evidence.sourceKind).toBe('captured_contract')
      expect(Object.isFrozen(descriptor)).toBe(true)
      expect(Object.isFrozen(descriptor.upstreamModelIds)).toBe(true)
      expect(Object.isFrozen(descriptor.capabilityValues)).toBe(true)
      expect(Object.isFrozen(descriptor.requiredSurfaces)).toBe(true)
      expect(Object.isFrozen(descriptor.evidence)).toBe(true)
    }
  })
})
