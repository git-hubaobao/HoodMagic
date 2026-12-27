import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createAcceptedGenerationRun } from '@hoodmagic/generation-core'
import { createDefaultVideoToolData } from '@hoodmagic/storage'
import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { usageFixtureMetric } from '../../shared/usage/canonicalUsageFixtures'
import { GenerationRuntimeHost } from '../features/generation/GenerationRuntimeHost'
import type { GenerationStorageMaintenancePort } from '../features/generation/sqlite/GenerationStorageRuntime'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { publishVideoToolDataCommitted } from '../persistence/VideoToolDataEvents'
import { recordCanonicalUsageReceipt } from '../usage/CanonicalUsageReceiptEvents'
import { ManagedContentStore, managedContentUrl } from '../workbench/library/ManagedContentStore'
import type { MainCoreRuntime } from './MainCoreRuntime'

const wiring = vi.hoisted(() => ({
  profile: '',
  core: undefined as MainCoreRuntime | undefined,
  host: undefined as GenerationRuntimeHost | undefined,
  workflow: undefined as WorkflowDocument | undefined,
  recoveryShutdown: undefined as (() => Promise<unknown>) | undefined,
  quitShutdown: undefined as (() => Promise<unknown>) | undefined,
  transferDispose: vi.fn(async () => {}),
}))

vi.mock('electron', () => ({
  app: {
    commandLine: { hasSwitch: () => false },
    requestSingleInstanceLock: () => true,
    getPath: () => wiring.profile,
    on: vi.fn(),
    quit: vi.fn(),
    whenReady: () => new Promise<void>(() => {}),
    isPackaged: false,
  },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: vi.fn(), removeHandler: vi.fn(), on: vi.fn() },
  Menu: { setApplicationMenu: vi.fn() },
  dialog: {
    showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })),
    showSaveDialog: vi.fn(async () => ({ canceled: true })),
    showMessageBox: vi.fn(async () => ({ response: 0, checkboxChecked: false })),
  },
  protocol: { handle: vi.fn(), registerSchemesAsPrivileged: vi.fn() },
  safeStorage: { isEncryptionAvailable: () => false },
  net: {},
  shell: {},
}))
vi.mock('./MainCoreRuntime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./MainCoreRuntime')>()
  return {
    ...actual,
    createMainCoreRuntime: (...args: Parameters<typeof actual.createMainCoreRuntime>) => {
      wiring.core = actual.createMainCoreRuntime(...args)
      return wiring.core
    },
  }
})
vi.mock('./MainWorkflowRuntime', () => ({
  createMainWorkflowRuntime: () => ({
    getGenerationRuntimeHost: () => {
      if (!wiring.host) throw new Error('The real fixture host is not installed.')
      return wiring.host
    },
    getWorkflowRepository: () => ({
      getWorkflow: async () => {
        if (!wiring.workflow) throw new Error('The fixture workflow is not installed.')
        return wiring.workflow
      },
    }),
    getTextGenerationRuntime: vi.fn(),
    disposeGenerationRuntime: async () => {
      if (!wiring.host) throw new Error('The real fixture host is not installed.')
      return wiring.host.dispose()
    },
    clearGenerationRuntime: vi.fn(),
  }),
}))
vi.mock('./MainIpcComposition', () => ({
  createMainIpcComposition: () => ({
    disposeCreativeRuntime: wiring.transferDispose,
    disposeWorkflowRuntime: vi.fn(),
    getWorkflowRuntimeRegistration: vi.fn(),
    clearWorkflowRuntimeRegistration: vi.fn(),
    registerIpc: vi.fn(),
  }),
}))
vi.mock('./MainApplicationLifecycle', () => ({
  createMainApplicationLifecycle: (options: { disposeGenerationRuntime(): Promise<unknown> }) => {
    wiring.recoveryShutdown = options.disposeGenerationRuntime
    return async () => {}
  },
}))
vi.mock('../workflows/WorkflowRuntimeMainComposition', () => ({
  createBeforeQuitHandler: (options: { disposeGenerationRuntime(): Promise<unknown> }) => {
    wiring.quitShutdown = options.disposeGenerationRuntime
    return async () => {}
  },
}))
vi.mock('../workflows/WorkflowRuntimeSenderTrust', () => ({
  createWorkflowRuntimeSenderTrustPolicy: () => () => true,
  installTrustedRendererIpcHandlers: vi.fn(),
}))

import { startHoodMagicMainProcess } from './MainProcessComposition'

