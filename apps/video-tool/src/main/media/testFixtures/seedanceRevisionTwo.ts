import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { migrateProviderConfigurationV4ToV5, type ProviderConfigurationV5MigrationResult } from '@hoodmagic/storage'
import type { ProviderConfigurationV5Catalog } from '../mediaConfigurationV5Contracts'

/** Independent retained fixture, copied from the actual 2015609 source output. */
export const seedanceRevisionTwoFixtures = [
  {
    upstreamModel: 'doubao-seedance-1-5-Pro-251215',
    capabilityValues: {
      supportedResolutions: ['480p', '720p', '1080p'],
      supportedRatios: ['adaptive', '16:9', '4:3', '1:1', '3:4', '9:16', '21:9'],
      durationMin: 4, durationMax: 12, allowSmartDuration: true,
      supportsAudio: true, supportsWebSearch: false, supportsLastFrame: true,
      supportsOmniReference: false, supportsFirstFrame: true, supportsFirstLastFrame: true,
      supportsWatermark: true, supportsSeed: true, supportsCameraFixed: true, videoCapabilityRevision: 2,
    },
    supportsEdit: false, supportsExtend: false,
  },
  {
    upstreamModel: 'doubao-seedance-2-5-260628',
    capabilityValues: {
      supportedResolutions: ['480p', '720p', '1080p'],
      supportedRatios: ['adaptive', '16:9', '4:3', '1:1', '3:4', '9:16', '21:9'],
      durationMin: 4, durationMax: 30, allowSmartDuration: true,
      supportsAudio: true, supportsWebSearch: true, supportsLastFrame: true,
      supportsOmniReference: true, supportsFirstFrame: true, supportsFirstLastFrame: true,
      supportsWatermark: true, supportsSeed: false, supportsCameraFixed: false, videoCapabilityRevision: 2,
    },
    supportsEdit: true, supportsExtend: true,
  },
]

type HistoricalSeedanceV4Source = {
  version: 4
  settings: { defaultVideoModelId: string }
  mediaProviderProfiles: Array<{
    id: string; name: string; enabled: boolean; baseUrl: string; credentialId: string
    modelConfigs: Array<{
      id: string; providerId: string; mediaKind: 'video'; protocol: 'volcengine-seedance'
      label: string; upstreamModel: string; enabled: boolean
      capabilities: (typeof seedanceRevisionTwoFixtures)[number]['capabilityValues']
    }>
  }>
}
type HistoricalSeedanceV4Migration = {
  source: HistoricalSeedanceV4Source
  catalog: ProviderConfigurationV5MigrationResult['mainOnly']['catalog']
  migrationPlan: ProviderConfigurationV5MigrationResult['mainOnly']['migrationPlan']
}
type SeededHistoricalSeedanceStore = {
  modelId: string; profileId: string; connectionId: string
  // These are intentionally raw JSON snapshots: negative tests inject invalid
  // persistence input and must reach the production parser without cleanup.
  original: ReturnType<typeof JSON.parse>
  legacy: ReturnType<typeof JSON.parse>
  v4: HistoricalSeedanceV4Migration | undefined
  expectedCapabilities: ProviderConfigurationV5Catalog['mediaModelConfigs'][number]['capabilityValues']
}

/** Actual retained V4 protocol input, consumed by the production parser/migrator. */
export function migrateHistoricalSeedanceV4(
  historical: (typeof seedanceRevisionTwoFixtures)[number],
  options: Readonly<{ modelId?: string; label?: string; profileName?: string; enabled?: boolean }> = {},
): HistoricalSeedanceV4Migration {
  const modelId = options.modelId ?? 'fixture-v4-seedance-model'
  const source: HistoricalSeedanceV4Source = { version: 4, settings: { defaultVideoModelId: modelId }, mediaProviderProfiles: [{
    id: 'fixture-v4', name: options.profileName ?? 'Historical Seedance profile', enabled: true,
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', credentialId: 'fixture-old-credential-reference',
    modelConfigs: [{ id: modelId, providerId: 'fixture-v4', mediaKind: 'video',
      protocol: 'volcengine-seedance', label: options.label ?? 'Historical Seedance label',
      upstreamModel: historical.upstreamModel, enabled: options.enabled ?? true,
      capabilities: structuredClone(historical.capabilityValues),
    }],
  }] }
  const migration = migrateProviderConfigurationV4ToV5(source)
  return { source, catalog: migration.mainOnly.catalog, migrationPlan: migration.mainOnly.migrationPlan }
}

