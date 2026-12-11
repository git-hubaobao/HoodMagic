import { describe, expect, it } from 'vitest'
import type { ProviderConfigurationV5Catalog } from './mediaConfigurationV5Contracts'
import { upgradeVolcengineVideoCapabilities } from './volcengineVideoCapabilityUpgrade'
import { additionalOfficialSeedancePresets, standardSeedanceValues } from './registry/volcengineVideoContract'
import { migrateHistoricalSeedanceV4, seedanceRevisionTwoFixtures } from './testFixtures/seedanceRevisionTwo'

const legacy = {
  supportedResolutions: ['720p'],
  supportedRatios: ['adaptive'],
  durationMin: 5,
  durationMax: 5,
  supportsAudio: false,
  supportsWebSearch: false,
  supportsLastFrame: false,
  supportsOmniReference: true,
  supportsFirstFrame: false,
  supportsFirstLastFrame: false,
}
const fixture = (): ProviderConfigurationV5Catalog =>
  ({
    version: 5,
    providerProfiles: [{ id: 'profile-kept', providerDefinitionId: 'volcengine' }],
    providerConnections: [
      {
        id: 'connection-kept',
        providerProfileId: 'profile-kept',
        credentialBindingId: 'synthetic-key-reference',
        endpointConfig: { baseUrl: 'https://ark.cn-beijing.volces.com/api/v3' },
      },
    ],
    mediaModelConfigs: [
      {
        id: 'model-kept',
        providerConnectionId: 'connection-kept',
        adapterId: 'volcengine.seedance',
        contractVersion: 1,
        upstreamModel: 'doubao-seedance-2-0-260128',
        mediaKind: 'video',
        enabled: false,
        displayName: 'My video model',
        catalogSource: 'builtin',
        capabilitySchemaId: 'capability.volcengine.seedance.v1',
        capabilityValues: legacy,
      },
    ],
    retiredModelBindings: [],
    defaults: { defaultVideoModelId: 'model-kept' },
  }) as unknown as ProviderConfigurationV5Catalog

