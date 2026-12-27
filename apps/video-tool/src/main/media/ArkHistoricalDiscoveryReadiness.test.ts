import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

// Reproduce the old SD1.5 enrollment environment only for these migration/codec tests.
// The public admission matrix separately rejects this exact preset with real product policy.
vi.mock('./registry/VideoProductPolicy', async importOriginal => {
  const policy = await importOriginal<typeof import('./registry/VideoProductPolicy')>()
  return { ...policy, reviewedVideoProduct: (identity: import('./registry/VideoProductPolicy').VideoProductIdentity) =>
    identity.providerDefinitionId === 'volcengine' && identity.adapterId === 'volcengine.seedance' &&
    identity.upstreamModel === 'doubao-seedance-1-5-Pro-251215' && identity.contractVersion === 1
      ? { ...identity, promptOnly: true, sourceEdit: false, annotationEdit: false }
      : policy.reviewedVideoProduct(identity) }
})
import { discoveryConnectionEvidenceScope } from './discovery/DiscoveryEvidenceScope'
import { createBuiltInModelSupportDescriptors } from './discovery/ModelSupportRegistry'
import { toProviderInstallationPublicId } from './installations/ProviderInstallationProjection'
import { createPublicAdmissionFixture } from './ProviderPublicAdmissionFixture'
import { additionalOfficialSeedancePresets } from './registry/volcengineVideoContract'
import { seedHistoricalSeedanceStore, seedanceRevisionTwoFixtures } from './testFixtures/seedanceRevisionTwo'

describe('historical Seedance upgrades preserve scoped discovery evidence', () => {
  it.each(seedanceRevisionTwoFixtures)('keeps an actual same-scope conflict blocking $upstreamModel through two cold reopens', async (historical) => {
    for (const sameScope of [true, false]) {
      const evidenceRoot = resolve(process.cwd(), '../../output/storyboard-ui-implementation-20261017/seedance')
      await mkdir(evidenceRoot, { recursive: true })
      const directory = await mkdtemp(join(evidenceRoot, 'discovery-scope-'))
      const seeded = await seedHistoricalSeedanceStore(directory, historical)
      const raw = structuredClone(seeded.legacy)
      const connection = raw.providerConfigurationV5.providerConnections.find((item: { id: string }) => item.id === seeded.connectionId)!
      const providerInstallationId = toProviderInstallationPublicId(connection.providerProfileId)
      const actualScope = discoveryConnectionEvidenceScope(providerInstallationId, connection)
      expect(actualScope).toMatch(/^[a-f0-9]{64}$/u)
      // Retained evidence from a different synthetic account binding must not
      // affect this current connection. Neither account nor evidence is edited.
      const remoteDirectoryScope = sameScope ? actualScope : discoveryConnectionEvidenceScope(providerInstallationId, {
        ...connection, credentialBindingId: 'retained-test-fixture-account-scope',
      })
      if (!sameScope) expect(remoteDirectoryScope).not.toBe(actualScope)
      raw.providerModelDiscoveryV1 = { version: 1, providers: [], models: [{
        providerInstallationId, providerConnectionId: seeded.connectionId,
        adapterId: 'volcengine.seedance', contractVersion: 1, upstreamModel: historical.upstreamModel,
        displayLabel: 'Retained historical conflict', strategy: 'hybrid', remoteState: 'present',
        missingConfirmationCount: 0, supported: false, reasonCode: 'model_support_evidence_conflict', remoteDirectoryScope,
      }] }
      await writeFile(join(directory, 'data.json'), JSON.stringify(raw))
      const expected = { ...raw, providerConfigurationV5: {
        ...raw.providerConfigurationV5,
        mediaModelConfigs: raw.providerConfigurationV5.mediaModelConfigs.map((model: { id: string }) => model.id === seeded.modelId
          ? { ...model, capabilityValues: seeded.expectedCapabilities } : model),
      } }
      for (let coldOpen = 1; coldOpen <= 2; coldOpen++) {
        const fixture = await createPublicAdmissionFixture(directory, [])
        try {
          const listed = (await fixture.facade.listManagedModels()).find((item) => item.id === seeded.modelId)
          expect(listed).toMatchObject({ enabled: true, runtimeReadiness: sameScope ? 'unavailable' : 'ready' })
          if (sameScope) {
            expect(listed?.reasonCode).toBe('model_support_evidence_conflict')
            await expect(fixture.configuration.resolveRuntimeBinding(seeded.modelId, 'video')).rejects.toBeDefined()
          } else {
            const binding = await fixture.configuration.resolveRuntimeBinding(seeded.modelId, 'video')
            expect(binding.capabilityValues).toEqual(seeded.expectedCapabilities)
          }
          const persisted = JSON.parse(await readFile(join(directory, 'data.json'), 'utf8'))
          // The migration changes capabilities only, including when discovery
          // still refuses generation. IDs, defaults and conflict evidence stay.
          expect(persisted).toEqual(expected)
          expect(fixture.providerFetch).not.toHaveBeenCalled()
          expect(fixture.forbidden).not.toHaveBeenCalled()
          expect(fixture.catalogRequests).toEqual([])
          await writeFile(join(directory, `scope-cold-open-${coldOpen}.json`), JSON.stringify({
            upstreamModel: historical.upstreamModel, modelId: seeded.modelId, sameScope, coldOpen,
            runtimeReadiness: listed?.runtimeReadiness, reasonCode: listed?.reasonCode,
            capabilityRevision: persisted.providerConfigurationV5.mediaModelConfigs.find((model: { id: string }) => model.id === seeded.modelId).capabilityValues.videoCapabilityRevision,
            discoveryEvidencePreserved: true, storedDefaultPreserved: true, actualProviderRequests: 0,
          }, null, 2))
        } finally { await fixture.close() }
      }
    }
  }, 30_000)
})

