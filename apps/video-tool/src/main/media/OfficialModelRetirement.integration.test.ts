import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { MediaConfigurationV5Service, type ProviderConfigurationV5Catalog } from './mediaConfigurationV5Service'
import { createBuiltInProviderCapabilityRegistry } from './registry/builtInProviderCapabilityRegistry'
import { BAILIAN_OFFICIAL_RETIREMENT_NOTICES, isOfficialModelRetired, officialModelRetirementSource } from './registry/officialModelRetirements'
import { createBuiltInModelSupportDescriptors, ModelSupportRegistry } from './discovery/ModelSupportRegistry'
import type { CredentialBindingSchema } from '../credentials/credentialStore'

describe('exact official model retirement without destructive migration', () => {
  it('applies the six literal notice lists only to Bailian, never prefixes or another operator', () => {
    expect(BAILIAN_OFFICIAL_RETIREMENT_NOTICES).toHaveLength(6)
    for (const notice of BAILIAN_OFFICIAL_RETIREMENT_NOTICES) for (const model of notice.models) {
      expect(isOfficialModelRetired('bailian', model)).toBe(true)
      expect(officialModelRetirementSource('bailian', model)).toBe(notice.url)
      expect(isOfficialModelRetired('third-party-compatible', model)).toBe(false)
      expect(isOfficialModelRetired('minimax', model)).toBe(false)
      expect(isOfficialModelRetired('bailian', model + '-unreviewed-snapshot')).toBe(false)
    }
    for (const model of ['qwen3.8-max', 'qwen3-vl-plus', 'deepseek-v4-flash-0731', 'qwen-long', 'cosyvoice-v3-flash', 'cosyvoice-v3.5']) {
      expect(isOfficialModelRetired('bailian', model)).toBe(false)
    }
  })
  it('retains all affected configured presets across actual JSON restarts but rejects discovery, new admission and execution', async () => {
    const registry = createBuiltInProviderCapabilityRegistry()
    const presets = registry.modelPresets.list().filter(p => isOfficialModelRetired(p.providerDefinitionId, p.upstreamModel))
    const historical = (['image', 'audio'] as const).map(mediaKind => {
      const current = registry.modelPresets.list().find(p => p.providerDefinitionId === 'bailian' && p.mediaKind === mediaKind)!
      return { ...current, id: 'historical-' + mediaKind, upstreamModel: mediaKind === 'image' ? 'qwen-image' : 'qwen-tts' }
    })
    const retained = [...presets, ...historical]
    expect(presets.length).toBeGreaterThan(10)
    expect(new Set(retained.map(p => p.mediaKind))).toEqual(new Set(['text', 'image', 'video', 'audio']))
    const support = new ModelSupportRegistry(createBuiltInModelSupportDescriptors(registry.modelPresets.list()))
    const definition = registry.providerDefinitions.get('bailian')!
    const connections = definition.connectionSlots.map((slot, index) => {
      const schema = registry.endpointSchemas.get(slot.endpointSchemaId)!
      return { id: 'c' + index, providerProfileId: 'p' + index, slotId: slot.slotId, endpointSchemaId: slot.endpointSchemaId,
        endpointConfig: Object.fromEntries(schema.fields.filter(f => f.required).map(f => [f.key, f.options?.[0]?.value ?? 'https://dashscope.aliyuncs.com'])),
        credentialSchemaId: slot.credentialSchemaId, credentialBindingId: 'opaque' + index, enabled: true }
    })
    const models = retained.map((preset, index) => {
      const slot = definition.connectionSlots.find(s => s.allowedAdapterIds.includes(preset.adapterId))!
      const connection = connections.find(c => c.slotId === slot.slotId)!
      expect(support.match({ providerDefinitionId: 'bailian', upstreamModel: preset.upstreamModel })).toBeUndefined()
      expect(support.matchRuntime({ providerDefinitionId: 'bailian', upstreamModel: preset.upstreamModel, adapterId: preset.adapterId })).toBeUndefined()
      return { id: 'm' + index, providerConnectionId: connection.id, mediaKind: preset.mediaKind, label: preset.upstreamModel,
        upstreamModel: preset.upstreamModel, adapterId: preset.adapterId, contractVersion: 1 as const,
        capabilitySchemaId: preset.capabilitySchemaId, capabilityValues: preset.capabilityValues, enabled: true }
    })
    const catalog: ProviderConfigurationV5Catalog = { version: 5,
      providerProfiles: connections.map(connection => ({ id: connection.providerProfileId, providerDefinitionId: 'bailian', name: 'Historical fixture ' + connection.slotId, enabled: true })),
      providerConnections: connections, mediaModelConfigs: models, retiredModelBindings: [],
      defaults: { defaultTextModelId: models.find(m => m.mediaKind === 'text')!.id } }
    mkdirSync('../../output/verification', { recursive: true })
    const directory = mkdtempSync('../../output/verification/provider-official-retired-')
    const file = directory + '/catalog.json'
    writeFileSync(file, JSON.stringify(catalog))
    const original = readFileSync(file, 'utf8')
    const getBinding = vi.fn(async () => ({ apiKey: 'local-fixture-only' }))
    const credentialStore = { getBinding, replaceBinding: vi.fn(async () => {}), deleteBinding: vi.fn(async () => {}),
      bindingStatus: async (_: string, schema: CredentialBindingSchema) => ({ schemaId: schema.id, complete: true, usable: true,
        fields: schema.fields.map(field => ({ fieldKey: field.key, configured: true })) }) }
    for (let restart = 0; restart < 2; restart++) {
      const service = new MediaConfigurationV5Service({ registry, credentialStore,
        catalogStore: { read: async () => JSON.parse(readFileSync(file, 'utf8')) as ProviderConfigurationV5Catalog,
          transact: async mutator => { const next = await mutator(JSON.parse(readFileSync(file, 'utf8'))); writeFileSync(file, JSON.stringify(next)); return next } } })
      const settings = await service.listRuntimeCatalog()
      expect(settings.mediaModelConfigs).toHaveLength(models.length)
      expect(settings.mediaModelConfigs.every(model => model.buildStatus.state === 'retired' &&
        model.runtimeReadiness.state === 'unavailable' && model.runtimeReadiness.reasonCode === 'model_protocol_retired')).toBe(true)
      const renderer = await service.listRendererGenerationRuntimeCatalog()
      expect(renderer.models.every(model => model.readiness === 'unavailable')).toBe(true)
      expect(renderer.defaults.text).toBeUndefined()
      for (const [index, model] of models.entries()) {
        await expect(service.resolveRuntimeBinding(model.id)).rejects.toMatchObject({ code: 'model_protocol_retired' })
        if (index < presets.length) await expect(service.createMediaModelFromPreset(model.providerConnectionId, presets[index]!.id)).rejects.toMatchObject({ code: 'model_protocol_retired' })
        await expect(service.createMediaModel({ providerProfileId: connections.find(c => c.id === model.providerConnectionId)!.providerProfileId, providerConnectionId: model.providerConnectionId,
          adapterId: model.adapterId, upstreamModel: model.upstreamModel, capabilityValues: model.capabilityValues })).rejects.toMatchObject({ code: 'model_protocol_retired' })
      }
      expect(readFileSync(file, 'utf8')).toBe(original)
    }
    expect(getBinding).not.toHaveBeenCalled()
    writeFileSync(directory + '/summary.json', JSON.stringify({ affectedPresets: presets.length, mediaKinds: [...new Set(models.map(m => m.mediaKind))], restartCount: 2, unchanged: true }, null, 2))
  })
})
