import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  addProviderModelDiscoveryRemoval,
  createDefaultProviderModelDiscoveryV1,
  parseProviderConfigurationV5,
  removeProviderModelDiscoveryRemoval,
  type ProviderModelDiscoveryV1,
} from '@hoodmagic/storage'
import { describe, expect, it, vi } from 'vitest'
import type { CredentialBindingSchema } from '../credentials/credentialStore'
import { toProviderInstallationPublicId } from './installations/ProviderInstallationProjection'
import { MediaConfigurationV5Service, type ProviderConfigurationV5Catalog } from './mediaConfigurationV5Service'
import { audioIntentForAdapter, isAudioAdapterId } from '../features/generation/audio/AudioProviderAdapter'
import { createBuiltInProviderCapabilityRegistry } from './registry/builtInProviderCapabilityRegistry'
import { isOfficialModelRetired } from './registry/officialModelRetirements'

vi.mock('../bootstrap/MainCorePlatformDependencies', () => ({ app: {}, join: () => '', mkdir: vi.fn() }))
import { createMainCoreModelDiscoveryReadinessResolver } from '../bootstrap/MainCoreRuntimeSupport'

type FixtureState = {
  providerConfigurationV5: ProviderConfigurationV5Catalog
  providerModelDiscoveryV1: ProviderModelDiscoveryV1
  historicalSnapshot: { modelConfigId: string; upstreamModel: string; body: string }
}

