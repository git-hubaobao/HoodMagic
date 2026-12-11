import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  addProviderModelDiscoveryRemoval,
  createDefaultProviderConfigurationV5,
  createWorkspaceItem,
  providerModelDiscoveryRemovalIdentity,
  type VideoToolData,
} from '@hoodmagic/storage'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createMainCoreProviderConfigurationInFlightGuard } from '../../bootstrap/MainCoreProviderConfigurationInFlightGuard'
import { MediaProviderAdmissionCoordinator } from '../mediaProviderAdmission'
import type { ProviderConfigurationTaskReference } from '../ProviderConfigurationTaskReference'
import { VideoToolDataStore } from '../../videoToolDataStore'
import {
  MediaConfigurationV5ServiceError,
  type ProviderCapabilityManifestPublicDto,
  type ProviderConfigurationMutationGuard,
} from '../mediaConfigurationV5Contracts'
import { discoveryOnlyModelId } from './ProviderInstallationManagedModelProjection'
import { toProviderInstallationPublicId } from './ProviderInstallationProjection'
import { ProviderInstallationRemovalService } from './ProviderInstallationRemovalService'

const testRoot = fileURLToPath(new URL('../../../../../../tmp/', import.meta.url))
const directories: string[] = []
const fingerprint = 'a'.repeat(64)
const manifest = {
  registryFingerprint: fingerprint,
  modelPresets: [
    {
      providerDefinitionId: 'openai-compatible',
      adapterId: 'openai.chat-completions',
      contractVersion: 1,
      upstreamModel: 'gpt-5.5',
      mediaKind: 'text',
      capabilitySchemaId: 'capability.openai.chat-completions.v1',
      capabilityValues: {},
    },
  ],
  providerDefinitions: [
    {
      id: 'openai-compatible',
      connectionSlots: [
        {
          slotId: 'text-generation',
          endpointSchemaId: 'endpoint.openai-compatible.v1',
          credentialSchemaId: 'credential.openai-bearer.v1',
          allowedAdapterIds: ['openai.chat-completions'],
        },
      ],
    },
  ],
  adapters: [
    {
      adapterId: 'openai.chat-completions',
      contractVersion: 1,
      mediaKind: 'text',
      supportedProviderDefinitionIds: ['openai-compatible'],
      supportedConnectionSlotIds: ['text-generation'],
      endpointSchemaIds: ['endpoint.openai-compatible.v1'],
      credentialSchemaIds: ['credential.openai-bearer.v1'],
      buildStatus: { state: 'supported' },
    },
  ],
} as unknown as ProviderCapabilityManifestPublicDto
const installationId = toProviderInstallationPublicId('profile-1')
const mediaConfigurationV5Service = {
  listProviderCapabilityManifest: async () => manifest,
}

const createFixture = async () => {
  await mkdir(testRoot, { recursive: true })
  const directory = await mkdtemp(join(testRoot, 'settings-removal-'))
  directories.push(directory)
  const dataStore = new VideoToolDataStore(join(directory, 'data.json'))
  await dataStore.transact((data) => ({
    ...createWorkspaceItem(data, { kind: 'chat', title: 'Preserved conversation' }).data,
    providerConfigurationV5: {
      ...createDefaultProviderConfigurationV5(),
      providerProfiles: [1, 2].map((id) => ({
        id: `profile-${id}`,
        providerDefinitionId: 'openai-compatible',
        connectionKind: 'custom' as const,
        name: `Provider ${id}`,
        enabled: true,
      })),
      providerConnections: [1, 2].map((id) => ({
        id: `connection-${id}`,
        providerProfileId: `profile-${id}`,
        slotId: 'text-generation',
        endpointSchemaId: 'endpoint.openai-compatible.v1',
        endpointConfig: { baseUrl: 'https://example.com/v1' },
        credentialSchemaId: 'credential.openai-bearer.v1',
        credentialBindingId: `binding-${id}`,
        enabled: true,
      })),
      mediaModelConfigs: [1, 2].map((id) => ({
        id: `model-${id}`,
        providerConnectionId: `connection-${id}`,
        mediaKind: 'text',
        label: `Model ${id}`,
        upstreamModel: 'gpt-5.5',
        adapterId: 'openai.chat-completions',
        contractVersion: 1,
        capabilitySchemaId: 'capability.openai.chat-completions.v1',
        capabilityValues: {},
        enabled: true,
      })),
      defaults: { defaultTextModelId: 'model-1' },
      retiredModelBindings: [
        {
          modelConfigId: 'retired-model',
          mediaKind: 'audio',
          retiredProtocol: 'openai-speech',
          label: 'Retired audio',
          retiredAtDataVersion: 5,
          reasonCode: 'model_protocol_retired',
        },
      ],
    },
    providerModelDiscoveryV1: {
      version: 1,
      providers: [
        {
          providerInstallationId: installationId,
          strategy: 'builtin',
          lastSyncState: 'succeeded',
          completedAt: '2026-09-07T00:00:00.000Z',
          reasonCodes: [],
        },
      ],
      models: [
        {
          providerInstallationId: installationId,
          providerConnectionId: 'connection-1',
          adapterId: 'openai.chat-completions',
          contractVersion: 1,
          upstreamModel: 'gpt-5.5',
          displayLabel: 'Model 1',
          strategy: 'builtin',
          remoteState: 'present',
          missingConfirmationCount: 0,
          supported: true,
          modelConfigId: 'model-1',
          supportDescriptorId: 'support.openai-compatible.gpt-5.5.v1',
          contractEvidenceRevision: 'openai_chat_completions_gpt_5_5_v1',
        },
        {
          providerInstallationId: installationId,
          providerConnectionId: 'connection-1',
          adapterId: 'openai.chat-completions',
          contractVersion: 1,
          upstreamModel: 'unsupported-model',
          displayLabel: 'Unsupported',
          strategy: 'builtin',
          remoteState: 'present',
          missingConfirmationCount: 0,
          supported: false,
        },
      ],
    },
  }))
  const before = await dataStore.read()
  return {
    dataStore,
    before,
    service: new ProviderInstallationRemovalService({ dataStore, mediaConfigurationV5Service }),
  }
}

