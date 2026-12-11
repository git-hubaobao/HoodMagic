import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { JsonGenerationStore } from '../features/generation/JsonGenerationStore'
import { CanvasTextDocumentSaveService } from '../workflows/CanvasTextDocumentSaveService'
import type { MainCoreRuntime } from './MainCoreRuntime'
import { createMainWorkflowRuntime } from './MainWorkflowRuntime'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, ipcMain: { handle: vi.fn() } }))

describe('Main workflow startup text recovery ordering', () => {
  it('registers recovery while constructing the real host and allows later IPC lookups after recovery closes registration', async () => {
    const root = join(process.cwd(), '..', '..', 'tmp', 'main-tests')
    await mkdir(root, { recursive: true })
    const directory = await mkdtemp(join(root, 'text-bootstrap-'))
    const recover = vi.spyOn(CanvasTextDocumentSaveService.prototype, 'recover')
    const runtime = createMainWorkflowRuntime(
      () =>
        ({
          getVideoToolDataDir: () => directory,
          getGenerationStorageRuntime: () => ({
            store: new JsonGenerationStore(directory),
            mode: 'json',
            readModel: { readAtomicProjection: async () => ({ runs: [] }) },
          }),
          getVideoToolDataStore: () => ({ assertExistingWorkflowOwner: async () => undefined }),
          readVideoToolData: async () => ({ assetCache: { items: [] } }),
        }) as unknown as MainCoreRuntime,
    )
    try {
      const host = runtime.getGenerationRuntimeHost()
      expect(recover).not.toHaveBeenCalled()
      await expect(host.recoverOnStartup()).resolves.toEqual([])
      expect(recover).toHaveBeenCalledOnce()
      // MainProcessComposition recovers durable generation before registerIpc.
      expect(runtime.getGenerationRuntimeHost()).toBe(host)
      expect(runtime.getGenerationRuntimeHost()).toBe(host)
      await expect(host.recoverOnStartup()).resolves.toEqual([])
      expect(recover).toHaveBeenCalledOnce()
      const lateIpcService = new CanvasTextDocumentSaveService({
        workflows: runtime.getWorkflowRepository(),
        generationHost: runtime.getGenerationRuntimeHost(),
      })
      expect(lateIpcService).toBeInstanceOf(CanvasTextDocumentSaveService)
    } finally {
      await runtime.disposeGenerationRuntime()
      recover.mockRestore()
      await rm(directory, { recursive: true, force: true })
    }
  })
})
