import { KLING_IMAGE_MODELS, KLING_IMAGE_SIZE_INTENTS } from '@hoodmagic/provider-adapters'
import type { AdapterDefinition, ModelPreset } from './ProviderCapabilityRegistry.types'
export const klingImagePresets = (): readonly ModelPreset[] => KLING_IMAGE_MODELS.map(model => ({
  id: `preset.kling.${model}.v1`, providerDefinitionId: 'kling', adapterId: 'kling.images', contractVersion: 1,
  upstreamModel: model, mediaKind: 'image', labelKey: `model.kling.${model}`, capabilitySchemaId: 'capability.kling.images.v1',
  capabilityValues: { textToImage: true, referenceImage: true, maskedEdit: false,
    supportedSizes: Object.entries(KLING_IMAGE_SIZE_INTENTS).filter(([,value]) => model.includes('omni') || model === 'kling-image-o1' || value.resolution !== '4k').map(([size]) => size),
    sizingRevision: 'kling-native-image-2026-10-16' },
  evidence: { sourceKind: 'official_documentation', sourceId: 'docs/providers/Kling-image-generation-and-omni', verifiedAt: '2026-10-16', contractRevision: 'kling-async-images-v1' },
}))
export const klingImageAdapterDefinitions = (): readonly AdapterDefinition[] => [{
  adapterId: 'kling.images', contractVersion: 1, mediaKind: 'image', supportedProviderDefinitionIds: ['kling'],
  supportedConnectionSlotIds: ['image-generation'], endpointSchemaIds: ['endpoint.kling.v1'],
  credentialSchemaIds: ['credential.openai-bearer.v1'], capabilitySchemaId: 'capability.kling.images.v1',
  modelPolicy: { mode: 'official_preset_only', presetIds: klingImagePresets().map(p => p.id) },
  connectionTestSupport: { mode: 'unsupported', reasonCode: 'connection_test_not_supported' }, buildStatus: { state: 'supported' },
}]
