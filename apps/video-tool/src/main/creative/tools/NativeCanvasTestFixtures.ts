import type { ProviderRuntimeCatalogPublicDto } from '../../../shared/providerConfigurationV5Contracts'

const ready = { readiness: 'ready', surfaces: { chat: 'ready', canvas: 'ready' } } as const
export const nativeCanvasTestCatalog: ProviderRuntimeCatalogPublicDto = {
  schemaVersion: 1, retiredModels: [], defaults: { image: 'image', text: 'text', video: 'video', speech: 'audio', audio: 'audio' },
  models: [
    { ...ready, modelConfigId: 'image', mediaKind: 'image', display: { groupLabel: 'Image', modelLabel: 'Reviewed image' }, capabilities: { textToImage: true, referenceImage: true, maskedEdit: false, maxReferenceImages: 2, supportedSizes: ['1536x2048'], defaultSize2k: '1536x2048', supportedQualities: ['high'], supportedFormats: ['webp'], maxOutputCount: 2 } },
    { ...ready, modelConfigId: 'text', mediaKind: 'text', display: { groupLabel: 'Text', modelLabel: 'Reviewed text' }, capabilities: { supportsImageInput: true, maxInputChars: 10000 } },
    { ...ready, modelConfigId: 'video', mediaKind: 'video', display: { groupLabel: 'Video', modelLabel: 'Reviewed video' }, capabilities: { supportedResolutions: ['480p'], supportedRatios: ['16:9'], durationMin: 6, durationMax: 10, allowSmartDuration: false, supportsAudio: false, supportsWebSearch: false, supportsLastFrame: false, supportsOmniReference: true, supportsFirstFrame: true, supportsFirstLastFrame: false } },
    { ...ready, modelConfigId: 'audio', mediaKind: 'audio', display: { groupLabel: 'Audio', modelLabel: 'Reviewed speech' }, capabilities: { audioIntent: 'speech', maxInputChars: 1000 } },
  ],
}
