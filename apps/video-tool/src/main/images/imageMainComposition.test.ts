import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { beforeAll, describe, expect, it, vi } from 'vitest'

import { IMAGE_IPC_CHANNELS } from '../../shared/video'

const electron = vi.hoisted(() => {
  const ready = new Promise<void>(() => undefined)
  return {
    app: {
      isPackaged: false,
      commandLine: { hasSwitch: vi.fn((_name: string) => false) },
      getAppPath: vi.fn(() => 'C:\\app'),
      getPath: vi.fn(() => 'C:\\user-data'),
      whenReady: vi.fn(() => ready),
      on: vi.fn(),
      quit: vi.fn(),
      requestSingleInstanceLock: vi.fn(() => true),
    },
    BrowserWindow: Object.assign(vi.fn(), { getAllWindows: vi.fn((): unknown[] => []) }),
    dialog: { showOpenDialog: vi.fn(), showSaveDialog: vi.fn() },
    ipcMain: { handle: vi.fn() },
    Menu: { setApplicationMenu: vi.fn() },
    shell: { showItemInFolder: vi.fn() },
    safeStorage: {
      isEncryptionAvailable: vi.fn(() => true),
      encryptString: vi.fn((value: string) => Buffer.from(value)),
      decryptString: vi.fn((value: Buffer) => value.toString()),
    },
    protocol: {
      registerSchemesAsPrivileged: vi.fn(),
      handle: vi.fn(),
    },
    net: { fetch: vi.fn() },
  }
})

vi.mock('electron', () => electron)

let mainModule: Record<string, unknown>
let entrySource: string
let source: string
let coreSource: string
let coreImageRuntimeCompositionSource: string
let coreImageRuntimeServicesSource: string
let coreRuntimeSupportSource: string
let workflowSource: string
let lifecycleSource: string
let observabilitySource: string
let audioCompositionSource: string
let managedMediaProtocolSource: string
let videoTaskRuntimeSource: string
let localAssetUploadSource: string
let windowSource: string

beforeAll(async () => {
  entrySource = await readFile(new URL('../index.ts', import.meta.url), 'utf8')
  const processSource = await readFile(new URL('../bootstrap/MainProcessComposition.ts', import.meta.url), 'utf8')
  coreSource = await readFile(new URL('../bootstrap/MainCoreRuntime.ts', import.meta.url), 'utf8')
  coreImageRuntimeCompositionSource = await readFile(
    new URL('../bootstrap/MainCoreImageRuntimeComposition.ts', import.meta.url),
    'utf8',
  )
  coreSource = [coreSource, coreImageRuntimeCompositionSource].join('\n')
  coreImageRuntimeServicesSource = await readFile(
    new URL('../bootstrap/MainCoreImageRuntimeServices.ts', import.meta.url),
    'utf8',
  )
  coreRuntimeSupportSource = await readFile(new URL('../bootstrap/MainCoreRuntimeSupport.ts', import.meta.url), 'utf8')
  videoTaskRuntimeSource = await readFile(new URL('../bootstrap/MainVideoTaskRuntime.ts', import.meta.url), 'utf8')
  workflowSource = await readFile(new URL('../bootstrap/MainWorkflowRuntime.ts', import.meta.url), 'utf8')
  const ipcSource = await readFile(new URL('../bootstrap/MainIpcComposition.ts', import.meta.url), 'utf8')
  source = [
    entrySource,
    processSource,
    coreSource,
    coreImageRuntimeServicesSource,
    coreRuntimeSupportSource,
    videoTaskRuntimeSource,
    workflowSource,
    ipcSource,
  ].join('\n')
  lifecycleSource = await readFile(new URL('../bootstrap/MainApplicationLifecycle.ts', import.meta.url), 'utf8')
  observabilitySource = await readFile(
    new URL('../observability/ObservabilityMainComposition.ts', import.meta.url),
    'utf8',
  )
  audioCompositionSource = await readFile(
    new URL('../features/generation/audio/audioGenerationComposition.ts', import.meta.url),
    'utf8',
  )
  managedMediaProtocolSource = await readFile(
    new URL('../media/registerManagedMediaArtifactProtocol.ts', import.meta.url),
    'utf8',
  )
  localAssetUploadSource = await readFile(new URL('../assets/LocalAssetUploadService.ts', import.meta.url), 'utf8')
  windowSource = await readFile(new URL('../security/ElectronMainWindow.ts', import.meta.url), 'utf8')
  mainModule = await import('../index')
}, 30_000)

