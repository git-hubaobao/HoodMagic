import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { FetchProviderHttpClient, type ProviderFetch } from '@hoodmagic/provider-adapters'
import { createDefaultProviderConfigurationV5, type VideoToolData } from '@hoodmagic/storage'
import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { createMainProviderGenerationAdapterRegistry } from '../../../bootstrap/MainProviderGenerationAdapterComposition'
import { createMainProviderModelDiscoveryService } from '../../../bootstrap/MainProviderModelDiscoveryComposition'
import { CredentialStore } from '../../../credentials/credentialStore'
import {
  createBuiltInModelSupportDescriptors,
  ModelSupportRegistry,
} from '../../../media/discovery/ModelSupportRegistry'
import { ProviderInstallationService } from '../../../media/installations/ProviderInstallationService'
import {
  MediaConfigurationV5Service,
  type ProviderConfigurationV5Catalog,
  type ProviderConfigurationV5CatalogStore,
} from '../../../media/mediaConfigurationV5Service'
import { createBuiltInProviderCapabilityRegistryInput } from '../../../media/registry/builtInProviderCapabilityRegistry'
import { createProviderCapabilityRegistry } from '../../../media/registry/ProviderCapabilityRegistry'
import { MainProviderHttpTransportPolicy } from '../../../media/runtime/ProviderHttpTransportPolicy'
import { VideoToolDataStore } from '../../../videoToolDataStore'
import { ChatAudioInvocationFactory } from '../../../workbench/chatAudio/ChatAudioInvocationFactory'
import { ChatAudioService } from '../../../workbench/chatAudio/ChatAudioService'
import { WorkbenchLibraryService } from '../../../workbench/library/WorkbenchLibraryService'
import { CanvasGenerationApplicationService } from '../canvas/CanvasGenerationApplicationService'
import { CanvasGenerationBindingResolver } from '../canvas/CanvasGenerationBindingResolver'
import { CanvasGenerationPreflightService } from '../canvas/CanvasGenerationPreflightService'
import { resolveGenerationCatalogCapability } from '../GenerationCatalogCapabilityResolver'
import { GenerationRuntimeHost } from '../GenerationRuntimeHost'
import { SqliteGenerationRepository } from '../sqlite/SqliteGenerationRepository'
import { AudioArtifactStore } from './AudioArtifactStore'
import { AudioGenerationRuntime } from './AudioGenerationRuntime'
import { audioAdapterModelFromRuntimeBinding } from './AudioProviderAdapter'
import { createAudioReferenceResolver } from './AudioReferenceResolver'
import { registerAudioGenerationRuntime } from './registerAudioGenerationRuntime'
import { VoiceResourceService } from './VoiceResourceService'

