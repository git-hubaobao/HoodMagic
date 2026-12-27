import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { sanitizeVideoToolData } from '@hoodmagic/storage'
import type { VideoTask } from '@hoodmagic/video-core'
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
import { createPublicAdmissionFixture } from './ProviderPublicAdmissionFixture'
import { seedHistoricalSeedanceStore, seedanceRevisionTwoFixtures } from './testFixtures/seedanceRevisionTwo'
import { createBuiltInModelSupportDescriptors } from './discovery/ModelSupportRegistry'
import { additionalOfficialSeedancePresets } from './registry/volcengineVideoContract'
import { matchesModelSupportCapabilityContract } from './textProtocolCapabilityContract'
import { resolveVideoV5GatewayBinding } from '../features/generation/video/VideoV5RuntimeBinding'

const createDirectory = async () => {
  const root = resolve(process.cwd(), '../../output/storyboard-ui-implementation-20261017/seedance')
  await mkdir(root, { recursive: true })
  return mkdtemp(join(root, 'ark-model-persistence-'))
}
const setup = async (fixture: Awaited<ReturnType<typeof createPublicAdmissionFixture>>) => {
  const { registryFingerprint } = await fixture.facade.listProviderDefinitions()
  const installation = await fixture.facade.upsertProviderInstallation({
    registryFingerprint, providerDefinitionId: 'volcengine', connectionKind: 'official',
    connectionScope: 'volcengine.ark-language-image-video',
    url: 'https://ark.cn-beijing.volces.com/api/v3', apiKey: 'test-fixture-ark-persistence-only',
  })
  const models = []
  for (const upstreamModel of ['doubao-seedance-2-0-260128', 'doubao-seedance-1-5-Pro-251215']) {
    const model = await fixture.facade.addManagedModel({
      registryFingerprint, providerInstallationId: installation.id, upstreamModel,
    })
    expect(model).toMatchObject({ enabled: true, runtimeReadiness: 'ready', availability: 'available' })
    const binding = await fixture.configuration.resolveRuntimeBinding(model.id, 'video')
    const expected = upstreamModel === 'doubao-seedance-2-0-260128'
    expect(binding.capabilityValues).toMatchObject({ supportsEdit: expected, supportsExtend: expected })
    models.push(model)
  }
  await fixture.facade.setDefaultManagedModel({ registryFingerprint, mediaKind: 'video', modelConfigId: models[0]!.id })
  await fixture.facade.setManagedModelEnabled({ registryFingerprint, modelConfigId: models[1]!.id, enabled: false })
  return { registryFingerprint, models }
}
const expectNoRequests = (fixture: Awaited<ReturnType<typeof createPublicAdmissionFixture>>) => {
  expect(fixture.providerFetch).not.toHaveBeenCalled()
  expect(fixture.forbidden).not.toHaveBeenCalled()
  expect(fixture.catalogRequests).toEqual([])
}