describe('image Main composition', () => {
  it('registers the controlled scheme privilege once before readiness without CORS or CSP bypass', () => {
    expect(electron.protocol.registerSchemesAsPrivileged).toHaveBeenCalledOnce()
    expect(electron.protocol.registerSchemesAsPrivileged).toHaveBeenCalledWith([
      {
        scheme: 'hoodmagic-image',
        privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
      },
      {
        scheme: 'hoodmagic-workbench',
        privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
      },
      {
        scheme: 'hoodmagic-media',
        privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
      },
    ])
    const schemeOffset = source.indexOf('registerSchemesAsPrivileged')
    const readyOffset = source.indexOf('app.whenReady()')
    expect(schemeOffset).toBeGreaterThanOrEqual(0)
    expect(schemeOffset).toBeLessThan(readyOffset)
    expect(source).not.toContain('bypassCSP')
    expect(source).not.toContain('corsEnabled')
  })

  it('composes the media protocol with generated video, audio, and local asset roots', () => {
    expect(coreSource).toContain('registerManagedMediaArtifactProtocol({')
    expect(coreSource).toContain('audioGenerationComposition.artifactRootDirectory')
    expect(coreSource).toContain('getGeneratedVideoResultsDir(),')
    expect(coreSource).toContain('getLocalAssetResultsDir(),')
    expect(coreSource).toContain(
      'resolveVideoArtifact: (artifactId) => videoGenerationComposition.resolveArtifact(artifactId)',
    )
    expect(coreSource).toContain(
      'resolveFallbackArtifact: (artifactId) => audioGenerationComposition.resolveArtifact(artifactId)',
    )
    expect(audioCompositionSource).toContain("join(options.dataDirectory, 'generated-results', 'audio')")
    expect(audioCompositionSource).toContain('resolveArtifact,')
    expect(audioCompositionSource).not.toContain("protocol.handle('hoodmagic-media', handler)")
    expect(managedMediaProtocolSource).toContain('registerMediaArtifactProtocol({')
    expect(managedMediaProtocolSource).toContain('resolveVideoArtifact')
    expect(managedMediaProtocolSource).toContain('resolveFallbackArtifact')
  })

  it('publishes imported local audio and video through controlled artifact URLs', () => {
    expect(localAssetUploadSource).toContain('const controlledUrl = toControlledMediaArtifactUrl(id)')
    expect(localAssetUploadSource).toContain('assetUrl: controlledUrl')
    expect(localAssetUploadSource).toContain('url: controlledUrl')
    expect(localAssetUploadSource).not.toContain('pathToFileURL(localFilePath)')
  })

  it('recovers strict data, artifacts, staging, then tasks before one-time protocol and IPC registration', async () => {
    const calls: string[] = []
    const recoverImageRuntime = mainModule.recoverImageRuntime as (
      dependencies: Record<string, unknown>,
    ) => Promise<void>
    await recoverImageRuntime({
      readDataStrict: vi.fn(async () => {
        calls.push('read')
        return { imageArtifacts: ['persisted'] }
      }),
      recoverArtifacts: vi.fn(async (artifacts: unknown) => {
        calls.push(`artifacts:${JSON.stringify(artifacts)}`)
      }),
      recoverStaging: vi.fn(async () => {
        calls.push('staging')
      }),
      recoverTasks: vi.fn(async () => {
        calls.push('tasks')
      }),
      registerProtocol: vi.fn(() => {
        calls.push('protocol')
      }),
      registerIpc: vi.fn(() => {
        calls.push('ipc')
      }),
      dispose: vi.fn(async () => {
        calls.push('dispose')
      }),
    })
    expect(calls).toEqual(['read', 'artifacts:["persisted"]', 'staging', 'tasks', 'protocol', 'ipc'])
  })

  it('disposes the image runtime when startup recovery or registration fails', async () => {
    const dispose = vi.fn(async () => undefined)
    const recoverImageRuntime = mainModule.recoverImageRuntime as (
      dependencies: Record<string, unknown>,
    ) => Promise<void>
    await expect(
      recoverImageRuntime({
        readDataStrict: vi.fn(async () => ({ imageArtifacts: [] })),
        recoverArtifacts: vi.fn(async () => undefined),
        recoverStaging: vi.fn(async () => {
          throw new Error('private C:\\path')
        }),
        recoverTasks: vi.fn(),
        registerProtocol: vi.fn(),
        registerIpc: vi.fn(),
        dispose,
      }),
    ).rejects.toThrow()
    expect(dispose).toHaveBeenCalledOnce()
  })

  it('subscribes once, guards destroyed windows, and continues delivery after a broken window', async () => {
    let subscriber: ((event: unknown) => void) | undefined
    const unsubscribe = vi.fn()
    const subscribe = vi.fn((callback: (event: unknown) => void) => {
      subscriber = callback
      return unsubscribe
    })
    const brokenSend = vi.fn(() => {
      throw new Error('destroyed during send')
    })
    const liveSend = vi.fn()
    const createImageRuntimeLifecycle = mainModule.createImageRuntimeLifecycle as (
      dependencies: Record<string, unknown>,
    ) => {
      subscribe(): void
      dispose(): Promise<void>
    }
    const lifecycle = createImageRuntimeLifecycle({
      subscribeToTaskEvents: subscribe,
      getWindows: () => [
        { isDestroyed: () => true, webContents: { isDestroyed: () => false, send: vi.fn() } },
        { isDestroyed: () => false, webContents: { isDestroyed: () => true, send: vi.fn() } },
        { isDestroyed: () => false, webContents: { isDestroyed: () => false, send: brokenSend } },
        { isDestroyed: () => false, webContents: { isDestroyed: () => false, send: liveSend } },
      ],
      disposeCoordinator: vi.fn(async () => undefined),
    })
    lifecycle.subscribe()
    lifecycle.subscribe()

    const event = { type: 'updated', task: { id: 'task-1' } }
    subscriber?.(event)

    expect(subscribe).toHaveBeenCalledOnce()
    expect(brokenSend).toHaveBeenCalledWith(IMAGE_IPC_CHANNELS.taskEvent, event)
    expect(liveSend).toHaveBeenCalledWith(IMAGE_IPC_CHANNELS.taskEvent, event)
    await lifecycle.dispose()
    expect(unsubscribe).toHaveBeenCalledOnce()
  })

  it('unsubscribes before coordinator disposal and never disposes either twice', async () => {
    const order: string[] = []
    const createImageRuntimeLifecycle = mainModule.createImageRuntimeLifecycle as (
      dependencies: Record<string, unknown>,
    ) => {
      subscribe(): void
      dispose(): Promise<void>
    }
    const lifecycle = createImageRuntimeLifecycle({
      subscribeToTaskEvents: () => () => {
        order.push('unsubscribe')
      },
      getWindows: () => [],
      disposeCoordinator: async () => {
        order.push('coordinator')
      },
    })
    lifecycle.subscribe()
    await Promise.all([lifecycle.dispose(), lifecycle.dispose()])
    await lifecycle.dispose()
    expect(order).toEqual(['unsubscribe', 'coordinator'])
  })

  it('prevents first quit, disposes workflow runtime before generation, image and workflow, then allows re-entry', async () => {
    const order: string[] = []
    const createBeforeQuitHandler = mainModule.createBeforeQuitHandler as (
      dependencies: Record<string, unknown>,
    ) => (event: { preventDefault(): void }) => Promise<void>
    const handler = createBeforeQuitHandler({
      clearPolling: () => {
        order.push('poll')
      },
      disposeWorkflowRuntime: () => {
        order.push('workflow-runtime')
      },
      disposeGenerationRuntime: async () => {
        order.push('generation')
        return { drained: true }
      },
      disposeImageRuntime: async () => {
        order.push('image')
      },
      disposeWorkflowRunner: () => {
        order.push('workflow')
      },
      markCleanShutdown: async () => {
        order.push('clean-marker')
      },
      reportCleanShutdownMarkerFailure: async () => {
        order.push('marker-failure')
      },
      disposeObservability: async () => {
        order.push('observability')
      },
      quit: () => {
        order.push('quit')
      },
    })
    const first = { preventDefault: vi.fn() }
    const second = { preventDefault: vi.fn() }

    await handler(first)
    await handler(second)

    expect(first.preventDefault).toHaveBeenCalledOnce()
    expect(second.preventDefault).not.toHaveBeenCalled()
    expect(order).toEqual([
      'poll',
      'workflow-runtime',
      'generation',
      'image',
      'workflow',
      'clean-marker',
      'observability',
      'quit',
    ])
  })

  it('does not mark clean shutdown when generation drain times out', async () => {
    const markCleanShutdown = vi.fn(async () => undefined)
    const createBeforeQuitHandler = mainModule.createBeforeQuitHandler as (
      dependencies: Record<string, unknown>,
    ) => (event: { preventDefault(): void }) => Promise<void>
    const handler = createBeforeQuitHandler({
      clearPolling: vi.fn(),
      disposeWorkflowRuntime: vi.fn(),
      disposeGenerationRuntime: vi.fn(async () => ({ drained: false })),
      disposeImageRuntime: vi.fn(async () => undefined),
      disposeWorkflowRunner: vi.fn(),
      markCleanShutdown,
      reportCleanShutdownMarkerFailure: vi.fn(),
      disposeObservability: vi.fn(async () => undefined),
      quit: vi.fn(),
    })

    await handler({ preventDefault: vi.fn() })

    expect(markCleanShutdown).not.toHaveBeenCalled()
  })

  it('continues quitting when the clean shutdown marker cannot be written', async () => {
    const quit = vi.fn()
    const reportCleanShutdownMarkerFailure = vi.fn(async (_error: unknown) => undefined)
    const disposeObservability = vi.fn(async () => undefined)
    const createBeforeQuitHandler = mainModule.createBeforeQuitHandler as (
      dependencies: Record<string, unknown>,
    ) => (event: { preventDefault(): void }) => Promise<void>
    const handler = createBeforeQuitHandler({
      clearPolling: vi.fn(),
      disposeWorkflowRuntime: vi.fn(),
      disposeGenerationRuntime: vi.fn(async () => ({ drained: true })),
      disposeImageRuntime: vi.fn(async () => undefined),
      disposeWorkflowRunner: vi.fn(),
      markCleanShutdown: vi.fn(async () => {
        throw new Error('Marker volume is unavailable.')
      }),
      reportCleanShutdownMarkerFailure,
      disposeObservability,
      quit,
    })

    await expect(handler({ preventDefault: vi.fn() })).resolves.toBeUndefined()

    expect(reportCleanShutdownMarkerFailure).toHaveBeenCalledOnce()
    expect(reportCleanShutdownMarkerFailure.mock.calls[0]?.[0]).toBeInstanceOf(Error)
    expect(disposeObservability).toHaveBeenCalledOnce()
    expect(quit).toHaveBeenCalledOnce()
  })

  it('wires a structured marker-write diagnostic before observability is disposed', () => {
    const diagnosticOffset = source.indexOf("event: 'clean_shutdown_marker_write_failed'")
    const disposalOffset = source.indexOf('disposeObservability: core.disposeObservability')

    expect(diagnosticOffset).toBeGreaterThan(-1)
    expect(disposalOffset).toBeGreaterThan(diagnosticOffset)
  })

  it('composes one shared generation host and runs its recovery once before IPC and window creation', () => {
    expect(source.match(/new GenerationRuntimeHost\(/gu)).toHaveLength(1)
    expect(source.match(/new JsonGenerationStore\(/gu) ?? []).toHaveLength(0)
    expect(source).toContain('const startMainApplication = createMainApplicationLifecycle({')
    const textRegistrationOffset = lifecycleSource.indexOf('dependencies.initializeTextRuntime()')
    const imageRegistrationOffset = lifecycleSource.indexOf('dependencies.registerImageGenerationRuntime()')
    const videoRegistrationOffset = lifecycleSource.indexOf('dependencies.registerVideoGenerationRuntime()')
    const recoveryOffset = lifecycleSource.indexOf('await dependencies.recoverDurableGeneration(recoveryMode)')
    const ipcOffset = lifecycleSource.indexOf('dependencies.registerIpc()')
    const windowOffset = lifecycleSource.indexOf('await dependencies.createWindow()')
    expect(textRegistrationOffset).toBeGreaterThan(-1)
    expect(imageRegistrationOffset).toBeGreaterThan(textRegistrationOffset)
    expect(videoRegistrationOffset).toBeGreaterThan(imageRegistrationOffset)
    expect(recoveryOffset).toBeGreaterThan(videoRegistrationOffset)
    expect(ipcOffset).toBeGreaterThan(recoveryOffset)
    expect(windowOffset).toBeGreaterThan(ipcOffset)
    expect(source).toContain('registerImageGenerationRuntime: core.registerImageGenerationRuntimeOnce')
    expect(source).toContain('registerVideoGenerationRuntime: core.registerVideoGenerationRuntimeOnce')
    expect(
      source.match(
        /workflows\s*\.getGenerationRuntimeHost\(\)\s*\.recoverOnStartup\(\{ strict: recoveryMode === 'strict' \}\)/gu,
      ),
    ).toHaveLength(1)
    expect(source.match(/registerImageGenerationIpc\(core\.getImageGenerationRuntime\(\)\)/gu)).toHaveLength(1)
    expect(source.match(/registerVideoGenerationIpc\(core\.getVideoGenerationRuntime\(\)\)/gu)).toHaveLength(1)
  })

  it('sandboxes the renderer and installs the deny-by-default window policy before navigation', () => {
    expect(windowSource).toContain('sandbox: true')
    expect(windowSource).not.toContain('sandbox: false')
    const windowOffset = windowSource.indexOf('const mainWindow = new BrowserWindow')
    const policyOffset = windowSource.indexOf('installElectronWindowSecurityPolicy(', windowOffset)
    const loadUrlOffset = windowSource.indexOf('mainWindow.loadURL(', windowOffset)
    const loadFileOffset = windowSource.indexOf('mainWindow.loadFile(', windowOffset)
    expect(policyOffset).toBeGreaterThan(windowOffset)
    expect(loadUrlOffset).toBeGreaterThan(policyOffset)
    expect(loadFileOffset).toBeGreaterThan(policyOffset)
    expect(windowSource).toContain('production: !isDev')
  })

  it('holds the Electron single-instance lock before migration or legacy runtime construction', () => {
    const lockOffset = source.indexOf('app.requestSingleInstanceLock()')
    const readyOffset = source.indexOf('app.whenReady()')
    const storageOffset = lifecycleSource.indexOf('dependencies.initializeGenerationStorage()')
    const hostOffset = lifecycleSource.indexOf('await dependencies.recoverDurableGeneration(recoveryMode)')
    expect(lockOffset).toBeGreaterThan(-1)
    expect(readyOffset).toBeGreaterThan(lockOffset)
    expect(storageOffset).toBeGreaterThan(-1)
    expect(hostOffset).toBeGreaterThan(storageOffset)
    expect(source).toContain('if (!hasSingleInstanceLock)')
    expect(source).toContain('void app.whenReady().then(startMainApplication)')
  })

  it('keeps image algorithms out of index.ts', () => {
    for (const forbidden of [
      'assertExactKeys',
      'parseImageTask',
      'parseArtifactId',
      'createProfileKeys',
      'supportedQualities',
      'confirmationToken.length',
      'stageBytes({',
      'targetKey',
      'cleanupRequired',
    ]) {
      expect(entrySource).not.toContain(forbidden)
    }
    expect(entrySource.split(/\r?\n/u).length).toBeLessThanOrEqual(300)
    expect(coreSource).toContain('registerImageIpc')
    expect(coreSource).toContain('registerImageArtifactProtocol')
  })

  it('isolates home and project originals while keeping dedicated generated image and video folders', async () => {
    const { createMainCoreRuntimePaths } = await import('../bootstrap/MainCoreRuntimeSupport')
    const { photoDir } = await import('../photo-editor/PhotoFiles')
    for (const [project, root] of [[false, 'creative-home'], [true, 'video-tool']] as const) {
      electron.app.commandLine.hasSwitch.mockImplementationOnce(name => project && name === 'hoodmagic-project')
      const directory = createMainCoreRuntimePaths().getVideoToolDataDir()
      expect(photoDir(directory)).toBe(join(electron.app.getPath(), root, 'photocraft'))
    }
    expect(coreRuntimeSupportSource).toContain(
      "const getGeneratedResultsDir = (): string => join(getVideoToolDataDir(), 'generated-results')",
    )
    expect(coreRuntimeSupportSource).toContain(
      "const getGeneratedImageResultsDir = (): string => join(getGeneratedResultsDir(), 'images')",
    )
    expect(coreRuntimeSupportSource).toContain(
      "const getLegacyImageArtifactResultsDir = (): string => join(getVideoToolDataDir(), 'image-artifacts')",
    )
    expect(coreRuntimeSupportSource).toContain(
      "const getLocalAssetResultsDir = (): string => join(getVideoToolDataDir(), 'local-assets')",
    )
    expect(coreRuntimeSupportSource).toContain(
      "const getGeneratedVideoResultsDir = (): string => join(getGeneratedResultsDir(), 'videos')",
    )
    expect(coreSource).toContain(
      'new ImageArtifactStore({',
    )
    expect(coreSource).toContain('directory: getGeneratedImageResultsDir(),')
    expect(coreSource).toContain('download: remoteImageDownload,')
    expect(coreSource).toContain('getLegacyImageArtifactResultsDir(),')
    expect(coreSource).toContain('getLocalAssetResultsDir()')
    expect(videoTaskRuntimeSource).toMatch(
      /new VideoResultStore\(\{[\s\S]*?directory: dependencies\.getGeneratedVideoResultsDir\(\)/u,
    )
    expect(videoTaskRuntimeSource).toContain('videoResultStore: getVideoResultStore()')
    expect(lifecycleSource).toContain('void dependencies.recoverLocalVideoResults().catch(')
    expect(lifecycleSource).toContain('await dependencies.logLocalVideoRecoveryFailure(error)')
    expect(source).toContain('logLocalVideoRecoveryFailure: async (error) =>')
    expect(source).toContain('core.getObservabilityComposition().logLocalVideoRecoveryFailure(error)')
    expect(observabilitySource).toContain("level: 'warn'")
    expect(observabilitySource).toContain("component: 'video-runtime'")
    expect(observabilitySource).toContain("event: 'local_video_recovery_failed'")
    expect(observabilitySource).toContain("errorCode: 'local_video_recovery_failed'")
    expect(coreRuntimeSupportSource).toContain("'image-references'")
    expect(coreRuntimeSupportSource).toContain("'image-credentials.json'")
  })

  it('shares one provider admission coordinator across media mutations and image/video task registration', () => {
    expect(coreSource.match(/new MediaProviderAdmissionCoordinator\(\)/g)).toHaveLength(1)
    expect(coreSource.match(/providerAdmission: mediaProviderAdmission/g)).toHaveLength(2)
    expect(coreSource).toContain('getMediaConfigurationV5Service: () => getMediaConfigurationV5Service(),')
    expect(coreImageRuntimeServicesSource).toContain('mediaConfigurationV5Service: getMediaConfigurationV5Service(),')
    expect(coreImageRuntimeServicesSource).toContain('taskCoordinator: getImageTaskCoordinator(),')
    expect(videoTaskRuntimeSource).toContain('providerAdmission: MediaProviderAdmissionCoordinator')
    expect(videoTaskRuntimeSource).toContain('providerAdmission: dependencies.providerAdmission')
    expect(videoTaskRuntimeSource).not.toContain('new MediaProviderAdmissionCoordinator()')
  })

  it('uses the non-fallback strict data read before image recovery', () => {
    expect(source).toContain('readDataStrict: () => core.getVideoToolDataStore().readStrict()')
  })

  it('injects the reviewed image singletons into WorkflowRunner and recovers workflows after Foundation images', () => {
    const runnerOffset = workflowSource.indexOf('new WorkflowRunner({')
    const runnerBlock = workflowSource.slice(runnerOffset)
    expect(runnerOffset).toBeGreaterThanOrEqual(0)
    expect(runnerBlock).toContain('imageCoordinator: core.getImageTaskCoordinator()')
    expect(runnerBlock).toContain('imageTaskEventBus: core.getImageTaskEventBus()')
    expect(runnerBlock).toContain('imageStagingService: core.getImageReferenceStagingService()')
    expect(runnerBlock).toContain('getImageArtifact: core.lookupImageArtifact')
    expect(runnerBlock).toContain('...workflowImageRemoteDependencies')
    expect(runnerBlock).toContain('generationAudioQueries: getGenerationRuntimeHost().queries')

    const foundationRecoveryOffset = lifecycleSource.indexOf('await dependencies.recoverImageRuntime()')
    const workflowRecoveryOffset = lifecycleSource.indexOf('await dependencies.recoverWorkflowRuns()')
    expect(foundationRecoveryOffset).toBeGreaterThan(-1)
    expect(workflowRecoveryOffset).toBeGreaterThan(foundationRecoveryOffset)
    expect(source).not.toContain(
      'new ImageTaskCoordinator({\n    dataStore: getVideoToolDataStore(),\n    stagingService: getImageReferenceStagingService(),\n    providerService: getImageProviderService(),\n    artifactStore: getImageArtifactStore(),\n    eventBus: new ImageTaskEventBus()',
    )
  })
})

it('activates every explicitly wired image adapter using its actual central registration identity', async () => {
  const { ProviderGenerationAdapterRegistry } = await import('../media/runtime/ProviderGenerationAdapterRegistry')
  const { createBuiltInProviderGenerationAdapterRegistrations } = await import('../media/runtime/builtInProviderGenerationAdapters')
  const { activateImageProviderRuntimes, IMAGE_PROVIDER_RUNTIME_ADAPTER_IDS } = await import('../bootstrap/MainCoreImageRuntimeComposition')
  const registry = new ProviderGenerationAdapterRegistry(createBuiltInProviderGenerationAdapterRegistrations())
  const runtime = {}
  for (const surface of ['chat', 'canvas'] as const) {
    activateImageProviderRuntimes(registry, surface, runtime)
    for (const adapterId of IMAGE_PROVIDER_RUNTIME_ADAPTER_IDS) expect(registry.isRuntimeActive(adapterId, 1, surface)).toBe(true)
  }
})
