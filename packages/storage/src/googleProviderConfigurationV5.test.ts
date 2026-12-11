import { describe, expect, it } from 'vitest'
import { assertV5Catalog } from './providerConfigurationV5Validation'
import { createDefaultVideoToolData } from './videoToolDataDefaults'
import { sanitizeProviderConfigurationV5 } from './videoToolDataProviderConfiguration'

const googleCatalog = () => ({
  version: 5,
  providerProfiles: [{ id: 'google-profile', providerDefinitionId: 'google', name: 'Google official', connectionKind: 'official', enabled: true }],
  providerConnections: [{
    id: 'google-image', providerProfileId: 'google-profile', slotId: 'image-generation',
    endpointSchemaId: 'endpoint.google-gemini.v1', endpointConfig: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta' },
    credentialSchemaId: 'credential.google-api-key.v1', credentialBindingId: 'opaque-google-binding', enabled: true,
  }],
  mediaModelConfigs: [{
    id: 'google-pro', providerConnectionId: 'google-image', adapterId: 'google.gemini-images', contractVersion: 1,
    mediaKind: 'image', label: 'Gemini Pro', upstreamModel: 'gemini-3-pro-image-preview',
    capabilitySchemaId: 'capability.google.gemini-images.v1', capabilityValues: {
      textToImage: true, referenceImage: true, maskedEdit: false, supportedSizes: ['1536x2048', '2048x1536'],
      defaultSize2k: '1536x2048', sizingRevision: 'google-gemini-ratio-tier-v1',
    }, enabled: true,
  }],
  retiredModelBindings: [], defaults: { defaultImageModelId: 'google-pro' },
})

describe('Google native V5 storage contract', () => {
  it('persists an empty official installation and a configured model through the real JSON sanitizer', () => {
    const source = googleCatalog()
    expect(() => assertV5Catalog({ ...source, mediaModelConfigs: [], defaults: {} })).not.toThrow()
    const settings = createDefaultVideoToolData().settings
    const first = sanitizeProviderConfigurationV5({ providerConfigurationV5: source }, 5, settings)
    expect(first.providerProfiles).toEqual(source.providerProfiles)
    expect(first.providerConnections).toEqual(source.providerConnections)
    expect(first.mediaModelConfigs).toEqual(source.mediaModelConfigs)
    expect(first.defaults).toEqual(source.defaults)
    const restarted = sanitizeProviderConfigurationV5(JSON.parse(JSON.stringify({ providerConfigurationV5: first })), 5, settings)
    expect(restarted).toEqual(first)
    expect(JSON.stringify(restarted)).not.toContain('apiKey')
  })
  it.each(['provider', 'credential', 'adapter', 'capability'])('rejects a Google model bound to a mismatched %s contract', (field) => {
    const source = googleCatalog()
    if (field === 'provider') source.providerProfiles[0]!.providerDefinitionId = 'openai-compatible'
    if (field === 'credential') source.providerConnections[0]!.credentialSchemaId = 'credential.openai-bearer.v1'
    if (field === 'adapter') source.mediaModelConfigs[0]!.adapterId = 'openai.images'
    if (field === 'capability') source.mediaModelConfigs[0]!.capabilitySchemaId = 'capability.openai.images.v1'
    expect(() => assertV5Catalog(source)).toThrow()
  })
})