const cleanups: (() => Promise<void>)[] = []
const now = '2026-10-05T10:00:00.000Z'
const deferred = () => {
  let resolvePromise!: () => void
  const promise = new Promise<void>((resolvePromiseInput) => {
    resolvePromise = resolvePromiseInput
  })
  return { promise, resolve: resolvePromise }
}

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  vi.restoreAllMocks()
  wiring.transferDispose.mockReset()
  wiring.core = undefined
  wiring.host = undefined
  wiring.workflow = undefined
  wiring.recoveryShutdown = undefined
  wiring.quitShutdown = undefined
})

async function fixture(initializeLibrary = true) {
  const temporaryRoot = resolve(process.cwd(), '..', '..', 'tmp')
  await mkdir(temporaryRoot, { recursive: true })
  const profile = await mkdtemp(join(temporaryRoot, 'library-shutdown-behavior-'))
  cleanups.push(() => rm(profile, { recursive: true, force: true }))
  wiring.profile = profile
  const directory = join(profile, 'creative-home')
  const databasePath = join(directory, 'generation.sqlite')
  const store = new SqliteGenerationRepository(databasePath)
  const data = createDefaultVideoToolData()
  const workflow: WorkflowDocument = {
    ...createPrimaryWorkflow('shutdown-canvas'),
    nodes: ['transferred', 'ordinary'].map((id) => ({
      id,
      type: 'audio_generation',
      position: { x: 0, y: 0 },
      data: { label: id, prompt: 'Retained original', providerId: '', model: '' },
    })),
    edges: [],
  }
  wiring.workflow = workflow
  const host = new GenerationRuntimeHost({ dataDirectory: directory, store, getWorkflow: async () => workflow })
  wiring.host = host
  startHoodMagicMainProcess(join(profile, 'main'))
  const core = wiring.core
  if (!core) throw new Error('The real core was not composed.')
  cleanups.push(async () => {
    await host.dispose()
    await core.disposeGenerationStorage()
  })
  const readGate = deferred()
  const readEntered = deferred()
  let holdReads = false
  vi.spyOn(core.getVideoToolDataStore(), 'readStrict').mockImplementation(async () => {
    if (holdReads) {
      readEntered.resolve()
      await readGate.promise
    }
    return data
  })
  const storageDispose = vi.fn(async () => {
    await store.close()
  })
  core.setGenerationStorageRuntime({
    mode: 'sqlite',
    writable: true,
    store,
    readModel: store,
    workbenchStore: store,
    maintenance: store as unknown as GenerationStorageMaintenancePort,
    canonicalUsageStore: store,
    dispose: storageDispose,
  })
  const usage = core.getCanonicalUsageService()
  const usageDispose = vi.spyOn(usage, 'dispose')
  const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const closeStore = vi.spyOn(store, 'close')
  const library = initializeLibrary ? core.getWorkbenchLibraryService() : undefined
  const failures: { name: string; code?: string; message: string }[] = []
  if (library) {
    const sync = library.sources.sync.bind(library.sources)
    vi.spyOn(library.sources, 'sync').mockImplementation(async (force) => {
      try {
        await sync(force)
      } catch (error) {
        const failure = error as Error & { code?: string }
        failures.push({ name: failure.name, message: failure.message, ...(failure.code ? { code: failure.code } : {}) })
        throw error
      }
    })
  }
  cleanups.push(async () => {
    holdReads = false
    readGate.resolve()
  })
  return {
    profile,
    directory,
    databasePath,
    dataPath: join(directory, 'data.json'),
    core,
    host,
    store,
    data,
    workflow,
    library,
    usageDispose,
    storageDispose,
    warnings,
    failures,
    closeStore,
    readEntered,
    holdReads() {
      holdReads = true
    },
    releaseReads() {
      holdReads = false
      readGate.resolve()
    },
  }
}