describe('official SD2 legacy capability upgrade', () => {
  it.each(['doubao-seedance-2-0-260128', 'doubao-seedance-2-0-fast-260128', 'doubao-seedance-2-0-mini-260615'])('adds only reviewed revision 3 operations for %s and preserves JSON restart state', (upstreamModel) => {
    const base = fixture()
    const before: ProviderConfigurationV5Catalog = { ...base, mediaModelConfigs: [{ ...base.mediaModelConfigs[0]!, upstreamModel, capabilityValues: { ...legacy, durationMax: 9, supportedResolutions: ['720p'], videoCapabilityRevision: 2 } }] }
    const serializedBefore = JSON.stringify(before)
    const next = upgradeVolcengineVideoCapabilities(JSON.parse(serializedBefore))
    expect(next.mediaModelConfigs[0]).toEqual({ ...before.mediaModelConfigs[0], capabilityValues: { ...before.mediaModelConfigs[0]!.capabilityValues, supportsEdit: true, supportsExtend: true, videoCapabilityRevision: 3 } })
    expect(next.defaults).toEqual(before.defaults)
    expect(next.providerConnections).toEqual(before.providerConnections)
    expect(JSON.stringify(before)).toBe(serializedBefore)
    const restarted = JSON.parse(JSON.stringify(next)) as ProviderConfigurationV5Catalog
    expect(upgradeVolcengineVideoCapabilities(restarted)).toBe(restarted)
  })
  it('does not expand revision 2 for older models, alternate adapters, manual catalogs or relay profiles', () => {
    for (const patch of [
      { upstreamModel: 'doubao-seedance-1-5-Pro-251215' },
      { upstreamModel: 'doubao-seedance-2-0-unreviewed' },
      { adapterId: 'moyu.video' },
      { catalogSource: 'manual' },
      { contractVersion: 2 },
    ]) {
      const before = fixture()
      const current = { ...before, mediaModelConfigs: before.mediaModelConfigs.map(model => ({ ...model, capabilityValues: { ...legacy, videoCapabilityRevision: 2 }, ...patch })) } as ProviderConfigurationV5Catalog
      expect(upgradeVolcengineVideoCapabilities(current)).toBe(current)
    }
    for (const providerDefinitionId of ['moyu', 'custom']) {
      const before = fixture()
      const current = { ...before, providerProfiles: before.providerProfiles.map(profile => ({ ...profile, providerDefinitionId })), mediaModelConfigs: before.mediaModelConfigs.map(model => ({ ...model, capabilityValues: { ...legacy, videoCapabilityRevision: 2 } })) } as ProviderConfigurationV5Catalog
      expect(upgradeVolcengineVideoCapabilities(current)).toBe(current)
    }
  })

  it('upgrades a reviewed revision while retaining disabled identity and default', () => {
    const before = fixture()
    const withRevision = { ...before, mediaModelConfigs: before.mediaModelConfigs.map(model => ({ ...model, capabilityValues: { ...legacy, videoCapabilityRevision: 1 } })) }
    const next = upgradeVolcengineVideoCapabilities(withRevision)
    expect(next.mediaModelConfigs[0]).toMatchObject({ id: 'model-kept', enabled: false, capabilityValues: { videoCapabilityRevision: 3 } })
    expect(next.defaults).toBe(before.defaults)
    expect(upgradeVolcengineVideoCapabilities(next)).toBe(next)
  })
  it('restores full capabilities in place, preserves identities and is idempotent', () => {
    const before = fixture()
    const next = upgradeVolcengineVideoCapabilities(before)
    expect(next.mediaModelConfigs[0]?.capabilityValues).toMatchObject({
      supportedResolutions: ['480p', '720p', '1080p', '4k'],
      durationMin: 4,
      durationMax: 15,
      allowSmartDuration: true,
      supportsFirstLastFrame: true,
      supportsAudio: true,
      supportsWebSearch: true,
      supportsLastFrame: true,
      supportsWatermark: true,
      supportsSeed: false,
      videoCapabilityRevision: 3,
    })
    expect(next.mediaModelConfigs[0]).toMatchObject({ id: 'model-kept', enabled: false, displayName: 'My video model' })
    expect(next.providerConnections).toBe(before.providerConnections)
    expect(next.providerProfiles).toBe(before.providerProfiles)
    expect(next.defaults).toBe(before.defaults)
    expect(before.mediaModelConfigs[0]?.capabilityValues).toEqual(legacy)
    expect(upgradeVolcengineVideoCapabilities(next)).toBe(next)
  })
  it('does not overwrite unknown provenance, custom limits or another model identity', () => {
    for (const patch of [
      { catalogSource: 'manual' },
      { upstreamModel: 'custom-seedance' },
      { capabilityValues: { ...legacy, durationMax: 8 } },
      { capabilityValues: { ...legacy, supportsSeed: true } },
    ]) {
      const before = fixture()
      const custom = {
        ...before,
        mediaModelConfigs: before.mediaModelConfigs.map((model) => ({ ...model, ...patch })),
      } as ProviderConfigurationV5Catalog
      expect(upgradeVolcengineVideoCapabilities(custom)).toBe(custom)
    }
  })
})

const reviewedSeedanceCases = [
  { upstreamModel: 'doubao-seedance-2-0-260128', capabilityValues: standardSeedanceValues() },
  ...additionalOfficialSeedancePresets(),
]
const lostRevisionThree = (reviewed = reviewedSeedanceCases[0]!): ProviderConfigurationV5Catalog => {
  const base = fixture()
  return {
    ...base,
    providerProfiles: base.providerProfiles.map(profile => ({ ...profile, connectionKind: 'official' })),
    providerConnections: base.providerConnections.map(connection => ({
      ...connection, slotId: 'video-generation', endpointSchemaId: 'endpoint.volcengine-seedance-url.v1',
      credentialSchemaId: 'credential.volcengine-ark.v1',
    })),
    mediaModelConfigs: base.mediaModelConfigs.map(model => ({
      ...model, upstreamModel: reviewed.upstreamModel, catalogSource: 'manual',
      capabilityValues: Object.fromEntries(Object.entries(reviewed.capabilityValues)
        .filter(([key]) => key !== 'supportsEdit' && key !== 'supportsExtend')),
    })),
  }
}