describe('ordinary Ark model capability persistence, no asset registration or execution', () => {
  it('keeps public manual-add readiness, true/false flags, IDs and disabled state after real store reopen', async () => {
    const directory = await createDirectory()
    let fixture = await createPublicAdmissionFixture(directory, [])
    try {
      const { models } = await setup(fixture)
      const before = (await fixture.dataStore.read()).providerConfigurationV5!
      const serialized = await readFile(join(directory, 'data.json'), 'utf8')
      expect(serialized).not.toContain('test-fixture-ark-persistence-only')
      expectNoRequests(fixture)
      await fixture.close()
      fixture = await createPublicAdmissionFixture(directory, [])
      const listed = await fixture.facade.listManagedModels()
      expect(listed.find(model => model.id === models[0]!.id)).toMatchObject({
        enabled: true, runtimeReadiness: 'ready', isDefault: true,
      })
      expect(listed.find(model => model.id === models[1]!.id)).toMatchObject({
        enabled: false, runtimeReadiness: 'unavailable', reasonCode: 'model_disabled',
      })
      await expect(fixture.configuration.resolveRuntimeBinding(models[1]!.id, 'video')).rejects.toBeDefined()
      expect((await fixture.dataStore.read()).providerConfigurationV5).toEqual(before)
      expectNoRequests(fixture)
    } finally { await fixture.close() }
  }, 30_000)

  it('repairs only the known two-key revision-three loss on reopen without changing identities or other saved data', async () => {
    const directory = await createDirectory()
    let fixture = await createPublicAdmissionFixture(directory, [])
    try {
      const { models } = await setup(fixture)
      const original = JSON.parse(await readFile(join(directory, 'data.json'), 'utf8'))
      expectNoRequests(fixture)
      await fixture.close()
      // Simulate only the old codec's proven loss in this test-owned JSON file.
      const lost = structuredClone(original)
      for (const model of lost.providerConfigurationV5.mediaModelConfigs) {
        delete model.capabilityValues.supportsEdit
        delete model.capabilityValues.supportsExtend
      }
      await writeFile(join(directory, 'data.json'), JSON.stringify(lost))
      fixture = await createPublicAdmissionFixture(directory, [])
      const listed = await fixture.facade.listManagedModels()
      expect(listed.find(model => model.id === models[0]!.id)).toMatchObject({
        enabled: true, runtimeReadiness: 'ready', isDefault: true,
      })
      expect(listed.find(model => model.id === models[1]!.id)).toMatchObject({
        enabled: false, runtimeReadiness: 'unavailable', reasonCode: 'model_disabled',
      })
      expect(JSON.parse(await readFile(join(directory, 'data.json'), 'utf8'))).toEqual(original)
      const binding = await fixture.configuration.resolveRuntimeBinding(models[0]!.id, 'video')
      expect(binding.capabilityValues).toMatchObject({ supportsEdit: true, supportsExtend: true })
      await expect(fixture.configuration.resolveRuntimeBinding(models[1]!.id, 'video')).rejects.toBeDefined()
      expectNoRequests(fixture)
    } finally { await fixture.close() }
  }, 30_000)
})


