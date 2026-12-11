import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as atomicJson from '../../../apps/video-tool/src/main/persistence/atomicJson'
import { VideoToolDataStore } from '../../../apps/video-tool/src/main/videoToolDataStore'
import { describe, expect, it, vi } from 'vitest'
import { assertV5Catalog, migrateProviderConfigurationV4ToV5, parseProviderConfigurationV5, toRuntimeCatalogSafeProjection } from './providerConfigurationV5'
import { retiredMoyuAdapterTargets } from './providerConfigurationV5ExpandedTargets'
import { sanitizeProviderConfigurationV5 } from './videoToolDataProviderConfiguration'
import { createDefaultVideoToolData } from './videoToolDataDefaults'

const oldCatalog = (enabled: boolean) => ({
  version: 5,
  providerProfiles: [{ id: 'relay', providerDefinitionId: 'third-party-compatible', name: 'Existing relay', enabled: true }],
  providerConnections: ['text', 'image', 'video', 'audio'].map(kind => ({ id: kind, providerProfileId: 'relay', slotId: `${kind}-generation`, endpointSchemaId: 'endpoint.openai-compatible.v1', endpointConfig: { baseUrl: 'https://existing.example.test/v1' }, credentialSchemaId: 'credential.openai-bearer.v1', credentialBindingId: `credential-${kind}`, enabled: true })),
  mediaModelConfigs: [
    ...retiredMoyuAdapterTargets.map(target => ({ id: target.adapterId, providerConnectionId: target.mediaKind, mediaKind: target.mediaKind, label: target.adapterId, upstreamModel: 'historical-model', adapterId: target.adapterId, capabilitySchemaId: target.capabilitySchemaId, capabilityValues: { opaqueHistoricalSetting: true }, contractVersion: 1, enabled })),
    { id: 'generic-text', providerConnectionId: 'text', mediaKind: 'text', label: 'Generic', upstreamModel: 'reviewed-model', adapterId: 'openai.chat-completions', capabilitySchemaId: 'capability.openai.chat-completions.v1', capabilityValues: {}, contractVersion: 1, enabled: true },
  ],
  retiredModelBindings: [],
  defaults: { defaultTextModelId: 'generic-text', defaultImageModelId: 'moyu.images', defaultVideoModelId: 'moyu.video', defaultAudioModelId: 'moyu.seed-audio', defaultSpeechModelId: 'moyu.seed-audio', defaultMusicModelId: 'moyu.mureka' },
})

describe('retired Moyu storage read boundary', () => {
  it.each([true, false])('retires all nine %s bindings before strict validation without changing unrelated credentials/defaults', enabled => {
    const old = oldCatalog(enabled)
    expect(() => assertV5Catalog(old)).toThrow()
    const catalog = sanitizeProviderConfigurationV5(JSON.parse(JSON.stringify({ providerConfigurationV5: old })), 5, createDefaultVideoToolData().settings)
    expect(catalog.retiredModelBindings).toHaveLength(9)
    expect(catalog.mediaModelConfigs.map(model => model.id)).toEqual(['generic-text'])
    expect(catalog.defaults).toEqual({ defaultTextModelId: 'generic-text' })
    expect(catalog.providerConnections.find(connection => connection.id === 'text')?.enabled).toBe(true)
    expect(catalog.providerConnections.filter(connection => connection.id !== 'text').every(connection => !connection.enabled)).toBe(true)
    expect(catalog.providerConnections.map(connection => connection.credentialBindingId)).toEqual(old.providerConnections.map(connection => connection.credentialBindingId))
    expect(catalog.retiredModelBindings.map(binding => binding.sourceModel?.id)).toEqual(retiredMoyuAdapterTargets.map(target => target.adapterId))
    expect(() => assertV5Catalog(catalog)).not.toThrow()
    expect(parseProviderConfigurationV5(JSON.parse(JSON.stringify(catalog)))).toEqual(catalog)
    expect(old.mediaModelConfigs).toHaveLength(10)
    expect(JSON.stringify(toRuntimeCatalogSafeProjection(catalog))).not.toContain('sourceModel')
    expect(JSON.stringify(toRuntimeCatalogSafeProjection(catalog))).not.toContain('existing.example.test')
  })
  it('does not infer retirement from a generic connection URL or label', () => {
    const old = oldCatalog(true)
    old.mediaModelConfigs = old.mediaModelConfigs.filter(model => model.id === 'generic-text')
    old.defaults = { defaultTextModelId: 'generic-text' } as typeof old.defaults
    expect(parseProviderConfigurationV5(old).retiredModelBindings).toEqual([])
  })
  it.each(retiredMoyuAdapterTargets)('reads explicit V4 $adapterId identity including disabled entries', target => {
    const input = { version: 4, settings: {}, mediaProviderProfiles: [{ id: 'legacy', name: 'Legacy', baseUrl: 'https://example.test', credentialId: 'existing', enabled: true, modelConfigs: [{ id: 'old-model', providerId: 'legacy', mediaKind: target.mediaKind, label: 'Old', upstreamModel: 'old', protocol: target.adapterId, capabilities: {}, enabled: false }] }] }
    const migrated = migrateProviderConfigurationV4ToV5(JSON.parse(JSON.stringify(input)))
    expect(migrated.mainOnly.catalog.mediaModelConfigs).toEqual([])
    expect(migrated.mainOnly.catalog.retiredModelBindings[0]).toMatchObject({ modelConfigId: 'old-model', mediaKind: target.mediaKind, retiredProtocol: target.adapterId })
    expect(migrated.mainOnly.migrationPlan.credentialFanOut).toEqual([])
  })
  it('rejects malformed historical contracts without changing the only input copy', () => {
    const old = oldCatalog(true)
    old.mediaModelConfigs[0]!.capabilitySchemaId = 'capability.unrecognized.v1'
    const before = JSON.stringify(old)
    expect(() => parseProviderConfigurationV5(old)).toThrow()
    expect(JSON.stringify(old)).toBe(before)
  })
})

const fixtureRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../tmp')
const withPersistedLegacyCatalog = async (run: (path: string, bytes: string) => Promise<void>, document: unknown = { ...createDefaultVideoToolData(), providerConfigurationV5: oldCatalog(false) }) => {
  await mkdir(fixtureRoot, { recursive: true })
  const directory = await mkdtemp(join(fixtureRoot, 'moyu-retirement-'))
  const child = relative(fixtureRoot, directory)
  if (!child || child.startsWith('..') || isAbsolute(child)) throw new Error('invalid_fixture_cleanup')
  const path = join(directory, 'data.json')
  const bytes = JSON.stringify(document)
  try { await writeFile(path, bytes, 'utf8'); await run(path, bytes) }
  finally { vi.restoreAllMocks(); await rm(directory, { recursive: true, force: true }) }
}

describe('Moyu retirement at the file read boundary', () => {
  it('loads disabled old bindings from disk and publishes an idempotent catalog across restart', async () => {
    await withPersistedLegacyCatalog(async path => {
      const first = await new VideoToolDataStore(path).readStrict()
      expect(first.providerConfigurationV5?.retiredModelBindings).toHaveLength(9)
      expect(first.providerConfigurationV5?.mediaModelConfigs.map(model => model.id)).toEqual(['generic-text'])
      const bytes = await readFile(path, 'utf8')
      const spy = vi.spyOn(atomicJson, 'atomicWriteJson')
      expect(await new VideoToolDataStore(path).readStrict()).toEqual(first)
      expect(await readFile(path, 'utf8')).toBe(bytes)
      expect(spy).not.toHaveBeenCalled()
    })
  })
  it('keeps the original bytes after failed publication and can migrate on the next restart', async () => {
    await withPersistedLegacyCatalog(async (path, bytes) => {
      const spy = vi.spyOn(atomicJson, 'atomicWriteJson').mockRejectedValueOnce(new Error('fixture_commit_failed'))
      await expect(new VideoToolDataStore(path).readStrict()).rejects.toThrow('fixture_commit_failed')
      expect(await readFile(path, 'utf8')).toBe(bytes)
      spy.mockRestore()
      const reopened = await new VideoToolDataStore(path).readStrict()
      expect(reopened.providerConfigurationV5?.retiredModelBindings).toHaveLength(9)
      expect(reopened.providerConfigurationV5?.defaults).toEqual({ defaultTextModelId: 'generic-text' })
    })
  })
})

it('reads every disabled Moyu V4 protocol from the real storage file before strict new-catalog validation', async () => {
  const { providerConfigurationV5: _catalog, ...base } = createDefaultVideoToolData()
  const document = { ...base, mediaProviderProfiles: [{ id: 'legacy', name: 'Legacy', baseUrl: 'https://example.test', credentialId: 'existing', enabled: true, modelConfigs: retiredMoyuAdapterTargets.map(target => ({ id: target.adapterId, providerId: 'legacy', mediaKind: target.mediaKind, label: 'Old', upstreamModel: 'old', protocol: target.adapterId, capabilities: {}, enabled: false })) }] }
  await withPersistedLegacyCatalog(async path => {
    const first = await new VideoToolDataStore(path).readStrict()
    expect(first.providerConfigurationV5?.retiredModelBindings).toHaveLength(9)
    expect(first.providerConfigurationV5?.mediaModelConfigs).toEqual([])
    expect(await new VideoToolDataStore(path).readStrict()).toEqual(first)
  }, document)
})
