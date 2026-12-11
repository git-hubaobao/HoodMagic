import { GoogleImageVideoInputService } from '../media/GoogleImageVideoInputService'
import { registerGoogleImageVideoIpc } from '../media/registerGoogleImageVideoIpc'
import { dialog, shell } from 'electron'
import { writeFile as writeGroundedImageFile } from 'node:fs/promises'
import { GoogleGroundedImageService, googleGroundedImageBinding } from '../media/GoogleGroundedImageService'
import { registerGoogleGroundedImageIpc } from '../media/registerGoogleGroundedImageIpc'
import { OpenAiConversationResourceService, openAiConversationBinding } from '../media/OpenAiConversationResourceService'
import { registerOpenAiConversationIpc } from '../media/registerOpenAiConversationIpc'
import { AnimateAnyoneTemplateResourceService } from '../media/AnimateAnyoneTemplateResourceService'
import { registerAnimateAnyoneResourceIpc } from '../media/registerAnimateAnyoneResourceIpc'
import { createAnimateAnyoneTemplateUpload } from '../media/AnimateAnyoneTemplateSource'
import { configureOfficialAnimateAnyoneTemplates, configureOfficialKlingVideoElements } from './OfficialVideoTaskService'
import { FetchProviderHttpClient } from '@hoodmagic/provider-adapters'
import { KlingElementResourceService } from '../media/KlingElementResourceService'
import { registerKlingElementIpc } from '../media/registerKlingElementIpc'
import { createKlingElementVideoUpload } from '../media/KlingElementSource'
import { join } from 'node:path'
import { type ImageTaskEvent, isImageTaskRuntimeAdapterId } from '@hoodmagic/image-core'
import type { VideoToolData } from '@hoodmagic/storage'
import type { WorkflowRepository } from '../workflows/workflowRepository'
import type { CredentialStore, ObjectStorageService, VideoToolDataStore } from './MainCoreAssetDependencies'
import {
  createAuthoritativeImageAssetResolver,
  createImageGenerationComposition,
  createMainCoreImageProviderService,
  downloadSafeRemoteImage,
  ImageArtifactStore,
  type ImageProviderService,
  ImageReferenceStagingService,
  ImageTaskCoordinator,
  ImageTaskEventBus,
  lookupImageArtifactInVideoToolData,
} from './MainCoreImageDependencies'
import {
  type GenerationRuntimeHost,
  type MediaConfigurationV5Service,
  type MediaProviderAdmissionCoordinator,
  type ProviderGenerationAdapterRegistry,
  type TextGenerationRuntime,
  workflowRemoteReferenceProbe,
} from './MainCoreMediaDependencies'
import {
  getAssetLibraryKind,
  readFile,
  type WorkflowDocument,
} from './MainCorePlatformDependencies'
import { imageCapabilityFingerprint } from './MainCoreRuntimeSupport'
import { createThirdPartyImageReferenceUpload } from '../images/ThirdPartyImageReferenceUpload'
import type { MainExternalNetworkTransport } from '../network/MainExternalNetworkTransport'
import { createWorkflowRemoteReferenceProbe } from '../workflows/workflowRemoteReferenceProbe'

type Input = Readonly<{
  getGeneratedImageResultsDir(): string
  getImageReferencesDir(): string
  getLocalAssetResultsDir(): string
  getVideoToolDataDir(): string
  getGenerationRuntimeHost(): GenerationRuntimeHost
  getImageCredentialStore(): CredentialStore
  getMediaConfigurationV5Service(): MediaConfigurationV5Service
  getTextGenerationRuntime(): TextGenerationRuntime
  getVideoToolDataStore(): VideoToolDataStore
  getWorkflowRepository(): WorkflowRepository
  getWorkflowWithModelConfigMigration(workflowId: string, targetNodeId?: string): Promise<WorkflowDocument>
  onImageTaskEvent?: (event: ImageTaskEvent) => void
  imageExecutionTimeoutMs?: number
  downloadImage?: typeof downloadSafeRemoteImage
  externalNetworkTransport?: MainExternalNetworkTransport
  mediaProviderAdmission: MediaProviderAdmissionCoordinator
  objectStorageService: ObjectStorageService
  providerFetch: typeof globalThis.fetch
  providerGenerationAdapterRegistry: ProviderGenerationAdapterRegistry
  readVideoToolData(): Promise<VideoToolData>
}>