async function registerOriginal(f: Awaited<ReturnType<typeof fixture>>) {
  const bytes = Buffer.alloc(60)
  bytes.write('RIFF', 0)
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(8000, 24)
  bytes.writeUInt32LE(16000, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(bytes.length - 44, 40)
  const original = join(f.directory, 'original.wav')
  await writeFile(original, bytes)
  const { content } = await new ManagedContentStore(f.directory, f.store).importFile(original)
  const v1 = await f.host.registerTransferredResult({
    commandId: 'transfer-before-shutdown',
    workflowId: f.workflow.id,
    nodeId: 'transferred',
    mediaKind: 'audio',
    inputSnapshot: { prompt: 'Historical recipe', inputs: [] },
    configurationSnapshot: {},
    sourceCreatedAt: now,
    sourceIdentity: { kind: 'generation_artifact', runId: 'source-run', artifactId: 'source-artifact' },
    artifact: {
      role: 'audio_output',
      locator: { kind: 'controlled_local', url: managedContentUrl(content.id) },
      contentIdentity: `sha256:${content.sha256}`,
      metadata: {
        contentId: content.id,
        sha256: content.sha256,
        mimeType: content.mimeType,
        sizeBytes: content.sizeBytes,
      },
    },
  })
  await f.store.workbench({
    type: 'retainContentRoot',
    input: { ownerKind: 'project', ownerId: f.workflow.projectId, referenceId: 'V1', contentId: content.id },
  })
  return { bytes, content, v1 }
}

describe('Main shared-store shutdown ordering', () => {
  it.each(['quitShutdown', 'recoveryShutdown'] as const)(
    '%s drains 205 pending library watchers before Host closes SQLite, preserving V1, bytes and the final usage receipt',
    async (path) => {
      const f = await fixture()
      const library = f.library
      if (!library) throw new Error('The real library is required.')
      const original = await registerOriginal(f)
      const finalRun = createAcceptedGenerationRun(
        {
          type: 'start_generation',
          commandId: 'ordinary-generation-before-close',
          workflowId: f.workflow.id,
          nodeId: 'ordinary',
          mediaKind: 'audio',
          inputSnapshot: { prompt: 'Ordinary accepted generation' },
          configurationSnapshot: {},
          submittedBy: 'user',
          expectedNodeRevision: f.workflow.revision,
        },
        0,
        { clock: { now: () => now }, ids: { nextId: () => 'ordinary-generation-run' } },
      )
      await f.store.transact(f.workflow.id, async (unit) => {
        await unit.insertRun(finalRun)
      })
      await library.initialize()
      const before = await f.store.readAtomicProjection(f.workflow.id)
      const roots = await f.store.workbench({ type: 'listManagedRoots', input: {} })
      const disposeEntered = deferred()
      const disposeLibrary = library.dispose.bind(library)
      let libraryDrained = false
      const libraryDispose = vi.spyOn(library, 'dispose').mockImplementation(async () => {
        disposeEntered.resolve()
        await disposeLibrary()
        libraryDrained = true
      })
      const directorDispose = vi.spyOn(f.core, 'disposeDirector')
      const associatedAudioVideoDispose = vi.spyOn(f.core, 'disposeAssociatedAudioVideo')
      const disposeHost = f.host.dispose.bind(f.host)
      const usageActiveAtHostClose: boolean[] = []
      const libraryIdentityAtHostClose: boolean[] = []
      const hostDispose = vi.spyOn(f.host, 'dispose').mockImplementation(async () => {
        usageActiveAtHostClose.push(f.usageDispose.mock.calls.length === 0)
        libraryIdentityAtHostClose.push(f.core.getWorkbenchLibraryService() === library)
        // Before the fix, Host closes while reads are held. Do not let the final
        // receipt's data read deadlock that real SQLite-close reproduction.
        if (libraryDrained) {
          await recordCanonicalUsageReceipt(
            { kind: 'run', id: finalRun.id },
            [usageFixtureMetric('audio_duration_ms', 1000)],
            now,
          )
        }
        return disposeHost()
      })
      f.holdReads()
      for (let index = 0; index < 205; index += 1) publishVideoToolDataCommitted(f.dataPath)
      await f.readEntered.promise
      const shutdown = wiring[path]
      if (!shutdown) throw new Error('The production shutdown callback was not captured.')
      const closing = shutdown()
      await disposeEntered.promise
      const storeClosedBeforeDrain = f.closeStore.mock.calls.length > 0
      const usageDisposedBeforeDrain = f.usageDispose.mock.calls.length > 0
      f.releaseReads()
      await closing
      const hostCloseOrder = hostDispose.mock.invocationCallOrder[0]
      hostDispose.mockRestore()
      const libraryCloseOrder = libraryDispose.mock.invocationCallOrder[0]
      if (hostCloseOrder === undefined || libraryCloseOrder === undefined) {
        throw new Error('Both real library and Host disposal must run.')
      }
      console.log(
        JSON.stringify({
          path,
          storeClosedBeforeDrain,
          refreshWarnings: f.warnings.mock.calls.filter(
            ([message]) => message === '[library] library_source_refresh_failed',
          ).length,
          innerCauses: [...new Set(f.failures.map((failure) => failure.code))],
        }),
      )
      expect(storeClosedBeforeDrain).toBe(false)
      expect(usageDisposedBeforeDrain).toBe(false)
      expect(usageActiveAtHostClose).toEqual([true])
      expect(libraryIdentityAtHostClose).toEqual([true])
      expect(f.failures).toEqual([])
      expect(f.warnings.mock.calls).toEqual([])
      expect(f.storageDispose).toHaveBeenCalledOnce()
      expect(wiring.transferDispose).toHaveBeenCalledOnce()
      expect(directorDispose).toHaveBeenCalledOnce()
      expect(associatedAudioVideoDispose).toHaveBeenCalledOnce()
      expect(wiring.transferDispose.mock.invocationCallOrder[0]).toBeLessThan(libraryCloseOrder)
      expect(directorDispose.mock.invocationCallOrder[0]).toBeLessThan(libraryCloseOrder)
      expect(associatedAudioVideoDispose.mock.invocationCallOrder[0]).toBeLessThan(libraryCloseOrder)
      expect(libraryCloseOrder).toBeLessThan(hostCloseOrder)
      const reopened = new SqliteGenerationRepository(f.databasePath)
      try {
        expect(await reopened.readAtomicProjection(f.workflow.id)).toEqual(before)
        expect(await reopened.workbench({ type: 'listManagedRoots', input: {} })).toEqual(roots)
        const resolved = await new ManagedContentStore(f.directory, reopened).resolve(original.content.id)
        expect(await readFile(resolved.filePath)).toEqual(original.bytes)
        expect(resolved.content).toEqual(original.content)
        const receipt = await reopened.canonicalUsage({
          type: 'findAlias',
          input: { alias: { kind: 'run', id: finalRun.id } },
        })
        expect(receipt?.metrics).toContainEqual(usageFixtureMetric('audio_duration_ms', 1000))
        expect(
          await reopened.canonicalUsage({
            type: 'findAlias',
            input: { alias: { kind: 'run', id: original.v1.runId } },
          }),
        ).toBeUndefined()
      } finally {
        await reopened.close()
      }
    },
  )

  it('quiesces idempotently without lazy-building an uninitialized library or closing the store/usage', async () => {
    const f = await fixture(false)
    const getLibrary = vi.spyOn(f.core, 'getWorkbenchLibraryService')
    const watchRuns = vi.spyOn(f.host, 'registerRunUpdatedListener')
    await f.core.quiesceWorkbenchLibrary()
    await f.core.quiesceWorkbenchLibrary()
    expect(getLibrary).not.toHaveBeenCalled()
    expect(watchRuns).not.toHaveBeenCalled()
    expect(f.closeStore).not.toHaveBeenCalled()
    expect(f.usageDispose).not.toHaveBeenCalled()
    await expect(f.store.workbench({ type: 'list', input: { scope: { kind: 'local' } } })).resolves.toMatchObject({
      total: 0,
    })
  })

  it('retains the disposed library singleton until final storage disposal and stops new source watchers', async () => {
    const f = await fixture()
    const library = f.library
    if (!library) throw new Error('The real library is required.')
    await library.initialize()
    await f.core.quiesceWorkbenchLibrary()
    await f.core.quiesceWorkbenchLibrary()
    expect(f.core.getWorkbenchLibraryService()).toBe(library)
    const syncCount = vi.mocked(library.sources.sync).mock.calls.length
    publishVideoToolDataCommitted(f.dataPath)
    await registerOriginal(f)
    await Promise.resolve()
    await Promise.resolve()
    expect(vi.mocked(library.sources.sync).mock.calls.length).toBe(syncCount)
    expect(f.closeStore).not.toHaveBeenCalled()
    expect(f.usageDispose).not.toHaveBeenCalled()
    await expect(library.initialize()).rejects.toMatchObject({ code: 'runtime_closing' })
  })

  it('still reports a genuine source_alias_conflict while quiescing, rather than hiding source errors', async () => {
    const f = await fixture()
    const library = f.library
    if (!library) throw new Error('The real library is required.')
    const original = await registerOriginal(f)
    await library.initialize()
    f.data.assetCache.items = ['ordinary-A', 'ordinary-B'].map((id) => ({
      id,
      name: id,
      assetType: 'Audio',
      status: 'Active',
      libraryKind: 'local',
      sourceType: 'local_file',
      localFilePath: join(f.directory, 'original.wav'),
      assetUrl: managedContentUrl(original.content.id),
      url: managedContentUrl(original.content.id),
      mimeType: original.content.mimeType,
      contentHash: original.content.sha256,
      sizeBytes: original.content.sizeBytes,
      createdAt: now,
    }))
    publishVideoToolDataCommitted(f.dataPath)
    await expect(library.sources.sync(true)).rejects.toMatchObject({ code: 'source_alias_conflict' })
    await f.core.quiesceWorkbenchLibrary()
    expect(f.failures.some((failure) => failure.code === 'source_alias_conflict')).toBe(true)
    expect(f.warnings).toHaveBeenCalledWith('[library] library_source_refresh_failed')
    expect(f.failures.some((failure) => failure.code === 'generation_database_closed')).toBe(false)
    expect(f.closeStore).not.toHaveBeenCalled()
    const history = await f.store.readAtomicProjection(f.workflow.id)
    expect(history.artifacts).toContainEqual(original.v1.artifact)
  })
})
