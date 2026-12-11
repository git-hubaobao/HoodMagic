import { release } from 'node:os'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import type { ProviderConfigurationV5RuntimeCatalogPublicDto } from '../media/mediaConfigurationV5Service'
import { createWorkflowRuntimeSenderTrustPolicy } from '../workflows/WorkflowRuntimeSenderTrust'
import { CrashMarkerWriter } from './CrashMarkerWriter'
import { type DiagnosticsRuntimeStatus, DiagnosticsService } from './DiagnosticsService'
import { redactSensitiveValue } from './ObservabilityRedaction'
import { RuntimeMetrics, type RuntimeRegistryMetrics } from './RuntimeMetrics'
import { registerDiagnosticsIpc } from './registerDiagnosticsIpc'
import { StructuredJsonlLogger } from './StructuredJsonlLogger'

export type ObservabilityMainCompositionOptions = Readonly<{
  dataDirectory: string
  mainModuleDirectory: string
  providerContractVersion: string
  developmentRendererUrl?: string
  getAudioDiagnostics?: () => Promise<readonly unknown[]>
  getRuntimeStatus: () => DiagnosticsRuntimeStatus
  getRegistryMetrics?: () => RuntimeRegistryMetrics | undefined
  getRuntimeCatalog: () => Promise<ProviderConfigurationV5RuntimeCatalogPublicDto>
}>

