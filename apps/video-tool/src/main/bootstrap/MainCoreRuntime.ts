import { EditProjectService } from '../editProjects/EditProjectService'
import { getArkPortraitService as createArkPortraitService } from '../media/portrait/ArkPortraitRuntime'
import type { ArkPortraitService } from '../media/portrait/ArkPortraitService'
import { resolveOfficialPortraitReferences } from '../features/generation/video/OfficialPortraitReferences'
import { createAudioVideoReferenceTransport, createVoiceSourceTransport } from '../features/generation/audio/AudioVideoReferenceTransport'
import { parseProviderConfigurationV5 } from '@hoodmagic/storage'
import { CanonicalUsageService } from '../usage/CanonicalUsageService'
import { createStoryboardCanvasReferenceTransport } from '../workbench/storyboard/StoryboardCanvasReferenceTransport'
import { createStoryboardCellVideoReferenceTransport } from '../workbench/storyboard/StoryboardCellVideoReferenceTransport'
import { StoryboardRuntime } from '../workbench/storyboard/StoryboardRuntime'
import { DirectorRuntime } from '../workbench/director/DirectorRuntime'
import { DirectorReferenceService } from '../workbench/director/DirectorReferenceService'
import { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { WorkbenchTemplateService } from '../workbench/templates/WorkbenchTemplateService'
import { ChatAudioService } from '../workbench/chatAudio/ChatAudioService'
import { createUsageSourceAvailability } from './UsageSourceAvailability'
import { ChatAudioInvocationFactory } from '../workbench/chatAudio/ChatAudioInvocationFactory'
import { ChatAudioAuxiliaryService } from '../workbench/chatAudio/ChatAudioAuxiliaryService'
import { ChatAudioOutputService } from '../workbench/chatAudio/ChatAudioOutputService'
import { AudioAssociatedVideoStore } from '../features/generation/audio/AudioAssociatedVideoStore'
import { AudioAssociatedVideoOutputService } from '../features/generation/audio/AudioAssociatedVideoOutputService'
import { createCanvasGenerationOwnerResolver } from '../features/generation/canvas/CanvasGenerationOwnerResolver'
import { shell } from 'electron'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { createWorkbenchProjectRuntime, type WorkbenchProjectRuntime } from '../workbench/projects/WorkbenchProjectRuntime'
import { createLibraryThumbnailHandler, createWorkbenchContentHandler } from '../workbench/library/WorkbenchContentProtocol'
import { withMediaSessionResourceGuard } from '../media/windows/MediaSessionResources'
import { WorkbenchInputError } from '../../shared/workbench/libraryValidation'
import { subscribeVideoToolDataCommitted } from '../persistence/VideoToolDataEvents'
import { CanonicalUsageError } from '../../shared/usage/canonicalUsage'
import {
  createVideoOperationSourceTransport,
  createLocalVideoReferenceTransport,
} from '../videos/videoOperationSourceTransport'
import { VideoDocumentService } from '../assets/VideoDocumentService'
import { VideoAnnotationService } from '../videos/VideoAnnotationService'
import { resolveNativeCanvasImageOriginal } from '../images/NativeCanvasImageOriginal'
import { createGeneratedImageInlineResolver } from '../images/GeneratedImageInlineResolver'
import { verifiedWorkbenchVideoOriginal } from '../media/windows/CanvasMediaWindowVideoOriginal'
import { inspectVideoInputFile, type VideoInputMediaFacts } from '../assets/VideoInputMediaFacts'
import { resolveManagedGenerationArtifactMediaFacts } from '../assets/ManagedGenerationArtifactMediaFacts'
import { resolveNativeAudioGenerationArtifactMediaFacts } from '../assets/NativeAudioGenerationArtifactMediaFacts'
import { join } from 'node:path'
import { storageConfigForAsset, storageConnections } from '../services/objectStorage/objectStorageConnections'
import {
  createManagedMediaArtifactResolver,
  registerManagedMediaArtifactProtocol,
} from '../media/registerManagedMediaArtifactProtocol'
import { imageParameterDiagnosticRecords } from '../observability/ImageParameterDiagnostics'
import {
  CredentialStore,
  createAssetPromotionAppLifecycle,
  createLocalAssetUploadService,
  type LocalAssetUploadService,
  ObjectStorageService,
  VideoToolDataStore,
} from './MainCoreAssetDependencies'
import { bindMainCoreGenerationArtifactPromoter } from './MainCoreAssetPromotionBinding'
import {
  createMainCoreImageRuntimeServices,
  type GenerationStorageRuntime,
  registerImageArtifactProtocol,
} from './MainCoreImageDependencies'
import { activateImageProviderRuntimes, createMainCoreImageRuntimeComposition } from './MainCoreImageRuntimeComposition'
import {
  createAudioGenerationComposition,
  MediaConfigurationV5Service,
  MediaProviderAdmissionCoordinator,
  TaskEventBus,
} from './MainCoreMediaDependencies'
import {
  resolveB15PackagedFixtureImageTimeout,
  resolveMainCorePackagedFixtures,
} from './MainCorePackagedFixtureDependencies'
import {
  createObservabilityMainComposition,
  dialog,
  FetchProviderHttpClient,
  HOODMAGIC_DOCUMENTATION_CAPTURE,
  protocol,
  redactObjectStorageConfig,
  safeStorage,
  type VideoToolData,
  type VideoToolSettings,
} from './MainCorePlatformDependencies'
import type { ProviderConfigurationV5Catalog } from './MainCoreProviderSetupDependencies'
import {
  createDefaultProviderConfigurationV5,
  createMainCoreProviderRuntimeServices,
  createMainProviderHttpTransportPolicy,
  createProviderConfigurationV5CredentialMigration,
} from './MainCoreProviderSetupDependencies'
import { mainCoreRuntimeBootstrapSupport } from './MainCoreRuntimeBootstrapSupport'
import type { MainCoreRuntimeDependencies } from './MainCoreRuntimeContracts'
import { createMainVideoGenerationRuntimeComposition, createMainVideoTaskRuntime } from './MainCoreVideoDependencies'
import { createOfficialVideoHttpClient } from './OfficialVideoTaskService'
import { createThirdPartyVideoHttpClient } from './ThirdPartyVideoHttpClient'
import { resolveProviderChainTestTransport } from './ProviderChainTestTransport'
import { NetworkConfigurationService } from '../network/NetworkConfigurationService'
import { createMainNetworkTestTargetResolver } from './MainNetworkTestTargetResolver'
import { createMainExternalNetworkTransport } from '../network/MainExternalNetworkTransport'
import { downloadSafeRemoteImage } from '../images/safeRemoteImageDownload'
import { createWorkflowRemoteReferenceProbe } from '../workflows/workflowRemoteReferenceProbe'
import { getTemporaryCredentials } from '../services/objectStorage/objectStorageStsTransport'
export const createMainCoreRuntime = (dependencies: MainCoreRuntimeDependencies) => {
  const {
    createMainCoreModelDiscoveryReadinessResolver,
    createMainCoreProviderConfigurationInFlightGuard,
    createMainCoreRuntimePaths,
    createMainCoreTaskPolling,
  } = mainCoreRuntimeBootstrapSupport
  const {
    ensureDataDir,
    getGeneratedImageResultsDir,
    getGeneratedVideoResultsDir,
    getImageCredentialsPath,
    getImageReferencesDir,
    getLegacyImageArtifactResultsDir,
    getLocalAssetResultsDir,
    getVideoToolDataDir,
    getVideoToolDataPath,
  } = createMainCoreRuntimePaths()
  const { b12FixtureDoubaoEndpoint, b15FixtureAudioTimeoutMs } = resolveMainCorePackagedFixtures()
  const taskEventBus = new TaskEventBus()
  const mediaProviderAdmission = new MediaProviderAdmissionCoordinator()
  const chainTestTransport = resolveProviderChainTestTransport()
  let videoToolDataStore: VideoToolDataStore | undefined
  let imageCredentialStore: CredentialStore | undefined
  const networkConfigurationService = new NetworkConfigurationService({
    dataStore: {
      read: async () => getVideoToolDataStore().read(),
      transact: async (mutator) => getVideoToolDataStore().transact(mutator),
    },
    credentials: {
      get: (id) => getImageCredentialStore().get(id),
      set: (id, value) => getImageCredentialStore().set(id, value),
      delete: (id) => getImageCredentialStore().delete(id),
    },
  })
  // A memory-only session resolves OS/PAC settings without changing renderer,
  // media-window or global proxy state. Resolver failure is surfaced by Main.
  let systemProxySession: Promise<Electron.Session> | undefined
  const providerHttpTransportPolicy = createMainProviderHttpTransportPolicy({
    ...(chainTestTransport ? { fetchImpl: chainTestTransport.fetchImpl, lookup: chainTestTransport.lookup } : {}),
    allowLoopback: process.env.B12_PACKAGED_E2E === '1' || process.env.B15_PACKAGED_E2E === '1',
    getNetworkConfiguration: () => networkConfigurationService.read(),
    getTransportSnapshot: () => networkConfigurationService.readTransportSnapshot(),
    resolveSystemProxy: async (target) => {
      systemProxySession ??= (async () => {
        const { session } = await import('electron')
        const outbound = session.fromPartition('hoodmagic-outbound-network', { cache: false })
        await outbound.setProxy({ mode: 'system' })
        return outbound
      })()
      return (await systemProxySession).resolveProxy(target)
    },
    getProxyCredential: async (id) => {
      const value = await getImageCredentialStore().get(id)
      if (!value) return undefined
      try {
        const parsed = JSON.parse(value) as { username?: unknown; password?: unknown }
        return typeof parsed.password === 'string'
          ? { ...(typeof parsed.username === 'string' ? { username: parsed.username } : {}), password: parsed.password }
          : undefined
      } catch {
        return undefined
      }
    },
  })
  const externalNetworkTransport = createMainExternalNetworkTransport(
    (input, init, context) => chainTestTransport?.isMcpLoopbackUrl(input)
      ? chainTestTransport.fetchMcpLoopback(input, init)
      : providerHttpTransportPolicy.fetchWithContext(input, init, context),
    providerHttpTransportPolicy.createNodeHttpsAgent,
  )
  const remoteDownload: typeof downloadSafeRemoteImage = chainTestTransport?.downloadImage ??
    ((url, options) => downloadSafeRemoteImage(url, { ...options, networkTransport: externalNetworkTransport }))
  const remoteReferenceProbe = createWorkflowRemoteReferenceProbe({ networkTransport: externalNetworkTransport })
  const objectStorageService = chainTestTransport?.objectStorageService ?? new ObjectStorageService({
    networkTransport: externalNetworkTransport,
  })
  const providerRuntimeServices = createMainCoreProviderRuntimeServices({
    createDefaultCatalog: createDefaultProviderConfigurationV5,
    getDataStore: () => getVideoToolDataStore(),
    getMediaConfigurationV5Service: () => getMediaConfigurationV5Service(),
    getWorkflowRepository: dependencies.getWorkflowRepository,
    providerFetch: providerHttpTransportPolicy.fetch,
  })
  const providerHttpClient = new FetchProviderHttpClient({ fetch: providerHttpTransportPolicy.fetch })
  // Only the text gateway accepts either documented text response format.
  // Request bodies and the shared route/timeout/cancellation implementation stay unchanged.
  const textProviderHttpClient = new FetchProviderHttpClient({
    fetch: providerHttpTransportPolicy.fetch,
    compatibleContentTypes: { json: ['text/event-stream'], binary: ['application/json'] },
  })
  const audioProviderHttpClient = new FetchProviderHttpClient({
    fetch: providerHttpTransportPolicy.fetch,
    compatibleContentTypes: { binary: ['application/json', 'text/event-stream'] },
  })
  const audioDownloadHttpClient = new FetchProviderHttpClient({ fetch: providerHttpTransportPolicy.fetchPublicAudioResult, maxRedirects: 0 })
  const videoProviderHttpClient = createOfficialVideoHttpClient(providerHttpTransportPolicy.fetch)
  const thirdPartyVideoHttpClient = createThirdPartyVideoHttpClient({ networkTransport: externalNetworkTransport })
  let generationStorageRuntime: GenerationStorageRuntime | undefined
  let canonicalUsageService: CanonicalUsageService | undefined
  let workbenchLibraryService: WorkbenchLibraryService | undefined
  let workbenchProjectRuntime: WorkbenchProjectRuntime | undefined
  let workbenchTemplateService: WorkbenchTemplateService | undefined
  let storyboardRuntime: StoryboardRuntime | undefined
  let directorRuntime: DirectorRuntime | undefined
  let directorReferences: DirectorReferenceService | undefined
  let chatAudioService: ChatAudioService | undefined
  let chatAudioAuxiliaryService: ChatAudioAuxiliaryService | undefined
  let chatAudioOutputService: ChatAudioOutputService | undefined
  let associatedAudioVideoOutputService: AudioAssociatedVideoOutputService | undefined
  let mediaConfigurationV5Service: MediaConfigurationV5Service | undefined
  let localAssetUploadService: LocalAssetUploadService | undefined
  let artifactProtocolsRegistered = false
  let observabilityComposition: ReturnType<typeof createObservabilityMainComposition> | undefined
  let startupRecoveryStatus: 'not_started' | 'completed' | 'failed' = 'not_started'
  let lastIntegrityCheckAt: string | undefined
  const getGenerationStorageRuntime = (): GenerationStorageRuntime => {
    if (!generationStorageRuntime) throw new Error('Generation storage has not been initialized.')
    return generationStorageRuntime
  }
  const getImageCredentialStore = (): CredentialStore => {
    imageCredentialStore ??= new CredentialStore({ filePath: getImageCredentialsPath(), safeStorage })
    return imageCredentialStore
  }
  const getVideoToolDataStore = (): VideoToolDataStore => {
    videoToolDataStore ??= new VideoToolDataStore(getVideoToolDataPath(), {
      credentialStore: getImageCredentialStore(),
      providerConfigurationV5CredentialMigration: createProviderConfigurationV5CredentialMigration(
        getImageCredentialStore(),
        providerRuntimeServices.providerCapabilityRegistry,
      ),
    })
    return videoToolDataStore
  }
  const getCanonicalUsageService = (): CanonicalUsageService => {
    const runtime = getGenerationStorageRuntime()
    if (!runtime.writable || !runtime.canonicalUsageStore) throw new CanonicalUsageError('usage_storage_unavailable', 'Canonical usage requires writable generation storage. Existing usage data has not been changed.')
    canonicalUsageService ??= new CanonicalUsageService({
      store: runtime.canonicalUsageStore,
      dataDirectory: getVideoToolDataDir(),
      dataPath: getVideoToolDataPath(),
      readData: () => getVideoToolDataStore().readStrict(),
      getWorkflow: (workflowId) => dependencies.getWorkflowRepository().getWorkflow(workflowId),
      getArtifacts: (runId) => dependencies.getGenerationRuntimeHost().queries.getArtifacts(runId),
      sourceExists: createUsageSourceAvailability(runtime.canonicalUsageStore, runtime.workbenchStore),
      reportFailure: (code) => { console.warn(`[usage] ${code}`) },
    })
    return canonicalUsageService
  }
  const getWorkbenchLibraryService = (): WorkbenchLibraryService => {
    const runtime = getGenerationStorageRuntime()
    if (!runtime.writable || !runtime.workbenchStore || !runtime.maintenance) throw new WorkbenchInputError('library_storage_unavailable', 'The library requires writable storage. Existing originals have not been modified.')
    workbenchLibraryService ??= new WorkbenchLibraryService({
      dataDirectory: getVideoToolDataDir(),
      store: runtime.workbenchStore,
      readData: () => getVideoToolDataStore().readStrict(),
      transactData: update => getVideoToolDataStore().transact(update),
      getTextItem: async (id) => (await getVideoToolDataStore().readStrict()).textLibraryItems?.find((item) => item.id === id),
      listCloudConnections: async () => [...storageConnections((await getVideoToolDataStore().readStrict()).settings)],
      listControlledArtifacts: async () => [...await runtime.maintenance!.listControlledArtifacts()],
      cloud: objectStorageService,
      dialog,
      fetchImpl: providerHttpTransportPolicy.fetch,
      downloadOriginal: remoteDownload,
      watchSources: (changed) => {
        const stopData = subscribeVideoToolDataCommitted((path) => { if (path === getVideoToolDataPath()) changed() })
        const stopRuns = dependencies.getGenerationRuntimeHost().registerRunUpdatedListener((run) => { if (run.status === 'succeeded' && run.artifactIds.length) changed() })
        return () => { stopData(); stopRuns() }
      },
      reportFailure: (code) => { console.warn(`[library] ${code}`) },
    })
    return workbenchLibraryService
  }
  const getWorkbenchProjectRuntime = (): WorkbenchProjectRuntime => {
    const runtime = getGenerationStorageRuntime()
    if (!runtime.writable || !runtime.workbenchStore) throw new WorkbenchInputError('project_storage_unavailable', 'Project transfers require writable storage. Existing projects were not changed.')
    if (workbenchProjectRuntime) return workbenchProjectRuntime
    let captureEditProjects: EditProjectService | undefined
    workbenchProjectRuntime = createWorkbenchProjectRuntime({
      dataDirectory: getVideoToolDataDir(), store: runtime.workbenchStore, managed: getWorkbenchLibraryService().managed,
      readData: () => getVideoToolDataStore().readStrict(),
      transactData: (update) => getVideoToolDataStore().transact(update),
      getWorkflow: (id) => dependencies.getWorkflowRepository().getWorkflow(id),
      snapshotEditProjects: (workflow, onlyNodeId) => {
        captureEditProjects ??= new EditProjectService(getVideoToolDataDir(), dependencies.getWorkflowRepository())
        return captureEditProjects.forCanvasCapture(workflow, onlyNodeId)
      },
      verifySequenceOriginal: async (workflow, source, requireCurrent) => {
        const media = dependencies.getCanvasLocalMedia?.()
        if (requireCurrent && source.output && !source.archive)
          return media?.resolveSequenceOutput(workflow, source.nodeId, source.output, true)
        return media?.verifyFrozenOutput(workflow, source)
      },
      inspectSequenceOriginal: async (contentId, role) => dependencies.getCanvasLocalMedia?.().resolveManagedArtifact(contentId, role),
      getProjection: (id) => runtime.readModel.readAtomicProjection(id),
      applyCommand: (command) => dependencies.getWorkflowRepository().applyCanvasCommand(command, { notify: false }),
      applyImportCommand: (command, publication) => dependencies.getWorkflowRepository().applyCanvasCommand(command, { ...publication, notify: false, preparedImportNodeIds: command.operations.flatMap(operation => operation.type === 'restore_nodes' ? operation.nodes.map(node => node.id) : []) }),
      publishWorkflow: workflow => dependencies.getWorkflowRepository().publishPreparedWorkflow(workflow),
      getModelCatalog: () => getMediaConfigurationV5Service().listRuntimeCatalog(),
      downloadOriginal: remoteDownload,
      dialog, documents: videoDocumentService, annotations: videoAnnotationService,
    })
    return workbenchProjectRuntime
  }
  const getWorkbenchTemplateService = (): WorkbenchTemplateService => {
    const runtime = getGenerationStorageRuntime()
    if (!runtime.writable || !runtime.workbenchStore) throw new WorkbenchInputError('template_storage_unavailable', 'Templates require writable storage. Existing originals and templates were not changed.')
    workbenchTemplateService ??= new WorkbenchTemplateService({
      dataDirectory: getVideoToolDataDir(), store: runtime.workbenchStore,
      library: getWorkbenchLibraryService(), projects: getWorkbenchProjectRuntime(), dialog,
      readLegacy: () => getVideoToolDataStore().readPromptTemplateMigrationSnapshot(),
      reportFailure: (code) => { console.warn(`[templates] ${code}`) },
    })
    return workbenchTemplateService
  }
  const getChatAudioService = (): ChatAudioService => {
    const runtime = getGenerationStorageRuntime()
    if (!runtime.writable || !runtime.workbenchStore) throw new WorkbenchInputError('chat_audio_storage_unavailable', 'Chat audio requires writable storage. Existing drafts and accepted history were not changed.')
    if (!chatAudioService) {
      const shared = audioGenerationComposition.getSharedExecutionServices()
      const factory = new ChatAudioInvocationFactory({
        getLibrary: getWorkbenchLibraryService,
        resolveBinding: async (modelId) => {
          const binding = await shared.resolveRuntimeBinding(modelId)
          providerRuntimeServices.providerGenerationAdapterRegistry.assertRuntimeBinding(binding, 'chat')
          return binding
        },
        validateReferences: shared.resolveReferences,
      })
      chatAudioService = new ChatAudioService({
        store: runtime.workbenchStore, host: dependencies.getGenerationRuntimeHost(), factory,
        chatExists: async (workspaceItemId) => (await getVideoToolDataStore().readStrict()).workspaceItems.some((item) => item.kind === 'chat' && item.id === workspaceItemId),
        legacyTimeline: async (workspaceItemId) => {
          const data = await getVideoToolDataStore().readStrict()
          return [
            ...data.tasks.filter(task => task.origin?.kind !== 'workflow' && (task.conversationId === workspaceItemId || task.origin?.kind === 'quick_generate' && task.origin.conversationId === workspaceItemId || data.workspaceItems.some(item => item.kind === 'chat' && item.id === workspaceItemId && item.taskIds.includes(task.id)))).map(task => ({ kind: 'video' as const, id: task.id, createdAt: task.createdAt })),
            ...data.imageTasks.filter(task => task.request.origin.kind === 'chat' && task.request.origin.workspaceItemId === workspaceItemId).map(task => ({ kind: 'image' as const, id: task.id, createdAt: task.createdAt })),
          ]
        },
        listModelIdentities: async () => ((await getVideoToolDataStore().readStrict()).providerConfigurationV5?.mediaModelConfigs ?? []).filter((model) => model.enabled && model.mediaKind === 'audio').map((model) => ({ id: model.id, name: model.label || model.upstreamModel })),
        enabled: () => process.env.HOODMAGIC_GENERATION_AUDIO_V2 !== '0',
        beforeSubmit: (command) => getChatAudioAuxiliaryService().bindForSubmission(command),
        beforeRetry: (run) => getChatAudioAuxiliaryService().bindForRetry(run),
        beforeRecovery: async () => { await getChatAudioAuxiliaryService().initialize(); await getChatAudioOutputService().recover() },
        watchWorkspace: (changed) => subscribeVideoToolDataCommitted((path) => { if (path === getVideoToolDataPath()) changed() }),
        reportFailure: (code) => { console.warn(`[chat audio] ${code}`) },
      })
    }
    return chatAudioService
  }
  const getChatAudioAuxiliaryService = (): ChatAudioAuxiliaryService => {
    const audio = getChatAudioService()
    chatAudioAuxiliaryService ??= new ChatAudioAuxiliaryService({ audio, store: getGenerationStorageRuntime().workbenchStore!, shared: audioGenerationComposition.getSharedExecutionServices(), reportFailure: (code) => { console.warn(`[chat audio] ${code}`) } })
    return chatAudioAuxiliaryService
  }
  const getChatAudioOutputService = (): ChatAudioOutputService => {
    const audio = getChatAudioService()
    chatAudioOutputService ??= new ChatAudioOutputService({
      audio, dataDirectory: getVideoToolDataDir(), store: getGenerationStorageRuntime().workbenchStore!, artifacts: audioGenerationComposition.getSharedExecutionServices().artifactStore,
      library: getWorkbenchLibraryService, readData: () => getVideoToolDataStore().readStrict(), transactData: (update) => getVideoToolDataStore().transact(update),
      // The target is a real Canvas selected by the user. Reading its well-known ID
      // does not provision a hidden graph or change the originating Chat.
      getCanvas: async (workspaceItemId) => dependencies.getWorkflowRepository().getWorkflow(createPrimaryWorkflow(await getVideoToolDataStore().getCanvasWorkflowOwner(workspaceItemId)).id),
      applyCommand: (command) => dependencies.getWorkflowRepository().applyCanvasCommand(command), dialog,
      reportFailure: (code) => { console.warn(`[chat audio output] ${code}`) },
    })
    return chatAudioOutputService
  }
  const getAssociatedAudioVideoOutputService = (): AudioAssociatedVideoOutputService => {
    const runtime = getGenerationStorageRuntime()
    if (!runtime.writable || !runtime.workbenchStore) throw new WorkbenchInputError('chat_audio_storage_unavailable', 'Associated video output requires writable storage.')
    associatedAudioVideoOutputService ??= new AudioAssociatedVideoOutputService({
      dataDirectory: getVideoToolDataDir(), host: dependencies.getGenerationRuntimeHost(), store: runtime.workbenchStore,
      associatedVideos: new AudioAssociatedVideoStore(join(audioGenerationComposition.artifactRootDirectory, 'associated-videos')),
      chat: getChatAudioService, getWorkflow: (workflowId) => dependencies.getWorkflowRepository().getWorkflow(workflowId),
      resolveCanvasOwner: createCanvasGenerationOwnerResolver(async () => (await getVideoToolDataStore().readStrict()).workspaceItems),
      library: getWorkbenchLibraryService, dialog, showItemInFolder: (filePath) => shell.showItemInFolder(filePath),
    })
    return associatedAudioVideoOutputService
  }
  const getStoryboardRuntime = (): StoryboardRuntime => {
    const runtime = getGenerationStorageRuntime()
    if (!runtime.writable || !runtime.workbenchStore) throw new WorkbenchInputError('storyboard_storage_unavailable', 'Storyboard requires writable local storage.')
    if (!storyboardRuntime) {
      const shared = audioGenerationComposition.getSharedExecutionServices()
      storyboardRuntime = new StoryboardRuntime({
        store: runtime.workbenchStore, host: dependencies.getGenerationRuntimeHost(), library: getWorkbenchLibraryService(),
        text: dependencies.getTextGenerationRuntime(), image: imageGenerationComposition.getRuntime(),
        catalog: () => getMediaConfigurationV5Service().listRuntimeCatalog(),
        resolveAudioBinding: shared.resolveRuntimeBinding, validateAudioReferences: shared.resolveReferences,
        audioArtifacts: shared.artifactStore, audioShared: shared, readImage: imageGenerationComposition.readArtifact,
        resolveVideoBinding: id => getMediaConfigurationV5Service().resolveRuntimeBinding(id, 'video'),
        readVideo: artifact => videoGenerationComposition.resolveArtifact(artifact.id, artifact.contentIdentity),
        reportFailure: code => { console.warn('[storyboard] ' + code) },
      })
    }
    return storyboardRuntime
  }
  const getDirectorRuntime = (): DirectorRuntime => {
    const runtime = getGenerationStorageRuntime()
    if (!runtime.writable || !runtime.workbenchStore) throw new WorkbenchInputError('director_storage_unavailable', 'The director requires writable storage. Existing scenes and originals were not changed.')
    if (!directorRuntime) {
      const library = getWorkbenchLibraryService()
      directorReferences ??= new DirectorReferenceService({
        dataDirectory: getVideoToolDataDir(), store: runtime.workbenchStore, library,
        readData: () => getVideoToolDataStore().readStrict(), transactData: (update) => getVideoToolDataStore().transact(update),
        getCanvas: async (id) => dependencies.getWorkflowRepository().getWorkflow(createPrimaryWorkflow(await getVideoToolDataStore().getCanvasWorkflowOwner(id)).id),
        applyCommand: (command) => dependencies.getWorkflowRepository().applyCanvasCommand(command),
        reportFailure: (code) => { console.warn(`[director reference] ${code}`) },
      })
      const references = directorReferences
      directorRuntime = new DirectorRuntime({
        dataDirectory: getVideoToolDataDir(), mainModuleDirectory: dependencies.mainModuleDirectory,
        ...(process.env.ELECTRON_RENDERER_URL ? { developmentRendererUrl: process.env.ELECTRON_RENDERER_URL } : {}),
        store: runtime.workbenchStore, library,
        attach: (request) => references.attach(request), recoverReferences: () => references.recover(),
        prepareCanvasAsset: (id) => references.prepareCanvasAsset(id),
        libraryChanged: () => library.notifyContentPublished(), reportFailure: (code) => { console.warn(`[director] ${code}`) },
      })
    }
    return directorRuntime
  }
  const disposeDirector = async (): Promise<void> => {
    await directorRuntime?.dispose()
    await directorReferences?.dispose()
    directorRuntime = undefined; directorReferences = undefined
  }
  const getCanvasExecutionWorkflow = async (workflowId: string, targetNodeId?: string) => {
    const workflow = await providerRuntimeServices.getWorkflowWithModelConfigMigration(workflowId)
    if (!targetNodeId || !workflow.nodes.some((node) => node.type === 'imported_result' || ('importedSelection' in node && node.importedSelection) || (node.type === 'video_generation' && node.data.frameInputs?.slots.some(slot => slot.source.kind === 'imported'))) && !workflow.edges.some((edge) => edge.binding?.mode === 'imported')) return workflow
    return getWorkbenchProjectRuntime().results.executionWorkflow(workflow, targetNodeId)
  }
  const readVideoToolData = async (): Promise<VideoToolData> => getVideoToolDataStore().read()
  const videoDocumentService = new VideoDocumentService({
    directory: join(getLocalAssetResultsDir(), 'documents'),
    dialog,
    readData: readVideoToolData,
    storage: objectStorageService,
  })
  const portraitDependencies = { getWorkbenchLibraryService, getVideoToolDataDir, getProviderHttpFetch: () => providerHttpTransportPolicy.fetch, getMediaConfigurationV5Service: () => getMediaConfigurationV5Service() }
  const getArkPortraitService = (): ArkPortraitService => createArkPortraitService(portraitDependencies)
  const videoTaskRuntime = createMainVideoTaskRuntime({
    resolveOfficialReferences: async request => {
      const binding = await getMediaConfigurationV5Service().resolveRuntimeBinding(request.modelConfigId!, 'video')
      return resolveOfficialPortraitReferences(request.officialRegistrations, binding, request.mode, request.duration,
        (id, resolvedBinding, expected) => getArkPortraitService().resolveRegistration(id, resolvedBinding, expected))
    },
    resolveAnnotation: (reference, source) => videoAnnotationService.prepare(reference, source),
    resolveAnnotationAsset: (assetId) => videoAnnotationService.getAsset(assetId),
    resolveOperationSource: createVideoOperationSourceTransport(objectStorageService, async (source, conversationId) => {
      if (!conversationId) return undefined
      const host = dependencies.getGenerationRuntimeHost(), run = await host.queries.getRun(source.runId)
      if (!run || run.status !== 'succeeded' || !run.artifactIds.includes(source.artifactId) || run.owner?.kind !== 'chat' || run.owner.workspaceItemId !== conversationId) return undefined
      const artifact = (await host.queries.getArtifacts(run.id)).find(item => item.id === source.artifactId && item.mediaKind === 'video' && item.availability === 'available')
      const file = artifact ? await videoGenerationComposition.resolveArtifact(artifact.id, artifact.contentIdentity) : undefined
      return file ? {...file,...(run.providerBinding && typeof run.configurationSnapshot.modelId === 'string' ? {generatedBy:{provider:run.providerBinding.provider,model:run.configurationSnapshot.modelId,accountScope:run.providerBinding.accountScope,generatedAt:run.updatedAt}}:{})} : undefined
    }),
    resolveLocalReference: createLocalVideoReferenceTransport(objectStorageService),
    resolveAttachments: videoDocumentService.resolve,
    videoResultStoreOptions: chainTestTransport?.videoResultStoreOptions ?? { networkTransport: externalNetworkTransport },
    getVideoToolDataStore,
    getMediaConfigurationV5Service: () => getMediaConfigurationV5Service(),
    generationAdapterRegistry: providerRuntimeServices.providerGenerationAdapterRegistry,
    providerHttpClient: videoProviderHttpClient,
    thirdPartyVideoHttpClient,
    getCredentialStore: getImageCredentialStore,
    providerAdmission: mediaProviderAdmission,
    getGeneratedVideoResultsDir,
    taskEventBus,
  })
  const { getVideoResultStore } = videoTaskRuntime
  const getVideoTaskCoordinator = () => {
    const coordinator = videoTaskRuntime.getVideoTaskCoordinator()
    for (const adapterId of ['volcengine.seedance', 'minimax.h3', 'bailian.wan', 'google.video', 'kling.video', ] as const) {
      const registration = providerRuntimeServices.providerGenerationAdapterRegistry.get(adapterId, 1)
      if (!registration) throw new Error(`Missing video runtime registration: ${adapterId}`)
      providerRuntimeServices.providerGenerationAdapterRegistry.activateRuntime(registration.runtimeRegistrationKey, {
        surface: 'chat',
        runtime: coordinator,
      })
    }
    return coordinator
  }
  const imageExecutionTimeoutMs = resolveB15PackagedFixtureImageTimeout()
  const imageRuntimeComposition = createMainCoreImageRuntimeComposition({
    onImageTaskEvent: (event) => {
      for (const record of imageParameterDiagnosticRecords(event)) {
        void getObservabilityComposition()
          .logger.write(record)
          .catch(() => undefined)
      }
    },
    getGeneratedImageResultsDir,
    getImageReferencesDir,
    getLocalAssetResultsDir,
    getVideoToolDataDir,
    getGenerationRuntimeHost: dependencies.getGenerationRuntimeHost,
    getImageCredentialStore,
    getMediaConfigurationV5Service: () => getMediaConfigurationV5Service(),
    getTextGenerationRuntime: dependencies.getTextGenerationRuntime,
    getVideoToolDataStore,
    getWorkflowRepository: dependencies.getWorkflowRepository,
    getWorkflowWithModelConfigMigration: getCanvasExecutionWorkflow,
    ...(imageExecutionTimeoutMs === undefined ? {} : { imageExecutionTimeoutMs }),
    mediaProviderAdmission,
    objectStorageService,
    providerFetch: providerHttpTransportPolicy.fetch,
    externalNetworkTransport,
    downloadImage: remoteDownload,
    providerGenerationAdapterRegistry: providerRuntimeServices.providerGenerationAdapterRegistry,
    readVideoToolData,
  })
  const {
    getImageArtifactStore,
    getImageReferenceStagingService,
    getImageTaskCoordinator,
    getImageTaskEventBus,
    imageGenerationComposition,
    lookupImageArtifact,
    resolveAuthoritativeImageAsset,
  } = imageRuntimeComposition
  const providerConfigurationMutationGuard = createMainCoreProviderConfigurationInFlightGuard({
    getGenerationStore: () => getGenerationStorageRuntime().store,
    listImageTaskReferences: () => getImageTaskCoordinator().listProviderConfigurationTaskReferences(),
    listVideoTaskReferences: () => getVideoTaskCoordinator().listProviderConfigurationTaskReferences(),
    getRecoveryStatus: () => startupRecoveryStatus,
    getActiveGenerationRunIds: () => dependencies.getGenerationRuntimeHost().getActiveExecutionRunIds(),
    withMutationAdmission: (operation) => mediaProviderAdmission.runExclusive(operation),
  })
  const audioGenerationComposition = createAudioGenerationComposition({
    dataDirectory: getVideoToolDataDir(),
    getHost: dependencies.getGenerationRuntimeHost,
    getWorkflow: getCanvasExecutionWorkflow,
    getAsset: async (assetId) => (await readVideoToolData()).assetCache.items.find((asset) => asset.id === assetId),
    getGenerationArtifact: (workflowId, runId, artifactId) =>
      dependencies.getGenerationRuntimeHost().getArtifact(workflowId, runId, artifactId),
    resolveActiveText: async (workflowId, nodeId) =>
      (await dependencies.getTextGenerationRuntime().getNodeView(workflowId, nodeId)).activeText,
    resolveRuntimeBinding: async (modelConfigId) => {
      const binding = await getMediaConfigurationV5Service().resolveRuntimeBinding(modelConfigId, 'audio')
      providerRuntimeServices.providerGenerationAdapterRegistry.assertRuntimeBinding(binding, 'canvas')
      return binding
    },
    resolveVoiceRuntimeBinding: async (modelConfigId) => {
      const binding = await getMediaConfigurationV5Service().resolveRuntimeBinding(modelConfigId)
      if (binding.mediaKind !== 'audio' && !(binding.mediaKind === 'video' && binding.adapterId === 'kling.video'))
        throw new Error('This model cannot manage voice resources.')
      return binding
    },
    resolveVoiceLibrarySource: async (source) => {
      const library = getWorkbenchLibraryService(); await library.initialize()
      const stored = await library.sources.requireEntry(source.entryId)
      const placement = stored.placements.find(item => item.id === source.placementId && !item.deletedAt)
      if (!placement || stored.entry.revision !== source.expectedRevision || stored.entry.contentKind !== 'audio') throw new Error('Selected voice library source changed.')
      const original = await library.sources.resolveLocal(stored.entry)
      if (!('filePath' in original)) throw new Error('Selected voice source has no audio original.')
      const current = await library.sources.requireEntry(source.entryId)
      if (current.entry.revision !== source.expectedRevision || !current.placements.some(item => item.id === source.placementId && !item.deletedAt)) throw new Error('Selected voice library source changed.')
      return { mediaKind: 'audio' as const, filePath: original.filePath, sizeBytes: original.sizeBytes }
    },
    uploadVoiceSource: createVoiceSourceTransport(objectStorageService, readVideoToolData),
    readLegacyMediaData: readVideoToolData,
    resolveWorkbenchContent: async (contentId) => {
      const original = await getWorkbenchLibraryService().managed.resolve(contentId)
      if (original.content.contentKind !== 'image' && original.content.contentKind !== 'audio' && original.content.contentKind !== 'video') return undefined
      return { mediaKind: original.content.contentKind, filePath: original.filePath, mimeType: original.content.mimeType, contentHash: original.content.sha256, sizeBytes: original.content.sizeBytes }
    },
    assertChatRunAvailable: (run) => getChatAudioService().owners.assertRunAvailable(run),
    assertStoryboardRunAvailable: (run) => getStoryboardRuntime().assertRunAvailable(run),
    resolveImageArtifact: async (artifactId) => {
      const artifact = await lookupImageArtifact(artifactId)
      return artifact
        ? {
            mediaKind: 'image' as const,
            filePath: artifact.filePath,
            mimeType: artifact.mimeType,
            contentHash: artifact.contentHash,
            sizeBytes: artifact.sizeBytes,
          }
        : undefined
    },
    resolveVideoTransport: createAudioVideoReferenceTransport(objectStorageService, readVideoToolData),
    resolveVideoArtifact: async (artifactId) => {
      const artifact = await videoGenerationComposition.resolveArtifact(artifactId)
      return artifact ? { mediaKind: 'video' as const, filePath: artifact.filePath, mimeType: 'video/mp4', contentHash: artifact.sha256 } : undefined
    },
    runtimeV2Enabled: process.env.HOODMAGIC_GENERATION_AUDIO_V2 !== '0',
    providerHttpClient: audioProviderHttpClient,
    downloadHttpClient: audioDownloadHttpClient,
    downloadRemoteAudio: remoteDownload,
    receiptCipher: safeStorage,
    ...(b12FixtureDoubaoEndpoint === undefined ? {} : { doubaoEndpoint: b12FixtureDoubaoEndpoint }),
    ...(b15FixtureAudioTimeoutMs === undefined ? {} : { providerRequestTimeoutMs: b15FixtureAudioTimeoutMs }),
  })
  const videoGenerationComposition = createMainVideoGenerationRuntimeComposition({
    resolveOfficialPortrait: (id, binding, expected) => getArkPortraitService().resolveRegistration(id, binding, expected),
    resolveStoryboardCellContent: async input => {
      const store = getGenerationStorageRuntime().workbenchStore
      if (!store) return undefined
      return createStoryboardCellVideoReferenceTransport({
        store, library: getWorkbenchLibraryService(), storage: objectStorageService, readData: readVideoToolData,
        getRun: id => dependencies.getGenerationRuntimeHost().queries.getRun(id),
        resolveVideoBinding: id => getMediaConfigurationV5Service().resolveRuntimeBinding(id, 'video'),
      })(input)
    },
    resolveWorkbenchContent: async input => {
      const store = getGenerationStorageRuntime().workbenchStore
      if (!store) return undefined
      const reference = input.reference
      const resolved = await createStoryboardCanvasReferenceTransport({
        store, library: getWorkbenchLibraryService(), storage: objectStorageService,
        readData: readVideoToolData, catalog: () => getMediaConfigurationV5Service().listRuntimeCatalog(),
      })({ snapshotId: reference.snapshotId, bookId: reference.bookId, rowId: reference.rowId, contentId: reference.contentId, sha256: reference.contentHash,
        workflowId: input.workflowId, nodeId: reference.ownerNodeId, modelConfigId: input.modelConfigId,
        ...(input.signal ? { signal: input.signal } : {}) })
      return { kind: 'workbench_content', origin: 'storyboard', snapshotId: reference.snapshotId,
        contentId: reference.contentId, bookId: reference.bookId, rowId: reference.rowId,
        workflowId: input.workflowId, nodeId: reference.ownerNodeId, availability: 'available', ...resolved }
    },
    resolveGenerationArtifactInlineMedia: createGeneratedImageInlineResolver(imageGenerationComposition.readArtifact),
    ensureImportedOwnerMediaFacts: (assetId) => getLocalAssetUploadService().ensureImportedOwnerMediaFacts(assetId),
    resolveGenerationArtifactMediaFacts: async (artifact): Promise<VideoInputMediaFacts | undefined> => {
      const library = getWorkbenchLibraryService()
      await library.initialize()
      const managed = await resolveManagedGenerationArtifactMediaFacts(artifact, library.managed)
      if (managed) return managed
      if (artifact.mediaKind === 'audio') return resolveNativeAudioGenerationArtifactMediaFacts(artifact, getVideoToolDataDir())
      if (artifact.mediaKind !== 'video') return undefined
      const native = await videoGenerationComposition.resolveArtifact(artifact.id, artifact.contentIdentity)
      return native ? inspectVideoInputFile(native.filePath, 'Video') : undefined
    },
    resolveAnnotation: (reference, source) => videoAnnotationService.prepare(reference, source),
    resolveAnnotationAsset: (assetId) => videoAnnotationService.getAsset(assetId),
    resolveAttachments: videoDocumentService.resolve,
    getHost: dependencies.getGenerationRuntimeHost,
    getWorkflow: providerRuntimeServices.getWorkflowWithModelConfigMigration,
    readVideoToolData,
    getGenerationStorageRuntime: () => getGenerationStorageRuntime(),
    getMediaConfigurationV5Service: () => getMediaConfigurationV5Service(),
    generationAdapterRegistry: providerRuntimeServices.providerGenerationAdapterRegistry,
    providerHttpClient: videoProviderHttpClient,
    thirdPartyVideoHttpClient,
    getGeneratedVideoResultsDir,
    getLocalAssetResultsDir,
    getVideoResultStore,
    objectStorageService,
  })
  const resolveManagedMediaArtifact = createManagedMediaArtifactResolver({
    resolveVideoArtifact: (artifactId) => videoGenerationComposition.resolveArtifact(artifactId),
    resolveFallbackArtifact: (artifactId) => audioGenerationComposition.resolveArtifact(artifactId),
  })
  const videoAnnotationService = new VideoAnnotationService({
    directory: join(getLocalAssetResultsDir(), 'video-annotations'),
    allowedRoots: [getLocalAssetResultsDir(), getGeneratedVideoResultsDir(), join(getVideoToolDataDir(), 'workbench/blobs')],
    resolveSource: async (source) => {
      const data = await readVideoToolData()
      if (source.kind === 'asset') {
        const asset = data.assetCache.items.find((item) => item.id === source.assetId)
        return asset?.assetType === 'Video' && asset.status === 'Active' && asset.localFilePath
          ? { filePath: asset.localFilePath, ...(asset.contentHash ? { contentHash: asset.contentHash } : {}) }
          : undefined
      }
      if (source.kind === 'video_task') {
        const task = data.tasks.find((item) => item.id === source.taskId)
        return task?.status === 'succeeded' && task.localFilePath ? { filePath: task.localFilePath } : undefined
      }
      const host = dependencies.getGenerationRuntimeHost(),
        run = await host.queries.getRun(source.runId)
      if (!run || run.status !== 'succeeded' || !run.artifactIds.includes(source.artifactId)) return undefined
      const artifact = (await host.queries.getArtifacts(source.runId)).find(
        (item) =>
          item.id === source.artifactId &&
          item.runId === run.id &&
          item.nodeId === run.nodeId &&
          item.mediaKind === 'video' &&
          item.availability === 'available',
      )
      if (!artifact) return undefined
      const retained = await verifiedWorkbenchVideoOriginal(artifact, getVideoToolDataDir())
      if (retained) return retained
      const file = await videoGenerationComposition.resolveArtifact(artifact.id, artifact.contentIdentity)
      return file ? { filePath: file.filePath, contentHash: file.sha256 } : undefined
    },
  })
  const assetPromotionLifecycle = createAssetPromotionAppLifecycle({
    enabled: () => process.env.HOODMAGIC_ASSET_PROMOTION_V2 !== '0',
    getHost: dependencies.getGenerationRuntimeHost,
    objectStorageService,
    resolveObjectStorageConnections: async () => storageConnections((await readVideoToolData()).settings),
    resolveObjectStorageConfig: async (asset) =>
      asset
        ? storageConfigForAsset((await readVideoToolData()).settings, asset)
        : (await readVideoToolData()).settings.objectStorage,
    resolveImageArtifact: lookupImageArtifact,
    resolveNativeImageContent: imageGenerationComposition.resolveNativeArtifactContent,
    resolveWorkbenchContent: async (contentId) => {
      const library = getWorkbenchLibraryService()
      await library.initialize()
      const original = await library.managed.resolve(contentId)
      if (!['image', 'video', 'audio'].includes(original.content.contentKind)) return undefined
      return { filePath: original.filePath, mimeType: original.content.mimeType, sizeBytes: original.content.sizeBytes, contentHash: original.content.sha256 }
    },
    resolveMediaArtifact: (artifactId, mediaKind) =>
      mediaKind === 'audio'
        ? audioGenerationComposition.resolveArtifact(artifactId)
        : resolveManagedMediaArtifact(artifactId),
    resolveLegacyVideoRun: (workflowId, runId) => dependencies.getWorkflowRepository().getRun(workflowId, runId),
    materializePromotedGenerationAsset: (asset) =>
      getLocalAssetUploadService().materializePromotedGenerationAsset(asset),
    persistAsset: (asset) => getLocalAssetUploadService().upsertManagedAsset(asset),
  })
  bindMainCoreGenerationArtifactPromoter(videoGenerationComposition, assetPromotionLifecycle)
  const getMediaConfigurationV5Service = (): MediaConfigurationV5Service => {
    mediaConfigurationV5Service ??= new MediaConfigurationV5Service({
      catalogStore: {
        read: async () =>
          (await getVideoToolDataStore().read()).providerConfigurationV5 ?? createDefaultProviderConfigurationV5(),
        transact: async (mutator) => {
          let catalog: ProviderConfigurationV5Catalog | undefined
          await getVideoToolDataStore().transact(async (data) => {
            const next = await mutator(data.providerConfigurationV5 ?? createDefaultProviderConfigurationV5())
            catalog = next
            return {
              ...data,
              providerConfigurationV5: parseProviderConfigurationV5(next),
            }
          })
          if (!catalog) throw new Error('Provider configuration V5 transaction did not publish a catalog.')
          return catalog
        },
      },
      credentialStore: getImageCredentialStore(),
      registry: providerRuntimeServices.providerCapabilityRegistry,
      transportBindingResolver: providerRuntimeServices.providerTransportBindingResolver,
      modelSupportDescriptors: providerRuntimeServices.modelSupportRegistry.list(),
      modelDiscoveryReadinessResolver: createMainCoreModelDiscoveryReadinessResolver(getVideoToolDataStore()),
      configurationMutationGuard: providerConfigurationMutationGuard,
    })
    return mediaConfigurationV5Service
  }
  const getLocalAssetUploadService = (): LocalAssetUploadService => {
    localAssetUploadService ??= createLocalAssetUploadService({
      dataStore: getVideoToolDataStore(),
      readData: readVideoToolData,
      localAssetResultsDir: getLocalAssetResultsDir(),
      dialog,
      objectStorageService,
    })
    return localAssetUploadService
  }
  const imageRuntimeServices = createMainCoreImageRuntimeServices({
    getVideoToolDataDir,
    configurationMutationGuard: providerConfigurationMutationGuard,
    onManagedModelsRemoved: bindings => {
      dependencies.getGenerationRuntimeHost().onModelsRemoved(bindings)
      void getImageTaskCoordinator().stopForRemovedModels(bindings).catch(() => console.error('[video-tool main] removed image model cleanup failed'))
      void getVideoTaskCoordinator().stopForRemovedModels(bindings).catch(() => console.error('[video-tool main] removed video model cleanup failed'))
    },
    disposeImageTaskCoordinator: imageRuntimeComposition.disposeImageTaskCoordinator,
    getImageReferenceStagingService,
    getImageTaskCoordinator,
    getImageTaskEventBus,
    getMediaConfigurationV5Service,
    getProviderModelDiscoveryService: providerRuntimeServices.getProviderModelDiscoveryService,
    getVideoToolDataStore,
    readImageArtifacts: async () => (await getVideoToolDataStore().read()).imageArtifacts,
    resolveNativeImageArtifact: artifactId => resolveNativeCanvasImageOriginal(artifactId, {
      workflowIds: async () => (await readVideoToolData()).workspaceItems.filter(item => item.kind === 'canvas').map(item => `workflow-${item.id}-primary`),
      projection: workflowId => getGenerationStorageRuntime().readModel.readAtomicProjection(workflowId),
      content: hash => imageGenerationComposition.resolveManagedInput(hash),
    }),
  })
  const registerArtifactProtocolsOnce = (): void => {
    if (artifactProtocolsRegistered) return
    const managedContentHandler = createWorkbenchContentHandler({ resolve: async (id) => {
      const library = getWorkbenchLibraryService()
      await library.initialize()
      return library.managed.resolve(id)
    } })
    const libraryThumbnailHandler = createLibraryThumbnailHandler(capture => getWorkbenchLibraryService().thumbnail(capture), managedContentHandler)
    const withManagedPreview = (handler: (request: Request) => Promise<Response>) => (request: Request) => {
      const host = new URL(request.url).hostname
      return host === 'workbench' ? managedContentHandler(request) : host === 'library-thumbnail' ? libraryThumbnailHandler(request) : handler(request)
    }
    registerImageArtifactProtocol(
      {
        rootDirectory: getGeneratedImageResultsDir(),
        additionalRootDirectories: [getLegacyImageArtifactResultsDir(), getLocalAssetResultsDir()],
        handle: (_scheme, handler) => protocol.handle('hoodmagic-image', withMediaSessionResourceGuard(withManagedPreview(handler))),
      },
      lookupImageArtifact,
      {
        lookupStagedPreview: (referenceId) => getImageReferenceStagingService().readPreview(referenceId),
        lookupNativeContent: async (contentHash) =>
          (await videoAnnotationService.nativeContent(contentHash)) ??
          imageGenerationComposition.resolveNativeArtifactContent(contentHash),
      },
    )
    registerManagedMediaArtifactProtocol({
      allowedRootDirectories: [
        audioGenerationComposition.artifactRootDirectory,
        getGeneratedVideoResultsDir(),
        getLocalAssetResultsDir(),
      ],
      resolveVideoArtifact: (artifactId) => videoGenerationComposition.resolveArtifact(artifactId),
      resolveFallbackArtifact: (artifactId) => audioGenerationComposition.resolveArtifact(artifactId),
      handle: (_scheme, handler) => protocol.handle('hoodmagic-media', withMediaSessionResourceGuard(withManagedPreview(handler))),
    })
    protocol.handle('hoodmagic-workbench', withMediaSessionResourceGuard(managedContentHandler))
    artifactProtocolsRegistered = true
  }
  const getObservabilityComposition = () => {
    observabilityComposition ??= createObservabilityMainComposition({
      dataDirectory: getVideoToolDataDir(),
      mainModuleDirectory: dependencies.mainModuleDirectory,
      providerContractVersion: HOODMAGIC_DOCUMENTATION_CAPTURE.contractVersion,
      ...(process.env.ELECTRON_RENDERER_URL ? { developmentRendererUrl: process.env.ELECTRON_RENDERER_URL } : {}),
      getRuntimeStatus: () => ({
        generationMode: generationStorageRuntime?.mode ?? 'legacy',
        writable: generationStorageRuntime?.writable ?? false,
        integrity: generationStorageRuntime ? 'ok' : 'unavailable',
        recovery: startupRecoveryStatus,
        ...(lastIntegrityCheckAt ? { lastIntegrityCheckAt } : {}),
      }),
      getAudioDiagnostics: async () => {
        if (!generationStorageRuntime) return []
        const data = await getVideoToolDataStore().read()
        const result: unknown[] = []
        for (const item of data.workspaceItems) {
          if (item.kind !== 'canvas') continue
          const projection = await generationStorageRuntime.readModel.readAtomicProjection(`workflow-${item.id}-primary`)
          for (const run of projection.runs) {
            if (run.mediaKind === 'audio' && run.error?.audioDiagnostic)
              result.push({ runId: run.id, code: run.error.code, ...run.error.audioDiagnostic })
          }
        }
        return result
      },
      getRegistryMetrics: () => dependencies.getGenerationRuntimeHost().inFlightDiagnostics(),
      getRuntimeCatalog: () => getMediaConfigurationV5Service().listRuntimeCatalog(),
    })
    return observabilityComposition
  }
  const { clearPolling, startPolling } = createMainCoreTaskPolling(() => getVideoTaskCoordinator().pollActiveTasks())
  const resolveNetworkTestTarget = createMainNetworkTestTargetResolver({
    getDataStore: getVideoToolDataStore,
    getMediaConfigurationService: getMediaConfigurationV5Service,
    registry: providerRuntimeServices.providerCapabilityRegistry,
  })
  return {
    getExternalNetworkTransport: () => externalNetworkTransport,
    downloadRemoteAsset: remoteDownload,
    probeRemoteReference: remoteReferenceProbe,
    getTemporaryCredentials: (config: Parameters<typeof getTemporaryCredentials>[0]) =>
      getTemporaryCredentials(config, { networkTransport: externalNetworkTransport }),
    assetPromotionLifecycle,
    ensureDataDir,
    getAudioGenerationRuntime: () => {
      const runtime = audioGenerationComposition.getRuntime()
      // Register the real Chat owner boundary before startup recovery closes host
      // registration. A legacy/read-only profile never advertises writable Chat audio.
      const chat = generationStorageRuntime?.writable && generationStorageRuntime.workbenchStore ? getChatAudioService() : undefined
      if (generationStorageRuntime?.writable && generationStorageRuntime.workbenchStore) getStoryboardRuntime()
      if (process.env.HOODMAGIC_GENERATION_AUDIO_V2 !== '0') {
        for (const adapterId of [
          'volcengine.seed-audio', 'volcengine.seed-tts', 'minimax.speech', 'minimax.music',
          'bailian.speech-synthesizer', 'bailian.qwen-audio', 'bailian.fun-music', 'bailian.minimax-speech',
          'google.tts', 'google.lyria', 'kling.text-to-audio', 'kling.video-to-audio', ]) {
          const key = providerRuntimeServices.providerGenerationAdapterRegistry.get(adapterId, 1)?.runtimeRegistrationKey
          if (!key) throw new TypeError(`Implemented audio adapter ${adapterId} is not registered.`)
          providerRuntimeServices.providerGenerationAdapterRegistry.activateRuntime(key, { surface: 'canvas', runtime })
          if (chat) providerRuntimeServices.providerGenerationAdapterRegistry.activateRuntime(key, { surface: 'chat', runtime: chat })
        }
      }
      return runtime
    },
    getAudioAssetAdoptionMaterializer: () => audioGenerationComposition.audioAssetAdoptionMaterializer,
    cleanupAudioWorkflowReceipts: audioGenerationComposition.cleanupWorkflowReceipts,
    registerAudioGenerationIpc: () => audioGenerationComposition.registerIpc(),
    getGenerationStorageRuntime,
    getCanonicalUsageService,
    getWorkbenchLibraryService,
    quiesceWorkbenchLibrary: async () => {
      // Keep the singleton until storage teardown so shutdown cannot lazily rebuild it.
      await workbenchLibraryService?.dispose()
    },
    getWorkbenchProjectRuntime,
    getWorkbenchTemplateService,
    getDirectorRuntime,
    getStoryboardRuntime,
    disposeDirector,
    getChatAudioService,
    getChatAudioAuxiliaryService,
    getChatAudioOutputService,
    getAssociatedAudioVideoOutputService,
    getAudioSharedExecutionServices: () => audioGenerationComposition.getSharedExecutionServices(),
    disposeChatAudio: async () => { await associatedAudioVideoOutputService?.dispose(); await chatAudioOutputService?.dispose(); await chatAudioAuxiliaryService?.dispose(); await chatAudioService?.dispose() },
    getCanvasExecutionWorkflow,
    mediaProviderAdmission,
    getGeneratedVideoResultsDir,
    getOpenAiConversationResourceService: imageRuntimeComposition.getOpenAiConversationResourceService,
    getImageArtifactReferenceResolver: () => imageGenerationComposition.getReferenceResolver(),
    getImageArtifactStore,
    getImageCredentialStore,
    getImageGenerationRuntime: () => imageGenerationComposition.getRuntime(),
    getImageReferenceStagingService,
    getImageRuntimeLifecycle: imageRuntimeServices.getImageRuntimeLifecycle,
    getImageTaskCoordinator,
    getImageTaskEventBus,
    getLocalAssetResultsDir,
    getLocalAssetUploadService,
    getVideoDocumentService: () => videoDocumentService,
    getVideoAnnotationService: () => videoAnnotationService,
    getMediaConfigurationV5Service,
    getWorkflowWithModelConfigMigration: providerRuntimeServices.getWorkflowWithModelConfigMigration,
    getProviderGenerationAdapterRegistry: () => providerRuntimeServices.providerGenerationAdapterRegistry,
    getProviderHttpClient: () => providerHttpClient,
    getTextProviderHttpClient: () => textProviderHttpClient,
    getArkPortraitService,
    getProviderHttpFetch: () => providerHttpTransportPolicy.fetch,
    getProviderHttpFetchWithNetworkConfiguration: () => providerHttpTransportPolicy.fetchWithNetworkConfiguration,
    getProviderModelDiscoveryService: providerRuntimeServices.getProviderModelDiscoveryService,
    getNetworkConfigurationService: () => networkConfigurationService,
    resolveNetworkTestTarget,
    synchronizeExistingProviderModels: providerRuntimeServices.synchronizeExistingProviderModels,
    getObservabilityComposition,
    getVideoTaskCoordinator,
    getVideoAuxiliaryPreparation: () => videoGenerationComposition.getAuxiliaryPreparation(),
    getVideoGenerationRuntime: () => videoGenerationComposition.getRuntime(),
    getVideoToolDataDir,
    getVideoToolDataStore,
    lookupImageArtifact,
    resolveAuthoritativeImageAsset,
    resolveManagedImageInput: imageGenerationComposition.resolveManagedInput,
    readImageGenerationArtifact: imageGenerationComposition.readArtifact,
    resolveVideoGenerationArtifact: videoGenerationComposition.resolveArtifact,
    objectStorageService,
    readVideoToolData,
    redactSettingsForRenderer: (settings: VideoToolSettings): VideoToolSettings => ({
      ...settings,
      objectStorage: redactObjectStorageConfig(settings.objectStorage),
      ...(settings.network
        ? {
            network: {
              version: 1,
              mode: settings.network.mode,
              revision: settings.network.revision,
              ...(settings.network.manualProxy
                ? {
                    manualProxy: {
                      ...settings.network.manualProxy,
                    },
                  }
                : {}),
            },
          }
        : {}),
      ...(settings.objectStorageConnections
        ? { objectStorageConnections: settings.objectStorageConnections.map(redactObjectStorageConfig) }
        : {}),
    }),
    registerArtifactProtocolsOnce,
    registerImageGenerationRuntimeOnce: () => {
      const runtime = imageGenerationComposition.getRuntime()
      imageGenerationComposition.registerRuntime()
      if (process.env.HOODMAGIC_GENERATION_IMAGE_V2 !== '0') {
        activateImageProviderRuntimes(providerRuntimeServices.providerGenerationAdapterRegistry, 'canvas', runtime)
      }
    },
    registerVideoGenerationRuntimeOnce: () => {
      const runtime = videoGenerationComposition.getRuntime()
      videoGenerationComposition.registerRuntime()
      getVideoTaskCoordinator()
      if (process.env.HOODMAGIC_GENERATION_VIDEO_V2 !== '0') {
        for (const adapterId of ['volcengine.seedance', 'minimax.h3', 'bailian.wan', 'google.video', 'kling.video', ] as const) {
          const registration = providerRuntimeServices.providerGenerationAdapterRegistry.get(adapterId, 1)
          if (!registration) throw new Error(`Missing video runtime registration: ${adapterId}`)
          providerRuntimeServices.providerGenerationAdapterRegistry.activateRuntime(registration.runtimeRegistrationKey, {
            surface: 'canvas',
            runtime,
          })
        }
      }
    },
    registerImageIpcOnce: () => {
      imageRuntimeServices.registerImageIpcOnce()
      imageRuntimeComposition.registerKlingElementIpcOnce()
      imageRuntimeComposition.registerOpenAiConversationIpcOnce()
      imageRuntimeComposition.registerGoogleGroundedImageIpcOnce()
      imageRuntimeComposition.registerGoogleImageVideoIpcOnce()
    },
    setGenerationStorageRuntime: (runtime: GenerationStorageRuntime | undefined) => {
      generationStorageRuntime = runtime
      if (runtime?.writable && runtime.canonicalUsageStore) getCanonicalUsageService().connect()
      if (!runtime) canonicalUsageService = undefined
    },
    markIntegrityChecked: () => {
      lastIntegrityCheckAt = new Date().toISOString()
    },
    markRecoveryCompleted: () => {
      startupRecoveryStatus = 'completed'
    },
    markRecoveryFailed: () => {
      startupRecoveryStatus = 'failed'
    },
    logRecoveryFailed: async (error: unknown) => {
      await observabilityComposition?.logRecoveryFailed(error)
    },
    startPolling,
    clearPolling,
    taskEventBus,
    disposeGenerationStorage: async () => {
      videoGenerationComposition.dispose()
      await storyboardRuntime?.dispose(); storyboardRuntime = undefined
      await disposeDirector()
      await Promise.all([workbenchTemplateService?.dispose(), workbenchProjectRuntime?.dispose()])
      workbenchTemplateService = undefined
      workbenchProjectRuntime = undefined
      await workbenchLibraryService?.dispose()
      workbenchLibraryService = undefined
      await canonicalUsageService?.dispose()
      canonicalUsageService = undefined
      await generationStorageRuntime?.dispose()
      await providerHttpTransportPolicy.dispose()
    },
    disposeObservability: async () => {
      await observabilityComposition?.flush()
      observabilityComposition?.dispose()
    },
  }
}
export type MainCoreRuntime = ReturnType<typeof createMainCoreRuntime>
