import type { AdapterDefinition, ModelPreset } from './ProviderCapabilityRegistry.types'
/** Internal service keys only. Neither upstream operation accepts a model/model_name parameter. */
const services = [
  { key: 'image-expand', adapterId: 'kling.image-expand', path: 'outpainting', label: 'Kling 扩图服务 / Image expansion service' },
  { key: 'subject-completion', adapterId: 'kling.subject-completion', path: 'subject-completion', label: 'Kling 主体补全服务 / Subject completion service' },
] as const
export const klingImageServicePresets = (): readonly ModelPreset[] => services.map(service => ({
  id: 'preset.kling.service.' + service.key + '.v1', providerDefinitionId: 'kling', adapterId: service.adapterId, contractVersion: 1,
  upstreamModel: service.key, mediaKind: 'image', labelKey: service.label, capabilitySchemaId: 'capability.kling.images.v1',
  // A compatibility draft placeholder, not a wire size. Main marks source-defined output and the UI hides pixel controls.
  capabilityValues: { textToImage: false, referenceImage: true, maskedEdit: false, supportedSizes: ['1024x1024'], sizingRevision: 'kling-source-defined-service-2026-10-16' },
  evidence: { sourceKind: 'official_documentation', sourceId: 'kling-model-less-image-service/' + service.path, verifiedAt: '2026-10-16', contractRevision: 'kling-model-less-image-services-v1' },
}))
export const klingImageServiceAdapterDefinitions = (): readonly AdapterDefinition[] => services.map(service => ({
  adapterId: service.adapterId, contractVersion: 1, mediaKind: 'image', supportedProviderDefinitionIds: ['kling'],
  supportedConnectionSlotIds: ['image-generation'], endpointSchemaIds: ['endpoint.kling.v1'], credentialSchemaIds: ['credential.openai-bearer.v1'], capabilitySchemaId: 'capability.kling.images.v1',
  modelPolicy: { mode: 'official_preset_only', presetIds: ['preset.kling.service.' + service.key + '.v1'] },
  connectionTestSupport: { mode: 'unsupported', reasonCode: 'connection_test_not_supported' }, buildStatus: { state: 'supported' },
}))
