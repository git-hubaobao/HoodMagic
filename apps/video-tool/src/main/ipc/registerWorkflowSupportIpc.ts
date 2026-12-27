import type { LogRecordInput } from '../observability/StructuredLogRecord'
import type { ImageReferenceStagingService } from '../images/imageReferenceStagingService'
import type { CanvasCommandEnvelope } from '@hoodmagic/video-core'
import type { AudioAssetAdoptionMaterializer } from '../features/generation/audio/AudioAssetAdoptionMaterializer'
import { createMainCanvasAssetAdoptionService } from '../features/generation/canvas/CanvasAssetAdoptionService'
import type { CanvasAssetIntegrityResolver } from '../features/generation/canvas/CanvasAssetIntegrityResolver'
import type { CanvasAssetVerifiedFactsStore } from '../features/generation/canvas/CanvasAssetVerifiedFacts'
import type { GenerationRuntimeHost } from '../features/generation/GenerationRuntimeHost'
import { CanvasTextDocumentSaveService } from '../workflows/CanvasTextDocumentSaveService'
import { CreateCanvasGenerationNodeFromMaterial } from '../workflows/CreateCanvasGenerationNodeFromMaterial'
import { LEGACY_GENERATION_WRITE_POLICY } from '../workflows/legacyGenerationWritePolicy'
import {
  atomicPublishTextIfAbsent,
  atomicWriteText,
  BrowserWindow,
  dialog,
  formatUsageCsv,
  ipcMain,
  join,
  randomUUID,
  readFile,
  registerPromptTemplateIpc,
  registerTextLibraryIpc,
  registerUsageExportIpc,
  registerWorkflowIpc,
  registerWorkspaceIpc,
  writeFile,
} from './WorkflowSupportInfrastructure'
import {
  createWorkflowRuntimeMainComposition,
  type GenerationStorageRuntime,
  type ProjectCleanupCoordinator,
  type VideoToolDataStore,
  type WorkflowEvent,
  type WorkflowRepository,
  type WorkflowRunner,
  type WorkflowRuntimeMainCompositionOptions,
} from './WorkflowSupportTypes'

type WorkflowRuntimeRegistration = ReturnType<typeof createWorkflowRuntimeMainComposition>

