import { describe, expect, it, vi } from 'vitest'

import { createMainApplicationLifecycle } from './MainApplicationLifecycle'

describe('MainApplicationLifecycle', () => {
  it('runs recovery before IPC/window creation and keeps local result recovery non-blocking', async () => {
    const calls: string[] = []
    const localVideoRecoveryError = new Error('local video recovery failed')
    const logLocalVideoRecoveryFailure = vi.fn(async () => {
      calls.push('local-video-recovery-log')
    })
    const lifecycle = createMainApplicationLifecycle({
      ensureDataDir: async () => {
        calls.push('data')
      },
      beginShutdownTracking: async () => {
        calls.push('shutdown-marker')
        return 'strict'
      },
      initializeObservability: async () => {
        calls.push('observability')
      },
      initializeGenerationStorage: async () => ({ writable: true }) as never,
      setGenerationStorageRuntime: () => calls.push('storage'),
      markIntegrityChecked: () => calls.push('integrity'),
      recoverPendingCleanups: async () => {
        calls.push('cleanup')
      },
      recoverImageRuntime: async () => {
        calls.push('image')
      },
      recoverPersistedPromotions: async () => {
        calls.push('promotions')
      },
      recoverWorkflowRuns: async () => {
        calls.push('workflow')
      },
      initializeTextRuntime: () => calls.push('text'),
      initializeAudioRuntime: () => calls.push('audio'),
      registerImageGenerationRuntime: () => calls.push('image-runtime'),
      registerVideoGenerationRuntime: () => calls.push('video-runtime'),
      synchronizeExistingProviderModels: async () => {
        calls.push('provider-model-sync')
      },
      initializeAssetPromotion: () => calls.push('promotion-runtime'),
      recoverDurableGeneration: async (recoveryMode) => {
        calls.push(`durable:${recoveryMode}`)
      },
      markRecoveryCompleted: () => calls.push('complete'),
      logRecoveryCompleted: async () => {
        calls.push('recovery-log')
      },
      subscribeImageRuntime: () => calls.push('subscribe'),
      registerIpc: async () => {
        calls.push('ipc')
      },
      registerDiagnosticsIpc: () => calls.push('diagnostics-ipc'),
      clearApplicationMenu: () => calls.push('menu'),
      createWindow: async () => {
        calls.push('window')
      },
      startPolling: () => calls.push('poll'),
      recoverLocalVideoResults: async () => {
        calls.push('local-results')
        throw localVideoRecoveryError
      },
      onActivate: () => calls.push('activate-listener'),
      getWindowCount: () => 1,
      markRecoveryFailed: vi.fn(),
      logRecoveryFailed: vi.fn(),
      logLocalVideoRecoveryFailure,
      getWorkflowRuntimeRegistration: () => undefined,
      clearWorkflowRuntimeRegistration: vi.fn(),
      disposeImageRuntime: vi.fn(async () => undefined),
      disposeGenerationRuntime: vi.fn(async () => undefined),
      clearGenerationRuntime: vi.fn(),
    })

    await lifecycle()
    await vi.waitFor(() => expect(logLocalVideoRecoveryFailure).toHaveBeenCalledWith(localVideoRecoveryError))

    expect(calls).toEqual([
      'data',
      'shutdown-marker',
      'observability',
      'storage',
      'integrity',
      'cleanup',
      'image',
      'promotions',
      'workflow',
      'text',
      'audio',
      'image-runtime',
      'video-runtime',
      'promotion-runtime',
      'durable:strict',
      'provider-model-sync',
      'complete',
      'recovery-log',
      'subscribe',
      'ipc',
      'diagnostics-ipc',
      'menu',
      'window',
      'poll',
      'local-results',
      'activate-listener',
      'local-video-recovery-log',
    ])
  })

  it('contains a local video recovery logging failure without leaking raw details or interrupting startup', async () => {
    const localVideoRecoveryError = new Error('local video recovery failed')
    const localVideoRecoveryLogError = new Error('diagnostic-secret=must-not-reach-console')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const lifecycle = createMainApplicationLifecycle({
      ensureDataDir: vi.fn(async () => undefined),
      beginShutdownTracking: vi.fn(async () => 'normal' as const),
      initializeObservability: vi.fn(async () => undefined),
      initializeGenerationStorage: vi.fn(async () => ({ writable: true }) as never),
      setGenerationStorageRuntime: vi.fn(),
      markIntegrityChecked: vi.fn(),
      recoverPendingCleanups: vi.fn(async () => undefined),
      recoverImageRuntime: vi.fn(async () => undefined),
      recoverPersistedPromotions: vi.fn(async () => undefined),
      recoverWorkflowRuns: vi.fn(async () => undefined),
      initializeTextRuntime: vi.fn(),
      initializeAudioRuntime: vi.fn(),
      registerImageGenerationRuntime: vi.fn(),
      registerVideoGenerationRuntime: vi.fn(),
      synchronizeExistingProviderModels: vi.fn(async () => undefined),
      initializeAssetPromotion: vi.fn(),
      recoverDurableGeneration: vi.fn(async () => undefined),
      markRecoveryCompleted: vi.fn(),
      logRecoveryCompleted: vi.fn(async () => undefined),
      subscribeImageRuntime: vi.fn(),
      registerIpc: vi.fn(),
      registerDiagnosticsIpc: vi.fn(),
      clearApplicationMenu: vi.fn(),
      createWindow: vi.fn(async () => undefined),
      startPolling: vi.fn(),
      recoverLocalVideoResults: vi.fn(async () => {
        throw localVideoRecoveryError
      }),
      onActivate: vi.fn(),
      getWindowCount: () => 1,
      markRecoveryFailed: vi.fn(),
      logRecoveryFailed: vi.fn(async () => undefined),
      logLocalVideoRecoveryFailure: vi.fn(async () => {
        throw localVideoRecoveryLogError
      }),
      getWorkflowRuntimeRegistration: () => undefined,
      clearWorkflowRuntimeRegistration: vi.fn(),
      disposeImageRuntime: vi.fn(async () => undefined),
      disposeGenerationRuntime: vi.fn(async () => undefined),
      clearGenerationRuntime: vi.fn(),
    })

    try {
      await expect(lifecycle()).resolves.toBeUndefined()
      await vi.waitFor(() => expect(consoleError).toHaveBeenCalledOnce())
      expect(consoleError.mock.calls).toEqual([['[video-tool observability] local video recovery failure log failed']])
      expect(consoleError.mock.calls.flat().join(' ')).not.toContain('diagnostic-secret=must-not-reach-console')
    } finally {
      consoleError.mockRestore()
    }
  })

  it('keeps Canvas and Chat startup available when initial provider model synchronization fails', async () => {
    const providerSynchronizationError = new Error('provider-secret=must-not-reach-console')
    const calls: string[] = []
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const lifecycle = createMainApplicationLifecycle({
      ensureDataDir: vi.fn(async () => undefined),
      beginShutdownTracking: vi.fn(async () => 'normal' as const),
      initializeObservability: vi.fn(async () => undefined),
      initializeGenerationStorage: vi.fn(async () => ({ writable: true }) as never),
      setGenerationStorageRuntime: vi.fn(),
      markIntegrityChecked: vi.fn(),
      recoverPendingCleanups: vi.fn(async () => undefined),
      recoverImageRuntime: vi.fn(async () => undefined),
      recoverPersistedPromotions: vi.fn(async () => undefined),
      recoverWorkflowRuns: vi.fn(async () => undefined),
      initializeTextRuntime: vi.fn(),
      initializeAudioRuntime: vi.fn(),
      registerImageGenerationRuntime: vi.fn(),
      registerVideoGenerationRuntime: vi.fn(),
      synchronizeExistingProviderModels: vi.fn(async () => {
        throw providerSynchronizationError
      }),
      initializeAssetPromotion: () => calls.push('promotion-runtime'),
      recoverDurableGeneration: vi.fn(async () => undefined),
      markRecoveryCompleted: vi.fn(),
      logRecoveryCompleted: vi.fn(async () => undefined),
      subscribeImageRuntime: vi.fn(),
      registerIpc: () => {
        calls.push('ipc')
      },
      registerDiagnosticsIpc: vi.fn(),
      clearApplicationMenu: vi.fn(),
      createWindow: async () => {
        calls.push('window')
      },
      startPolling: vi.fn(),
      recoverLocalVideoResults: vi.fn(async () => undefined),
      onActivate: vi.fn(),
      getWindowCount: () => 1,
      markRecoveryFailed: vi.fn(),
      logRecoveryFailed: vi.fn(async () => undefined),
      logLocalVideoRecoveryFailure: vi.fn(async () => undefined),
      getWorkflowRuntimeRegistration: () => undefined,
      clearWorkflowRuntimeRegistration: vi.fn(),
      disposeImageRuntime: vi.fn(async () => undefined),
      disposeGenerationRuntime: vi.fn(async () => undefined),
      clearGenerationRuntime: vi.fn(),
    })

    try {
      await expect(lifecycle()).resolves.toBeUndefined()
      expect(calls).toEqual(['promotion-runtime', 'ipc', 'window'])
      expect(consoleError.mock.calls).toEqual([['[video-tool] initial provider model synchronization failed']])
      expect(consoleError.mock.calls.flat().join(' ')).not.toContain('provider-secret=must-not-reach-console')
    } finally {
      consoleError.mockRestore()
    }
  })

  it('keeps Canvas and Chat startup available when initial provider model synchronization remains pending', async () => {
    const calls: string[] = []
    const synchronizeExistingProviderModels = vi.fn(() => new Promise<void>(() => undefined))
    const lifecycle = createMainApplicationLifecycle({
      ensureDataDir: vi.fn(async () => undefined),
      beginShutdownTracking: vi.fn(async () => 'normal' as const),
      initializeObservability: vi.fn(async () => undefined),
      initializeGenerationStorage: vi.fn(async () => ({ writable: true }) as never),
      setGenerationStorageRuntime: vi.fn(),
      markIntegrityChecked: vi.fn(),
      recoverPendingCleanups: vi.fn(async () => undefined),
      recoverImageRuntime: vi.fn(async () => undefined),
      recoverPersistedPromotions: vi.fn(async () => undefined),
      recoverWorkflowRuns: vi.fn(async () => undefined),
      initializeTextRuntime: vi.fn(),
      initializeAudioRuntime: vi.fn(),
      registerImageGenerationRuntime: vi.fn(),
      registerVideoGenerationRuntime: vi.fn(),
      synchronizeExistingProviderModels,
      initializeAssetPromotion: () => calls.push('promotion-runtime'),
      recoverDurableGeneration: vi.fn(async () => undefined),
      markRecoveryCompleted: vi.fn(),
      logRecoveryCompleted: vi.fn(async () => undefined),
      subscribeImageRuntime: vi.fn(),
      registerIpc: () => {
        calls.push('ipc')
      },
      registerDiagnosticsIpc: vi.fn(),
      clearApplicationMenu: vi.fn(),
      createWindow: async () => {
        calls.push('window')
      },
      startPolling: vi.fn(),
      recoverLocalVideoResults: vi.fn(async () => undefined),
      onActivate: vi.fn(),
      getWindowCount: () => 1,
      markRecoveryFailed: vi.fn(),
      logRecoveryFailed: vi.fn(async () => undefined),
      logLocalVideoRecoveryFailure: vi.fn(async () => undefined),
      getWorkflowRuntimeRegistration: () => undefined,
      clearWorkflowRuntimeRegistration: vi.fn(),
      disposeImageRuntime: vi.fn(async () => undefined),
      disposeGenerationRuntime: vi.fn(async () => undefined),
      clearGenerationRuntime: vi.fn(),
    })

    await expect(lifecycle()).resolves.toBeUndefined()
    expect(synchronizeExistingProviderModels).toHaveBeenCalledOnce()
    expect(calls).toEqual(['promotion-runtime', 'ipc', 'window'])
  })

  it('keeps cleanup ordering when startup diagnostics fail without leaking raw details', async () => {
    const calls: string[] = []
    const dispose = vi.fn(() => calls.push('workflow-runtime'))
    const startupDiagnosticError = new Error('diagnostic-secret=must-not-reach-console')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const lifecycle = createMainApplicationLifecycle({
      ensureDataDir: async () => {
        throw new Error('startup failed')
      },
      beginShutdownTracking: vi.fn(),
      initializeObservability: vi.fn(),
      initializeGenerationStorage: vi.fn(),
      setGenerationStorageRuntime: vi.fn(),
      markIntegrityChecked: vi.fn(),
      recoverPendingCleanups: vi.fn(),
      recoverImageRuntime: vi.fn(),
      recoverPersistedPromotions: vi.fn(),
      recoverWorkflowRuns: vi.fn(),
      initializeTextRuntime: vi.fn(),
      initializeAudioRuntime: vi.fn(),
      registerImageGenerationRuntime: vi.fn(),
      registerVideoGenerationRuntime: vi.fn(),
      synchronizeExistingProviderModels: vi.fn(),
      initializeAssetPromotion: vi.fn(),
      recoverDurableGeneration: vi.fn(),
      markRecoveryCompleted: vi.fn(),
      logRecoveryCompleted: vi.fn(),
      subscribeImageRuntime: vi.fn(),
      registerIpc: vi.fn(),
      registerDiagnosticsIpc: vi.fn(),
      clearApplicationMenu: vi.fn(),
      createWindow: vi.fn(),
      startPolling: vi.fn(),
      recoverLocalVideoResults: vi.fn(),
      onActivate: vi.fn(),
      getWindowCount: () => 0,
      markRecoveryFailed: () => calls.push('failed'),
      logRecoveryFailed: async () => {
        calls.push('failure-log')
        throw startupDiagnosticError
      },
      logLocalVideoRecoveryFailure: vi.fn(),
      getWorkflowRuntimeRegistration: () => ({ dispose }) as never,
      clearWorkflowRuntimeRegistration: () => calls.push('clear-workflow-runtime'),
      disposeImageRuntime: async () => {
        calls.push('image-dispose')
      },
      disposeGenerationRuntime: async () => {
        calls.push('generation-dispose')
      },
      clearGenerationRuntime: () => calls.push('clear-generation'),
    })

    try {
      await expect(lifecycle()).rejects.toThrow('startup failed')
      expect(calls).toEqual([
        'failed',
        'failure-log',
        'workflow-runtime',
        'clear-workflow-runtime',
        'image-dispose',
        'generation-dispose',
        'clear-generation',
      ])
      expect(consoleError.mock.calls).toEqual([['[video-tool observability] startup failure log failed']])
      expect(consoleError.mock.calls.flat().join(' ')).not.toContain('diagnostic-secret=must-not-reach-console')
    } finally {
      consoleError.mockRestore()
    }
  })
})