it.each(['both-malformed-flags', 'extra-capability', 'normalized-array', 'clamped-number'])('revision-three-negative: raw %s must not become trusted migration evidence', async kind => {
  const directory = await createDirectory()
  let fixture = await createPublicAdmissionFixture(directory, [])
  try {
    const { models, registryFingerprint } = await setup(fixture)
    await fixture.facade.setManagedModelEnabled({ registryFingerprint, modelConfigId: models[1]!.id, enabled: true })
    const raw = JSON.parse(await readFile(join(directory, 'data.json'), 'utf8'))
    expectNoRequests(fixture)
    await fixture.close()
    const values = raw.providerConfigurationV5.mediaModelConfigs.find((model: { id: string }) => model.id === models[0]!.id).capabilityValues
    delete values.supportsEdit
    delete values.supportsExtend
    if (kind === 'both-malformed-flags') {
      values.supportsEdit = 'true'
      values.supportsExtend = 1
    } else if (kind === 'extra-capability') values.unexpectedCapability = true
    else if (kind === 'normalized-array') values.supportedResolutions.push('4k')
    else values.durationMin = -1
    await writeFile(join(directory, 'data.json'), JSON.stringify(raw))
    fixture = await createPublicAdmissionFixture(directory, [])
    const actual = (await fixture.facade.listManagedModels()).find(model => model.id === models[0]!.id)!
    const persisted = (await fixture.dataStore.read()).providerConfigurationV5!.mediaModelConfigs.find(model => model.id === actual.id)!
    await writeFile(join(directory, 'negative-probe.json'), JSON.stringify({
      kind, modelId: actual.id, runtimeReadiness: actual.runtimeReadiness, reasonCode: actual.reasonCode,
      beforeCapabilities: values, afterCapabilities: persisted.capabilityValues,
    }, null, 2))
    expectNoRequests(fixture)
    expect(actual, directory).toMatchObject({ runtimeReadiness: 'unavailable', reasonCode: 'model_support_evidence_conflict' })
    expect(persisted.arkRevision3RepairBlocked).toBe(true)
    expect(persisted.capabilityValues).not.toHaveProperty('storageNormalizationMismatch')
    const publicModels = await fixture.facade.listManagedModels()
    expect(publicModels.find(model => model.id === models[1]!.id)).toMatchObject({ enabled: true, runtimeReadiness: 'ready' })
    for (const publicValue of [publicModels, await fixture.configuration.listRuntimeCatalog(),
      await fixture.configuration.listRendererGenerationRuntimeCatalog()]) {
      expect(JSON.stringify(publicValue)).not.toContain('arkRevision3RepairBlocked')
    }
    for (const arkRevision3RepairBlocked of [true, false]) {
      await expect(fixture.facade.addManagedModel({
        registryFingerprint, providerInstallationId: actual.providerInstallationId, upstreamModel: actual.upstreamModel,
        arkRevision3RepairBlocked,
      } as unknown as Parameters<typeof fixture.facade.addManagedModel>[0])).rejects.toBeDefined()
    }
    // Existing enable/label routes omit internal metadata and must retain it.
    await fixture.facade.renameManagedModel({ registryFingerprint, modelConfigId: actual.id, displayName: 'Blocked local model' })
    await fixture.facade.setManagedModelEnabled({ registryFingerprint, modelConfigId: actual.id, enabled: false })
    await expect(fixture.facade.setManagedModelEnabled({ registryFingerprint, modelConfigId: actual.id, enabled: true }))
      .rejects.toThrow('model_policy_invalid')
    expect((await fixture.facade.listManagedModels()).find(model => model.id === actual.id))
      .toMatchObject({ enabled: false, runtimeReadiness: 'unavailable', reasonCode: 'model_disabled' })
    expect((await fixture.dataStore.read()).providerConfigurationV5!.mediaModelConfigs.find(model => model.id === actual.id)!.arkRevision3RepairBlocked).toBe(true)
    await expect(fixture.configuration.resolveRuntimeBinding(actual.id, 'video')).rejects.toBeDefined()
    await fixture.close()
    fixture = await createPublicAdmissionFixture(directory, [])
    expect((await fixture.facade.listManagedModels()).find(model => model.id === actual.id))
      .toMatchObject({ enabled: false, runtimeReadiness: 'unavailable', reasonCode: 'model_disabled' })
    await expect(fixture.facade.setManagedModelEnabled({ registryFingerprint, modelConfigId: actual.id, enabled: true }))
      .rejects.toThrow('model_policy_invalid')
    expect((await fixture.dataStore.read()).providerConfigurationV5!.mediaModelConfigs.find(model => model.id === actual.id)!.capabilityValues)
      .toEqual(persisted.capabilityValues)
    expect((await fixture.facade.listManagedModels()).find(model => model.id === models[1]!.id))
      .toMatchObject({ enabled: true, runtimeReadiness: 'ready' })
    expect((await fixture.dataStore.read()).providerConfigurationV5!.mediaModelConfigs.find(model => model.id === actual.id)!.arkRevision3RepairBlocked).toBe(true)
    expectNoRequests(fixture)
  } finally { await fixture.close() }
}, 30_000)