export const IMAGE_PROVIDER_RUNTIME_ADAPTER_IDS = Object.freeze([
  'openai.images', 'google.gemini-images', 'google.gemini-interactions',
  'minimax.images', 'volcengine.ark-images', 'bailian.images', 'kling.images', 'kling.image-expand', 'kling.subject-completion',
  ] as const)
export const IMAGE_PROVIDER_RUNTIME_REGISTRATION_KEYS = Object.freeze([
  'main.image.openai-images.v1', 'main.image.google-gemini-images.v1', 'main.image.google-gemini-interactions.v1',
  'main.image.minimax-images.v1', 'main.image.volcengine-ark-images.v1',
  'main.runtime.bailian.images.v1', 'main.runtime.kling.images.v1', 'main.runtime.kling.image-expand.v1', 'main.runtime.kling.subject-completion.v1',
  ] as const)

/**
 * The explicitly reviewed image adapters share the same concrete Main image
 * runtime. Activate each explicit registration rather than allowing a
 * capability entry to make one of them appear runnable on its own.
 */
export const activateImageProviderRuntimes = (
  registry: ProviderGenerationAdapterRegistry,
  surface: 'chat' | 'canvas',
  runtime: object,
): void => {
  for (const adapterId of IMAGE_PROVIDER_RUNTIME_ADAPTER_IDS) {
    const registration = registry.get(adapterId, 1)
    if (!registration || registration.mediaKind !== 'image') throw new Error(`Image adapter ${adapterId} is not registered.`)
    registry.activateRuntime(registration.runtimeRegistrationKey, { surface, runtime })
  }
}

/**
 * Owns Main-only image generation composition. Renderer surfaces see only
 * IPC projections while this unit retains artifact paths, credentials, and
 * the shared protected provider transport.
 */
