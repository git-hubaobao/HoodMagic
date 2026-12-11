import type { ModelSupportDescriptor } from './ModelSupportRegistry'

const freezeDescriptor = (descriptor: ModelSupportDescriptor): ModelSupportDescriptor =>
  Object.freeze({
    ...descriptor,
    upstreamModelIds: Object.freeze([...descriptor.upstreamModelIds]),
    capabilityValues: Object.freeze({ ...descriptor.capabilityValues }),
    requiredSurfaces: Object.freeze([...descriptor.requiredSurfaces]),
    evidence: Object.freeze({ ...descriptor.evidence }),
  })

const emptyDescriptors: readonly ModelSupportDescriptor[] = Object.freeze([])

const b14PackageTestDescriptors: readonly ModelSupportDescriptor[] = Object.freeze([
  freezeDescriptor({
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
  }),
  freezeDescriptor({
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
  }),
  freezeDescriptor({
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
  }),
])

/**
 * B14 package-test descriptors are opt-in only. Production composition must
 * never infer this flag from the environment or include these fake models.
 */
export const createB14PackageTestModelSupportDescriptors = (
  includeB14PackageTestDescriptors: boolean,
): readonly ModelSupportDescriptor[] =>
  includeB14PackageTestDescriptors === true ? b14PackageTestDescriptors : emptyDescriptors
