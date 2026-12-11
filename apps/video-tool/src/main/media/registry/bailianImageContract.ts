import { BAILIAN_IMAGE_MODELS, BAILIAN_LEGACY_IMAGE_MODELS } from '@hoodmagic/provider-adapters'
import type { AdapterDefinition, ModelPreset, EndpointSchema } from './ProviderCapabilityRegistry.types'

export const BAILIAN_IMAGE_SIZES = ['1024x1024','1280x720','720x1280','1152x864','864x1152','1536x1024','1024x1536','2048x2048','2560x1440','1440x2560'] as const
export const bailianImageEndpointSchema: EndpointSchema = {
  id: 'endpoint.bailian-image.v1', version: 1, mode: 'custom_base_url',
  fields: [{ key: 'baseUrl', labelKey: 'endpoint.baseUrl', control: 'text', required: true, maxLength: 2048 }],
  resolverId: 'resolver.bailian-image.custom-base-url.v1',
}
export const bailianImagePresets = (): readonly ModelPreset[] => [...BAILIAN_IMAGE_MODELS, ...BAILIAN_LEGACY_IMAGE_MODELS].map(model => ({
  id: `preset.bailian.${model}.v1`, providerDefinitionId: 'bailian', adapterId: 'bailian.images',
  contractVersion: 1, upstreamModel: model, mediaKind: 'image', labelKey: `model.bailian.${model}`,
  capabilitySchemaId: 'capability.bailian.images.v1',
  capabilityValues: { textToImage: !model.startsWith('wanx-'), referenceImage: true, maskedEdit: model === 'wanx-x-painting', supportedSizes: model === 'wanx-x-painting' ? ['1024x1024','720x1280','1280x720'] : model === 'wanx-sketch-to-image-lite' ? ['768x768'] : [...BAILIAN_IMAGE_SIZES, ...(model === 'wan2.7-image-pro' ? ['4096x4096','3840x2160','2160x3840'] : [])], sizingRevision: 'bailian-native-image-2026-10-16' },
  evidence: { sourceKind: 'official_documentation', sourceId: 'docs/providers/bailian-qwen-image-and-wan27-image-api', verifiedAt: '2026-10-16', contractRevision: 'bailian-native-sync-images-v1' },
}))
export const bailianImageAdapterDefinitions = (): readonly AdapterDefinition[] => [{
  adapterId: 'bailian.images', contractVersion: 1, mediaKind: 'image', supportedProviderDefinitionIds: ['bailian'],
  supportedConnectionSlotIds: ['image-generation'], endpointSchemaIds: ['endpoint.bailian-image.v1'],
  credentialSchemaIds: ['credential.openai-bearer.v1'], capabilitySchemaId: 'capability.bailian.images.v1',
  modelPolicy: { mode: 'official_preset_only', presetIds: bailianImagePresets().map(p => p.id) },
  connectionTestSupport: { mode: 'unsupported', reasonCode: 'connection_test_not_supported' }, buildStatus: { state: 'supported' },
}]