export const createMainCoreImageRuntimeComposition = ({
  getGeneratedImageResultsDir,
  getImageReferencesDir,
  getLocalAssetResultsDir,
  getVideoToolDataDir,
  getGenerationRuntimeHost,
  getImageCredentialStore,
  getMediaConfigurationV5Service,
  getTextGenerationRuntime,
  getVideoToolDataStore,
  getWorkflowRepository,
  getWorkflowWithModelConfigMigration,
  onImageTaskEvent,
  imageExecutionTimeoutMs,
  downloadImage = downloadSafeRemoteImage,
  externalNetworkTransport,
  mediaProviderAdmission,
  objectStorageService,
  providerFetch,
  providerGenerationAdapterRegistry,
  readVideoToolData,
}: Input) => {
  const remoteImageDownload =
    externalNetworkTransport && downloadImage === downloadSafeRemoteImage
      ? (url: string, options?: Parameters<typeof downloadSafeRemoteImage>[1]) =>
          downloadSafeRemoteImage(url, { ...options, networkTransport: externalNetworkTransport })
      : downloadImage
  let googleVideoInputService: GoogleImageVideoInputService | undefined
  const getGoogleImageVideoInputService=():GoogleImageVideoInputService=>googleVideoInputService??=new GoogleImageVideoInputService({dataDirectory:getVideoToolDataDir(),httpClient:new FetchProviderHttpClient({fetch:providerFetch,maxRedirects:0}),resolveRuntimeBinding:id=>getMediaConfigurationV5Service().resolveRuntimeBinding(id,'image')})
  let googleVideoInputIpcRegistered=false
  const registerGoogleImageVideoIpcOnce=()=>{if(!googleVideoInputIpcRegistered){registerGoogleImageVideoIpc(getGoogleImageVideoInputService());googleVideoInputIpcRegistered=true}}
  let groundedImageService: GoogleGroundedImageService | undefined
  let groundedImageIpcRegistered=false
  const registerGoogleGroundedImageIpcOnce=():void=>{
    if(groundedImageIpcRegistered)return
    groundedImageService=new GoogleGroundedImageService({
      dataDirectory:getVideoToolDataDir(),httpClient:new FetchProviderHttpClient({fetch:providerFetch,maxRedirects:0}),
      resolveRuntimeBinding:id=>getMediaConfigurationV5Service().resolveRuntimeBinding(id,'image'),
      saveImage:async bytes=>{
        const selected=await dialog.showSaveDialog({title:'Save displayed grounded image (not added to library)',defaultPath:'grounded-image.png',filters:[{name:'PNG image',extensions:['png']}],properties:['showOverwriteConfirmation']})
        if(selected.canceled||!selected.filePath)return false
        await writeGroundedImageFile(selected.filePath,bytes);return true
      },
      openSource:url=>shell.openExternal(url),
    })
    registerGoogleGroundedImageIpc(groundedImageService,async()=>{
      const catalog=await getMediaConfigurationV5Service().listRuntimeCatalog(),models:{id:string;label:string}[]=[]
      for(const model of catalog.mediaModelConfigs.filter(model=>model.enabled&&model.mediaKind==='image'&&model.adapterId==='google.gemini-interactions')){
        try{googleGroundedImageBinding(await getMediaConfigurationV5Service().resolveRuntimeBinding(model.id,'image'));models.push({id:model.id,label:model.label})}catch{}
      }
      return models
    });groundedImageIpcRegistered=true
  }
  let openAiConversationService: OpenAiConversationResourceService | undefined
  const getOpenAiConversationResourceService = (): OpenAiConversationResourceService => {
    openAiConversationService ??= new OpenAiConversationResourceService({dataDirectory:getVideoToolDataDir(),httpClient:new FetchProviderHttpClient({fetch:providerFetch,maxRedirects:0}),resolveRuntimeBinding:id=>getMediaConfigurationV5Service().resolveRuntimeBinding(id,'text')})
    return openAiConversationService
  }
  let openAiConversationIpcRegistered=false
  const registerOpenAiConversationIpcOnce=():void=>{
    if(openAiConversationIpcRegistered)return
    registerOpenAiConversationIpc(getOpenAiConversationResourceService(),async()=>{
      const catalog=await getMediaConfigurationV5Service().listRuntimeCatalog(),models:{id:string;label:string}[]=[]
      for(const model of catalog.mediaModelConfigs.filter(model=>model.enabled&&model.mediaKind==='text'&&model.adapterId==='openai.chat-completions')){
        try{openAiConversationBinding(await getMediaConfigurationV5Service().resolveRuntimeBinding(model.id,'text'));models.push({id:model.id,label:model.label})}catch{}
      }
      return models
    });openAiConversationIpcRegistered=true
  }
  let animateAnyoneTemplateService: AnimateAnyoneTemplateResourceService | undefined
  const getAnimateAnyoneTemplateResourceService = (): AnimateAnyoneTemplateResourceService => {
    animateAnyoneTemplateService ??= new AnimateAnyoneTemplateResourceService({
      dataDirectory: getVideoToolDataDir(),
      httpClient: new FetchProviderHttpClient({ fetch: providerFetch, maxRedirects: 0 }),
      resolveRuntimeBinding: modelConfigId => getMediaConfigurationV5Service().resolveRuntimeBinding(modelConfigId),
    })
    return animateAnyoneTemplateService
  }
  let klingElementService: KlingElementResourceService | undefined
  let klingElementIpcRegistered = false
  const getKlingElementResourceService = (): KlingElementResourceService => {
    klingElementService ??= new KlingElementResourceService({
      dataDirectory: getVideoToolDataDir(),
      httpClient: new FetchProviderHttpClient({ fetch: providerFetch, maxRedirects: 0 }),
      resolveRuntimeBinding: async modelConfigId => {
        const binding = await getMediaConfigurationV5Service().resolveRuntimeBinding(modelConfigId)
        if (binding.mediaKind !== 'image' && binding.mediaKind !== 'video') throw new Error('This model cannot manage image elements.')
        return binding
      },
    })
    return klingElementService
  }
  const registerKlingElementIpcOnce = (): void => {
    if (klingElementIpcRegistered) return
    registerKlingElementIpc(getKlingElementResourceService(), createKlingElementVideoUpload({
      directory: join(getImageReferencesDir(), 'element-video-staging'),
      config: async () => (await readVideoToolData()).settings.objectStorage,
      storage: objectStorageService,
    }), async () => {
      const catalog = await getMediaConfigurationV5Service().listRuntimeCatalog()
      const models: { id: string; label: string; supportsVoice: boolean }[] = []
      for (const model of catalog.mediaModelConfigs) {
        if (!model.enabled || !['image','video'].includes(model.mediaKind) || !model.adapterId.startsWith('kling.')) continue
        try {
          const binding = await getMediaConfigurationV5Service().resolveRuntimeBinding(model.id)
          if (binding.providerDefinitionId === 'kling') models.push({ id: model.id, label: model.label || model.upstreamModel, supportsVoice: binding.adapterId === 'kling.video' })
        } catch { /* unavailable bindings are not selectable resource accounts */ }
      }
      return models
    })
    registerAnimateAnyoneResourceIpc(getAnimateAnyoneTemplateResourceService(), createAnimateAnyoneTemplateUpload({
      directory: join(getVideoToolDataDir(), 'tmp', 'animate-template-sources'),
      config: async () => (await readVideoToolData()).settings.objectStorage,
      storage: objectStorageService,
    }))
    klingElementIpcRegistered = true
  }
  configureOfficialAnimateAnyoneTemplates((id, receiptId, expected) => getAnimateAnyoneTemplateResourceService().resolveTemplateReceipt(id, receiptId, expected))
  configureOfficialKlingVideoElements((modelConfigId, receiptIds, expected) => getKlingElementResourceService().resolveElementReceipts(modelConfigId, receiptIds, expected))
  let imageArtifactStore: ImageArtifactStore | undefined
  let imageReferenceStagingService: ImageReferenceStagingService | undefined
  let imageProviderService: ImageProviderService | undefined
  let imageTaskEventBus: ImageTaskEventBus | undefined
  let imageTaskCoordinator: ImageTaskCoordinator | undefined
  const getImageArtifactStore = (): ImageArtifactStore => {
    imageArtifactStore ??= new ImageArtifactStore({
      directory: getGeneratedImageResultsDir(),
      download: remoteImageDownload,
    })
    return imageArtifactStore
  }
  const lookupImageArtifact = async (artifactId: string) =>
    lookupImageArtifactInVideoToolData(await getVideoToolDataStore().read(), artifactId)
  const resolveAuthoritativeImageAsset = createAuthoritativeImageAssetResolver({
    readData: readVideoToolData,
    lookupOwnedArtifact: lookupImageArtifact,
    isLocalAsset: (asset) => getAssetLibraryKind(asset) === 'local',
  })
  const imageGenerationComposition = createImageGenerationComposition({
    getHost: getGenerationRuntimeHost,
    legacyRuns: { getRun: (workflowId, runId) => getWorkflowRepository().getRun(workflowId, runId) },
    getWorkflow: getWorkflowWithModelConfigMigration,
    resolveAsset: resolveAuthoritativeImageAsset,
    resolveActiveText: async (workflowId, nodeId) =>
      (await getTextGenerationRuntime().getNodeView(workflowId, nodeId)).activeText,
    resolveRuntimeBinding: async (modelConfigId) => {
      const binding = await getMediaConfigurationV5Service().resolveRuntimeBinding(modelConfigId, 'image')
      providerGenerationAdapterRegistry.assertRuntimeBinding(binding, 'canvas')
      if (!isImageTaskRuntimeAdapterId(binding.adapterId) || binding.contractVersion !== 1) {
        throw Object.assign(new Error('Image model uses an unavailable provider adapter.'), {
          code: 'model_protocol_retired',
        })
      }
      return Object.freeze({
        modelConfigId: binding.modelConfigId,
        providerProfileId: binding.providerProfileId,
        providerConnectionId: binding.providerConnectionId,
        adapterId: binding.adapterId,
        contractVersion: 1 as const,
        upstreamModel: binding.upstreamModel,
        capabilityFingerprint: imageCapabilityFingerprint(binding.capabilitySchemaId, binding.capabilityValues),
        capabilities: binding.capabilityValues,
      })
    },
    runtimeV2Enabled: process.env.HOODMAGIC_GENERATION_IMAGE_V2 !== '0',
    dataDirectory: getVideoToolDataDir(),
    getRegistration: () => ({
      coordinator: getImageTaskCoordinator(),
      dataStore: getVideoToolDataStore(),
      readArtifact: (artifact) => getImageReferenceStagingService().readOwnedArtifact(artifact),
      downloadAsset: (url, signal) => remoteImageDownload(url, { signal }),
      staging: getImageReferenceStagingService(),
    }),
    getReferenceResolverOptions: () => ({
      dataStore: getVideoToolDataStore(),
      objectStorage: objectStorageService,
      probePublicUrl: externalNetworkTransport
        ? createWorkflowRemoteReferenceProbe({ networkTransport: externalNetworkTransport })
        : workflowRemoteReferenceProbe,
    }),
  })
  const getImageReferenceStagingService = (): ImageReferenceStagingService => {
    imageReferenceStagingService ??= new ImageReferenceStagingService({
      directory: getImageReferencesDir(),
      artifactDirectory: getGeneratedImageResultsDir(),
      additionalArtifactDirectories: [getLocalAssetResultsDir()],
      projectImportDirectory: join(getLocalAssetResultsDir(), 'project-imports'),
      readTasks: async () => (await getVideoToolDataStore().read()).imageTasks,
      readDraftReferenceIds: async () => (await getVideoToolDataStore().read()).workspaceItems.flatMap(item => item.kind === 'chat' ? (item.videoDraft?.composer?.image.references ?? []).filter(ref => ref.retention === 'chat_draft').map(ref => ref.referenceId) : []),
      lookupArtifact: lookupImageArtifact,
      readArtifact: async (artifact) => readFile(artifact.filePath),
    })
    return imageReferenceStagingService
  }
  const getImageProviderService = (): ImageProviderService => {
    imageProviderService ??= createMainCoreImageProviderService({
      dataStore: getVideoToolDataStore(),
      credentialStore: getImageCredentialStore(),
      resolveRuntimeBinding: (modelConfigId) =>
        getMediaConfigurationV5Service().resolveRuntimeBinding(modelConfigId, 'image'),
      generationAdapterRegistry: providerGenerationAdapterRegistry,
      providerFetch,
      resolveVideoInput: (id, receipt, expected, signal) => getGoogleImageVideoInputService().resolve(id,receipt,expected,signal),
      resolveElementReceipts: (id, ids, expected) => getKlingElementResourceService().resolveElementReceipts(id, ids, expected),
      uploadReferenceImages: createThirdPartyImageReferenceUpload({ directory: getImageReferencesDir, config: async () => (await readVideoToolData()).settings.objectStorage, storage: objectStorageService }),
      ...(imageExecutionTimeoutMs === undefined ? {} : { unifiedRequestExecutionTimeoutMs: imageExecutionTimeoutMs }),
    })
    return imageProviderService
  }
  const getImageTaskEventBus = (): ImageTaskEventBus => {
    if (!imageTaskEventBus) {
      imageTaskEventBus = new ImageTaskEventBus()
      if (onImageTaskEvent) imageTaskEventBus.subscribe(onImageTaskEvent)
    }
    return imageTaskEventBus
  }
  const getImageTaskCoordinator = (): ImageTaskCoordinator => {
    const providerService = getImageProviderService()
    imageTaskCoordinator ??= new ImageTaskCoordinator({
      dataStore: getVideoToolDataStore(),
      stagingService: getImageReferenceStagingService(),
      providerService,
      artifactStore: getImageArtifactStore(),
      eventBus: getImageTaskEventBus(),
      providerAdmission: mediaProviderAdmission,
    })
    activateImageProviderRuntimes(providerGenerationAdapterRegistry, 'chat', providerService)
    return imageTaskCoordinator
  }

  return {
    registerGoogleImageVideoIpcOnce,
    registerGoogleGroundedImageIpcOnce,
    getOpenAiConversationResourceService,
    registerOpenAiConversationIpcOnce,
    getKlingElementResourceService,
    getAnimateAnyoneTemplateResourceService,
    registerKlingElementIpcOnce,
    disposeImageTaskCoordinator: async (): Promise<void> => {
      groundedImageService?.dispose()
      await imageTaskCoordinator?.dispose()
    },
    getImageArtifactStore,
    getImageProviderService,
    getImageReferenceStagingService,
    getImageTaskCoordinator,
    getImageTaskEventBus,
    imageGenerationComposition,
    lookupImageArtifact,
    resolveAuthoritativeImageAsset,
  }
}
