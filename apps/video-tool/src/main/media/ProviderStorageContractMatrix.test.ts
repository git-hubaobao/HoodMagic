import { describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createBuiltInProviderCapabilityRegistry } from './registry/builtInProviderCapabilityRegistry'
import { createDefaultVideoToolData, parseProviderConfigurationV5, sanitizeVideoToolData } from '@hoodmagic/storage'
describe('full provider storage contract matrix', () => {
  it('retains every registered provider adapter target through V5 parsing', () => {
    const registry = createBuiltInProviderCapabilityRegistry()
    const targets = registry.adapters.list().flatMap(adapter => adapter.supportedProviderDefinitionIds.flatMap(providerDefinitionId =>
      registry.providerDefinitions.get(providerDefinitionId)!.connectionSlots.filter(slot => slot.allowedAdapterIds.includes(adapter.adapterId)).map(slot => ({
        adapterId: adapter.adapterId, providerDefinitionId, slotId: slot.slotId, endpointSchemaId: slot.endpointSchemaId,
        credentialSchemaId: slot.credentialSchemaId, capabilitySchemaId: adapter.capabilitySchemaId, mediaKind: adapter.mediaKind,
      }))))
    mkdirSync('../../output/verification', { recursive: true })
    const directory = mkdtempSync('../../output/verification/provider-storage-roundtrip-')
    const baseline = createDefaultVideoToolData()
    const failures: string[] = []
    for (const target of targets) {
      try {
        const parsed = parseProviderConfigurationV5({
          version: 5, providerProfiles: [{ id: 'p', providerDefinitionId: target.providerDefinitionId, name: 'Fixture', enabled: true }],
          providerConnections: [{ id: 'c', providerProfileId: 'p', slotId: target.slotId, endpointSchemaId: target.endpointSchemaId,
            endpointConfig: {}, credentialSchemaId: target.credentialSchemaId, credentialBindingId: 'fixture-opaque', enabled: true }],
          mediaModelConfigs: [{ id: 'm', providerConnectionId: 'c', adapterId: target.adapterId, contractVersion: 1,
            mediaKind: target.mediaKind, upstreamModel: 'fixture-reviewed', label: 'Fixture', capabilitySchemaId: target.capabilitySchemaId,
            capabilityValues: {}, enabled: false }], defaults: {}, retiredModelBindings: [],
        })
        const presets = registry.modelPresets.list().filter(preset => preset.providerDefinitionId === target.providerDefinitionId && preset.adapterId === target.adapterId)
        for (const [index, preset] of presets.entries()) {
          const saved = { ...parsed, mediaModelConfigs: [{ ...parsed.mediaModelConfigs[0]!, upstreamModel: preset.upstreamModel,
            capabilityValues: preset.capabilityValues, enabled: true }], defaults: { [['text', 'image', 'video', 'audio'].includes(target.mediaKind) ? 'default' + target.mediaKind[0]!.toUpperCase() + target.mediaKind.slice(1) + 'ModelId' : 'defaultTextModelId']: 'm' } }
          const file = directory + '/' + target.providerDefinitionId + '-' + target.adapterId + '-' + index + '.json'
          writeFileSync(file, JSON.stringify({ ...baseline, providerConfigurationV5: saved }))
          const restarted = sanitizeVideoToolData(JSON.parse(readFileSync(file, 'utf8'))).providerConfigurationV5
          expect(restarted.mediaModelConfigs).toHaveLength(1)
          expect(restarted.mediaModelConfigs[0]).toMatchObject({ id: 'm', adapterId: preset.adapterId, upstreamModel: preset.upstreamModel, enabled: true })
          expect(restarted.providerConnections[0]?.credentialBindingId).toBe('fixture-opaque')
          expect(restarted.defaults).toMatchObject(saved.defaults)
          expect(sanitizeVideoToolData(JSON.parse(JSON.stringify({ ...baseline, providerConfigurationV5: restarted }))).providerConfigurationV5).toEqual(restarted)
        }
        const spoofed = { ...parsed, mediaModelConfigs: [{ ...parsed.mediaModelConfigs[0]!, adapterId: 'unregistered.adapter' }] }
        expect(() => parseProviderConfigurationV5(spoofed)).toThrow()
        if (!registry.adapters.list().find(adapter => adapter.adapterId === target.adapterId)!.supportedProviderDefinitionIds.includes('third-party-compatible')) {
          expect(() => parseProviderConfigurationV5({ ...parsed, providerProfiles: [{ ...parsed.providerProfiles[0]!, providerDefinitionId: 'third-party-compatible' }],
            providerConnections: [{ ...parsed.providerConnections[0]!, endpointSchemaId: 'endpoint.openai-compatible.v1', credentialSchemaId: 'credential.openai-bearer.v1' }] })).toThrow()
        }
      } catch (error) { failures.push(target.providerDefinitionId + '/' + target.adapterId + ': ' + (error as Error).message) }
    }
    writeFileSync(directory + '/summary.json', JSON.stringify({ targets: targets.length, presets: registry.modelPresets.list().length, failures }, null, 2))
    expect(failures).toEqual([])
  })
})
