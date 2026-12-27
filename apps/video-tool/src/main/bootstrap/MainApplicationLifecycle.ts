import type { GenerationStorageRuntime } from '../features/generation/sqlite/GenerationStorageRuntime'
import type { createWorkflowRuntimeMainComposition } from '../workflows/WorkflowRuntimeMainComposition'
import type { StartupRecoveryMode } from './CleanShutdownMarker'

type WorkflowRuntimeRegistration = ReturnType<typeof createWorkflowRuntimeMainComposition>

/**
 * Owns the ordered main-process startup and shutdown workflow.  It deliberately
 * receives application services as ports: this keeps Electron entry wiring from
 * becoming the owner of recovery details, while preserving the established
 * recovery order and failure cleanup semantics.
 */
export const createMainApplicationLifecycle = (dependencies: {
  ensureDataDir(): Promise<void>
  beginShutdownTracking(): Promise<StartupRecoveryMode>
  initializeObservability(): Promise<void>
  initializeGenerationStorage(): Promise<GenerationStorageRuntime>
  setGenerationStorageRuntime(runtime: GenerationStorageRuntime): void
  markIntegrityChecked(): void
  recoverPendingCleanups(): Promise<void>
  recoverImageRuntime(): Promise<void>
  recoverPersistedPromotions(): Promise<void>
  recoverWorkflowRuns(): Promise<void>
  initializeTextRuntime(): void
  initializeAudioRuntime(): void
  registerImageGenerationRuntime(): void
  registerVideoGenerationRuntime(): void
  synchronizeExistingProviderModels?(): Promise<void>
  initializeAssetPromotion(): void
  recoverDurableGeneration(recoveryMode: StartupRecoveryMode): Promise<void>
  markRecoveryCompleted(): void
  logRecoveryCompleted(): Promise<void>
  subscribeImageRuntime(): void
  registerIpc(): void | Promise<void>
  registerDiagnosticsIpc(): void
  clearApplicationMenu(): void
  createWindow(): Promise<void>
  startPolling(): void
  recoverLocalVideoResults(): Promise<void>
  onActivate(listener: () => void): void
  getWindowCount(): number
  markRecoveryFailed(): void
  logRecoveryFailed(error: unknown): Promise<void>
  logLocalVideoRecoveryFailure(error: unknown): Promise<void>
  getWorkflowRuntimeRegistration(): WorkflowRuntimeRegistration | undefined
  clearWorkflowRuntimeRegistration(): void
  disposeImageRuntime(): Promise<void>
  disposeGenerationRuntime(): Promise<void>
  clearGenerationRuntime(): void
}): (() => Promise<void>) => {
  return async () => {
    try {
      await dependencies.ensureDataDir()
      const recoveryMode = await dependencies.beginShutdownTracking()
      await dependencies.initializeObservability()
      dependencies.setGenerationStorageRuntime(await dependencies.initializeGenerationStorage())
      dependencies.markIntegrityChecked()
      await dependencies.recoverPendingCleanups()
      await dependencies.recoverImageRuntime()
      await dependencies.recoverPersistedPromotions()
      await dependencies.recoverWorkflowRuns()
      dependencies.initializeTextRuntime()
      dependencies.initializeAudioRuntime()
      dependencies.registerImageGenerationRuntime()
      dependencies.registerVideoGenerationRuntime()
      void Promise.resolve()
        .then(() => dependencies.synchronizeExistingProviderModels?.())
        .catch(() => {
          // Discovery refresh is optional at boot; Canvas and Chat IPC must remain available.
          console.error('[video-tool] initial provider model synchronization failed')
        })
      dependencies.initializeAssetPromotion()
      await dependencies.recoverDurableGeneration(recoveryMode)
      dependencies.markRecoveryCompleted()
      await dependencies.logRecoveryCompleted()
      dependencies.subscribeImageRuntime()
      await dependencies.registerIpc()
      dependencies.registerDiagnosticsIpc()
      dependencies.clearApplicationMenu()
      await dependencies.createWindow()
      dependencies.startPolling()
      void dependencies.recoverLocalVideoResults().catch(async (error: unknown) => {
        try {
          await dependencies.logLocalVideoRecoveryFailure(error)
        } catch {
          console.error('[video-tool observability] local video recovery failure log failed')
        }
      })

      dependencies.onActivate(() => {
        if (dependencies.getWindowCount() === 0) {
          void dependencies.createWindow()
        }
      })
    } catch (error) {
      dependencies.markRecoveryFailed()
      try {
        await dependencies.logRecoveryFailed(error)
      } catch {
        console.error('[video-tool observability] startup failure log failed')
      }
      for (const cleanup of [
        () => dependencies.getWorkflowRuntimeRegistration()?.dispose(),
        () => dependencies.clearWorkflowRuntimeRegistration(),
        () => dependencies.disposeImageRuntime(),
        () => dependencies.disposeGenerationRuntime(),
        () => dependencies.clearGenerationRuntime(),
      ]) {
        try { await cleanup() } catch {
          console.error('[video-tool startup] a partial runtime could not be fully disposed')
        }
      }
      throw error
    }
  }
}