const createFixture = async () => {
  const registry = createBuiltInProviderCapabilityRegistry()
  const definition = registry.providerDefinitions.get('volcengine')!
  const mediaKinds = ['text', 'image', 'video', 'audio'] as const
  const presets = mediaKinds.map(mediaKind => registry.modelPresets.list().find(preset =>
    preset.providerDefinitionId === definition.id && preset.mediaKind === mediaKind &&
    !isOfficialModelRetired(definition.id, preset.upstreamModel))!)
  expect(presets.every(Boolean)).toBe(true)
  const connections = [0, 1].flatMap(peer => presets.map((preset, index) => {
    const slot = definition.connectionSlots.find(candidate => candidate.allowedAdapterIds.includes(preset.adapterId))!
    const schema = registry.endpointSchemas.get(slot.endpointSchemaId)!
    return {
      id: `connection-${peer}-${index}`, providerProfileId: `profile-${peer}-${index}`, slotId: slot.slotId,
      endpointSchemaId: slot.endpointSchemaId,
      endpointConfig: Object.fromEntries(schema.fields.filter(field => field.required)
        .map(field => [field.key, field.options?.[0]?.value ?? 'https://ark.cn-beijing.volces.com/api/v3'])),
      credentialSchemaId: slot.credentialSchemaId, credentialBindingId: `binding-${peer}-${index}`, enabled: true,
    }
  }))
  const models = connections.map((connection, index) => {
    const preset = presets[index % 4]!
    return {
      id: `model-${index}`, providerConnectionId: connection.id, mediaKind: preset.mediaKind,
      label: 'Same display label', upstreamModel: preset.upstreamModel, adapterId: preset.adapterId,
      contractVersion: 1 as const, capabilitySchemaId: preset.capabilitySchemaId,
      capabilityValues: preset.capabilityValues, enabled: index !== 5,
    }
  })
  const audio = models[3]!
  const catalog: ProviderConfigurationV5Catalog = {
    version: 5,
    providerProfiles: connections.map(connection => ({ id: connection.providerProfileId,
      providerDefinitionId: definition.id, connectionKind: 'official', name: 'Same provider label', enabled: true })),
    providerConnections: connections,
    mediaModelConfigs: models,
    retiredModelBindings: [],
    defaults: { defaultTextModelId: models[0]!.id, defaultImageModelId: models[1]!.id,
      defaultVideoModelId: models[2]!.id, defaultAudioModelId: audio.id,
      ...(isAudioAdapterId(audio.adapterId) ? {
        [audioIntentForAdapter(audio.adapterId) === 'speech' ? 'defaultSpeechModelId' :
          audioIntentForAdapter(audio.adapterId) === 'music' ? 'defaultMusicModelId' :
          audioIntentForAdapter(audio.adapterId) === 'video_to_sound' ? 'defaultVideoToSoundModelId' : 'defaultTextToSoundModelId']: audio.id,
      } : {}) },
  }
  const root = resolve(process.cwd(), '../../output/ui-simplification-2026-10-23')
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'removed-renderer-catalog-'))
  const statePath = join(directory, 'state.json')
  const initial: FixtureState = { providerConfigurationV5: catalog,
    providerModelDiscoveryV1: createDefaultProviderModelDiscoveryV1(),
    historicalSnapshot: { modelConfigId: models[0]!.id, upstreamModel: models[0]!.upstreamModel, body: 'Retain accepted history' } }
  const read = async (): Promise<FixtureState> => JSON.parse(await readFile(statePath, 'utf8')) as FixtureState
  const save = async (state: FixtureState) => writeFile(statePath, JSON.stringify(state))
  await save(initial)
  const getBinding = vi.fn(async () => ({ apiKey: 'local-fixture-only' }))
  const credentials = { getBinding, replaceBinding: vi.fn(async () => {}), deleteBinding: vi.fn(async () => {}),
    bindingStatus: async (_: string, schema: CredentialBindingSchema) => ({ schemaId: schema.id, complete: true, usable: true,
      fields: schema.fields.map(field => ({ fieldKey: field.key, configured: true })) }) }
  const readDiscoveryData = async () => {
    const state = await read()
    return { providerConfigurationV5: parseProviderConfigurationV5(state.providerConfigurationV5),
      providerModelDiscoveryV1: state.providerModelDiscoveryV1 }
  }
  const open = () => new MediaConfigurationV5Service({ registry, credentialStore: credentials,
    modelDiscoveryReadinessResolver: createMainCoreModelDiscoveryReadinessResolver({ read: readDiscoveryData }),
    catalogStore: { read: async () => (await read()).providerConfigurationV5,
      transact: async mutator => {
        const state = await read(), next = await mutator(state.providerConfigurationV5)
        await save({ ...state, providerConfigurationV5: next }); return next
      } } })
  const identity = (model: Pick<ProviderConfigurationV5Catalog['mediaModelConfigs'][number],
    'providerConnectionId' | 'adapterId' | 'contractVersion' | 'upstreamModel'>) => ({
    providerInstallationId: toProviderInstallationPublicId(connections.find(item => item.id === model.providerConnectionId)!.providerProfileId),
    providerConnectionId: model.providerConnectionId, adapterId: model.adapterId,
    contractVersion: model.contractVersion, upstreamModel: model.upstreamModel,
  })
  return { models, directory, statePath, read, save, open, identity, getBinding }
}

