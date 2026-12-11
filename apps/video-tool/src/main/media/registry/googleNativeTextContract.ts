import type { AdapterDefinition, ModelPreset } from './ProviderCapabilityRegistry.types'

/** Individually reviewed model cards. No family-prefix grants or relay inheritance. */
export const GOOGLE_TEXT_MODELS = Object.freeze([
  'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite',
  'gemini-3.1-pro-preview', 'gemini-3-flash-preview',
  // Still served, but account access is limited to existing active users. Never a new-connection default.
  'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-pro',
] as const)
export const isGoogleTextModel = (model: string): boolean => (GOOGLE_TEXT_MODELS as readonly string[]).includes(model)
export const googleTextEndpoint = (baseUrl: string, model: string): URL => {
  const url = new URL(baseUrl)
  if (!isGoogleTextModel(model) || url.protocol !== 'https:' || url.hostname !== 'generativelanguage.googleapis.com' ||
    url.port || url.username || url.password || url.search || url.hash || !['', '/', '/v1beta', '/v1beta/'].includes(url.pathname))
    throw new Error('The exact official Google text model and service root are required.')
  url.pathname = '/v1beta/models/' + encodeURIComponent(model) + ':generateContent'
  return url
}
export const googleTextPresets = (): readonly ModelPreset[] => GOOGLE_TEXT_MODELS.map(model => ({
  id: 'preset.google.text.' + model + '.v1', providerDefinitionId: 'google', adapterId: 'google.gemini-text',
  contractVersion: 1, upstreamModel: model, mediaKind: 'text', labelKey: 'model.google.' + model + '.generateContent',
  capabilitySchemaId: 'capability.openai.chat-completions.v1',
  // Logical application parameters only. Dedicated codec uses native generateContent, never OpenAI wire format.
  capabilityValues: { textToText: true, protocol: 'chat-completions', tokenParameter: 'max_tokens',
    supportsTemperature: true, supportsImageInput: true, maxInputChars: 32000 },
  evidence: { sourceKind: 'official_documentation', sourceId: 'google-official-model-card-' + model,
    verifiedAt: '2026-10-16', contractRevision: 'google-native-text-inline-v1' },
}))
export const googleTextAdapter: AdapterDefinition = {
  adapterId: 'google.gemini-text', contractVersion: 1, mediaKind: 'text', supportedProviderDefinitionIds: ['google'],
  supportedConnectionSlotIds: ['text-generation'], endpointSchemaIds: ['endpoint.google-gemini.v1'],
  credentialSchemaIds: ['credential.google-api-key.v1'], capabilitySchemaId: 'capability.openai.chat-completions.v1',
  modelPolicy: { mode: 'official_preset_only', presetIds: googleTextPresets().map(p => p.id) },
  connectionTestSupport: { mode: 'unsupported', reasonCode: 'connection_test_not_supported' },
  buildStatus: { state: 'supported' },
}
