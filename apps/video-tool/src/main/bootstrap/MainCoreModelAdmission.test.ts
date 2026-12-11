import { describe, expect, it, vi } from 'vitest'
import { addProviderModelDiscoveryRemoval, createDefaultProviderModelDiscoveryV1, createDefaultProviderConfigurationV5, removeProviderModelDiscoveryRemoval } from '@hoodmagic/storage'
import { discoveryConnectionEvidenceScope } from '../media/discovery/DiscoveryEvidenceScope'
import { toProviderInstallationPublicId } from '../media/installations/ProviderInstallationProjection'
import type { ProviderModelDiscoveryV1 } from '@hoodmagic/storage'
import type { ProviderConfigurationV5MediaModelConfig } from '../media/mediaConfigurationV5Contracts'
vi.mock('./MainCorePlatformDependencies', () => ({ app: {}, join: () => '', mkdir: vi.fn() }))
import { createMainCoreModelDiscoveryReadinessResolver } from './MainCoreRuntimeSupport'

describe('Main persisted capability evidence', () => {
  it('resolves user removal by its persisted provider binding and observes explicit restore on the next snapshot', async () => {
    const connection = { id: 'connection-a', providerProfileId: 'provider-a', slotId: 'text-generation' as const,
      endpointSchemaId: 'endpoint.openai-compatible.v1' as const, endpointConfig: { baseUrl: 'https://fixture.test/v1' },
      credentialSchemaId: 'credential.openai-bearer.v1' as const, credentialBindingId: 'key-a', enabled: true }
    const model = { id: 'model-a', providerConnectionId: connection.id, upstreamModel: 'neutral-exact-model',
      adapterId: 'openai.chat-completions', contractVersion: 1 } as ProviderConfigurationV5MediaModelConfig
    const identity = { providerInstallationId: toProviderInstallationPublicId(connection.providerProfileId),
      providerConnectionId: connection.id, adapterId: model.adapterId, contractVersion: model.contractVersion, upstreamModel: model.upstreamModel }
    let discovery = addProviderModelDiscoveryRemoval(createDefaultProviderModelDiscoveryV1(), identity, '2026-10-23T00:00:00.000Z')
    const read = vi.fn(async () => ({ providerModelDiscoveryV1: structuredClone(discovery), providerConfigurationV5: {
      ...createDefaultProviderConfigurationV5(), providerConnections: [connection, { ...connection, id: 'connection-b' }] } }))
    const resolver = createMainCoreModelDiscoveryReadinessResolver({ read })
    expect(await resolver(model)).toEqual({ state: 'unavailable', reasonCode: 'model_removed' })
    expect(await resolver({ ...model, providerConnectionId: 'connection-b' })).toEqual({ state: 'ready' })
    expect(await resolver({ ...model, upstreamModel: 'other-model' })).toEqual({ state: 'ready' })
    const removedSnapshot = await resolver.captureSnapshot()
    read.mockClear()
    expect(await removedSnapshot(model)).toEqual({ state: 'unavailable', reasonCode: 'model_removed' })
    expect(read).not.toHaveBeenCalled()
    discovery = removeProviderModelDiscoveryRemoval(discovery, identity)
    expect(await removedSnapshot(model)).toEqual({ state: 'unavailable', reasonCode: 'model_removed' })
    expect(await resolver(model)).toEqual({ state: 'ready' })
    expect(await (await resolver.captureSnapshot())(model)).toEqual({ state: 'ready' })
  })

  it('rejects a connection-scoped conflict after restart and takes a nonreentrant transaction snapshot', async () => {
    const connection = { id: 'c', providerProfileId: 'p', slotId: 'text-generation' as const, endpointSchemaId: 'endpoint.openai-compatible.v1' as const, endpointConfig: { baseUrl: 'https://fixture.test/v1' }, credentialSchemaId: 'credential.openai-bearer.v1' as const, credentialBindingId: 'k', enabled: true }
    const state = { ...createDefaultProviderModelDiscoveryV1(), models: [{ providerConnectionId: 'c', upstreamModel: 'neutral', reasonCode: 'model_support_evidence_conflict', remoteDirectoryScope: discoveryConnectionEvidenceScope(toProviderInstallationPublicId('p'), connection) }] } as unknown as ProviderModelDiscoveryV1
    const read = vi.fn(async () => ({ providerModelDiscoveryV1: state, providerConfigurationV5: { ...createDefaultProviderConfigurationV5(), providerConnections: [connection] } }))
    const model = { providerConnectionId: 'c', upstreamModel: 'neutral' } as ProviderConfigurationV5MediaModelConfig
    for (let restart = 0; restart < 2; restart++) {
      const resolver = createMainCoreModelDiscoveryReadinessResolver({ read })
      expect(await resolver(model)).toEqual({ state: 'unavailable', reasonCode: 'model_support_evidence_conflict' })
      expect(await resolver({ ...model, providerConnectionId: 'other' })).toEqual({ state: 'ready' })
      const snapshot = await resolver.captureSnapshot()
      read.mockClear()
      expect(await snapshot(model)).toMatchObject({ state: 'unavailable' })
      expect(read).not.toHaveBeenCalled()
    }
    connection.credentialBindingId = 'other-key'
    expect(await createMainCoreModelDiscoveryReadinessResolver({ read })(model)).toEqual({ state: 'ready' })
  })
})