const historyAndWorkspace = ({
  providerConfigurationV5,
  providerModelDiscoveryV1,
  settings,
  ...rest
}: VideoToolData) => {
  const {
    defaultTextModelId: _textDefault,
    defaultImageModelId: _imageDefault,
    defaultVideoModelId: _videoDefault,
    defaultAudioModelId: _audioDefault,
    ...otherSettings
  } = settings
  return { ...rest, settings: otherSettings }
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('ProviderInstallationRemovalService', () => {
  it.each(['provider_configuration_in_flight', 'provider_configuration_recoverable_remote', 'provider_configuration_recovering', 'provider_configuration_inspection_failed'] as const)(
    'does not consult task state %s for single or batch model removal', async code => {
      const { dataStore } = await createFixture()
      const inspect = vi.fn(async () => { throw new MediaConfigurationV5ServiceError(code) })
      const cleanup = vi.fn((_bindings: readonly import('../ProviderModelRemoval').RemovedProviderModelBinding[]) => new Promise<void>(() => undefined))
      const service = new ProviderInstallationRemovalService({ dataStore, mediaConfigurationV5Service,
        configurationMutationGuard: { assertMutationAllowed: inspect }, onManagedModelsRemoved: cleanup })
      await service.removeManagedModel({ registryFingerprint: fingerprint, modelConfigId: 'model-1' })
      await service.removeManagedModels({ registryFingerprint: fingerprint, modelConfigIds: ['model-1', 'model-2'] })
      expect(inspect).not.toHaveBeenCalled()
      expect(cleanup).toHaveBeenCalledTimes(2)
      expect(cleanup.mock.calls[0]?.[0]).toEqual([expect.objectContaining({ modelConfigId: 'model-1', providerConnectionId: 'connection-1', providerProfileId: 'profile-1' })])
      const reopened = await new VideoToolDataStore(dataStore.dataPath).read()
      expect(reopened.providerConfigurationV5?.mediaModelConfigs.every(model => !model.enabled)).toBe(true)
      expect(reopened.providerModelDiscoveryV1?.removedModels).toHaveLength(2)
    },
  )

  it('keeps model removal ordered against registration and rejects the deleted model at the next admission', async () => {
    const { dataStore } = await createFixture()
    const admission = new MediaProviderAdmissionCoordinator()
    const guard: ProviderConfigurationMutationGuard = { assertMutationAllowed: async () => { throw new Error('inspection must not run') },
      withMutationAdmission: operation => admission.runExclusive(operation) }
    const service = new ProviderInstallationRemovalService({ dataStore, mediaConfigurationV5Service, configurationMutationGuard: guard })
    let release!: () => void, entered!: () => void
    const wait = new Promise<void>(resolve => { release = resolve }), inside = new Promise<void>(resolve => { entered = resolve })
    const registration = admission.run('profile-1', async () => { entered(); await wait })
    await inside
    const deleting = service.removeManagedModel({ registryFingerprint: fingerprint, modelConfigId: 'model-1' })
    release(); await registration; await deleting
    await expect(admission.run('profile-1', async () => {
      const model = (await dataStore.read()).providerConfigurationV5?.mediaModelConfigs.find(item => item.id === 'model-1')
      if (!model?.enabled) throw new Error('provider_configuration_changed')
    })).rejects.toThrow('provider_configuration_changed')
    const snapshot = await dataStore.read()
    await service.removeManagedModel({ registryFingerprint: fingerprint, modelConfigId: 'model-1' })
    expect((await dataStore.read()).providerModelDiscoveryV1).toEqual(snapshot.providerModelDiscoveryV1)
  })

  it('deduplicates the same pending removal and exposes it as an active operation for later queries', async () => {
    const { dataStore } = await createFixture()
    let release!: () => void
    const paused = new Promise<void>((resolve) => {
      release = resolve
    })
    let entered!: () => void
    let publications = 0
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve
    })
    const service = new ProviderInstallationRemovalService({
      mediaConfigurationV5Service,
      dataStore: {
        read: () => dataStore.read(),
        transact: async (mutator) => {
          publications += 1
          entered()
          await paused
          return dataStore.transact(mutator)
        },
      },
    })
    const request = { registryFingerprint: fingerprint, providerInstallationId: installationId }
    const first = service.removeProviderInstallation(request)
    await enteredPromise
    const duplicate = service.removeProviderInstallation(request)
    await expect(service.removeProviderInstallation({ ...request, providerConnectionId: 'connection-1' } as never))
      .rejects.toMatchObject({ code: 'provider_installation_invalid' })
    await expect(service.removeProviderInstallation({ ...request, confirmationToken: '00000000-0000-0000-0000-000000000000' }))
      .rejects.toMatchObject({ code: 'provider_configuration_in_flight' })

    await expect(service.inspectProviderInstallationRemoval(request)).resolves.toMatchObject({
      providerInstallationId: installationId,
      state: 'removal_pending',
      activeTaskCount: 0,
    })
    release()
    await Promise.all([first, duplicate])
    expect(publications).toBe(1)
    expect((await dataStore.read()).providerConfigurationV5?.providerProfiles).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'profile-1' })]),
    )
    await expect(service.inspectProviderInstallationRemoval(request)).resolves.toMatchObject({
      state: 'removed', activeTaskCount: 0,
    })
  })

  it('requires current historical-unknown confirmation and rechecks before committing', async () => {
    const { dataStore, before } = await createFixture()
    let unknownIds = ['legacy-timeout-1']
    let active = false
    const service = new ProviderInstallationRemovalService({
      dataStore, mediaConfigurationV5Service,
      configurationMutationGuard: {
        assertMutationAllowed: async () => {},
        inspectMutation: async () => ({ state: active ? 'active_execution' : 'historical_unknown', activeTaskCount: active ? 1 : 0, historicalUnknownTaskIds: unknownIds }),
      },
    })
    const request = { registryFingerprint: fingerprint, providerInstallationId: installationId }
    const first = await service.inspectProviderInstallationRemoval(request)
    expect(first).toMatchObject({ state: 'historical_unknown', historicalUnknownCount: 1 })
    expect(JSON.stringify(first)).not.toContain('legacy-timeout-1')
    await expect(service.removeProviderInstallation(request)).rejects.toMatchObject({ code: 'provider_configuration_confirmation_required' })
    unknownIds = ['legacy-timeout-1', 'legacy-timeout-2']
    await expect(service.removeProviderInstallation({ ...request, confirmationToken: first.confirmationToken })).rejects.toMatchObject({ code: 'provider_configuration_state_changed' })
    const refreshed = await service.inspectProviderInstallationRemoval(request)
    active = true
    await expect(service.removeProviderInstallation({ ...request, confirmationToken: refreshed.confirmationToken })).rejects.toMatchObject({ code: 'provider_configuration_in_flight' })
    expect(await dataStore.read()).toEqual(before)
    active = false
    await service.removeProviderInstallation({ ...request, confirmationToken: refreshed.confirmationToken })
    expect(historyAndWorkspace(await dataStore.read())).toEqual(historyAndWorkspace(before))
  })

  it('keeps inspection failures distinct from real task occupancy without deleting', async () => {
    const { dataStore, before } = await createFixture()
    const service = new ProviderInstallationRemovalService({ dataStore, mediaConfigurationV5Service,
      configurationMutationGuard: { assertMutationAllowed: async () => {}, inspectMutation: async () => { throw new Error('private storage error') } },
    })
    const request = { registryFingerprint: fingerprint, providerInstallationId: installationId }
    expect(await service.inspectProviderInstallationRemoval(request)).toMatchObject({ state: 'inspection_failed', activeTaskCount: 0 })
    await expect(service.removeProviderInstallation(request)).rejects.toMatchObject({ code: 'provider_configuration_inspection_failed' })
    expect(await dataStore.read()).toEqual(before)
  })

  it('binds confirmation to the target configuration and the identities of unknown tasks', async () => {
    const { dataStore, before } = await createFixture()
    let taskId = 'first-unknown'
    const service = new ProviderInstallationRemovalService({ dataStore, mediaConfigurationV5Service,
      configurationMutationGuard: { assertMutationAllowed: async () => {}, inspectMutation: async () => ({ state: 'historical_unknown', activeTaskCount: 0, historicalUnknownTaskIds: [taskId] }) },
    })
    const request = { registryFingerprint: fingerprint, providerInstallationId: installationId }
    const checked = await service.inspectProviderInstallationRemoval(request)
    taskId = 'different-unknown'
    await expect(service.removeProviderInstallation({ ...request, confirmationToken: checked.confirmationToken })).rejects.toMatchObject({ code: 'provider_configuration_state_changed' })
    const refreshed = await service.inspectProviderInstallationRemoval(request)
    await expect(service.removeProviderInstallation({ ...request, providerInstallationId: toProviderInstallationPublicId('profile-2'), confirmationToken: refreshed.confirmationToken })).rejects.toMatchObject({ code: 'provider_configuration_state_changed' })
    expect(await dataStore.read()).toEqual(before)
    await dataStore.transact((data) => ({ ...data, providerConfigurationV5: { ...data.providerConfigurationV5!, providerProfiles: data.providerConfigurationV5!.providerProfiles.map((profile) => ({ ...profile, name: 'Changed' })) } }))
    await expect(service.removeProviderInstallation({ ...request, confirmationToken: refreshed.confirmationToken })).rejects.toMatchObject({ code: 'provider_configuration_state_changed' })
  })

  it('protects the final read, inspection and publication with the shared admission boundary', async () => {
    const { dataStore } = await createFixture()
    let inside = false
    const service = new ProviderInstallationRemovalService({ mediaConfigurationV5Service,
      dataStore: { read: async () => { expect(inside).toBe(true); return dataStore.read() }, transact: async (mutator) => { expect(inside).toBe(true); return dataStore.transact(mutator) } },
      configurationMutationGuard: {
        assertMutationAllowed: async () => { expect(inside).toBe(true) },
        withMutationAdmission: async (operation) => { inside = true; try { return await operation() } finally { inside = false } },
      },
    })
    await service.removeProviderInstallation({ registryFingerprint: fingerprint, providerInstallationId: installationId })
    expect(inside).toBe(false)
  })

  it('keeps provider deletion atomic and permits retry with the same current confirmation after publication failure', async () => {
    const { dataStore, before } = await createFixture()
    let fail = true
    const service = new ProviderInstallationRemovalService({ mediaConfigurationV5Service,
      dataStore: { read: () => dataStore.read(), transact: async (mutator) => { if (fail) { await mutator(await dataStore.read()); throw new Error('publication failed') }; return dataStore.transact(mutator) } },
      configurationMutationGuard: { assertMutationAllowed: async () => {}, inspectMutation: async () => ({ state: 'historical_unknown', activeTaskCount: 0, historicalUnknownTaskIds: ['legacy-unknown'] }) },
    })
    const request = { registryFingerprint: fingerprint, providerInstallationId: installationId }
    const inspected = await service.inspectProviderInstallationRemoval(request)
    await expect(service.removeProviderInstallation({ ...request, confirmationToken: inspected.confirmationToken })).rejects.toThrow('publication failed')
    expect(await dataStore.read()).toEqual(before)
    fail = false
    await service.removeProviderInstallation({ ...request, confirmationToken: inspected.confirmationToken })
    const reopened = await new VideoToolDataStore(dataStore.dataPath).read()
    expect(reopened.providerConfigurationV5?.defaults).toEqual({})
    expect(historyAndWorkspace(reopened)).toEqual(historyAndWorkspace(before))
  })

  it('serializes accepted tasks and final deletion through the real guard and admission coordinator', async () => {
    const { dataStore } = await createFixture()
    const admission = new MediaProviderAdmissionCoordinator()
    let taskRefs: readonly ProviderConfigurationTaskReference[] = []
    let finishAcceptance!: () => void
    const acceptancePaused = new Promise<void>((resolve) => { finishAcceptance = resolve })
    let enteredAcceptance!: () => void
    const acceptanceEntered = new Promise<void>((resolve) => { enteredAcceptance = resolve })
    const guard = createMainCoreProviderConfigurationInFlightGuard({
      getGenerationStore: () => ({ listProviderConfigurationTaskReferences: async () => [] }),
      listImageTaskReferences: async () => taskRefs,
      listVideoTaskReferences: async () => [],
      withMutationAdmission: (operation) => admission.runExclusive(operation),
    })
    const service = new ProviderInstallationRemovalService({ dataStore, mediaConfigurationV5Service, configurationMutationGuard: guard })
    const request = { registryFingerprint: fingerprint, providerInstallationId: installationId }
    const preflight = await service.inspectProviderInstallationRemoval(request)
    const accepted = admission.run('profile-1', async () => { enteredAcceptance(); await acceptancePaused; taskRefs = [{ taskId: 'accepted-after-preflight', providerProfileId: 'profile-1', responsibility: 'active_execution' }] })
    await acceptanceEntered
    const removing = service.removeProviderInstallation({ ...request, confirmationToken: preflight.confirmationToken })
    finishAcceptance()
    await accepted
    await expect(removing).rejects.toMatchObject({ code: 'provider_configuration_in_flight' })
    taskRefs = [{ taskId: 'accepted-after-preflight', providerProfileId: 'profile-1', responsibility: 'none' }]
    const removalFirst = service.removeProviderInstallation({ ...request, confirmationToken: preflight.confirmationToken })
    const lateAdmission = admission.run('profile-1', async () => {
      const catalog = (await dataStore.read()).providerConfigurationV5!
      if (!catalog.providerProfiles.some((profile) => profile.id === 'profile-1')) throw new Error('provider missing at acceptance')
    })
    await removalFirst
    await expect(lateAdmission).rejects.toThrow('provider missing at acceptance')
  })

  it('rejects a configuration change inserted after final inspection but before the transaction', async () => {
    const { dataStore } = await createFixture()
    let insertChange = false
    const service = new ProviderInstallationRemovalService({ mediaConfigurationV5Service,
      dataStore: { read: () => dataStore.read(), transact: async (mutator) => {
        if (insertChange) await dataStore.transact((data) => ({ ...data, providerConfigurationV5: { ...data.providerConfigurationV5!, defaults: {} } }))
        return dataStore.transact(mutator)
      } },
    })
    const request = { registryFingerprint: fingerprint, providerInstallationId: installationId }
    const inspected = await service.inspectProviderInstallationRemoval(request)
    insertChange = true
    await expect(service.removeProviderInstallation({ ...request, confirmationToken: inspected.confirmationToken })).rejects.toMatchObject({ code: 'provider_configuration_state_changed' })
    expect((await dataStore.read()).providerConfigurationV5?.providerProfiles).toHaveLength(2)
  })

  it('force-removes a model batch while keeping ordinary configuration task guards intact', async () => {
    const { dataStore, before } = await createFixture()
    const guard: ProviderConfigurationMutationGuard = {
      assertMutationAllowed: async () => {
        throw new MediaConfigurationV5ServiceError('provider_configuration_in_flight')
      },
    }
    const service = new ProviderInstallationRemovalService({
      dataStore,
      mediaConfigurationV5Service,
      configurationMutationGuard: guard,
    })

    await expect(
      service.removeManagedModels({
        registryFingerprint: fingerprint,
        modelConfigIds: ['model-1', 'model-2'],
      }),
    ).resolves.toBeUndefined()
    const after = await dataStore.read()
    expect(after.providerConfigurationV5?.mediaModelConfigs.every(model => !model.enabled)).toBe(true)
    expect(after.providerModelDiscoveryV1?.removedModels).toHaveLength(2)
    expect(after.providerConfigurationV5?.defaults).toEqual({})
    expect(historyAndWorkspace(after)).toEqual(historyAndWorkspace(before))
    await expect(service.removeProviderInstallation({ registryFingerprint: fingerprint, providerInstallationId: installationId }))
      .rejects.toMatchObject({ code: 'provider_configuration_in_flight' })
  })

  it('persists model deletion with its discovery record and default, preserving other configuration and history', async () => {
    const { service, dataStore, before } = await createFixture()
    await service.removeManagedModel({ registryFingerprint: fingerprint, modelConfigId: 'model-1' })
    const after = await new VideoToolDataStore(dataStore.dataPath).read()
    expect(after.providerConfigurationV5?.mediaModelConfigs).toEqual([
      expect.objectContaining({ id: 'model-1', enabled: false }),
      expect.objectContaining({ id: 'model-2', enabled: true }),
    ])
    expect(after.providerConfigurationV5?.defaults).toEqual({})
    expect(after.settings.defaultTextModelId).toBeUndefined()
    expect(after.providerConfigurationV5?.providerConnections).toEqual(
      before.providerConfigurationV5?.providerConnections,
    )
    expect(after.providerModelDiscoveryV1?.models.map((model) => model.upstreamModel)).toEqual([
      'gpt-5.5',
      'unsupported-model',
    ])
    expect(after.providerModelDiscoveryV1?.removedModels).toEqual([
      expect.objectContaining({
        identity: providerModelDiscoveryRemovalIdentity({
          providerInstallationId: installationId,
          providerConnectionId: 'connection-1',
          upstreamModel: 'gpt-5.5',
        }),
      }),
    ])
    expect(historyAndWorkspace(after)).toEqual(historyAndWorkspace(before))
  })

  it('removes the provider, its connections, models, discovery, and defaults in one publication', async () => {
    const { service, dataStore, before } = await createFixture()
    await service.removeProviderInstallation({
      registryFingerprint: fingerprint,
      providerInstallationId: installationId,
    })
    const after = await dataStore.read()
    expect(after.providerConfigurationV5?.providerProfiles.map((profile) => profile.id)).toEqual(['profile-2'])
    expect(after.providerConfigurationV5?.providerConnections.map((connection) => connection.id)).toEqual([
      'connection-2',
    ])
    expect(after.providerConfigurationV5?.mediaModelConfigs.map((model) => model.id)).toEqual(['model-2'])
    expect(after.providerConfigurationV5?.defaults).toEqual({})
    expect(after.providerModelDiscoveryV1).toEqual({ version: 1, providers: [], models: [] })
    const reopened = await new VideoToolDataStore(dataStore.dataPath).read()
    expect(reopened.providerConfigurationV5).toEqual(after.providerConfigurationV5)
    expect(historyAndWorkspace(reopened)).toEqual(historyAndWorkspace(before))
    expect(historyAndWorkspace(after)).toEqual(historyAndWorkspace(before))
  })

  it('tombstones unsupported discoveries and removes retired entries without requiring runtime availability', async () => {
    const { service, dataStore } = await createFixture()
    await service.removeManagedModel({ registryFingerprint: fingerprint, modelConfigId: 'retired-model' })
    await service.removeManagedModel({
      registryFingerprint: fingerprint,
      modelConfigId: discoveryOnlyModelId({
        providerInstallationId: installationId,
        providerConnectionId: 'connection-1',
        adapterId: 'openai.chat-completions',
        contractVersion: 1,
        upstreamModel: 'unsupported-model',
      }),
    })
    const after = await dataStore.read()
    expect(after.providerConfigurationV5?.retiredModelBindings).toEqual([])
    expect(after.providerConfigurationV5?.defaults.defaultTextModelId).toBe('model-1')
    expect(after.providerModelDiscoveryV1?.models).toHaveLength(2)
    expect(after.providerModelDiscoveryV1?.removedModels).toEqual([
      expect.objectContaining({
        identity: providerModelDiscoveryRemovalIdentity({
          providerInstallationId: installationId,
          providerConnectionId: 'connection-1',
          upstreamModel: 'unsupported-model',
        }),
      }),
    ])
  })

  it('restores a tombstoned managed binding without changing its identity or re-enabling it', async () => {
    const { service, dataStore } = await createFixture()
    await service.removeManagedModel({ registryFingerprint: fingerprint, modelConfigId: 'model-1' })

    await expect(
      service.restoreManagedModel({ registryFingerprint: fingerprint, modelConfigId: 'model-1' }),
    ).resolves.toEqual({
      state: 'restored_disabled',
      modelConfigId: 'model-1',
    })

    const after = await dataStore.read()
    expect(after.providerConfigurationV5?.mediaModelConfigs.find((model) => model.id === 'model-1')).toEqual(
      expect.objectContaining({
        id: 'model-1',
        providerConnectionId: 'connection-1',
        label: 'Model 1',
        enabled: false,
      }),
    )
    expect(after.providerModelDiscoveryV1?.removedModels).toBeUndefined()
  })

  it('restores a tombstoned unsupported discovery only as a disabled candidate', async () => {
    const { service, dataStore } = await createFixture()
    const modelConfigId = discoveryOnlyModelId({
      providerInstallationId: installationId,
      providerConnectionId: 'connection-1',
      adapterId: 'openai.chat-completions',
      contractVersion: 1,
      upstreamModel: 'unsupported-model',
    })
    await service.removeManagedModel({ registryFingerprint: fingerprint, modelConfigId })

    await expect(service.restoreManagedModel({ registryFingerprint: fingerprint, modelConfigId })).resolves.toEqual({
      state: 'restored_candidate',
      modelConfigId,
    })

    const after = await dataStore.read()
    expect(after.providerConfigurationV5?.mediaModelConfigs.map((model) => model.id)).toEqual(['model-1', 'model-2'])
    expect(after.providerModelDiscoveryV1?.models).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          providerConnectionId: 'connection-1',
          upstreamModel: 'unsupported-model',
          supported: false,
        }),
      ]),
    )
    expect(after.providerModelDiscoveryV1?.removedModels).toBeUndefined()
  })

  it('keeps a legacy physical deletion tombstoned when restoring would require a supported sync', async () => {
    const { service, dataStore } = await createFixture()
    await dataStore.transact((data) => {
      const catalog = data.providerConfigurationV5
      const discovery = data.providerModelDiscoveryV1
      if (!catalog || !discovery) throw new Error('Fixture catalog is unavailable.')
      return {
        ...data,
        providerConfigurationV5: {
          ...catalog,
          mediaModelConfigs: catalog.mediaModelConfigs.filter((model) => model.id !== 'model-1'),
          defaults: {},
        },
        providerModelDiscoveryV1: addProviderModelDiscoveryRemoval(
          discovery,
          {
            providerInstallationId: installationId,
            providerConnectionId: 'connection-1',
            adapterId: 'openai.chat-completions',
            contractVersion: 1,
            upstreamModel: 'gpt-5.5',
          },
          '2026-09-08T00:00:00.000Z',
        ),
      }
    })

    await expect(
      service.restoreManagedModel({ registryFingerprint: fingerprint, modelConfigId: 'model-1' }),
    ).resolves.toEqual({
      state: 'unavailable',
      modelConfigId: 'model-1',
      reasonCode: 'restore_requires_model_sync',
    })

    const after = await dataStore.read()
    expect(after.providerConfigurationV5?.mediaModelConfigs.some((model) => model.id === 'model-1')).toBe(false)
    expect(after.providerModelDiscoveryV1?.removedModels).toEqual([
      expect.objectContaining({
        identity: providerModelDiscoveryRemovalIdentity({
          providerInstallationId: installationId,
          providerConnectionId: 'connection-1',
          upstreamModel: 'gpt-5.5',
        }),
      }),
    ])
  })

  it('applies a valid batch in one transaction and clears an existing default when it is disabled', async () => {
    const { service, dataStore } = await createFixture()
    const request = {
      registryFingerprint: fingerprint,
      modelConfigIds: ['model-1', 'model-2'],
      enabled: false,
    } as const

    await service.setManagedModelsEnabled(request)

    let after = await dataStore.read()
    expect(after.providerConfigurationV5?.mediaModelConfigs).toEqual([
      expect.objectContaining({ id: 'model-1', enabled: false }),
      expect.objectContaining({ id: 'model-2', enabled: false }),
    ])
    expect(after.providerConfigurationV5?.defaults).toEqual({})

    await service.setManagedModelsEnabled({ ...request, enabled: true })

    after = await dataStore.read()
    expect(after.providerConfigurationV5?.mediaModelConfigs).toEqual([
      expect.objectContaining({ id: 'model-1', enabled: true }),
      expect.objectContaining({ id: 'model-2', enabled: true }),
    ])
    expect(after.providerConfigurationV5?.defaults).toEqual({})
  })

  it('tombstones, disables, and clears defaults for every valid batch-removal target in one publication', async () => {
    const { service, dataStore } = await createFixture()

    await service.removeManagedModels({
      registryFingerprint: fingerprint,
      modelConfigIds: ['model-1', 'model-2'],
    })

    const after = await dataStore.read()
    expect(after.providerConfigurationV5?.mediaModelConfigs).toEqual([
      expect.objectContaining({ id: 'model-1', enabled: false }),
      expect.objectContaining({ id: 'model-2', enabled: false }),
    ])
    expect(after.providerConfigurationV5?.defaults).toEqual({})
    expect(after.providerModelDiscoveryV1?.removedModels).toEqual([
      expect.objectContaining({
        identity: providerModelDiscoveryRemovalIdentity({
          providerInstallationId: installationId,
          providerConnectionId: 'connection-1',
          upstreamModel: 'gpt-5.5',
        }),
      }),
      expect.objectContaining({
        identity: providerModelDiscoveryRemovalIdentity({
          providerInstallationId: toProviderInstallationPublicId('profile-2'),
          providerConnectionId: 'connection-2',
          upstreamModel: 'gpt-5.5',
        }),
      }),
    ])
  })

  it('rejects an invalid batch without publishing partial model or default changes', async () => {
    const { service, dataStore, before } = await createFixture()

    await expect(
      service.setManagedModelsEnabled({
        registryFingerprint: fingerprint,
        modelConfigIds: ['model-1', 'missing-model'],
        enabled: false,
      }),
    ).rejects.toMatchObject({
      code: 'provider_installation_not_found',
    })

    expect(await dataStore.read()).toEqual(before)
  })

  it('rejects a malformed or unavailable batch removal without publishing any target changes', async () => {
    const { service, dataStore, before } = await createFixture()

    await expect(
      service.removeManagedModels({
        registryFingerprint: fingerprint,
        modelConfigIds: ['model-1', 'missing-model'],
      }),
    ).rejects.toMatchObject({
      code: 'provider_installation_not_found',
    })
    await expect(
      service.removeManagedModels({
        registryFingerprint: fingerprint,
        modelConfigIds: ['model-1', 'model-1'],
      }),
    ).rejects.toMatchObject({
      code: 'provider_installation_invalid',
    })
    await expect(
      service.removeManagedModels({
        registryFingerprint: fingerprint,
        modelConfigIds: ['model-1'],
        modelConfigId: 'model-1',
      } as never),
    ).rejects.toMatchObject({
      code: 'provider_installation_invalid',
    })
    await expect(
      service.removeManagedModels({
        registryFingerprint: 'b'.repeat(64),
        modelConfigIds: ['model-1'],
      }),
    ).rejects.toMatchObject({
      code: 'provider_installation_invalid',
    })
    await expect(
      service.removeManagedModels({
        registryFingerprint: fingerprint,
        modelConfigIds: Array.from({ length: 201 }, (_, index) => `model-${index}`),
      }),
    ).rejects.toMatchObject({
      code: 'provider_installation_invalid',
    })

    expect(await dataStore.read()).toEqual(before)
  })

  it('does not re-enable a tombstoned model as part of an otherwise valid batch', async () => {
    const { service, dataStore } = await createFixture()
    await service.removeManagedModel({ registryFingerprint: fingerprint, modelConfigId: 'model-1' })
    const before = await dataStore.read()

    await expect(
      service.setManagedModelsEnabled({
        registryFingerprint: fingerprint,
        modelConfigIds: ['model-1', 'model-2'],
        enabled: true,
      }),
    ).rejects.toMatchObject({
      code: 'provider_installation_invalid',
    })

    expect(await dataStore.read()).toEqual(before)
  })

  it('derives distinct discovery-only identities for the same upstream model on different connections', () => {
    const first = discoveryOnlyModelId({
      providerInstallationId: installationId,
      providerConnectionId: 'connection-1',
      adapterId: 'openai.chat-completions',
      contractVersion: 1,
      upstreamModel: 'same-model',
    })
    const second = discoveryOnlyModelId({
      providerInstallationId: installationId,
      providerConnectionId: 'connection-2',
      adapterId: 'openai.chat-completions',
      contractVersion: 1,
      upstreamModel: 'same-model',
    })

    expect(first).toMatch(/^discovery_[a-f0-9]{32}$/u)
    expect(second).toMatch(/^discovery_[a-f0-9]{32}$/u)
    expect(second).not.toBe(first)
  })

  it('rejects stale, forged, and over-specified requests without changing data', async () => {
    const { service, dataStore, before } = await createFixture()
    for (const request of [
      { registryFingerprint: 'b'.repeat(64), providerInstallationId: installationId },
      { registryFingerprint: fingerprint, providerInstallationId: 'profile-1' },
      {
        registryFingerprint: fingerprint,
        providerInstallationId: installationId,
        providerConnectionId: 'connection-2',
      },
    ]) {
      await expect(service.removeProviderInstallation(request)).rejects.toBeInstanceOf(Error)
    }
    expect(await dataStore.read()).toEqual(before)
  })

  it('does not publish partial catalog or discovery state when a batch-removal transaction fails', async () => {
    const { dataStore, before } = await createFixture()
    const service = new ProviderInstallationRemovalService({
      mediaConfigurationV5Service,
      dataStore: {
        read: () => dataStore.read(),
        transact: async (mutator) => {
          await mutator(await dataStore.read())
          throw new Error('publication failed')
        },
      },
    })
    await expect(
      service.removeManagedModels({
        registryFingerprint: fingerprint,
        modelConfigIds: ['model-1', 'model-2'],
      }),
    ).rejects.toThrow('publication failed')
    expect(await dataStore.read()).toEqual(before)
  })
})