describe('exact revision-three Seedance persistence loss repair', () => {
  it.each(reviewedSeedanceCases)('restores only lost reviewed booleans for $upstreamModel', reviewed => {
    const before = lostRevisionThree(reviewed)
    const next = upgradeVolcengineVideoCapabilities(before)
    expect(next.mediaModelConfigs[0]).toEqual({ ...before.mediaModelConfigs[0], capabilityValues: reviewed.capabilityValues })
    expect(next.mediaModelConfigs[0]!.enabled).toBe(false)
    expect(next.providerProfiles).toBe(before.providerProfiles)
    expect(next.providerConnections).toBe(before.providerConnections)
    expect(next.defaults).toBe(before.defaults)
    expect(next.retiredModelBindings).toBe(before.retiredModelBindings)
    expect(before.mediaModelConfigs[0]!.capabilityValues).not.toHaveProperty('supportsEdit')
    const reopened = JSON.parse(JSON.stringify(next)) as ProviderConfigurationV5Catalog
    expect(upgradeVolcengineVideoCapabilities(reopened)).toBe(reopened)
  })

  it('never overwrites present, conflicting, extra or custom capability values', () => {
    const before = lostRevisionThree()
    const model = before.mediaModelConfigs[0]!
    const blocked = { ...before, mediaModelConfigs: [{ ...model, arkRevision3RepairBlocked: true as const }] }
    expect(upgradeVolcengineVideoCapabilities(blocked)).toBe(blocked)
    for (const patch of [
      { supportsEdit: false }, { supportsExtend: false },
      { supportsEdit: true }, { supportsExtend: true },
      { supportsEdit: false, supportsExtend: false },
      { supportsEdit: 'true', supportsExtend: true },
      { durationMax: 14 }, { unexpectedCapability: true }, { videoCapabilityRevision: 4 },
    ]) {
      const current = { ...before, mediaModelConfigs: [{ ...model, capabilityValues: { ...model.capabilityValues, ...patch } }] }
      expect(upgradeVolcengineVideoCapabilities(current)).toBe(current)
    }
    const missingAnotherKey = { ...model.capabilityValues }
    delete missingAnotherKey.supportsAudio
    const current = { ...before, mediaModelConfigs: [{ ...model, capabilityValues: missingAnotherKey }] }
    expect(upgradeVolcengineVideoCapabilities(current)).toBe(current)
  })

  it('requires the exact official provider, connection, schema and reviewed model identity', () => {
    const before = lostRevisionThree()
    for (const patch of [{ providerDefinitionId: 'third-party-compatible' }, { connectionKind: 'custom' as const }]) {
      const current = { ...before, providerProfiles: before.providerProfiles.map(profile => ({ ...profile, ...patch })) }
      expect(upgradeVolcengineVideoCapabilities(current)).toBe(current)
    }
    const missingConnectionKind = { ...before, providerProfiles: before.providerProfiles.map(profile => {
      const copy = { ...profile }
      delete copy.connectionKind
      return copy
    }) }
    expect(upgradeVolcengineVideoCapabilities(missingConnectionKind)).toBe(missingConnectionKind)
    for (const patch of [
      { slotId: 'text-generation' }, { endpointSchemaId: 'endpoint.openai-compatible.v1' },
      { credentialSchemaId: 'credential.openai-bearer.v1' },
      ...['https://relay.example.test/api/v3', 'https://ark.cn-beijing.volces.com.evil.test/api/v3',
        'https://ark.cn-beijing.volces.com:444/api/v3', 'https://ark.cn-beijing.volces.com/api/v3?query=1',
        'https://ark.cn-beijing.volces.com/api/v3/content/generations/tasks'].map(baseUrl => ({ endpointConfig: { baseUrl } })),
    ]) {
      const current = { ...before, providerConnections: before.providerConnections.map(connection => ({ ...connection, ...patch })) }
      expect(upgradeVolcengineVideoCapabilities(current)).toBe(current)
    }
    for (const patch of [
      { upstreamModel: 'doubao-seedance-2-0-unreviewed' }, { adapterId: 'moyu.video' },
      { capabilitySchemaId: 'capability.hoodmagic.seedance.v1' }, { mediaKind: 'image' as const },
    ]) {
      const current = { ...before, mediaModelConfigs: before.mediaModelConfigs.map(model => ({ ...model, ...patch })) }
      expect(upgradeVolcengineVideoCapabilities(current)).toBe(current)
    }
  })
})