/** Test-only composition. Actual stores, admission, runtimes and codecs; only vault encryption and HTTP are synthetic. */
export const createExactAudioExecutionFixture = async (directory: string, fetchImpl: ProviderFetch) => {
  const dataStore = new VideoToolDataStore(join(directory, 'configuration.json'))
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from('synthetic:' + value),
    decryptString: (value: Buffer) => value.toString().replace(/^synthetic:/u, ''),
  }
  const credentialStore = new CredentialStore({ filePath: join(directory, 'credentials.json'), safeStorage: cipher })
  const catalogStore: ProviderConfigurationV5CatalogStore = {
    read: async () => (await dataStore.read()).providerConfigurationV5 ?? createDefaultProviderConfigurationV5(),
    transact: async (mutator) => {
      let next: ProviderConfigurationV5Catalog | undefined
      await dataStore.transact(async (data) => {
        next = await mutator(data.providerConfigurationV5 ?? createDefaultProviderConfigurationV5())
        return { ...data, providerConfigurationV5: next as NonNullable<VideoToolData['providerConfigurationV5']> }
      })
      if (!next) throw new Error('Configuration transaction did not commit')
      return next
    },
  }
  const runtimes = createMainProviderGenerationAdapterRegistry()
  const input = createBuiltInProviderCapabilityRegistryInput()
  const registry = createProviderCapabilityRegistry({
    ...input,
    runtimeAdapterRegistry: runtimes,
    runtimeAdapterRegistrations: runtimes.list(),
  })
  const configuration = new MediaConfigurationV5Service({ catalogStore, credentialStore, registry })
  const policy = new MainProviderHttpTransportPolicy({
    lookup: async () => [{ address: '8.8.8.8', family: 4 }],
    fetchImpl,
  })
  const httpClient = new FetchProviderHttpClient({ fetch: policy.fetch })
  const downloadHttpClient = new FetchProviderHttpClient({ fetch: policy.fetchPublicAudioResult, maxRedirects: 0 })
  const voices = new VoiceResourceService({
    dataDirectory: directory,
    httpClient,
    downloadClient: downloadHttpClient,
    resolveRuntimeBinding: (id) => configuration.resolveRuntimeBinding(id, 'audio'),
  })
  const resolveBinding = async (id: string) => {
    const binding = await configuration.resolveRuntimeBinding(id, 'audio')
    await voices.activateBinding(binding)
    return binding
  }
  const getWorkflow = async (): Promise<WorkflowDocument> => {
    try {
      return JSON.parse(await readFile(join(directory, 'workflow.json'), 'utf8')) as WorkflowDocument
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      return createPrimaryWorkflow('exact-audio-project', '2026-10-16T00:00:00.000Z')
    }
  }
  const store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
  const host = new GenerationRuntimeHost({
    dataDirectory: directory,
    store,
    getWorkflow,
    getRuntimeCatalog: () => configuration.listRuntimeCatalog(),
  })
  const artifacts = new AudioArtifactStore(join(directory, 'generated-results', 'audio'), directory)
  const library = new WorkbenchLibraryService({
    dataDirectory: directory,
    store,
    readData: () => dataStore.read(),
    getTextItem: async (id) => (await dataStore.read()).textLibraryItems?.find((item) => item.id === id),
    listCloudConnections: async () => [],
    listControlledArtifacts: async () => [...(await store.listControlledArtifacts())],
    cloud: {
      headObject: async () => {
        throw new Error('Unexpected cloud operation')
      },
      uploadFile: async () => {
        throw new Error('Unexpected cloud operation')
      },
    },
    dialog: {
      showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
      showSaveDialog: async () => ({ canceled: true, filePath: '' }),
      showMessageBox: async () => ({ response: 0, checkboxChecked: false }),
    },
    fetchImpl: async () => {
      throw new Error('Unexpected library network access')
    },
  })
  const resolveReferences = createAudioReferenceResolver({
    audioArtifactStore: artifacts,
    resolveLocalAsset: async () => undefined,
    resolveWorkbenchContent: async (id) => {
      const resolved = await library.managed.resolve(id)
      if (resolved.content.contentKind !== 'image' && resolved.content.contentKind !== 'audio') return undefined
      return {
        mediaKind: resolved.content.contentKind,
        filePath: resolved.filePath,
        mimeType: resolved.content.mimeType,
        contentHash: resolved.content.sha256,
        sizeBytes: resolved.content.sizeBytes,
      }
    },
  })
  const chat = new ChatAudioService({
    store,
    host,
    factory: new ChatAudioInvocationFactory({
      resolveBinding,
      getLibrary: () => library,
      validateReferences: resolveReferences,
    }),
    chatExists: async (id) => id === 'exact-audio-chat',
    listModelIdentities: async () =>
      (await configuration.listRuntimeCatalog()).mediaModelConfigs
        .filter((model) => model.mediaKind === 'audio')
        .map((model) => ({ id: model.id, name: model.upstreamModel })),
    enabled: () => true,
  })
  const executor = registerAudioGenerationRuntime({
    host,
    artifactStore: artifacts,
    httpClient,
    downloadHttpClient,
    receiptCipher: cipher,
    resolveRuntimeBinding: resolveBinding,
    resolveReferences,
  })
  const application = new CanvasGenerationApplicationService({
    generationHost: host,
    preflight: new CanvasGenerationPreflightService({
      getWorkflow,
      bindings: new CanvasGenerationBindingResolver({ queries: host.queries }),
      resolveCatalogCapability: async (node) =>
        resolveGenerationCatalogCapability(node, await configuration.listRuntimeCatalog()),
    }),
  })
  const runtime = new AudioGenerationRuntime({
    host,
    getWorkflow,
    resolveModel: async (id) => audioAdapterModelFromRuntimeBinding(await resolveBinding(id)),
  })
  runtime.registerCanvasStart((identity) => application.start(identity))
  for (const registration of runtimes.list().filter((item) => item.mediaKind === 'audio')) {
    runtimes.activateRuntime(registration.runtimeRegistrationKey, { surface: 'canvas', runtime })
    runtimes.activateRuntime(registration.runtimeRegistrationKey, { surface: 'chat', runtime: chat })
  }
  const discovery = createMainProviderModelDiscoveryService({
    getDataStore: () => dataStore,
    getMediaConfigurationV5Service: () => configuration,
    registry,
    modelSupportRegistry: new ModelSupportRegistry(createBuiltInModelSupportDescriptors(input.modelPresets)),
    createDefaultCatalog: createDefaultProviderConfigurationV5,
    providerFetch: policy.fetch,
  })
  const installations = new ProviderInstallationService({
    mediaConfigurationV5Service: configuration,
    providerModelDiscoveryService: discovery,
  })
  return {
    dataStore,
    configuration,
    installations,
    runtimes,
    host,
    store,
    artifacts,
    application,
    runtime,
    chat,
    voices,
    executor,
    resolveBinding,
    close: async () => {
      await host.waitForIdle()
      await chat.dispose()
      await library.dispose()
      await host.dispose()
      await store.close()
      await policy.dispose()
    },
  }
}
