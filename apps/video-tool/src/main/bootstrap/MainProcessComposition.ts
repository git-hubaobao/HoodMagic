import { createStartupRecoveryWindow } from './StartupRecoveryWindow'
import { StartupBackupRestore } from './StartupBackupRestore'
import { prepareAllWindowsForClose } from '../security/ElectronWindowCloseBarrier'
import { isDirectorRenderWebContents } from '../workbench/director/DirectorFrameProtocol'
import { createMediaSessionMainSenderTrust } from '../media/windows/MediaSessionSenderTrust'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, Menu } from 'electron'
import { initializeGenerationStorage } from '../features/generation/sqlite/GenerationStorageRuntime'
import { recoverImageRuntime } from '../images/ImageRuntimeLifecycle'
import { createElectronMainWindow } from '../security/ElectronMainWindow'
import { createBeforeQuitHandler } from '../workflows/WorkflowRuntimeMainComposition'
import {
  installTrustedRendererIpcHandlers,
} from '../workflows/WorkflowRuntimeSenderTrust'
import { CleanShutdownMarker } from './CleanShutdownMarker'
import { createMainApplicationLifecycle } from './MainApplicationLifecycle'
import { createMainCoreRuntime, type MainCoreRuntime } from './MainCoreRuntime'
import { createMainIpcComposition } from './MainIpcComposition'
import { createMainWorkflowRuntime, type MainWorkflowRuntime } from './MainWorkflowRuntime'

