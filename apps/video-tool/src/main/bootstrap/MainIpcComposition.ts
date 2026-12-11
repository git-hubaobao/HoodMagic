import { createMainEditProjects } from '../editProjects/createMainEditProjects'
import { registerEditProjectIpc } from '../editProjects/registerEditProjectIpc'
import { registerArkPortraitIpc } from '../media/portrait/registerArkPortraitIpc'
import { createCreativeMainComposition } from '../creative/CreativeMainComposition'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { createMainChatTextGeneration } from '../workbench/chatText/createMainChatTextGeneration'
import { CanvasStoryboardInputService, type CanvasStoryboardDependencies } from '../features/generation/canvas/CanvasStoryboardInputService'
import { resolveGenerationCatalogCapability } from '../features/generation/GenerationCatalogCapabilityResolver'
import {registerMainH3Regeneration} from './MainH3RegenerationComposition'
import {registerMainKlingEditSessions} from './MainKlingEditSessionComposition'
import {registerMainH3Context} from './MainH3ContextComposition'
import { registerArkAssetDraftServices } from './ArkAssetDraftServicesComposition'
import { CanvasRecoveryRepository } from '../workflows/CanvasRecoveryRepository'
import { createChatMediaWindowRuntime } from '../media/windows/ChatMediaWindowRuntime'
import { createCanvasMediaWindowRuntime } from '../media/windows/CanvasMediaWindowRuntime'
import { createMediaPreviewFullscreenPolicy } from '../media/windows/MediaPreviewFullscreenPolicy'
import { registerCanonicalUsageIpc } from '../usage/registerCanonicalUsageIpc'
import { registerWorkbenchLibraryIpc } from '../workbench/library/registerWorkbenchLibraryIpc'
import { registerWorkbenchProjectIpc } from '../workbench/projects/registerWorkbenchProjectIpc'
import { registerWorkbenchTemplateIpc } from '../workbench/templates/registerWorkbenchTemplateIpc'
import { registerChatAudioIpc } from '../workbench/chatAudio/registerChatAudioIpc'
import { registerAssociatedAudioVideoIpc } from '../features/generation/audio/registerAssociatedAudioVideoIpc'
import { registerStoryboardIpc } from '../workbench/storyboard/registerStoryboardIpc'
import { registerDirectorIpc } from '../workbench/director/registerDirectorIpc'
import { registerCanvasRecoveryIpc } from '../workflows/registerCanvasRecoveryIpc'
import { registerCanvasLocalMediaIpc } from '../workflows/registerCanvasLocalMediaIpc'
import { createMainCanvasLocalMedia } from './MainCanvasLocalMedia'
import { registerMainWorkflowInstance } from './MainWorkflowInstance'
import { migrateCanvasStoryboardBindings } from '../workbench/storyboard/CanvasStoryboardBindingMigration'
import { storageConfigForAsset } from '../services/objectStorage/objectStorageConnections'
import { BrowserWindow, clipboard, ipcMain } from 'electron'
import { updateElectronMainWindowAppearance } from '../security/ElectronWindowAppearance'
import { createChatResultCanvasTransferRuntime } from '../workbench/canvasTransfer/ChatResultCanvasTransferRuntime'
import { registerChatResultCanvasTransferIpc } from '../workbench/canvasTransfer/registerChatResultCanvasTransferIpc'
import { CHAT_RESULT_CANVAS_TRANSFER_CHANNELS } from '../../shared/ipc/chatResultCanvasTransfer'
import { CANVAS_ACCEPTANCE_IPC_CHANNEL } from '../../shared/videoIpcChannels'

