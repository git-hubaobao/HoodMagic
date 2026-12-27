import { join } from 'node:path'
import { expect } from 'vitest'
import { createMainCoreModelDiscoveryReadinessResolver } from '../../bootstrap/MainCoreRuntimeSupport'
import { CredentialStore } from '../../credentials/credentialStore'
import { createBuiltInModelSupportDescriptors, ModelSupportRegistry } from '../../media/discovery/ModelSupportRegistry'
import { MediaConfigurationV5Service } from '../../media/mediaConfigurationV5Service'
import { createBuiltInProviderCapabilityRegistryInput } from '../../media/registry/builtInProviderCapabilityRegistry'
import { createProviderCapabilityRegistry } from '../../media/registry/ProviderCapabilityRegistry'
import { resolveVideoProductPolicy } from '../../media/registry/VideoProductPolicy'
import type { NativeTextVideoAudioChainFixture } from './NativeTextVideoAudioChainFixture'

/** The shipping video presets target Canvas only. These two legacy Chat tests
 * require both real runtimes on the exact reviewed Seedance contract. Keep the
 * installed V5 model, endpoint, credential store and local transport unchanged. */
export async function admitFixtureChatVideo(f: NativeTextVideoAudioChainFixture) {
  const identity = { providerDefinitionId: 'volcengine', adapterId: 'volcengine.seedance', contractVersion: 1,
    upstreamModel: 'doubao-seedance-2-0-260128', mediaKind: 'video' } as const
  const binding = await f.configuration.resolveRuntimeBinding(f.videoModel.id, 'video')
  expect(binding).toMatchObject({ ...identity, modelConfigId: f.videoModel.id })
  expect(resolveVideoProductPolicy({ ...identity, endpointSchemaId: binding.endpointSchemaId, baseUrl: binding.endpointConfig.baseUrl }).ok).toBe(true)
  const adapters = f.core.getProviderGenerationAdapterRegistry()
  adapters.assertRuntimeBinding(binding, 'chat')
  adapters.assertRuntimeBinding(binding, 'canvas')
  const input = createBuiltInProviderCapabilityRegistryInput()
  const supports = new ModelSupportRegistry(createBuiltInModelSupportDescriptors(input.modelPresets))
  const reviewed = supports.matchRuntime(identity)
  if (!reviewed) throw new Error('Missing reviewed Seedance fixture descriptor')
  const service = new MediaConfigurationV5Service({
    registry: createProviderCapabilityRegistry({ ...input, runtimeAdapterRegistry: adapters, runtimeAdapterRegistrations: adapters.list() }),
    modelSupportDescriptors: supports.list().map(d => d.id === reviewed.id ? { ...d, requiredSurfaces: ['chat', 'canvas'] } : d),
    catalogStore: {
      read: async () => (await f.f.data.readStrict()).providerConfigurationV5!,
      transact: async () => { throw new Error('Fixture model catalog must already be installed') },
    },
    credentialStore: new CredentialStore({
      filePath: join(f.f.dataDirectory, 'native-media-fixture-credentials.json'),
      safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: () => { throw new Error('Read-only fixture credentials') },
        decryptString: value => value.toString().replace(/^fixture:/u, ''),
      },
    }),
    modelDiscoveryReadinessResolver: createMainCoreModelDiscoveryReadinessResolver(f.f.data),
  })
  const catalog = await service.listRendererGenerationRuntimeCatalog()
  expect(catalog.defaults.video).toBe(binding.modelConfigId)
  expect(catalog.models.find(m => m.modelConfigId === binding.modelConfigId)).toMatchObject({
    mediaKind: 'video', readiness: 'ready', surfaces: { chat: 'ready', canvas: 'ready' },
  })
  expect(await service.resolveRuntimeBinding(binding.modelConfigId, 'video')).toEqual(binding)
  f.core.getMediaConfigurationV5Service = () => service
  const { modelConfigId, providerProfileId, providerConnectionId, adapterId, contractVersion, upstreamModel } = binding
  return { modelConfigId, providerProfileId, providerConnectionId, adapterId, contractVersion, upstreamModel }
}
