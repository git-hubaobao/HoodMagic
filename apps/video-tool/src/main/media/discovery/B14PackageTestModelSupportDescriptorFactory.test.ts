import { describe, expect, it } from 'vitest'
import { createB14PackageTestModelSupportDescriptors } from './B14PackageTestModelSupportDescriptorFactory'

describe('createB14PackageTestModelSupportDescriptors', () => {
  it('returns no B14 fake descriptors unless the explicit flag is true', () => {
    const disabled = createB14PackageTestModelSupportDescriptors(false)

    expect(disabled).toStrictEqual([])
    expect(Object.isFrozen(disabled)).toBe(true)
    expect(createB14PackageTestModelSupportDescriptors(undefined as unknown as boolean)).toBe(disabled)
  })

  it('returns only the audited B14 fake text, image, and Canvas-reference video descriptors', () => {
    const descriptors = createB14PackageTestModelSupportDescriptors(true)

    expect(descriptors).toStrictEqual([
      {
        id: 'support.b14-package-test.openai-compatible.text.v1',
        providerDefinitionId: 'openai-compatible',
        upstreamModelIds: ['b14-package-test-text-v1'],
        modelFamily: 'b14-package-test-text-v1',
        adapterId: 'openai.chat-completions',
        contractVersion: 1,
        mediaKind: 'text',
        capabilitySchemaId: 'capability.openai.chat-completions.v1',
        capabilityValues: {
          textToText: true,
          supportsImageInput: false,
          maxInputChars: 16_384,
          tokenParameter: 'max_completion_tokens',
          supportsTemperature: true,
        },
        requiredSurfaces: ['canvas'],
        evidence: {
          sourceKind: 'captured_contract',
          sourceId: 'b14-package-test-fake-provider-contract.v1',
          verifiedAt: '2026-09-04T00:00:00.000Z',
          contractRevision: 'b14-package-test-v1',
        },
      },
      {
        id: 'support.b14-package-test.openai-compatible.image.v1',
        providerDefinitionId: 'openai-compatible',
        upstreamModelIds: ['b14-package-test-image-v1'],
        modelFamily: 'b14-package-test-image-v1',
        adapterId: 'openai.images',
        contractVersion: 1,
        mediaKind: 'image',
        capabilitySchemaId: 'capability.openai.images.v1',
        capabilityValues: {
          textToImage: true,
          referenceImage: true,
          maskedEdit: false,
          supportedSizes: ['2048x2048'],
          defaultSize2k: '2048x2048',
        },
        requiredSurfaces: ['chat', 'canvas'],
        evidence: {
          sourceKind: 'captured_contract',
          sourceId: 'b14-package-test-fake-provider-contract.v1',
          verifiedAt: '2026-09-04T00:00:00.000Z',
          contractRevision: 'b14-package-test-v1',
        },
      },
      {
        id: 'support.b14-package-test.volcengine.video.v1',
        providerDefinitionId: 'volcengine',
        upstreamModelIds: ['b14-package-test-video-v1'],
        modelFamily: 'b14-package-test-video-v1',
        adapterId: 'volcengine.seedance',
        contractVersion: 1,
        mediaKind: 'video',
        capabilitySchemaId: 'capability.volcengine.seedance.v1',
        capabilityValues: {
          supportedResolutions: ['720p'],
          supportedRatios: ['16:9'],
          durationMin: 5,
          durationMax: 5,
          supportsAudio: false,
          supportsWebSearch: false,
          supportsLastFrame: false,
          supportsOmniReference: true,
          supportsFirstFrame: false,
          supportsFirstLastFrame: false,
        },
        requiredSurfaces: ['canvas'],
        evidence: {
          sourceKind: 'captured_contract',
          sourceId: 'b14-package-test-fake-provider-contract.v1',
          verifiedAt: '2026-09-04T00:00:00.000Z',
          contractRevision: 'b14-package-test-video-reference-contract.v1',
        },
      },
    ])

    expect(Object.isFrozen(descriptors)).toBe(true)
    for (const descriptor of descriptors) {
      expect(Object.isFrozen(descriptor)).toBe(true)
      expect(Object.isFrozen(descriptor.upstreamModelIds)).toBe(true)
      expect(Object.isFrozen(descriptor.capabilityValues)).toBe(true)
      expect(Object.isFrozen(descriptor.requiredSurfaces)).toBe(true)
      expect(Object.isFrozen(descriptor.evidence)).toBe(true)
    }
  })
})