import { registerVideoGenerationIpc } from '../features/generation/video/registerVideoGenerationIpc'
import {
  registerImageGenerationIpc,
  createMainCanvasAssetIntegrityComposition,
  registerMainCanvasGenerationIpc,
  registerTextGenerationIpc,
} from '../media/registerMainCanvasGenerationIpcComposition'
import {
  CanvasGenerationModelConfigMigrationService,
  createCanvasModelConfigMigrationAwareRepository,
} from '../workflows/CanvasGenerationModelConfigMigrationService'
import type { createWorkflowRuntimeMainComposition } from '../workflows/WorkflowRuntimeMainComposition'
import type { WorkflowRuntimeSenderTrustPolicy } from '../workflows/WorkflowRuntimeSenderTrust'
import type { MainCoreRuntime } from './MainCoreRuntime'
import {
  registerMainAssetIpc,
  registerWorkflowSupportIpc,
  registerWorkspaceAndVideoIpc,
} from './MainIpcWorkflowDependencies'
import type { MainWorkflowRuntime } from './MainWorkflowRuntime'
import { registerNetworkConfigurationIpc } from '../network/registerNetworkConfigurationIpc'

export const createMainIpcComposition = (dependencies: {
  core: MainCoreRuntime
  workflows: MainWorkflowRuntime
  mainModuleDirectory: string
  isTrustedRenderer: WorkflowRuntimeSenderTrustPolicy
}) => {
  let h3RegenerationRegistration:ReturnType<typeof registerMainH3Regeneration>|undefined
  let klingEditRegistration:ReturnType<typeof registerMainKlingEditSessions>|undefined
  let h3ContextRegistration:ReturnType<typeof registerMainH3Context>|undefined
  let arkPortraitRegistration: ReturnType<typeof registerArkPortraitIpc> | undefined
  let arkAssetDraftRegistration: ReturnType<typeof registerArkAssetDraftServices> | undefined
  let deprecatedTextGenerationIpcInvocations = 0
  let workflowRuntimeRegistration: ReturnType<typeof createWorkflowRuntimeMainComposition> | undefined
  let generationStorageMaintenanceRegistration: Readonly<{ dispose: () => void }> | undefined
  let canonicalUsageRegistration: Readonly<{ dispose: () => void }> | undefined
  let workbenchLibraryRegistration: Readonly<{ dispose: () => void }> | undefined
  let workbenchProjectRegistration: Readonly<{ dispose: () => void }> | undefined
  let workbenchTemplateRegistration: Readonly<{ dispose: () => void }> | undefined
  let chatAudioRegistration: Readonly<{ dispose: () => void }> | undefined
  let editProjects: ReturnType<typeof createMainEditProjects> | undefined
  let editProjectRegistration: ReturnType<typeof registerEditProjectIpc> | undefined
  let creative: Awaited<ReturnType<typeof createCreativeMainComposition>> | undefined
  let chatText: ChatTextService | undefined
  let associatedAudioVideoRegistration: Readonly<{ dispose: () => void }> | undefined
  let storyboardRegistration: Readonly<{ dispose: () => void }> | undefined
  let directorRegistration: Readonly<{ dispose: () => void }> | undefined
  let chatMediaWindowRegistration: ReturnType<typeof createChatMediaWindowRuntime> | undefined
  let canvasMediaWindowRegistration: ReturnType<typeof createCanvasMediaWindowRuntime> | undefined
  let chatResultCanvasTransfer: ReturnType<typeof createChatResultCanvasTransferRuntime> | undefined
  let chatResultCanvasTransferRegistration: Readonly<{ dispose: () => void }> | undefined
  let networkConfigurationRegistration: Readonly<{ dispose: () => void }> | undefined
  let canvasLocalMedia: ReturnType<typeof createMainCanvasLocalMedia> | undefined
  let canvasLocalMediaRegistration: ReturnType<typeof registerCanvasLocalMediaIpc> | undefined
  let workflowInstanceRegistration: ReturnType<typeof registerMainWorkflowInstance> | undefined
  const getChatResultCanvasTransfer = () => {
    chatResultCanvasTransfer ??= createChatResultCanvasTransferRuntime({
    core: dependencies.core,
    workflows: dependencies.workflows,
    publish: (event) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (window.isDestroyed() || window.webContents.isDestroyed() || !dependencies.isTrustedRenderer({ sender: window.webContents, senderFrame: window.webContents.mainFrame })) continue
        window.webContents.send(CHAT_RESULT_CANVAS_TRANSFER_CHANNELS.transferred, event)
      }
      dependencies.workflows.publishWorkflowEvent({ type: 'document_updated', workflow: event.workflow })
    },
    })
    return chatResultCanvasTransfer
  }

  let storyboardExecution: CanvasStoryboardDependencies | undefined
  const initializeStoryboardExecution = (): void => {
    if (storyboardExecution) return
    const { core, workflows } = dependencies
    const storage = core.getGenerationStorageRuntime()
    if (!storage.writable || !storage.workbenchStore) return
    chatText ??= new ChatTextService({store:storage.workbenchStore,chatExists:async id=>(await core.readVideoToolData()).workspaceItems.some(item=>item.id===id&&item.kind==='chat'),generation:createMainChatTextGeneration(core,workflows)})
    const base: CanvasStoryboardDependencies = {
      runtime: core.getStoryboardRuntime(), store: storage.workbenchStore,
      resolveCanvasWorkspace: async (workspaceItemId) => {
        const data = await core.readVideoToolData()
        const items = data.workspaceItems.filter(item => item.id === workspaceItemId), item = items[0]
        if (items.length !== 1 || item?.kind !== 'canvas' || data.workspaceItems.filter(candidate => candidate.kind === 'canvas' && candidate.workflowOwnerId === item.workflowOwnerId).length !== 1) throw new Error('Storyboard target Canvas is unavailable or ambiguous.')
        const { createPrimaryWorkflow } = await import('@hoodmagic/video-core')
        const document = await workflows.getWorkflowRepository().getWorkflow(createPrimaryWorkflow(item.workflowOwnerId).id)
        if (document.projectId !== item.workflowOwnerId) throw new Error('Storyboard target Canvas owner changed.')
        return { workspaceItemId, workflowId: document.id, workflowOwnerId: item.workflowOwnerId }
      },
    }
    const inputService = new CanvasStoryboardInputService(base, async node =>
      resolveGenerationCatalogCapability(node, await core.getMediaConfigurationV5Service().listRuntimeCatalog()))
    workflows.getGenerationRuntimeHost().registerStoryboardSnapshotValidator(inputService.validateRun)
    storyboardExecution = { ...base, inputService }
  }

  const registerIpc = async (): Promise<void> => {
    const { core, workflows } = dependencies
    const [{ GenerationStorageMaintenanceService }, { registerGenerationStorageMaintenanceIpc }] = await Promise.all([
      import('../features/generation/sqlite/GenerationStorageMaintenanceService'),
      import('../features/generation/sqlite/registerGenerationStorageMaintenanceIpc'),
    ])
    // WorkflowRepository depends on initialized durable storage. IPC creation
    // runs before Electron readiness, so defer this until lifecycle registration.
    const workflowRepository = workflows.getWorkflowRepository()
    editProjects ??= createMainEditProjects(core, workflowRepository)
    editProjectRegistration ??= registerEditProjectIpc(ipcMain, editProjects.projects, editProjects.media, dependencies.isTrustedRenderer, editProjects.assets)
    registerCanvasRecoveryIpc(new CanvasRecoveryRepository(core.getVideoToolDataDir(), async (workflowId) => {
      const workflow = await workflowRepository.getWorkflow(workflowId)
      const data = await core.readVideoToolData()
      const items = data.workspaceItems.filter(item => item.kind === 'canvas' && item.workflowOwnerId === workflow.projectId)
      if (items.length !== 1 || data.workspaceItems.filter(item => item.id === items[0]!.id).length !== 1) throw new Error('Canvas recovery owner is unavailable or ambiguous.')
      return workflow
    }, undefined, async (workflowOwnerId) => {
      const data = await core.readVideoToolData()
      const items = data.workspaceItems.filter(item => item.kind === 'canvas' && item.workflowOwnerId === workflowOwnerId)
      if (items.length !== 1 || data.workspaceItems.filter(item => item.id === items[0]!.id).length !== 1) throw new Error('Canvas recovery task is unavailable or ambiguous.')
      return items[0]!.id
    }))
    const canvasModelConfigMigration = new CanvasGenerationModelConfigMigrationService({
      repository: workflowRepository,
      listRuntimeCatalog: () => core.getMediaConfigurationV5Service().listRuntimeCatalog(),
      migrateStoryboardBindings: async workflow => {
        if (!workflow.edges.some(edge=>edge.binding?.mode==='storyboard_row')) return workflow
        const catalog = await core.getMediaConfigurationV5Service().listRuntimeCatalog()
        return migrateCanvasStoryboardBindings(workflow, bookId => core.getStoryboardRuntime().documents.get(bookId), modelId => catalog.mediaModelConfigs.some(model=>model.id===modelId&&model.mediaKind==='video'&&model.enabled))
      },
    })
    const migrationAwareWorkflowRepository = createCanvasModelConfigMigrationAwareRepository(
      workflowRepository,
      canvasModelConfigMigration,
    )

    registerTextGenerationIpc(workflows.getTextGenerationRuntime())
    core.registerAudioGenerationIpc()
    registerImageGenerationIpc(core.getImageGenerationRuntime())
    registerVideoGenerationIpc(core.getVideoGenerationRuntime())
    const { canvasAssetFacts, canvasAssetIntegrityResolver } = createMainCanvasAssetIntegrityComposition({
      dataStore: core.getVideoToolDataStore(),
      localAssetDirectory: core.getLocalAssetResultsDir(),
      prepareRegisteredLocalAsset: async asset => {
        const { recoverRegisteredDirectorCanvasAsset } = await import('../workbench/director/DirectorCanvasAssetRecovery')
        return recoverRegisteredDirectorCanvasAsset(asset, { library: core.getWorkbenchLibraryService(), dataStore: core.getVideoToolDataStore(), localAssetDirectory: core.getLocalAssetResultsDir() })
      },
      objectStorage: core.objectStorageService,
      resolveObjectStorageConfig: async (asset) => (asset ? storageConfigForAsset((await core.readVideoToolData()).settings, asset) : (await core.readVideoToolData()).settings.objectStorage),
      temporaryRootDirectory: core.getVideoToolDataDir(),
      downloadImage: core.downloadRemoteAsset,
    })
    initializeStoryboardExecution()
    const creativeCanvas = registerMainCanvasGenerationIpc({
      ...(storyboardExecution ? { storyboard: storyboardExecution } : {}),
      hasUnsavedAnnotations: (workflowId, nodeId) => canvasMediaWindowRegistration?.service.hasUnsavedAnnotations(workflowId, nodeId) ?? false,
      audioRuntime: core.getAudioGenerationRuntime(),
      textRuntime: workflows.getTextGenerationRuntime(),
      imageRuntime: core.getImageGenerationRuntime(),
      videoRuntime: core.getVideoGenerationRuntime(),
      onDeprecatedInvocation: () => {
        deprecatedTextGenerationIpcInvocations += 1
        console.warn(
          `[video-tool main] deprecation_metric legacy_text_generation_ipc count=${deprecatedTextGenerationIpcInvocations}`,
        )
      },
      getGenerationRuntimeHost: workflows.getGenerationRuntimeHost,
      getWorkflow: async (workflowId, targetNodeId) => {
        const workflow = await canvasModelConfigMigration.migrateWorkflow(workflowId)
        if (!targetNodeId || !workflow.nodes.some((node) => node.type === 'imported_result' || ('importedSelection' in node && node.importedSelection)) && !workflow.edges.some((edge) => edge.binding?.mode === 'imported')) return workflow
        return core.getWorkbenchProjectRuntime().results.executionWorkflow(workflow, targetNodeId)
      },
      getAsset: async (assetId) => {
        const asset = (await core.readVideoToolData()).assetCache.items.find((candidate) => candidate.id === assetId)
        if (!asset) throw new Error('Canvas asset was not found.')
        return asset
      },
      resolveImportedReferenceIdentity: async (workflow, reference, sourceNodeId, mediaKind) => {
        const results = core.getWorkbenchProjectRuntime().results
        const identity = await results.frameIdentity(workflow, reference, sourceNodeId, mediaKind)
        if (!identity) return undefined
        const original = await results.original(workflow.id, reference)
        const asset = original.asset
        if (original.output.mediaKind !== mediaKind || original.output.content.kind !== 'managed' ||
            asset?.status !== 'Active' || asset.assetType.toLowerCase() !== mediaKind ||
            asset.contentHash !== original.output.content.sha256 ||
            asset.sizeBytes !== original.output.content.sizeBytes) return undefined
        return identity
      },
      resolveImageAsset: core.resolveAuthoritativeImageAsset,
      resolveManagedImageInput: core.resolveManagedImageInput,
      getLegacyImageArtifact: core.lookupImageArtifact,
      getLegacyImageRun: (workflowId, runId) => workflowRepository.getRun(workflowId, runId),
      workflows: workflowRepository,
      canvasAssetFacts,
      canvasAssetIntegrityResolver,
      audioAssetAdoptionMaterializer: core.getAudioAssetAdoptionMaterializer(),
      getRuntimeCatalog: () => core.getMediaConfigurationV5Service().listRuntimeCatalog(),
      isTrustedRenderer: dependencies.isTrustedRenderer,
    })
    // Package acceptance provisions its loopback fixture in Main. The
    // Renderer receives only stable model identities; endpoint and credential
    // values are read from the package-test process environment here.
    if (process.env.CANVAS_IMAGE2_SD2_FAST_ACCEPTANCE_MODE === '1') {
      ipcMain.handle(CANVAS_ACCEPTANCE_IPC_CHANNEL, async (event) => {
        if (!dependencies.isTrustedRenderer(event as never)) throw new Error('Untrusted renderer.')
        const origin = process.env.HOODMAGIC_CANVAS_ACCEPTANCE_FIXTURE_ORIGIN
        const apiKey = process.env.HOODMAGIC_CANVAS_ACCEPTANCE_FIXTURE_KEY
        if (!origin || !apiKey) throw new Error('Canvas acceptance fixture is unavailable.')
        const configuration = core.getMediaConfigurationV5Service()
        const registryFingerprint = (await configuration.listProviderCapabilityManifest()).registryFingerprint
        const imageProfile = await configuration.createProviderProfile({
          providerDefinitionId: 'openai-compatible',
          name: 'Canvas image2 acceptance fixture',
          enabled: true,
          registryFingerprint,
        })
        const imageConnection = await configuration.createProviderConnection({
          providerProfileId: imageProfile.id,
          slotId: 'image-generation',
          endpointConfig: { baseUrl: origin },
          credentialValues: { apiKey },
          enabled: true,
          registryFingerprint,
        })
        const imageModel = await configuration.createMediaModelFromPreset(
          imageConnection.id,
          'preset.openai-compatible.gpt-image-2.v1',
          true,
          registryFingerprint,
        )
        const videoProfile = await configuration.createProviderProfile({
          providerDefinitionId: 'volcengine',
          name: 'Canvas SD2-fast acceptance fixture',
          enabled: true,
          registryFingerprint,
        })
        const videoConnection = await configuration.createProviderConnection({
          providerProfileId: videoProfile.id,
          slotId: 'video-generation',
          endpointConfig: { baseUrl: origin },
          credentialValues: { apiKey },
          enabled: true,
          registryFingerprint,
        })
        const videoModel = await configuration.createMediaModelFromPreset(
          videoConnection.id,
          'preset.volcengine.seedance-2.0-fast.260128.v1',
          true,
          registryFingerprint,
        )
        return {
          imageModelConfigId: imageModel.id,
          videoModelConfigId: videoModel.id,
          registryFingerprint,
        }
      })
    }
    if (core.getGenerationStorageRuntime().writable && core.getGenerationStorageRuntime().workbenchStore) {
      canvasLocalMedia ??= workflows.getCanvasLocalMedia()
      workflowInstanceRegistration ??= registerMainWorkflowInstance(core, workflowRepository, canvasLocalMedia, dependencies.isTrustedRenderer)
      canvasLocalMediaRegistration ??= registerCanvasLocalMediaIpc(ipcMain, workflowInstanceRegistration.canvasLocalMedia, dependencies.isTrustedRenderer)
      creative ??= await createCreativeMainComposition({core,workflows,canvas:creativeCanvas,trust:dependencies.isTrustedRenderer,chatText:chatText!,canvasLocalMedia:workflowInstanceRegistration.canvasLocalMedia,editProjects:editProjects.projects,getChatResultCanvasTransfer})
    }
    canonicalUsageRegistration ??= registerCanonicalUsageIpc(ipcMain, core.getCanonicalUsageService, dependencies.isTrustedRenderer)
    chatResultCanvasTransferRegistration ??= registerChatResultCanvasTransferIpc(ipcMain, getChatResultCanvasTransfer, dependencies.isTrustedRenderer)
    if (core.getGenerationStorageRuntime().writable && core.getGenerationStorageRuntime().workbenchStore) {
      await getChatResultCanvasTransfer().recover()
      core.getChatAudioOutputService().setCanvasTransfer((request) => getChatResultCanvasTransfer().add({
        operationId: request.operationId,
        source: { kind: 'generation_artifact', workspaceItemId: request.workspaceItemId, messageId: request.messageId, runId: request.runId, artifactId: request.artifactId },
        target: { kind: 'existing', workspaceItemId: request.targetWorkspaceItemId, expectedGraphRevision: request.expectedGraphRevision },
      }).then((receipt) => ({ workspaceItemId: receipt.targetWorkspaceItemId, nodeId: receipt.nodeId })))
    }
    workbenchLibraryRegistration ??= registerWorkbenchLibraryIpc(ipcMain, () => core.getWorkbenchLibraryService(), dependencies.isTrustedRenderer)
    workbenchProjectRegistration ??= registerWorkbenchProjectIpc(ipcMain, () => core.getWorkbenchProjectRuntime(), dependencies.isTrustedRenderer)
    workbenchTemplateRegistration ??= registerWorkbenchTemplateIpc(ipcMain, () => core.getWorkbenchTemplateService(), dependencies.isTrustedRenderer)
    storyboardRegistration ??= registerStoryboardIpc(ipcMain, () => core.getStoryboardRuntime(), dependencies.isTrustedRenderer)
    directorRegistration ??= registerDirectorIpc(ipcMain, () => core.getDirectorRuntime(), dependencies.isTrustedRenderer)
    associatedAudioVideoRegistration ??= registerAssociatedAudioVideoIpc(ipcMain, () => core.getAssociatedAudioVideoOutputService(), dependencies.isTrustedRenderer)
    chatAudioRegistration ??= registerChatAudioIpc(ipcMain, {
      audio: () => core.getChatAudioService(),
      auxiliary: () => core.getChatAudioAuxiliaryService(),
      output: () => core.getChatAudioOutputService(),
      writeClipboardText: (text) => clipboard.writeText(text),
    }, dependencies.isTrustedRenderer)
    // A damaged historical usage projection must not prevent the workspace from opening.
    // Reads report the error and retain all original sources; they never present fake zero totals.
    if (core.getGenerationStorageRuntime().canonicalUsageStore && core.getGenerationStorageRuntime().writable) {
      try { await core.getCanonicalUsageService().initialize() } catch { console.warn('[usage] startup_projection_incomplete') }
    }
    registerWorkspaceAndVideoIpc({
      onAppearanceThemeSaved: updateElectronMainWindowAppearance,
      hasUnsavedVideoAnnotations: (workspaceItemId, source) => chatMediaWindowRegistration?.service.hasUnsavedAnnotations(workspaceItemId, source) ?? false,
      dataStore: core.getVideoToolDataStore(),
      readData: core.readVideoToolData,
      redactSettings: core.redactSettingsForRenderer,
      getProjectCleanupCoordinator: workflows.getProjectCleanupCoordinator,
      getVideoTaskCoordinator: core.getVideoTaskCoordinator,
      draftReferences: core.getImageReferenceStagingService(),
    })
    networkConfigurationRegistration ??= registerNetworkConfigurationIpc({
      service: core.getNetworkConfigurationService(),
      fetchWithNetworkConfiguration: core.getProviderHttpFetchWithNetworkConfiguration(),
      resolveTestTarget: core.resolveNetworkTestTarget,
      isTrustedRenderer: (event) => dependencies.isTrustedRenderer(event as never),
    })
    registerMainAssetIpc(core)
    arkPortraitRegistration ??= registerArkPortraitIpc(core.getArkPortraitService(), dependencies.isTrustedRenderer)
    h3RegenerationRegistration ??= registerMainH3Regeneration(core, dependencies.isTrustedRenderer, workflows)
    h3ContextRegistration ??= registerMainH3Context(core, dependencies.isTrustedRenderer, workflows)
    klingEditRegistration ??= registerMainKlingEditSessions(core, dependencies.isTrustedRenderer, workflows)
    arkAssetDraftRegistration ??= registerArkAssetDraftServices(core, dependencies.isTrustedRenderer)
    chatMediaWindowRegistration ??= createChatMediaWindowRuntime({
      core, workflows, mainModuleDirectory: dependencies.mainModuleDirectory, isTrustedMain: dependencies.isTrustedRenderer,
    })
    canvasMediaWindowRegistration ??= createCanvasMediaWindowRuntime({
      core, workflows, mainModuleDirectory: dependencies.mainModuleDirectory, isTrustedMain: dependencies.isTrustedRenderer,
    })
    registerWorkflowSupportIpc({
      writeCanvasSaveDiagnostic: (record) => core.getObservabilityComposition().logger.write(record),
      imageReferenceStagingService: core.getImageReferenceStagingService(),
      dataStore: core.getVideoToolDataStore(),
      workflowRepository: migrationAwareWorkflowRepository,
      workflowRunner: workflows.getWorkflowRunner(),
      validateInsertedImageArtifacts: async (command) => {
        if (!command.operations.some((operation) => operation.type === 'add_nodes' && operation.nodes.some((node) => node.type === 'image_result' && 'source' in node.data && node.data.source.kind === 'image_artifact'))) return
        const workflow = await migrationAwareWorkflowRepository.getWorkflow(command.workflowId)
        if (workflow.appliedCanvasCommands?.some((record) => record.commandId === command.commandId)) return
        await validateCanvasImageArtifactInsertion(command, {
          lookupArtifact: core.lookupImageArtifact,
          readOwnedArtifact: (artifact) => core.getImageReferenceStagingService().readOwnedArtifact(artifact),
        })
      },
      getGenerationRuntimeHost: workflows.getGenerationRuntimeHost,
      canvasAssetFacts,
      canvasAssetIntegrityResolver,
      audioAssetAdoptionMaterializer: core.getAudioAssetAdoptionMaterializer(),
      generationReadModel: core.getGenerationStorageRuntime().readModel,
      mainModuleDirectory: dependencies.mainModuleDirectory,
      getProjectCleanupCoordinator: workflows.getProjectCleanupCoordinator,
      publish: workflows.publishWorkflowEvent,
      getWorkflowRuntimeRegistration: () => workflowRuntimeRegistration,
      setWorkflowRuntimeRegistration: (registration) => {
        workflowRuntimeRegistration = registration
      },
    })
    generationStorageMaintenanceRegistration ??= registerGenerationStorageMaintenanceIpc(
      ipcMain,
      new GenerationStorageMaintenanceService(core.getVideoToolDataDir(), core.getGenerationStorageRuntime),
      dependencies.isTrustedRenderer,
    )
  }

  const disposeWorkbenchRegistrations = (): void => {
    editProjectRegistration?.dispose(); editProjectRegistration = undefined
    h3RegenerationRegistration?.dispose(); h3RegenerationRegistration=undefined
    h3ContextRegistration?.dispose(); h3ContextRegistration=undefined
    klingEditRegistration?.dispose(); klingEditRegistration=undefined
    arkPortraitRegistration?.dispose(); arkPortraitRegistration = undefined
    arkAssetDraftRegistration?.dispose(); arkAssetDraftRegistration = undefined
    chatResultCanvasTransferRegistration?.dispose(); chatResultCanvasTransferRegistration = undefined
    chatMediaWindowRegistration?.dispose(); chatMediaWindowRegistration = undefined
    canvasMediaWindowRegistration?.dispose(); canvasMediaWindowRegistration = undefined
    storyboardRegistration?.dispose(); storyboardRegistration = undefined
    directorRegistration?.dispose(); directorRegistration = undefined
    chatAudioRegistration?.dispose(); chatAudioRegistration = undefined
    associatedAudioVideoRegistration?.dispose(); associatedAudioVideoRegistration = undefined
    workbenchTemplateRegistration?.dispose(); workbenchTemplateRegistration = undefined
    workbenchProjectRegistration?.dispose(); workbenchProjectRegistration = undefined
    workbenchLibraryRegistration?.dispose(); workbenchLibraryRegistration = undefined
    canonicalUsageRegistration?.dispose(); canonicalUsageRegistration = undefined
    generationStorageMaintenanceRegistration?.dispose(); generationStorageMaintenanceRegistration = undefined
    networkConfigurationRegistration?.dispose(); networkConfigurationRegistration = undefined
  }
  return {
    canFullscreenVideoPreview: createMediaPreviewFullscreenPolicy({
      isTrustedMain: dependencies.isTrustedRenderer,
      chatSessions: () => chatMediaWindowRegistration?.service,
      canvasSessions: () => canvasMediaWindowRegistration?.service,
    }),
    registerIpc,
    initializeStoryboardExecution,
    disposeChatResultCanvasTransfer: async () => {
      workflowInstanceRegistration?.dispose(); workflowInstanceRegistration = undefined
      await canvasLocalMediaRegistration?.dispose(); canvasLocalMediaRegistration = undefined; canvasLocalMedia = undefined
      dependencies.workflows.clearCanvasLocalMedia()
      await creative?.dispose(); creative = undefined; await chatResultCanvasTransfer?.dispose(); chatResultCanvasTransfer = undefined
    },
    disposeWorkflowRuntime: () => {
      workflowRuntimeRegistration?.dispose()
      workflowRuntimeRegistration = undefined
      disposeWorkbenchRegistrations()
    },
    disposeGenerationStorageMaintenance: disposeWorkbenchRegistrations,
    getWorkflowRuntimeRegistration: () => workflowRuntimeRegistration,
    clearWorkflowRuntimeRegistration: () => {
      workflowRuntimeRegistration = undefined
    },
  }
}
import { validateCanvasImageArtifactInsertion } from '../workflows/validateCanvasImageArtifactInsertion'