/** Writes only this test-owned store. Real vaults, configuration and endpoints are never used. */
export async function seedHistoricalSeedanceStore(
  directory: string,
  historical: (typeof seedanceRevisionTwoFixtures)[number],
  options: Readonly<{ enabled?: boolean; legacyV4Identity?: boolean; patchCatalog?: (catalog: ProviderConfigurationV5Catalog) => ProviderConfigurationV5Catalog }> = {},
): Promise<SeededHistoricalSeedanceStore> {
  // Pure migration tests can import the historical literals without loading
  // SQLite, generation runtimes or the public-management integration fixture.
  const { createPublicAdmissionFixture } = await import('../ProviderPublicAdmissionFixture')
  const fixture = await createPublicAdmissionFixture(directory, [])
  let closed = false
  try {
    const { registryFingerprint } = await fixture.facade.listProviderDefinitions()
    const installation = await fixture.facade.upsertProviderInstallation({
      registryFingerprint, providerDefinitionId: 'volcengine', connectionKind: 'official',
      connectionScope: 'volcengine.ark-language-image-video',
      url: 'https://ark.cn-beijing.volces.com/api/v3', apiKey: 'test-fixture-seedance-revision-two',
    })
    const model = await fixture.facade.addManagedModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel: historical.upstreamModel })
    await fixture.facade.setDefaultManagedModel({ registryFingerprint, mediaKind: 'video', modelConfigId: model.id })
    const original = JSON.parse(await readFile(join(directory, 'data.json'), 'utf8'))
    await fixture.close()
    closed = true
    const raw = structuredClone(original)
    const catalog: ProviderConfigurationV5Catalog = raw.providerConfigurationV5
    const savedModel = catalog.mediaModelConfigs.find(item => item.id === model.id)!
    const savedConnection = catalog.providerConnections.find(item => item.id === savedModel.providerConnectionId)!
    const savedProfile = catalog.providerProfiles.find(item => item.id === savedConnection.providerProfileId)!
    const v4 = options.legacyV4Identity ? migrateHistoricalSeedanceV4(historical, {
      modelId: model.id, label: savedModel.label, profileName: savedProfile.name, enabled: options.enabled ?? true,
    }) : undefined
    const legacyProfile = v4?.catalog.providerProfiles[0]
    const legacyConnection = v4?.catalog.providerConnections[0]
    const legacyModel = v4?.catalog.mediaModelConfigs[0]
    const profileId = legacyProfile?.id ?? savedProfile.id
    const connectionId = legacyConnection?.id ?? savedConnection.id
    const rewritten: ProviderConfigurationV5Catalog = {
      ...catalog,
      providerProfiles: catalog.providerProfiles.map(item => {
        if (item.id !== savedProfile.id || !legacyProfile) return item
        return legacyProfile
      }),
      providerConnections: catalog.providerConnections.map(item => {
        if (item.id === savedConnection.id && legacyConnection) {
          // The integration fixture already owns a synthetic vault binding.
          // Reuse only that reference instead of fabricating credentials or a
          // ready runtime binding. All V4 catalog fields come from the migrator.
          return { ...legacyConnection, credentialBindingId: savedConnection.credentialBindingId }
        }
        return item.providerProfileId === savedProfile.id ? { ...item, providerProfileId: profileId } : item
      }),
      mediaModelConfigs: catalog.mediaModelConfigs.map(item => {
        if (item.id !== model.id) return item
        if (legacyModel) return legacyModel
        return { ...item, capabilityValues: structuredClone(historical.capabilityValues), enabled: options.enabled ?? true }
      }),
    }
    raw.providerConfigurationV5 = options.patchCatalog?.(rewritten) ?? rewritten
    await writeFile(join(directory, 'data.json'), JSON.stringify(raw))
    return { modelId: model.id, profileId, connectionId, original, legacy: raw, v4,
      expectedCapabilities: original.providerConfigurationV5.mediaModelConfigs.find((item: { id: string }) => item.id === model.id).capabilityValues }
  } finally { if (!closed) await fixture.close() }
}
