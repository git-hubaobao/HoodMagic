import type { ModelSupportDescriptor } from './ModelSupportRegistry'

type PackageTestRuntime = Readonly<{
  b12: boolean
  b15: boolean
}>

const freezeDescriptor = (descriptor: ModelSupportDescriptor): ModelSupportDescriptor =>
  Object.freeze({
    ...descriptor,
    upstreamModelIds: Object.freeze([...descriptor.upstreamModelIds]),
    capabilityValues: Object.freeze({ ...descriptor.capabilityValues }),
    requiredSurfaces: Object.freeze([...descriptor.requiredSurfaces]),
    evidence: Object.freeze({ ...descriptor.evidence }),
  })

const emptyDescriptors: readonly ModelSupportDescriptor[] = Object.freeze([])

const textDescriptor = (id: string, sourceId: string): ModelSupportDescriptor =>
  freezeDescriptor({
    id,
    providerDefinitionId: 'openai-compatible',
    upstreamModelIds: ['b15-text-model'],
    modelFamily: 'b15-text-model',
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
      sourceId,
      verifiedAt: '2026-09-04T00:00:00.000Z',
      contractRevision: 'b15-fake-provider-contract.v1',
    },
  })

const imageDescriptor = (id: string, sourceId: string): ModelSupportDescriptor =>
  freezeDescriptor({
    id,
    providerDefinitionId: 'openai-compatible',
    upstreamModelIds: ['b15-image-model'],
    modelFamily: 'b15-image-model',
    adapterId: 'openai.images',
    contractVersion: 1,
    mediaKind: 'image',
    capabilitySchemaId: 'capability.openai.images.v1',
    capabilityValues: {
      textToImage: true,
      referenceImage: true,
      maskedEdit: false,
    },
    requiredSurfaces: ['chat', 'canvas'],
    evidence: {
      sourceKind: 'captured_contract',
      sourceId,
      verifiedAt: '2026-09-04T00:00:00.000Z',
      contractRevision: 'b15-fake-provider-contract.v1',
    },
  })

const b12Descriptors: readonly ModelSupportDescriptor[] = Object.freeze([
  textDescriptor('support.b12-package-test.openai-compatible.text.v1', 'b12-package-test-fake-provider-contract.v1'),
  imageDescriptor('support.b12-package-test.openai-compatible.image.v1', 'b12-package-test-fake-provider-contract.v1'),
  freezeDescriptor({
    id: 'support.b12-package-test.volcengine.video.v1',
    providerDefinitionId: 'volcengine',
    upstreamModelIds: ['doubao-seedance-2-0-260128'],
    modelFamily: 'doubao-seedance-2-0-260128',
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
    },
    requiredSurfaces: ['canvas'],
    evidence: {
      sourceKind: 'captured_contract',
      sourceId: 'b12-package-test-fake-provider-contract.v1',
      verifiedAt: '2026-09-04T00:00:00.000Z',
      contractRevision: 'b12-package-test-fake-provider-video-contract.v1',
    },
  }),
])

const b15Descriptors: readonly ModelSupportDescriptor[] = Object.freeze([
  textDescriptor('support.b15-package-test.openai-compatible.text.v1', 'b15-package-test-fake-provider-contract.v1'),
  imageDescriptor('support.b15-package-test.openai-compatible.image.v1', 'b15-package-test-fake-provider-contract.v1'),
])

/**
 * B12 and B15 fake models are opt-in only. They prove the captured package
 * contracts against real Main adapters, but production composition never
 * exposes them from an ambient provider installation.
 */
export const createPackageTestModelSupportDescriptors = (
  runtime: PackageTestRuntime,
): readonly ModelSupportDescriptor[] => {
  // B15 starts with B12_PACKAGED_E2E only to install its explicitly scoped
  // Seed Audio endpoint override. It must never also expose B12's fake
  // text/image/video descriptors, so B15 takes precedence when both strict
  // opt-in flags are set.
  if (runtime.b15 === true) return b15Descriptors
  if (runtime.b12 === true) return b12Descriptors
  return emptyDescriptors
}
