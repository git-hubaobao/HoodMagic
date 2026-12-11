import { describe, expect, it } from 'vitest'
import { createBuiltInModelSupportDescriptors } from './discovery/ModelSupportRegistry'
import type { ProviderConfigurationV5Catalog } from './mediaConfigurationV5Contracts'
import { builtInModelPresets } from './registry/builtInProviderPresets'
import { upgradeReviewedTextCapabilities } from './textModelCapabilityUpgrade'

const descriptors = createBuiltInModelSupportDescriptors(builtInModelPresets())
const oldCatalog = (provider: string, upstreamModel: string): ProviderConfigurationV5Catalog => {
  const source = descriptors.find(item => item.providerDefinitionId === provider && item.upstreamModelIds.includes(upstreamModel))!
  const { supportsImageInput: _image, ...capabilityValues } = source.capabilityValues
  return {
    version: 5,
    providerProfiles: [{ id: 'profile', providerDefinitionId: provider, name: 'Existing', enabled: true }],
    providerConnections: [{
      id: 'connection', providerProfileId: 'profile', slotId: 'text-generation',
      endpointSchemaId: provider === 'volcengine' ? 'endpoint.volcengine-ark.v1' : 'endpoint.openai-compatible.v1',
      endpointConfig: provider === 'volcengine' ? { region: 'cn-beijing' } : { baseUrl: 'https://example.test/v1' },
      credentialSchemaId: 'credential.openai-bearer.v1', credentialBindingId: 'credential', enabled: true,
    }],
    mediaModelConfigs: [{
      id: 'existing-model', providerConnectionId: 'connection', mediaKind: 'text', label: 'User label',
      upstreamModel, adapterId: source.adapterId, contractVersion: 1, capabilitySchemaId: source.capabilitySchemaId,
      capabilityValues, enabled: false,
    }],
    retiredModelBindings: [], defaults: { defaultTextModelId: 'existing-model' },
  }
}

describe('reviewed old text capability snapshots', () => {
  it.each([
    ['openai-compatible', 'gpt-5.5'],
    ['third-party-compatible', 'gpt-5.5'],
    ['volcengine', 'doubao-seed-2-1-pro-260628'],
    ['volcengine', 'doubao-seed-2-1-turbo-260628'],
  ])('upgrades %s/%s without duplicating or re-enabling identities', (provider, model) => {
    const before = oldCatalog(provider!, model!)
    const after = upgradeReviewedTextCapabilities(before, descriptors)
    expect(after.mediaModelConfigs).toHaveLength(1)
    expect(after.mediaModelConfigs[0]).toEqual({
      ...before.mediaModelConfigs[0], capabilityValues: { ...before.mediaModelConfigs[0]!.capabilityValues, supportsImageInput: true },
    })
    expect(after.defaults).toEqual(before.defaults)
    expect(after.providerProfiles).toBe(before.providerProfiles)
    expect(after.providerConnections).toBe(before.providerConnections)
    expect(before.mediaModelConfigs[0]!.capabilityValues).not.toHaveProperty('supportsImageInput')
    expect(upgradeReviewedTextCapabilities(after, descriptors)).toBe(after)
  })

  it('preserves an explicit Responses token/protocol override during the exact old snapshot upgrade', () => {
    const original = oldCatalog('openai-compatible', 'gpt-5.5')
    const before = {
      ...original, mediaModelConfigs: original.mediaModelConfigs.map(model => ({
        ...model, capabilityValues: { ...model.capabilityValues, protocol: 'responses', tokenParameter: 'max_output_tokens' },
      })),
    }
    expect(upgradeReviewedTextCapabilities(before, descriptors).mediaModelConfigs[0]!.capabilityValues).toMatchObject({
      supportsImageInput: true, protocol: 'responses', tokenParameter: 'max_output_tokens',
    })
  })

  it('preserves explicit image disablement, custom limits, unknown aliases and a different connection provider', () => {
    for (const change of [
      { supportsImageInput: false }, { maxInputChars: 1234 }, { tokenParameter: 'max_tokens' },
    ]) {
      const original = oldCatalog('openai-compatible', 'gpt-5.5')
      const before = { ...original, mediaModelConfigs: original.mediaModelConfigs.map(model =>
        ({ ...model, capabilityValues: { ...model.capabilityValues, ...change } })) }
      expect(upgradeReviewedTextCapabilities(before, descriptors)).toBe(before)
    }
    const originalAlias = oldCatalog('openai-compatible', 'gpt-5.5')
    const alias = { ...originalAlias, mediaModelConfigs: originalAlias.mediaModelConfigs.map(model =>
      ({ ...model, upstreamModel: 'gpt-5.5-unreviewed' })) }
    expect(upgradeReviewedTextCapabilities(alias, descriptors)).toBe(alias)
    const relaySeed = oldCatalog('third-party-compatible', 'doubao-seed-2-1-pro-260628')
    expect(upgradeReviewedTextCapabilities(relaySeed, descriptors)).toBe(relaySeed)
  })
})