describe('historical revision-two Seedance Store -> Facade -> Resolver admission', () => {
  it.each(seedanceRevisionTwoFixtures)('keeps $upstreamModel enabled, selectable and default after two real cold reopens', async historical => {
    for (const legacyV4Identity of [false, true]) {
      const directory = await createDirectory()
      const seeded = await seedHistoricalSeedanceStore(directory, historical, { legacyV4Identity })
      expect(seeded.legacy.providerConfigurationV5.mediaModelConfigs[0].capabilityValues.videoCapabilityRevision).toBe(2)
      const descriptor = createBuiltInModelSupportDescriptors(additionalOfficialSeedancePresets())
        .find(item => item.upstreamModelIds.includes(historical.upstreamModel))!
      expect(descriptor).toBeDefined()
      expect(Object.keys(historical.capabilityValues)).toHaveLength(15)
      expect(historical.capabilityValues).not.toHaveProperty('supportsEdit')
      expect(historical.capabilityValues).not.toHaveProperty('supportsExtend')
      expect(matchesModelSupportCapabilityContract(descriptor, historical.capabilityValues)).toBe(false)
      expect(matchesModelSupportCapabilityContract(descriptor, seeded.expectedCapabilities)).toBe(true)
      if (legacyV4Identity) {
        expect(seeded.v4?.source.version).toBe(4)
        expect(seeded.v4?.catalog.providerProfiles[0]).not.toHaveProperty('connectionKind')
        expect(seeded.v4?.catalog.providerConnections[0]).toMatchObject({
          endpointSchemaId: 'endpoint.volcengine-ark.v1', endpointConfig: { region: 'cn-beijing' },
        })
        expect(seeded.v4?.migrationPlan.status).toBe('requires_credential_fan_out')
      }
      const expectedCatalog = {
        ...seeded.legacy.providerConfigurationV5,
        mediaModelConfigs: seeded.legacy.providerConfigurationV5.mediaModelConfigs.map((model: { id: string }) => model.id === seeded.modelId
          ? { ...model, capabilityValues: seeded.expectedCapabilities } : model),
      }
      for (let coldOpen = 1; coldOpen <= 2; coldOpen++) {
        const fixture = await createPublicAdmissionFixture(directory, [])
        try {
          const model = (await fixture.facade.listManagedModels()).find(item => item.id === seeded.modelId)
          expect(model).toMatchObject({ enabled: true, runtimeReadiness: 'ready', availability: 'available', isDefault: true })
          const runtime = await fixture.configuration.listRuntimeCatalog()
          expect(runtime.mediaModelConfigs.find(item => item.id === seeded.modelId)).toMatchObject({
            enabled: true, runtimeReadiness: { state: 'ready' },
            surfaceAvailability: { chat: { state: 'not_applicable' }, canvas: { state: 'ready' } },
          })
          const binding = await fixture.configuration.resolveRuntimeBinding(seeded.modelId, 'video')
          expect(binding).toMatchObject({
            modelConfigId: seeded.modelId, providerProfileId: seeded.profileId, providerConnectionId: seeded.connectionId,
            upstreamModel: historical.upstreamModel, capabilityValues: seeded.expectedCapabilities,
          })
          expect(resolveVideoV5GatewayBinding(binding).config.defaultModel).toBe(historical.upstreamModel)
          expect(JSON.stringify(await fixture.configuration.listRendererGenerationRuntimeCatalog())).toContain(seeded.modelId)
          const persisted = JSON.parse(await readFile(join(directory, 'data.json'), 'utf8'))
          expect(persisted).toEqual({ ...seeded.legacy, providerConfigurationV5: expectedCatalog })
          expectNoRequests(fixture)
          await writeFile(join(directory, `cold-open-${coldOpen}.json`), JSON.stringify({
            upstreamModel: historical.upstreamModel, legacyV4Identity, coldOpen,
            migrationSource: legacyV4Identity ? 'actual V4 parser -> migrator output, test-owned synthetic credential reference' : 'historical revision-two V5 catalog',
            modelId: seeded.modelId, profileId: seeded.profileId, connectionId: seeded.connectionId,
            runtimeReadiness: model?.runtimeReadiness, isDefault: model?.isDefault,
            capabilityValues: binding.capabilityValues, requests: 0,
          }, null, 2))
        } finally { await fixture.close() }
      }
    }
  }, 30_000)

  it.each(seedanceRevisionTwoFixtures)('preserves the disabled intent and stored default of $upstreamModel', async historical => {
    for (const legacyV4Identity of [false, true]) {
      const directory = await createDirectory()
      const seeded = await seedHistoricalSeedanceStore(directory, historical, { enabled: false, legacyV4Identity })
      for (let coldOpen = 0; coldOpen < 2; coldOpen++) {
        const fixture = await createPublicAdmissionFixture(directory, [])
        try {
          expect((await fixture.facade.listManagedModels()).find(item => item.id === seeded.modelId)).toMatchObject({
            enabled: false, runtimeReadiness: 'unavailable', reasonCode: 'model_disabled',
          })
          const persisted = (await fixture.dataStore.read()).providerConfigurationV5!
          expect(persisted.defaults).toEqual(seeded.legacy.providerConfigurationV5.defaults)
          expect(persisted.mediaModelConfigs.find(item => item.id === seeded.modelId)).toMatchObject({
            enabled: false, capabilityValues: seeded.expectedCapabilities,
          })
          await expect(fixture.configuration.resolveRuntimeBinding(seeded.modelId, 'video')).rejects.toBeDefined()
          expectNoRequests(fixture)
        } finally { await fixture.close() }
      }
    }
  }, 30_000)

  it.each(seedanceRevisionTwoFixtures)('auto-selects $upstreamModel once ready without writing a new user preference', async historical => {
    const directory = await createDirectory()
    const seeded = await seedHistoricalSeedanceStore(directory, historical, { patchCatalog: catalog => {
      const { defaultVideoModelId: _default, ...defaults } = catalog.defaults
      return { ...catalog, defaults }
    } })
    const fixture = await createPublicAdmissionFixture(directory, [])
    try {
      expect((await fixture.facade.listManagedModels()).find(item => item.id === seeded.modelId))
        .toMatchObject({ runtimeReadiness: 'ready', isDefault: true })
      expect((await fixture.dataStore.read()).providerConfigurationV5!.defaults).not.toHaveProperty('defaultVideoModelId')
      expectNoRequests(fixture)
    } finally { await fixture.close() }
  }, 30_000)

  it.each(seedanceRevisionTwoFixtures.flatMap(historical =>
    ['extra-field', 'malformed-flags', 'duplicate-array', 'unknown-provenance', 'custom-connection'].map(kind => ({ historical, kind })),
  ))('refuses $kind for $historical.upstreamModel without clearing its denial on a second reopen', async ({ historical, kind }) => {
    const directory = await createDirectory()
    const seeded = await seedHistoricalSeedanceStore(directory, historical, { patchCatalog: catalog => ({
      ...catalog,
      ...(kind === 'custom-connection' ? { providerProfiles: catalog.providerProfiles.map(profile => ({ ...profile, connectionKind: 'custom' as const })) } : {}),
      mediaModelConfigs: catalog.mediaModelConfigs.map(model => {
        if (kind === 'unknown-provenance') {
          const { templateId: _id, templateVersion: _version, catalogSource: _source, ...rest } = model
          return rest
        }
        return { ...model, capabilityValues: { ...model.capabilityValues,
          ...(kind === 'extra-field' ? { unreviewedCapability: true } : {}),
          ...(kind === 'malformed-flags' ? { supportsEdit: 'true', supportsExtend: 1 } : {}),
          ...(kind === 'duplicate-array' ? { supportedResolutions: ['480p', '720p', '1080p', '1080p'] } : {}),
        } }
      }),
    }) })
    for (let coldOpen = 0; coldOpen < 2; coldOpen++) {
      const fixture = await createPublicAdmissionFixture(directory, [])
      try {
        expect((await fixture.facade.listManagedModels()).find(item => item.id === seeded.modelId))
          .toMatchObject({ runtimeReadiness: 'unavailable' })
        await expect(fixture.configuration.resolveRuntimeBinding(seeded.modelId, 'video')).rejects.toBeDefined()
        const persisted = (await fixture.dataStore.read()).providerConfigurationV5!.mediaModelConfigs.find(item => item.id === seeded.modelId)!
        expect(persisted.capabilityValues.videoCapabilityRevision).toBe(2)
        if (['extra-field', 'malformed-flags', 'duplicate-array'].includes(kind)) expect(persisted.arkRevision3RepairBlocked).toBe(true)
        expect(persisted.capabilityValues).not.toHaveProperty('supportsEdit')
        expect(persisted.capabilityValues).not.toHaveProperty('supportsExtend')
        expectNoRequests(fixture)
      } finally { await fixture.close() }
    }
  }, 30_000)
})

