import { describe, expect, it } from 'vitest'
import { activeProviderAdapterTargets, parseProviderConfigurationV5 } from './providerConfigurationV5'

describe('finite provider storage boundary', () => {
  it.each(['bailian.chat-completions', 'deepseek.chat-completions', 'bailian.wan', 'minimax.speech'])(
    'accepts the exact %s contract and rejects mismatched binding fields',
    (adapterId) => {
      const target = activeProviderAdapterTargets.find((candidate) => candidate.adapterId === adapterId)
      if (!target) throw new Error('missing target')
      const source = {
        version: 5,
        providerProfiles: [
          { id: 'p', providerDefinitionId: target.providerDefinitionId, name: 'Fixture', enabled: true },
        ],
        providerConnections: [
          {
            id: 'c',
            providerProfileId: 'p',
            slotId: target.slotId,
            endpointSchemaId: target.endpointSchemaId,
            credentialSchemaId: target.credentialSchemaId,
            endpointConfig: { baseUrl: 'https://fixture.example.test/v1' },
            credentialBindingId: 'b',
            enabled: true,
          },
        ],
        mediaModelConfigs: [
          {
            id: 'm',
            providerConnectionId: 'c',
            adapterId: target.adapterId,
            contractVersion: 1,
            capabilitySchemaId: target.capabilitySchemaId,
            capabilityValues: {},
            mediaKind: target.mediaKind,
            upstreamModel: 'fixture-reviewed-in-main',
            label: 'Fixture',
            enabled: true,
          },
        ],
        retiredModelBindings: [],
        defaults: {},
      }
      expect(parseProviderConfigurationV5(source)).toEqual(source)
      const clone = parseProviderConfigurationV5(source)
      const profile = source.providerProfiles[0]
      if (!profile) throw new Error('missing profile')
      profile.name = 'changed'
      expect(clone.providerProfiles[0]?.name).toBe('Fixture')
      expect(() =>
        parseProviderConfigurationV5({
          ...source,
          mediaModelConfigs: source.mediaModelConfigs.map((model) => ({ ...model, adapterId: 'unknown.adapter' })),
        }),
      ).toThrow()
      expect(() =>
        parseProviderConfigurationV5({
          ...source,
          providerConnections: source.providerConnections.map((connection) => ({
            ...connection,
            credentialSchemaId: 'credential.google-api-key.v1',
          })),
          mediaModelConfigs: [],
        }),
      ).toThrow()
    },
  )
})