export const startHoodMagicMainProcess = (mainModuleDirectory: string): void => {
  const hasSingleInstanceLock = app.requestSingleInstanceLock()
  if (!hasSingleInstanceLock) {
    app.quit()
    return
  }

  let core: MainCoreRuntime
  let workflows: MainWorkflowRuntime
  workflows = createMainWorkflowRuntime(() => core)
  core = createMainCoreRuntime({
    mainModuleDirectory,
    getGenerationRuntimeHost: workflows.getGenerationRuntimeHost,
    getWorkflowRepository: workflows.getWorkflowRepository,
    getCanvasLocalMedia: workflows.getCanvasLocalMedia,
    getTextGenerationRuntime: workflows.getTextGenerationRuntime,
  })
  const isTrustedWorkflowRuntimeSender = createMediaSessionMainSenderTrust({
    ...(process.env.ELECTRON_RENDERER_URL ? { developmentRendererUrl: process.env.ELECTRON_RENDERER_URL } : {}),
    packagedRendererPath: join(mainModuleDirectory, '../renderer/index.html'),
    isApplicationWebContents: (sender) =>
      !isDirectorRenderWebContents(sender.id) && BrowserWindow.getAllWindows().some((window) =>
        !window.isDestroyed() && !window.webContents.isDestroyed() && window.webContents === sender),
  })
  installTrustedRendererIpcHandlers(ipcMain, (event, channel) =>
    isTrustedWorkflowRuntimeSender({
      sender: event.sender,
      ...(event.senderFrame ? { senderFrame: event.senderFrame } : {}),
    }),
  )
  const ipc = createMainIpcComposition({
    core,
    workflows,
    mainModuleDirectory,
    isTrustedRenderer: isTrustedWorkflowRuntimeSender,
  })
  const shutdownMarker = new CleanShutdownMarker({ dataDirectory: core.getVideoToolDataDir() })

  const createWindow = async (): Promise<void> =>
    createElectronMainWindow({
      mainModuleDirectory,
      appearanceTheme: (await core.readVideoToolData()).settings.appearanceTheme ?? 'dark',
      canFullscreenVideoPreview: ipc.canFullscreenVideoPreview,
      ...(process.env.ELECTRON_RENDERER_URL ? { developmentRendererUrl: process.env.ELECTRON_RENDERER_URL } : {}),
    })
  const startMainApplication = createMainApplicationLifecycle({
    ensureDataDir: async () => {
      await core.ensureDataDir()
      await new StartupBackupRestore(core.getVideoToolDataDir()).recoverInterrupted()
    },
    beginShutdownTracking: () => shutdownMarker.beginStartup(),
    initializeObservability: () => core.getObservabilityComposition().initialize(),
    initializeGenerationStorage: () => initializeGenerationStorage(core.getVideoToolDataDir()),
    setGenerationStorageRuntime: core.setGenerationStorageRuntime,
    markIntegrityChecked: core.markIntegrityChecked,
    recoverPendingCleanups: async () => {
      const storage = core.getGenerationStorageRuntime()
      if (storage.writable && storage.workbenchStore) {
        await core.getWorkbenchLibraryService().initialize()
        await core.getWorkbenchProjectRuntime().transfers.initialize()
        await core.getDirectorRuntime().initialize()
      }
      await workflows.getProjectCleanupCoordinator().recoverPendingCleanups()
    },
    recoverImageRuntime: () =>
      recoverImageRuntime({
        readDataStrict: () => core.getVideoToolDataStore().readStrict(),
        recoverArtifacts: (artifacts) => core.getImageArtifactStore().recover(artifacts),
        recoverStaging: () => core.getImageReferenceStagingService().recover(),
        recoverTasks: () => core.getImageTaskCoordinator().recover(),
        registerProtocol: core.registerArtifactProtocolsOnce,
        registerIpc: core.registerImageIpcOnce,
        dispose: () => core.getImageRuntimeLifecycle().dispose(),
      }),
    recoverPersistedPromotions: () => core.getImageArtifactReferenceResolver().recoverPersistedPromotions(),
    recoverWorkflowRuns: async () => {
      await workflows.getWorkflowRunner().recoverPersistedRuns()
    },
    initializeTextRuntime: workflows.getTextGenerationRuntime,
    initializeAudioRuntime: core.getAudioGenerationRuntime,
    registerImageGenerationRuntime: core.registerImageGenerationRuntimeOnce,
    registerVideoGenerationRuntime: core.registerVideoGenerationRuntimeOnce,
    synchronizeExistingProviderModels: core.synchronizeExistingProviderModels,
    initializeAssetPromotion: core.assetPromotionLifecycle.initialize,
    recoverDurableGeneration: async (recoveryMode) => {
      if (core.getGenerationStorageRuntime().writable) {
        // Snapshot validators must be sealed together with executors, before recovery.
        ipc.initializeStoryboardExecution()
        const recovered = await workflows
          .getGenerationRuntimeHost()
          .recoverOnStartup({ strict: recoveryMode === 'strict' })
        core.getObservabilityComposition().metrics.recordRecovery({
          scanned: recovered.length,
          resumed: recovered.filter((result) => result.scheduled).length,
          unknownOutcome: recovered.filter((result) => result.action === 'inspect_unknown_submission').length,
        })
      }
    },
    markRecoveryCompleted: core.markRecoveryCompleted,
    logRecoveryCompleted: async () => {
      await core.getObservabilityComposition().logRecoveryCompleted()
    },
    subscribeImageRuntime: () => core.getImageRuntimeLifecycle().subscribe(),
    registerIpc: ipc.registerIpc,
    registerDiagnosticsIpc: () => core.getObservabilityComposition().registerIpc(),
    clearApplicationMenu: () => Menu.setApplicationMenu(null),
    createWindow,
    startPolling: core.startPolling,
    recoverLocalVideoResults: () => core.getVideoTaskCoordinator().recoverLocalResults(),
    onActivate: (listener) => app.on('activate', listener),
    getWindowCount: () => BrowserWindow.getAllWindows().filter((window) => !isDirectorRenderWebContents(window.webContents.id)).length,
    markRecoveryFailed: core.markRecoveryFailed,
    logRecoveryFailed: core.logRecoveryFailed,
    logLocalVideoRecoveryFailure: async (error) => {
      await core.getObservabilityComposition().logLocalVideoRecoveryFailure(error)
    },
    getWorkflowRuntimeRegistration: ipc.getWorkflowRuntimeRegistration,
    clearWorkflowRuntimeRegistration: ipc.clearWorkflowRuntimeRegistration,
    disposeImageRuntime: () => core.getImageRuntimeLifecycle().dispose(),
    disposeGenerationRuntime: async () => {
      await ipc.disposeChatResultCanvasTransfer()
      await core.disposeDirector()
      await core.disposeChatAudio()
      await core.quiesceWorkbenchLibrary()
      await workflows.disposeGenerationRuntime()
      await core.disposeGenerationStorage()
    },
    clearGenerationRuntime: () => {
      workflows.clearGenerationRuntime()
      core.setGenerationStorageRuntime(undefined)
    },
  })

  let startupFailed = false
  app.on('second-instance', () => {
    const main = BrowserWindow.getAllWindows().find(window =>
      !window.isDestroyed() && !isDirectorRenderWebContents(window.webContents.id),
    )
    if (!main) return
    if (main.isMinimized()) main.restore()
    main.show()
    main.focus()
  })
  void app.whenReady().then(startMainApplication).catch(async (error: unknown) => {
    startupFailed = true
    try {
      await createStartupRecoveryWindow({ mainModuleDirectory, dataDirectory: core.getVideoToolDataDir(), error })
    } catch {
      await dialog.showMessageBox({ type: 'error', title: 'HoodMagic', message: '\u542f\u52a8\u6062\u590d\u7a97\u53e3\u65e0\u6cd5\u6253\u5f00\u3002\u539f\u6570\u636e\u5df2\u4fdd\u7559\uff0c\u8bf7\u91cd\u65b0\u542f\u52a8\u540e\u68c0\u67e5\u672c\u673a\u65e5\u5fd7\u3002' }).catch(() => {})
      app.quit()
    }
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
  const beforeQuit = createBeforeQuitHandler({
    clearPolling: core.clearPolling,
    disposeWorkflowRuntime: ipc.disposeWorkflowRuntime,
    disposeGenerationRuntime: async () => {
      await ipc.disposeChatResultCanvasTransfer()
      await core.disposeDirector()
      await core.disposeChatAudio()
      await core.quiesceWorkbenchLibrary()
      const generationShutdown = await workflows.disposeGenerationRuntime()
      await core.disposeGenerationStorage()
      return generationShutdown
    },
    disposeImageRuntime: () => core.getImageRuntimeLifecycle().dispose(),
    disposeWorkflowRunner: workflows.disposeWorkflowRunner,
    markCleanShutdown: async () => {
      await shutdownMarker.markClean()
    },
    reportCleanShutdownMarkerFailure: async (error) => {
      await core.getObservabilityComposition().logger.write({
        level: 'warn',
        component: 'generation-runtime',
        event: 'clean_shutdown_marker_write_failed',
        errorCode: 'clean_shutdown_marker_write_failed',
        fields: { error },
      })
    },
    disposeObservability: core.disposeObservability,
    quit: () => app.quit(),
  })
  let windowWritesConfirmed = false
  let preparingWindows = false
  app.on('before-quit', (event) => {
    // Failed startup has already disposed its partial runtime. Do not reopen lazy
    // repositories or mark this failed recovery as a clean application shutdown.
    if (startupFailed) return
    if (windowWritesConfirmed) {
      void beforeQuit(event)
      return
    }
    event.preventDefault()
    if (preparingWindows) return
    preparingWindows = true
    void prepareAllWindowsForClose().then(async (allowed) => {
      if (!allowed) return
      windowWritesConfirmed = true
      await beforeQuit({ preventDefault() {} })
    }).catch(() => {
      console.error('[video-tool shutdown] pending document writes could not be confirmed.')
    }).finally(() => { preparingWindows = false })
  })
}