export const createObservabilityMainComposition = (options: ObservabilityMainCompositionOptions) => {
  const logsDirectory = join(options.dataDirectory, 'diagnostics', 'logs')
  const crashMarkerPath = join(options.dataDirectory, 'diagnostics', 'crash-marker.json')
  const logger = new StructuredJsonlLogger({
    directory: logsDirectory,
    baseName: 'hoodmagic',
    maxFileBytes: 10 * 1_024 * 1_024,
    maxTotalBytes: 100 * 1_024 * 1_024,
    maxFiles: 32,
    retentionDays: 7,
  })
  const crashMarkerWriter = new CrashMarkerWriter({ markerPath: crashMarkerPath })
  const metrics = new RuntimeMetrics({
    ...(options.getRegistryMetrics ? { getRegistryMetrics: options.getRegistryMetrics } : {}),
  })
  const logFailure = (context: string, error: unknown): void => {
    console.error(`[video-tool observability] ${context}`, redactSensitiveValue(error))
  }
  const writeCrash = (kind: 'uncaught_exception' | 'unhandled_rejection', reason: unknown): void => {
    try {
      crashMarkerWriter.write({ processType: 'main', kind, component: 'electron-main', reason })
    } catch (error) {
      logFailure('crash marker write failed', error)
    }
    void logger
      .write({
        level: 'error',
        component: 'electron-main',
        event: kind,
        errorCode: 'main_process_crash',
        fields: { reason },
      })
      .catch((error) => logFailure('crash log write failed', error))
  }
  const onUncaughtException = (error: Error): void => writeCrash('uncaught_exception', error)
  const onUnhandledRejection = (reason: unknown): void => {
    writeCrash('unhandled_rejection', reason)
    // Preserve Node's default fatal semantics after synchronously persisting the crash marker.
    process.removeListener('unhandledRejection', onUnhandledRejection)
    const error = reason instanceof Error ? reason : new Error('Unhandled promise rejection.', { cause: reason })
    setImmediate(() => {
      throw error
    })
  }
  let ipcRegistration: Readonly<{ dispose: () => void }> | undefined
  let processHandlersInstalled = false

  const service = new DiagnosticsService({
    application: { version: app.getVersion(), packaged: app.isPackaged },
    system: { platform: process.platform, release: release(), arch: process.arch },
    providerContractVersion: options.providerContractVersion,
    dataDirectory: options.dataDirectory,
    logsDirectory,
    crashMarkerPath,
    logger,
    crashMarkerWriter,
    getRuntimeStatus: options.getRuntimeStatus,
    ...(options.getAudioDiagnostics ? { getAudioDiagnostics: options.getAudioDiagnostics } : {}),
    runtimeMetrics: metrics,
    getProviderStatuses: async () => {
      const catalog = await options.getRuntimeCatalog()
      return catalog.providerProfiles.map((profile) => {
        const connections = catalog.providerConnections.filter(
          (connection) => connection.providerProfileId === profile.id,
        )
        const configured = connections.some(
          (connection) => connection.credential.complete && connection.credential.usable,
        )
        return {
          providerId: profile.id,
          name: profile.name,
          enabled: profile.enabled,
          credentialStatus: configured ? 'configured' : 'missing',
          modelCount: catalog.mediaModelConfigs.filter((model) =>
            connections.some((connection) => connection.id === model.providerConnectionId),
          ).length,
        }
      })
    },
    confirmExport: async () => {
      const result = await dialog.showMessageBox({
        type: 'info',
        buttons: ['导出脱敏诊断包', '取消'],
        defaultId: 1,
        cancelId: 1,
        message: '诊断包不包含提示词、媒体内容或凭证。是否继续？',
        detail: '导出前会再次执行隐私扫描；发现敏感内容时导出会失败。',
      })
      return result.response === 0
    },
    chooseExportPath: async () => {
      const result = await dialog.showSaveDialog({
        title: '导出 HoodMagic 脱敏诊断包',
        defaultPath: join(app.getPath('documents'), `HoodMagic-diagnostics-${new Date().toISOString().slice(0, 10)}`),
        buttonLabel: '导出',
      })
      return result.canceled ? undefined : result.filePath
    },
  })

  return Object.freeze({
    logger,
    metrics,
    service,
    initialize: async (): Promise<void> => {
      if (!processHandlersInstalled) {
        process.on('uncaughtExceptionMonitor', onUncaughtException)
        process.on('unhandledRejection', onUnhandledRejection)
        processHandlersInstalled = true
      }
      await logger.write({
        level: 'info',
        component: 'electron-main',
        event: 'application_starting',
        fields: { packaged: app.isPackaged, platform: process.platform, arch: process.arch },
      })
    },
    registerIpc: (): void => {
      if (ipcRegistration) return
      const isTrustedSender = createWorkflowRuntimeSenderTrustPolicy({
        ...(options.developmentRendererUrl ? { developmentRendererUrl: options.developmentRendererUrl } : {}),
        packagedRendererPath: join(options.mainModuleDirectory, '../renderer/index.html'),
        isApplicationWebContents: (sender) =>
          BrowserWindow.getAllWindows().some((window) => window.webContents.id === sender.id),
      })
      ipcRegistration = registerDiagnosticsIpc(
        {
          handle: (channel, handler) => ipcMain.handle(channel, (event, ...args) => handler(event, ...args)),
          removeHandler: (channel) => ipcMain.removeHandler(channel),
        },
        service,
        isTrustedSender,
      )
    },
    logRecoveryCompleted: (): Promise<unknown> =>
      logger.write({ level: 'info', component: 'generation-runtime', event: 'startup_recovery_completed' }),
    logRecoveryFailed: async (error: unknown): Promise<unknown> => {
      metrics.recordRecovery({ unknownOutcome: 1 })
      return logger.write({
        level: 'error',
        component: 'generation-runtime',
        event: 'startup_recovery_failed',
        errorCode: 'startup_recovery_failed',
        fields: { error },
      })
    },
    logLocalVideoRecoveryFailure: async (error: unknown): Promise<unknown> => {
      metrics.recordRecovery({ unknownOutcome: 1 })
      return logger.write({
        level: 'warn',
        component: 'video-runtime',
        event: 'local_video_recovery_failed',
        errorCode: 'local_video_recovery_failed',
        fields: { error },
      })
    },
    flush: (): Promise<void> => logger.flush(),
    dispose: (): void => {
      ipcRegistration?.dispose()
      ipcRegistration = undefined
      if (processHandlersInstalled) {
        process.removeListener('uncaughtExceptionMonitor', onUncaughtException)
        process.removeListener('unhandledRejection', onUnhandledRejection)
        processHandlersInstalled = false
      }
    },
  })
}
