import { join } from 'node:path'
import { createDefaultProviderConfigurationV5, type VideoToolData } from '@hoodmagic/storage'
import { vi } from 'vitest'
import { CredentialStore } from '../credentials/credentialStore'
import { VideoToolDataStore } from '../videoToolDataStore'
import { TaskEventBus } from '../taskEventBus'
import { VideoTaskCoordinator } from '../videoTaskCoordinator'
import { createRoutedVideoTaskService } from '../bootstrap/RoutedVideoTaskService'
import { createMainProviderGenerationAdapterRegistry } from '../bootstrap/MainProviderGenerationAdapterComposition'
import { createMainProviderModelDiscoveryService } from '../bootstrap/MainProviderModelDiscoveryComposition'
import { createMainCoreImageProviderService } from '../bootstrap/MainCoreImageProviderService'
import { activateImageProviderRuntimes } from '../bootstrap/MainCoreImageRuntimeComposition'
import { createMainCoreModelDiscoveryReadinessResolver } from '../bootstrap/MainCoreRuntimeSupport'
import { GenerationRuntimeHost } from '../features/generation/GenerationRuntimeHost'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { AudioGenerationRuntime } from '../features/generation/audio/AudioGenerationRuntime'
import { AudioArtifactStore } from '../features/generation/audio/AudioArtifactStore'
import { audioAdapterModelFromRuntimeBinding } from '../features/generation/audio/AudioProviderAdapter'
import { createAudioReferenceResolver } from '../features/generation/audio/AudioReferenceResolver'
import { registerAudioGenerationRuntime } from '../features/generation/audio/registerAudioGenerationRuntime'
import { ImageGenerationRuntime } from '../features/generation/image/ImageGenerationRuntime'
import { VideoGenerationRuntime } from '../features/generation/video/VideoGenerationRuntime'
import { OpenAiTextProviderGateway } from '../features/generation/text/TextProviderGateway'
import { resolveTextExecutionBinding } from '../features/generation/text/TextExecutionBinding'
import { ChatAudioInvocationFactory } from '../workbench/chatAudio/ChatAudioInvocationFactory'
import { ChatAudioService } from '../workbench/chatAudio/ChatAudioService'
import { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { createBuiltInModelSupportDescriptors, ModelSupportRegistry } from './discovery/ModelSupportRegistry'
import { ProviderInstallationService } from './installations/ProviderInstallationService'
import { MediaConfigurationV5Service, type ProviderConfigurationV5Catalog } from './mediaConfigurationV5Service'
import { createBuiltInProviderCapabilityRegistryInput } from './registry/builtInProviderCapabilityRegistry'
import { createProviderCapabilityRegistry } from './registry/ProviderCapabilityRegistry'

/**
 * Public-management fixture. Only HTTP and the OS vault cipher are synthetic.
 * Empty real JSON/SQLite stores, production services, registrations and concrete
 * runtime objects are used. No catalog injection, fake binding or activateAllForTest.
 * This fixture proves admission, not execution or account entitlement.
 */
export async function createPublicAdmissionFixture(directory: string, remoteModels: readonly string[]) {
  const forbidden = vi.fn(async (): Promise<never> => { throw new Error('Configuration must not generate, detect, upload, or download') })
  const catalogRequests: string[] = []
  const providerFetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = new URL(String(input))
    if ((init?.method ?? 'GET') !== 'GET' || !/\/models$/.test(url.pathname)) return forbidden()
    catalogRequests.push(url.href)
    if (url.hostname === 'generativelanguage.googleapis.com')
      return Response.json({ models: remoteModels.map(model => ({ name: 'models/' + model })) })
    return Response.json({ data: remoteModels.map(id => ({ id })) })
  })
  const dataStore = new VideoToolDataStore(join(directory, 'data.json'))
  const credentialStore = new CredentialStore({
    filePath: join(directory, 'fixture-credentials.json'),
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: value => Buffer.from('fixture:' + value),
      decryptString: value => value.toString().replace(/^fixture:/u, ''),
    },
  })
  const runtimes = createMainProviderGenerationAdapterRegistry()
  const input = createBuiltInProviderCapabilityRegistryInput()
  const registry = createProviderCapabilityRegistry({
    ...input, runtimeAdapterRegistry: runtimes, runtimeAdapterRegistrations: runtimes.list(),
  })
  const configuration = new MediaConfigurationV5Service({
    credentialStore, registry,
    modelDiscoveryReadinessResolver: createMainCoreModelDiscoveryReadinessResolver(dataStore),
    catalogStore: {
      read: async () => (await dataStore.read()).providerConfigurationV5 ?? createDefaultProviderConfigurationV5(),
      transact: async mutator => {
        let result: ProviderConfigurationV5Catalog | undefined
        await dataStore.transact(async data => {
          result = await mutator(data.providerConfigurationV5 ?? createDefaultProviderConfigurationV5())
          return { ...data, providerConfigurationV5: result as NonNullable<VideoToolData['providerConfigurationV5']> }
        })
        if (!result) throw new Error('Catalog transaction did not commit')
        return result
      },
    },
  })
  const discovery = createMainProviderModelDiscoveryService({
    getDataStore: () => dataStore, getMediaConfigurationV5Service: () => configuration,
    registry, modelSupportRegistry: new ModelSupportRegistry(createBuiltInModelSupportDescriptors(input.modelPresets)),
    createDefaultCatalog: createDefaultProviderConfigurationV5, providerFetch,
  })
  const facade = new ProviderInstallationService({ mediaConfigurationV5Service: configuration, providerModelDiscoveryService: discovery })
  const db = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
  const getWorkflow = async (): Promise<never> => { throw new Error('Admission must not execute a workflow') }
  const host = new GenerationRuntimeHost({ dataDirectory: directory, store: db, getWorkflow, getRuntimeCatalog: () => configuration.listRuntimeCatalog() })
  const httpClient = { request: forbidden }
  const artifacts = new AudioArtifactStore(join(directory, 'audio'))
  const library = new WorkbenchLibraryService({
    dataDirectory: directory, store: db, readData: () => dataStore.read(),
    getTextItem: async id => (await dataStore.read()).textLibraryItems?.find(item => item.id === id),
    listCloudConnections: async () => [], listControlledArtifacts: async () => [...await db.listControlledArtifacts()],
    cloud: { headObject: forbidden, uploadFile: forbidden },
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true, filePath: '' }), showMessageBox: async () => ({ response: 0, checkboxChecked: false }) },
    fetchImpl: forbidden,
  })
  const resolveAudio = (id: string) => configuration.resolveRuntimeBinding(id, 'audio')
  const references = createAudioReferenceResolver({ audioArtifactStore: artifacts, resolveLocalAsset: async () => undefined })
  const factory = new ChatAudioInvocationFactory({ resolveBinding: resolveAudio, getLibrary: () => library, validateReferences: references })
  const chat = new ChatAudioService({ store: db, host, factory, chatExists: async () => false, listModelIdentities: async () => [], enabled: () => true })
  registerAudioGenerationRuntime({ host, artifactStore: artifacts, httpClient, downloadHttpClient: httpClient, resolveRuntimeBinding: resolveAudio, resolveReferences: references,
    receiptCipher: { isEncryptionAvailable: () => true, encryptString: value => Buffer.from(value), decryptString: value => value.toString() } })
  const audio = new AudioGenerationRuntime({ host, getWorkflow, resolveModel: async id => audioAdapterModelFromRuntimeBinding(await resolveAudio(id)) })
  const imageChat = createMainCoreImageProviderService({ dataStore, credentialStore, generationAdapterRegistry: runtimes, resolveRuntimeBinding: id => configuration.resolveRuntimeBinding(id, 'image'), providerFetch })
  const imageCanvas = new ImageGenerationRuntime({ host, getWorkflow })
  activateImageProviderRuntimes(runtimes, 'chat', imageChat)
  activateImageProviderRuntimes(runtimes, 'canvas', imageCanvas)
  const videoChat = new VideoTaskCoordinator({ dataStore, eventBus: new TaskEventBus(), createProviderService: provider => createRoutedVideoTaskService(provider, { httpClient, thirdPartyHttpClient: httpClient, routingDirectory: join(directory, 'routes') }) })
  const videoCanvas = new VideoGenerationRuntime({ host, getWorkflow })
  const text = new OpenAiTextProviderGateway({ httpClient, resolveBinding: async snapshot => {
    const binding = await configuration.resolveRuntimeBinding(snapshot.modelConfigId, 'text')
    const execution = resolveTextExecutionBinding(binding)
    const authorizationHeaders = binding.transport?.headers
    return { modelConfigId: binding.modelConfigId, providerProfileId: binding.providerProfileId, providerConnectionId: binding.providerConnectionId,
      adapterId: snapshot.adapterId, contractVersion: 1, upstreamModel: binding.upstreamModel, baseUrl: execution.baseUrl, apiKey: binding.credentials.apiKey!,
      ...(authorizationHeaders === undefined ? {} : { authorizationHeaders }),
      accountScope: execution.executionScope.accountRevision,
      executionScope: execution.executionScope, capabilities: execution.capabilities }
  } })
  for (const row of runtimes.list()) {
    if (row.mediaKind === 'audio') {
      runtimes.activateRuntime(row.runtimeRegistrationKey, { surface: 'chat', runtime: chat })
      runtimes.activateRuntime(row.runtimeRegistrationKey, { surface: 'canvas', runtime: audio })
    } else if (row.mediaKind === 'video') {
      runtimes.activateRuntime(row.runtimeRegistrationKey, { surface: 'chat', runtime: videoChat })
      runtimes.activateRuntime(row.runtimeRegistrationKey, { surface: 'canvas', runtime: videoCanvas })
    } else if (row.mediaKind === 'text') runtimes.activateRuntime(row.runtimeRegistrationKey, { surface: 'canvas', runtime: text })
  }
  return { facade, configuration, registry, runtimes, dataStore, providerFetch, catalogRequests, forbidden,
    close: async () => { await chat.dispose(); await library.dispose(); await host.dispose(); await db.close() } }
}