describe('removed model Renderer catalog projection', () => {
  it('excludes deleted bindings of every media kind across refresh and cold reopen while retaining history and same-name peers', async () => {
    const fixture = await createFixture()
    const service = fixture.open()
    const first = await service.listRendererGenerationRuntimeCatalog()
    expect(first.models).toHaveLength(8)
    expect(first.models.find(model => model.modelConfigId === 'model-5')).toMatchObject({ readiness: 'unavailable' })
    const state = await fixture.read()
    const targets = state.providerConfigurationV5.mediaModelConfigs.slice(0, 4)
    let discovery = state.providerModelDiscoveryV1
    for (const target of targets) discovery = addProviderModelDiscoveryRemoval(discovery, fixture.identity(target), '2026-10-23T00:00:00.000Z')
    await fixture.save({ ...state, providerModelDiscoveryV1: discovery,
      providerConfigurationV5: { ...state.providerConfigurationV5,
        // Keep text enabled and defaults stale to cover the durable-tombstone
        // crash window independently of ordinary disable/default cleanup.
        mediaModelConfigs: state.providerConfigurationV5.mediaModelConfigs.map((model, index) => index > 0 && index < 4 ? { ...model, enabled: false } : model) } })
    const original = await readFile(fixture.statePath, 'utf8')
    for (const current of [service, fixture.open(), fixture.open()]) {
      const renderer = await current.listRendererGenerationRuntimeCatalog()
      expect(renderer.models.map(model => model.modelConfigId)).toEqual(['model-4', 'model-5', 'model-6', 'model-7'])
      expect(new Set(renderer.models.map(model => model.mediaKind))).toEqual(new Set(['text', 'image', 'video', 'audio']))
      expect(renderer.models.find(model => model.modelConfigId === 'model-5')).toMatchObject({ readiness: 'unavailable' })
      expect(renderer.defaults).toEqual({text:'model-4', speech:'model-7'})
      const settings = await current.listRuntimeCatalog()
      expect(settings.mediaModelConfigs).toHaveLength(8)
      for (const target of targets) expect(settings.mediaModelConfigs.find(model => model.id === target.id)?.runtimeReadiness)
        .toEqual({ state: 'unavailable', reasonCode: 'model_removed' })
      expect(settings.defaults).toEqual({defaultTextModelId:'model-4', defaultSpeechModelId:'model-7'})
      await expect(current.resolveRuntimeBinding(targets[0]!.id, 'text')).rejects.toMatchObject({ code: 'model_runtime_unavailable' })
      expect(await readFile(fixture.statePath, 'utf8')).toBe(original)
    }
    expect((await fixture.read()).historicalSnapshot).toEqual(state.historicalSnapshot)
    expect(fixture.getBinding).not.toHaveBeenCalled()
    await writeFile(join(fixture.directory, 'result.json'), JSON.stringify({ status: 'Passed', mediaKinds: ['text', 'image', 'video', 'audio'],
      targetIds: targets.map(model => model.id), peersVisible: ['model-4', 'model-5', 'model-6', 'model-7'], coldReopens: 2,
      removedDefaultsCleared: true, historyPreserved: true, projectionReadOnly: true, networkCalls: 0 }, null, 2))
  })

  it('shows an explicitly restored binding again without changing its saved identity or silently enabling it', async () => {
    const fixture = await createFixture(), service = fixture.open()
    await service.listRendererGenerationRuntimeCatalog()
    const state = await fixture.read(), target = state.providerConfigurationV5.mediaModelConfigs[0]!
    const removed = addProviderModelDiscoveryRemoval(state.providerModelDiscoveryV1, fixture.identity(target), '2026-10-23T00:00:00.000Z')
    await fixture.save({ ...state, providerModelDiscoveryV1: removed, providerConfigurationV5: { ...state.providerConfigurationV5,
      mediaModelConfigs: state.providerConfigurationV5.mediaModelConfigs.map(model => model.id === target.id ? { ...model, enabled: false } : model) } })
    expect((await service.listRendererGenerationRuntimeCatalog()).models.some(model => model.modelConfigId === target.id)).toBe(false)
    const retained = await fixture.read()
    await fixture.save({ ...retained, providerModelDiscoveryV1: removeProviderModelDiscoveryRemoval(retained.providerModelDiscoveryV1, fixture.identity(target)) })
    for (const current of [service, fixture.open()]) {
      expect((await current.listRendererGenerationRuntimeCatalog()).models.find(model => model.modelConfigId === target.id))
        .toMatchObject({ modelConfigId: target.id, readiness: 'unavailable' })
      expect((await current.listRuntimeCatalog()).mediaModelConfigs.find(model => model.id === target.id))
        .toMatchObject({ enabled: false, upstreamModel: target.upstreamModel, runtimeReadiness: { state: 'unavailable', reasonCode: 'model_disabled' } })
    }
    const connection = state.providerConfigurationV5.providerConnections.find(item => item.id === target.providerConnectionId)!
    await service.setMediaModelEnabled(connection.providerProfileId, target.id, true)
    expect((await service.listRendererGenerationRuntimeCatalog()).models.find(model => model.modelConfigId === target.id))
      .toMatchObject({ readiness: 'ready' })
    expect((await fixture.read()).historicalSnapshot).toEqual(state.historicalSnapshot)
    expect(fixture.getBinding).not.toHaveBeenCalled()
  })
})
