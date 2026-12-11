import { IMAGE_2_PROVIDER_SIZES, geminiImageModelContract, GEMINI_GENERATE_CONTENT_MODELS, GEMINI_INTERACTIONS_MODELS } from '@hoodmagic/image-core'
import type { AdapterDefinition, ModelPreset, ProviderDefinition } from './ProviderCapabilityRegistry.types'

// UI intent tokens only: Google receives aspectRatio + imageSize, not these pixel strings.
export const GOOGLE_GEMINI_IMAGE_INTENT_SIZES = Object.freeze([
  ...Object.values(IMAGE_2_PROVIDER_SIZES['2k']),
  ...Object.values(IMAGE_2_PROVIDER_SIZES['4k']),
])
export const GOOGLE_GEMINI_IMAGE_MODELS = GEMINI_GENERATE_CONTENT_MODELS

export const googleGeminiProviderDefinition: ProviderDefinition = {
  id: 'google',
  version: 1,
  classification: 'official',
  allowsCustomBaseUrl: true,
  labelKey: 'provider.google.label',
  descriptionKey: 'provider.google.description',
  connectionSlots: [
    {
      slotId: 'image-generation',
      labelKey: 'provider.connection.imageGeneration',
      mediaKinds: ['image'],
      allowedAdapterIds: ['google.gemini-images', 'google.gemini-interactions'],
      endpointSchemaId: 'endpoint.google-gemini.v1',
      credentialSchemaId: 'credential.google-api-key.v1',
      required: false,
    },
  ],
}

export const googleGeminiImageAdapterDefinition: AdapterDefinition = {
  adapterId: 'google.gemini-images',
  contractVersion: 1,
  mediaKind: 'image',
  supportedProviderDefinitionIds: ['google'],
  supportedConnectionSlotIds: ['image-generation'],
  endpointSchemaIds: ['endpoint.google-gemini.v1'],
  credentialSchemaIds: ['credential.google-api-key.v1'],
  capabilitySchemaId: 'capability.google.gemini-images.v1',
  modelPolicy: {
    mode: 'official_preset_only',
    presetIds: GOOGLE_GEMINI_IMAGE_MODELS.map((model) => `preset.google.${model}.v1`),
  },
  connectionTestSupport: { mode: 'unsupported', reasonCode: 'connection_test_not_supported' },
  buildStatus: { state: 'supported' },
}

export const googleGeminiImagePresets = (): readonly ModelPreset[] =>
  GOOGLE_GEMINI_IMAGE_MODELS.map((model) => ({
    id: `preset.google.${model}.v1`,
    providerDefinitionId: 'google',
    adapterId: 'google.gemini-images',
    contractVersion: 1,
    upstreamModel: model,
    mediaKind: 'image',
    labelKey: `model.google.${model}`,
    capabilitySchemaId: 'capability.google.gemini-images.v1',
    capabilityValues: googleGeminiImageCapabilities(model, 'generateContent'),
    evidence: {
      sourceKind: 'official_documentation',
      sourceId: 'docs/GEMINI_NATIVE_PROTOCOL_EVIDENCE_2026_09_15.md',
      verifiedAt: '2026-09-15',
      contractRevision: 'google_gemini_generate_content_image_config_v1',
    },
  }))

export const googleGeminiImageCapabilities = (model: string, protocol: 'generateContent'|'interactions') => {
  const contract = geminiImageModelContract(model, protocol)
  if (!contract) throw new TypeError('Unreviewed Gemini model/protocol.')
  return { textToImage: true, referenceImage: true, maskedEdit: false, supportedSizes: [...contract.supportedSizes], sizingRevision: 'google-gemini-native-2026-09-15' }
}
export const googleGeminiInteractionsAdapterDefinition: AdapterDefinition = {
  ...googleGeminiImageAdapterDefinition,
  adapterId: 'google.gemini-interactions',
  capabilitySchemaId: 'capability.google.gemini-interactions.v1',
  modelPolicy: { mode: 'official_preset_only', presetIds: GEMINI_INTERACTIONS_MODELS.map(model => `preset.google.interactions.${model}.v1`) },
}
export const googleGeminiInteractionsPresets = (): readonly ModelPreset[] => GEMINI_INTERACTIONS_MODELS.map(model => ({
  id: `preset.google.interactions.${model}.v1`, providerDefinitionId: 'google', adapterId: 'google.gemini-interactions', contractVersion: 1,
  upstreamModel: model, mediaKind: 'image', labelKey: `model.google.${model}.interactions`,
  capabilitySchemaId: 'capability.google.gemini-interactions.v1', capabilityValues: googleGeminiImageCapabilities(model, 'interactions'),
  evidence: { sourceKind: 'official_documentation', sourceId: 'docs/GEMINI_NATIVE_PROTOCOL_EVIDENCE_2026_09_15.md', verifiedAt: '2026-09-15', contractRevision: 'google-interactions-images-v1' },
}))