it.each(seedanceRevisionTwoFixtures)('preserves non-empty pre-migration task recipes for $upstreamModel through two cold reopens', async historical => {
  for (const legacyV4Identity of [false, true]) {
    const directory = await createDirectory()
    const seeded = await seedHistoricalSeedanceStore(directory, historical, { legacyV4Identity })
    // This task and accepted recipe predate migration. Use the existing storage
    // recipe schema, not a task created after the model already became ready.
    const historicalTask = {
      id: 'pre-migration-seedance-task', provider: 'volcengine', model: historical.upstreamModel,
      status: 'succeeded', createdAt: '2026-10-04T00:00:00Z', updatedAt: '2026-10-04T00:00:00Z',
      acceptedRecipe: {
        version: 1,
        inputSnapshot: { prompt: 'Retained historical prompt', references: [
          { source: { kind: 'asset', assetId: 'retained-test-asset' }, mediaKind: 'image',
            role: 'first_frame', order: 0, contentHash: 'a'.repeat(64) },
        ] },
        configurationSnapshot: { modelConfigId: seeded.modelId, generationMode: 'first_frame',
          duration: -1, generateAudio: false },
      },
    } satisfies VideoTask
    // Normalize ownership using the production codec BEFORE the baseline.
    // This codec does not perform the Main revision-two capability upgrade.
    const before = sanitizeVideoToolData({ ...seeded.legacy, tasks: [historicalTask] })
    expect(before.tasks).toHaveLength(1)
    expect(before.tasks[0]!.acceptedRecipe).toEqual(historicalTask.acceptedRecipe)
    expect(before.providerConfigurationV5!.mediaModelConfigs.find(model => model.id === seeded.modelId)!.capabilityValues.videoCapabilityRevision).toBe(2)
    const tasksSnapshot = JSON.stringify(before.tasks)
    const recipeSnapshot = JSON.stringify(before.tasks[0]!.acceptedRecipe)
    await writeFile(join(directory, 'data.json'), JSON.stringify(before))
    await writeFile(join(directory, 'historical-tasks-before.json'), JSON.stringify(before.tasks, null, 2))
    for (let coldOpen = 1; coldOpen <= 2; coldOpen++) {
      const fixture = await createPublicAdmissionFixture(directory, [])
      try {
        const binding = await fixture.configuration.resolveRuntimeBinding(seeded.modelId, 'video')
        expect(binding.capabilityValues).toEqual(seeded.expectedCapabilities)
        expect(binding.capabilityValues.videoCapabilityRevision).toBe(3)
        const loaded = await fixture.dataStore.read()
        const persisted = JSON.parse(await readFile(join(directory, 'data.json'), 'utf8'))
        for (const tasks of [loaded.tasks, persisted.tasks]) {
          expect(tasks).toHaveLength(1)
          expect(tasks).toEqual(JSON.parse(tasksSnapshot))
          expect(tasks[0].acceptedRecipe).toEqual(JSON.parse(recipeSnapshot))
          expect(tasks[0].acceptedRecipe.configurationSnapshot).not.toHaveProperty('watermark')
        }
        expectNoRequests(fixture)
        await writeFile(join(directory, `historical-tasks-cold-open-${coldOpen}.json`), JSON.stringify({
          upstreamModel: historical.upstreamModel, legacyV4Identity, coldOpen,
          capabilityRevision: binding.capabilityValues.videoCapabilityRevision,
          retainedTasks: persisted.tasks, historicalTaskUnchanged: true,
          acceptedRecipeUnchanged: true, actualProviderRequests: 0,
        }, null, 2))
      } finally { await fixture.close() }
    }
  }
}, 30_000)