const exactRevisionTwo = (historical: (typeof seedanceRevisionTwoFixtures)[number]): ProviderConfigurationV5Catalog => {
  const base = fixture()
  return {
    ...base,
    providerProfiles: base.providerProfiles.map(profile => ({ ...profile, connectionKind: 'official' })),
    providerConnections: base.providerConnections.map(connection => ({
      ...connection, slotId: 'video-generation', endpointSchemaId: 'endpoint.volcengine-seedance-url.v1', credentialSchemaId: 'credential.volcengine-ark.v1',
    })),
    mediaModelConfigs: base.mediaModelConfigs.map(model => ({
      ...model, upstreamModel: historical.upstreamModel, enabled: true, capabilityValues: structuredClone(historical.capabilityValues),
    })),
  }
}

describe('two exact Seedance revision-two historical snapshots', () => {
  it.each(seedanceRevisionTwoFixtures)('recognizes the actual official manual-add provenance for $upstreamModel without granting unknown manual records', historical => {
    const base = exactRevisionTwo(historical)
    const known = { ...base, mediaModelConfigs: base.mediaModelConfigs.map(model => ({ ...model, catalogSource: 'manual' as const })) }
    expect(upgradeVolcengineVideoCapabilities(known).mediaModelConfigs[0]).toMatchObject({
      capabilityValues: { videoCapabilityRevision: 3, supportsEdit: historical.supportsEdit, supportsExtend: historical.supportsExtend },
    })
    const unknown = { ...known, providerProfiles: known.providerProfiles.map(profile => {
      const { connectionKind: _kind, ...rest } = profile
      return rest
    }) }
    expect(upgradeVolcengineVideoCapabilities(unknown)).toBe(unknown)
    const missingSource = { ...known, mediaModelConfigs: known.mediaModelConfigs.map(model => {
      const { catalogSource: _source, ...rest } = model
      return rest
    }) }
    expect(upgradeVolcengineVideoCapabilities(missingSource)).toBe(missingSource)
  })

  it.each(seedanceRevisionTwoFixtures)('migrates the real V4 parser output for $upstreamModel without changing its official connection or identities', historical => {
    for (const enabled of [true, false]) {
      const migrated = migrateHistoricalSeedanceV4(historical, { enabled })
      const before = migrated.catalog
      const serialized = JSON.stringify(before)
      expect(before.providerProfiles[0]).not.toHaveProperty('connectionKind')
      expect(before.providerConnections[0]).toMatchObject({ endpointSchemaId: 'endpoint.volcengine-ark.v1', endpointConfig: { region: 'cn-beijing' } })
      expect(before.mediaModelConfigs[0]).toMatchObject({ enabled, capabilityValues: historical.capabilityValues })
      const next = upgradeVolcengineVideoCapabilities(before)
      expect(next.mediaModelConfigs[0]).toEqual({ ...before.mediaModelConfigs[0], capabilityValues: {
        ...historical.capabilityValues, videoCapabilityRevision: 3,
        supportsEdit: historical.supportsEdit, supportsExtend: historical.supportsExtend,
      } })
      expect(next.providerProfiles).toBe(before.providerProfiles)
      expect(next.providerConnections).toBe(before.providerConnections)
      expect(next.defaults).toBe(before.defaults)
      expect(next.retiredModelBindings).toBe(before.retiredModelBindings)
      expect(JSON.stringify(before)).toBe(serialized)
      expect(migrated.source.mediaProviderProfiles[0]!.modelConfigs[0]!.capabilities.videoCapabilityRevision).toBe(2)
      const cold = JSON.parse(JSON.stringify(next)) as ProviderConfigurationV5Catalog
      expect(upgradeVolcengineVideoCapabilities(cold)).toBe(cold)
    }
  })

  it.each(seedanceRevisionTwoFixtures)('refuses incomplete or forged V4 provenance for $upstreamModel', historical => {
    const before = migrateHistoricalSeedanceV4(historical).catalog
    for (const patch of [
      { endpointConfig: { region: 'cn-shanghai' } },
      { endpointConfig: { region: 'cn-beijing', baseUrl: 'https://relay.example.test' } },
      { endpointConfig: {} },
      { slotId: 'text-generation' },
      { credentialSchemaId: 'credential.openai-bearer.v1' },
    ]) {
      const current = { ...before, providerConnections: before.providerConnections.map(connection => ({ ...connection, ...patch })) }
      expect(upgradeVolcengineVideoCapabilities(current)).toBe(current)
    }
    for (const sourceId of ['arbitrary:id', '%', '%20', '%66ixture-v4']) {
      const profileId = `v5-profile:${sourceId}:volcengine`
      const connectionId = `v5-connection:${sourceId}:volcengine:video-generation`
      const current = { ...before,
        providerProfiles: before.providerProfiles.map(profile => ({ ...profile, id: profileId })),
        providerConnections: before.providerConnections.map(connection => ({ ...connection, id: connectionId, providerProfileId: profileId })),
        mediaModelConfigs: before.mediaModelConfigs.map(model => ({ ...model, providerConnectionId: connectionId })),
      }
      expect(upgradeVolcengineVideoCapabilities(current)).toBe(current)
    }
    for (const patch of [{ catalogSource: 'manual' as const }, { arkRevision3RepairBlocked: true as const },
      { capabilityValues: { ...before.mediaModelConfigs[0]!.capabilityValues, extra: true } }]) {
      const current = { ...before, mediaModelConfigs: before.mediaModelConfigs.map(model => ({ ...model, ...patch })) }
      expect(upgradeVolcengineVideoCapabilities(current)).toBe(current)
    }
    const custom = { ...before, providerProfiles: before.providerProfiles.map(profile => ({ ...profile, connectionKind: 'custom' as const })) }
    expect(upgradeVolcengineVideoCapabilities(custom)).toBe(custom)
  })

  it.each(seedanceRevisionTwoFixtures)('upgrades $upstreamModel in place and only adds its reviewed operation flags', historical => {
    for (const enabled of [true, false]) {
      const base = exactRevisionTwo(historical)
      const before = { ...base, mediaModelConfigs: base.mediaModelConfigs.map(model => ({ ...model, enabled })) }
      const serialized = JSON.stringify(before)
      const next = upgradeVolcengineVideoCapabilities(before)
      const expected = additionalOfficialSeedancePresets().find(item => item.upstreamModel === historical.upstreamModel)!
      expect(next.mediaModelConfigs[0]).toEqual({ ...before.mediaModelConfigs[0], capabilityValues: {
        ...historical.capabilityValues, videoCapabilityRevision: 3,
        supportsEdit: historical.supportsEdit, supportsExtend: historical.supportsExtend,
      } })
      expect(next.mediaModelConfigs[0]!.capabilityValues).toEqual(expected.capabilityValues)
      expect(next.providerProfiles).toBe(before.providerProfiles)
      expect(next.providerConnections).toBe(before.providerConnections)
      expect(next.defaults).toBe(before.defaults)
      expect(next.retiredModelBindings).toBe(before.retiredModelBindings)
      expect(JSON.stringify(before)).toBe(serialized)
      for (let reopen = 0; reopen < 2; reopen++) {
        const cold = JSON.parse(JSON.stringify(next)) as ProviderConfigurationV5Catalog
        expect(upgradeVolcengineVideoCapabilities(cold)).toBe(cold)
      }
      const withoutDefault = { ...before, defaults: {} }
      expect(upgradeVolcengineVideoCapabilities(withoutDefault).defaults).toEqual({})
    }
  })

  it.each(seedanceRevisionTwoFixtures)('recognizes $upstreamModel only with complete old official evidence when connectionKind was absent', historical => {
    const base = exactRevisionTwo(historical)
    const knownSource = { ...base, providerProfiles: base.providerProfiles.map(profile => {
      const { connectionKind: _kind, ...rest } = profile
      return rest
    }) }
    expect(upgradeVolcengineVideoCapabilities(knownSource).mediaModelConfigs[0]?.capabilityValues.videoCapabilityRevision).toBe(3)
    const profileId = 'v5-profile:legacy-source:volcengine'
    const connectionId = 'v5-connection:legacy-source:volcengine:video-generation'
    const legacy = {
      ...knownSource,
      providerProfiles: knownSource.providerProfiles.map(profile => ({ ...profile, id: profileId })),
      providerConnections: knownSource.providerConnections.map(connection => ({ ...connection, id: connectionId, providerProfileId: profileId })),
      mediaModelConfigs: knownSource.mediaModelConfigs.map(model => {
        const { catalogSource: _source, ...rest } = model
        return { ...rest, providerConnectionId: connectionId }
      }),
    }
    const next = upgradeVolcengineVideoCapabilities(legacy)
    expect(next.mediaModelConfigs[0]?.capabilityValues.videoCapabilityRevision).toBe(3)
    expect(next.providerProfiles).toBe(legacy.providerProfiles)
    expect(next.providerConnections).toBe(legacy.providerConnections)
    const unknown = { ...knownSource, mediaModelConfigs: knownSource.mediaModelConfigs.map(model => {
      const { catalogSource: _source, ...rest } = model
      return rest
    }) }
    expect(upgradeVolcengineVideoCapabilities(unknown)).toBe(unknown)
  })

  it.each(seedanceRevisionTwoFixtures)('rejects extra, malformed, unknown and third-party evidence for $upstreamModel', historical => {
    const base = exactRevisionTwo(historical)
    const model = base.mediaModelConfigs[0]!
    const presetId = additionalOfficialSeedancePresets().find(item => item.upstreamModel === historical.upstreamModel)!.id
    const knownManual = { ...base, mediaModelConfigs: [{ ...model, catalogSource: 'manual' as const,
      templateId: `preset:support.${presetId}`, templateVersion: 1 }] }
    expect(upgradeVolcengineVideoCapabilities(knownManual).mediaModelConfigs[0]?.capabilityValues.videoCapabilityRevision).toBe(3)
    for (const patch of [
      { catalogSource: 'unknown' },
      { templateId: 'preset.custom-model.v1' }, { templateVersion: 2 }, { adapterId: 'moyu.video' },
      { upstreamModel: historical.upstreamModel.toLowerCase() + '-unreviewed' },
      { mediaKind: 'image' }, { contractVersion: 2 },
      { capabilitySchemaId: 'capability.hoodmagic.seedance.v1' }, { arkRevision3RepairBlocked: true },
    ]) {
      const current = { ...base, mediaModelConfigs: [{ ...model, ...patch }] } as unknown as ProviderConfigurationV5Catalog
      expect(upgradeVolcengineVideoCapabilities(current)).toBe(current)
    }
    for (const patch of [
      { unexpectedCapability: true }, { durationMax: historical.capabilityValues.durationMax - 1 },
      { supportsEdit: false }, { supportsExtend: true }, { supportsEdit: 'false', supportsExtend: 1 },
      { supportedResolutions: ['480p', '720p', '1080p', '1080p'] },
      { videoCapabilityRevision: 1 }, { videoCapabilityRevision: 4 },
    ]) {
      const current = { ...base, mediaModelConfigs: [{ ...model, capabilityValues: { ...model.capabilityValues, ...patch } }] }
      expect(upgradeVolcengineVideoCapabilities(current)).toBe(current)
    }
    const incomplete = { ...model.capabilityValues }
    delete incomplete.supportsAudio
    const missing = { ...base, mediaModelConfigs: [{ ...model, capabilityValues: incomplete }] }
    expect(upgradeVolcengineVideoCapabilities(missing)).toBe(missing)
    for (const patch of [{ providerDefinitionId: 'custom' }, { connectionKind: 'custom' as const }]) {
      const current = { ...base, providerProfiles: base.providerProfiles.map(profile => ({ ...profile, ...patch })) }
      expect(upgradeVolcengineVideoCapabilities(current)).toBe(current)
    }
    for (const patch of [
      { endpointConfig: { baseUrl: 'https://relay.example.test/api/v3' } },
      { endpointConfig: { baseUrl: 'https://ark.cn-beijing.volces.com:444/api/v3' } },
      { endpointSchemaId: 'endpoint.volcengine-ark.v1', endpointConfig: { region: 'cn-beijing' } },
      { credentialSchemaId: 'credential.openai-bearer.v1' },
    ]) {
      const current = { ...base, providerConnections: base.providerConnections.map(connection => ({ ...connection, ...patch })) }
      expect(upgradeVolcengineVideoCapabilities(current)).toBe(current)
    }
  })
})