describe('observed official builtin revision-two Seedance without template metadata', () => {
  it.each(seedanceRevisionTwoFixtures)('cold-opens $upstreamModel with the observed source and unscoped supported discovery intact', async historical => {
    const evidenceRoot = resolve(process.cwd(), '../../output/storyboard-ui-implementation-20261017/seedance')
    await mkdir(evidenceRoot, { recursive: true })
    const directory = await mkdtemp(join(evidenceRoot, 'observed-builtin-'))
    // Match only the explicitly whitelisted structure observed in the user's
    // data. The IDs, vault reference, labels and entire store are newly created
    // in this isolated fixture; no user credential or file enters the test.
    const seeded = await seedHistoricalSeedanceStore(directory, historical, { patchCatalog: catalog => {
      const { defaultVideoModelId: _targetDefault, ...retainedDefaults } = catalog.defaults
      return { ...catalog, defaults: retainedDefaults, mediaModelConfigs: catalog.mediaModelConfigs.map(model => {
        const { templateId: _template, templateVersion: _version, ...retained } = model
        return { ...retained, catalogSource: 'builtin' as const }
      }),
    } } })
    const raw = structuredClone(seeded.legacy)
    // The seeding helper first makes the target the default through the public
    // facade. Match this non-default fixture in both retained settings and V5
    // catalog defaults; otherwise normal default reconciliation removes the
    // helper's stale settings pointer on the first read.
    expect(raw.settings.defaultVideoModelId).toBe(seeded.modelId)
    const { defaultVideoModelId: _seededDefault, ...settings } = raw.settings
    raw.settings = settings
    expect(raw.providerConfigurationV5.defaults).not.toHaveProperty('defaultVideoModelId')
    expect(raw.settings).not.toHaveProperty('defaultVideoModelId')
    const saved = raw.providerConfigurationV5.mediaModelConfigs.find((model: { id: string }) => model.id === seeded.modelId)
    expect(saved).toMatchObject({ enabled: true, catalogSource: 'builtin', capabilityValues: historical.capabilityValues })
    expect(saved).not.toHaveProperty('templateId')
    expect(saved).not.toHaveProperty('templateVersion')
    expect(saved.capabilityValues.videoCapabilityRevision).toBe(2)
    expect(Object.keys(saved.capabilityValues)).toHaveLength(15)
    expect(seeded.profileId).not.toMatch(/^v5-profile:/u)
    expect(raw.providerConfigurationV5.providerProfiles.find((profile: { id: string }) => profile.id === seeded.profileId))
      .toMatchObject({ enabled: true, providerDefinitionId: 'volcengine', connectionKind: 'official' })
    const descriptor = createBuiltInModelSupportDescriptors(additionalOfficialSeedancePresets())
      .find(item => item.upstreamModelIds.includes(historical.upstreamModel))!
    expect(descriptor).toMatchObject({ providerDefinitionId: 'volcengine', adapterId: 'volcengine.seedance', contractVersion: 1, mediaKind: 'video' })
    raw.providerModelDiscoveryV1 = { version: 1, providers: [], models: [{
      providerInstallationId: toProviderInstallationPublicId(seeded.profileId), providerConnectionId: seeded.connectionId,
      adapterId: 'volcengine.seedance', contractVersion: 1, upstreamModel: historical.upstreamModel,
      displayLabel: 'Isolated observed builtin fixture', strategy: 'hybrid', remoteState: 'present',
      missingConfirmationCount: 0, supported: true,
      // A supported discovery row is valid only with all three support fields.
      // Derive the public evidence from the actual builtin producer, and use
      // only this isolated store's model ID; do not invent a permissive record.
      supportDescriptorId: descriptor.id, contractEvidenceRevision: descriptor.evidence.contractRevision,
      modelConfigId: seeded.modelId,
    }] }
    await writeFile(join(directory, 'data.json'), JSON.stringify(raw))
    const expected = { ...raw, providerConfigurationV5: {
      ...raw.providerConfigurationV5,
      mediaModelConfigs: raw.providerConfigurationV5.mediaModelConfigs.map((model: { id: string }) => model.id === seeded.modelId
        ? { ...model, capabilityValues: seeded.expectedCapabilities } : model),
    } }
    for (let coldOpen = 1; coldOpen <= 2; coldOpen++) {
      const fixture = await createPublicAdmissionFixture(directory, [])
      try {
        const listed = (await fixture.facade.listManagedModels()).find(model => model.id === seeded.modelId)
        expect(listed).toMatchObject({ enabled: true, runtimeReadiness: 'ready', availability: 'available', isDefault: true })
        const runtime = await fixture.configuration.listRuntimeCatalog()
        expect(runtime.mediaModelConfigs.find(model => model.id === seeded.modelId)).toMatchObject({
          runtimeReadiness: { state: 'ready' }, surfaceAvailability: { chat: { state: 'not_applicable' }, canvas: { state: 'ready' } },
        })
        const binding = await fixture.configuration.resolveRuntimeBinding(seeded.modelId, 'video')
        expect(binding).toMatchObject({ modelConfigId: seeded.modelId, providerProfileId: seeded.profileId,
          providerConnectionId: seeded.connectionId, upstreamModel: historical.upstreamModel, capabilityValues: seeded.expectedCapabilities })
        const loaded = await fixture.dataStore.read()
        expect(loaded.providerModelDiscoveryV1).toEqual(raw.providerModelDiscoveryV1)
        expect(loaded.settings).not.toHaveProperty('defaultVideoModelId')
        expect(JSON.parse(await readFile(join(directory, 'data.json'), 'utf8'))).toEqual(expected)
        expect(fixture.providerFetch).not.toHaveBeenCalled()
        expect(fixture.forbidden).not.toHaveBeenCalled()
        expect(fixture.catalogRequests).toEqual([])
        await writeFile(join(directory, `observed-builtin-cold-open-${coldOpen}.json`), JSON.stringify({
          source: 'synthetic fixture matching explicitly whitelisted official builtin revision-two shape', upstreamModel: historical.upstreamModel,
          coldOpen, catalogSource: 'builtin', hasTemplateId: false, hasTemplateVersion: false,
          modelId: seeded.modelId, profileId: seeded.profileId, connectionId: seeded.connectionId,
          runtimeReadiness: listed?.runtimeReadiness, exactCapabilities: binding.capabilityValues,
          onlyCapabilityDelta: true, storedDefault: false, storedDefaultPreserved: true, unscopedSupportedDiscoveryPreserved: true,
          userCredentialsCopied: false, actualProviderRequests: 0,
        }, null, 2))
      } finally { await fixture.close() }
    }
  }, 30_000)
})