/** Registers workflow, workspace, template, and usage-export IPC as one support boundary. */
export const registerWorkflowSupportIpc = (dependencies: {
  createFileBoard?: (title: string) => Promise<import('@hoodmagic/storage').VideoToolData>
  writeCanvasSaveDiagnostic?: (record: LogRecordInput) => Promise<unknown>
  imageReferenceStagingService: ImageReferenceStagingService
  dataStore: VideoToolDataStore
  workflowRepository: WorkflowRepository
  workflowRunner: WorkflowRunner
  validateInsertedImageArtifacts: (command: CanvasCommandEnvelope) => Promise<void>
  getGenerationRuntimeHost(): GenerationRuntimeHost
  canvasAssetFacts: CanvasAssetVerifiedFactsStore
  canvasAssetIntegrityResolver: CanvasAssetIntegrityResolver
  audioAssetAdoptionMaterializer: AudioAssetAdoptionMaterializer
  generationReadModel: GenerationStorageRuntime['readModel']
  mainModuleDirectory: string
  getProjectCleanupCoordinator(): ProjectCleanupCoordinator
  publish(event: WorkflowEvent): void
  getWorkflowRuntimeRegistration(): WorkflowRuntimeRegistration | undefined
  setWorkflowRuntimeRegistration(registration: WorkflowRuntimeRegistration): void
}): void => {
  const ipcAdapter = {
    handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
      ipcMain.handle(channel, (event, ...args) => handler(event, ...args))
    },
  } as Parameters<typeof registerWorkflowIpc>[0]

  const textDocumentSaves = new CanvasTextDocumentSaveService({
    workflows: dependencies.workflowRepository,
    generationHost: dependencies.getGenerationRuntimeHost(),
  })
  registerWorkflowIpc(ipcAdapter, {
    ...(dependencies.writeCanvasSaveDiagnostic ? { writeDiagnostic: dependencies.writeCanvasSaveDiagnostic } : {}),
    repository: dependencies.workflowRepository,
    runner: dependencies.workflowRunner,
    validateInsertedImageArtifacts: dependencies.validateInsertedImageArtifacts,
    applyTextDocumentCommand: (command) => textDocumentSaves.apply(command),
    getCanvasWorkflowOwner: (itemId) => dependencies.dataStore.getCanvasWorkflowOwner(itemId),
    getLegacyPrimaryWorkflowOwner: (projectId) => dependencies.dataStore.getLegacyPrimaryWorkflowOwner(projectId),
    legacyVideoWritesEnabled: LEGACY_GENERATION_WRITE_POLICY.legacyVideoWritesEnabled,
    createCanvasGenerationNodeFromMaterial: new CreateCanvasGenerationNodeFromMaterial({
      getAsset: async (assetId) =>
        (await dependencies.dataStore.readStrict()).assetCache.items.find((asset) => asset.id === assetId),
      getTextLibraryItem: async (textItemId) =>
        (await dependencies.dataStore.readStrict()).textLibraryItems?.find((item) => item.id === textItemId),
      getWorkflow: (workflowId) => dependencies.workflowRepository.getWorkflow(workflowId),
      applyCanvasCommand: (command) => dependencies.workflowRepository.applyCanvasCommand(command),
      assetAdoption: createMainCanvasAssetAdoptionService({
        assets: {
          getAsset: async (assetId) => {
            const asset = (await dependencies.dataStore.readStrict()).assetCache.items.find(
              (item) => item.id === assetId,
            )
            if (!asset) throw new Error('Canvas asset was not found.')
            return asset
          },
          persistVerifiedFacts: dependencies.canvasAssetFacts.persistVerifiedFacts,
        },
        assetIntegrityResolver: dependencies.canvasAssetIntegrityResolver,
        audioAssetAdoptionMaterializer: dependencies.audioAssetAdoptionMaterializer,
        generationHost: dependencies.getGenerationRuntimeHost(),
        workflows: dependencies.workflowRepository,
      }),
    }),
    publish: dependencies.publish,
  })

  if (!dependencies.getWorkflowRuntimeRegistration()) {
    dependencies.setWorkflowRuntimeRegistration(
      createWorkflowRuntimeMainComposition({
        ipcMain: ipcMain as WorkflowRuntimeMainCompositionOptions['ipcMain'],
        workflowRepository: dependencies.workflowRepository,
        generationReadModel: dependencies.generationReadModel,
        ...(process.env.ELECTRON_RENDERER_URL ? { developmentRendererUrl: process.env.ELECTRON_RENDERER_URL } : {}),
        packagedRendererPath: join(dependencies.mainModuleDirectory, '../renderer/index.html'),
        isApplicationWebContents: (sender) =>
          BrowserWindow.getAllWindows().some((window) => window.webContents.id === sender.id),
        onFailure: (failure) =>
          console.error(`[video-tool main] workflow runtime ${failure.code}: ${failure.workflowId}`),
      }),
    )
  }

  registerWorkspaceIpc(ipcAdapter, {
    ...(dependencies.createFileBoard ? { createFileBoard: dependencies.createFileBoard } : {}),
    dataStore: dependencies.dataStore,
    draftReferences: dependencies.imageReferenceStagingService,
    deleteItem: (itemId) => dependencies.getProjectCleanupCoordinator().deleteWorkspaceItem(itemId),
  })

  registerPromptTemplateIpc(ipcAdapter, {
    dataStore: dependencies.dataStore,
    showOpenDialog: (options) => dialog.showOpenDialog(options),
    showSaveDialog: (options) => dialog.showSaveDialog(options),
    readTextFile: (path) => readFile(path, 'utf8'),
    writeTextFile: (path, content) => writeFile(path, content, 'utf8'),
    now: () => new Date().toISOString(),
    createId: (prefix) => `${prefix}-${randomUUID()}`,
  })

  registerTextLibraryIpc(ipcAdapter, {
    dataStore: dependencies.dataStore,
    showSaveDialog: (options) => dialog.showSaveDialog(options),
    confirmOverwrite: async () => {
      const result = await dialog.showMessageBox({
        type: 'warning',
        buttons: ['瑕嗙洊', '鍙栨秷'],
        defaultId: 1,
        cancelId: 1,
        message: '鎵€閫夋枃浠跺凡瀛樺湪锛屾槸鍚﹁鐩栵紵',
      })
      return result.response === 0
    },
    publishTextIfAbsent: atomicPublishTextIfAbsent,
    writeText: atomicWriteText,
    now: () => new Date().toISOString(),
    createId: () => `text-library-${randomUUID()}`,
  })

  registerUsageExportIpc(ipcAdapter, {
    dataStore: dependencies.dataStore,
    formatCsv: formatUsageCsv,
    showSaveDialog: (options) => dialog.showSaveDialog(options),
    confirmOverwrite: async () => {
      const result = await dialog.showMessageBox({
        type: 'warning',
        buttons: ['覆盖', '取消'],
        defaultId: 1,
        cancelId: 1,
        message: '所选文件已存在，是否覆盖？',
      })
      return result.response === 0
    },
    publishTextIfAbsent: atomicPublishTextIfAbsent,
    writeText: atomicWriteText,
    now: () => new Date(),
  })
}
