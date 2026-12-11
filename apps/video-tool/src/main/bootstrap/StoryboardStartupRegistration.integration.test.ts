import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { GenerationRuntimeHost } from '../features/generation/GenerationRuntimeHost'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { StoryboardGenerationOwnerGuard } from '../workbench/storyboard/StoryboardGenerationOwnerGuard'

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn(), removeHandler: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
}))

import { createMainIpcComposition } from './MainIpcComposition'

it('prepares actual storyboard validator before sealing a cold and reopened durable host, and reuses it for late IPC', async () => {
  const root = join(process.cwd(), 'tmp', 'main-tests')
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'storyboard-startup-'))
  const calls = vi.fn(async () => {
    throw Error('Startup must not issue provider requests')
  })
  try {
    for (let reopen = 0; reopen < 2; reopen++) {
      const store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
      const host = new GenerationRuntimeHost({
        dataDirectory: directory,
        store,
        getWorkflow: async () => {
          throw Error('No Canvas required')
        },
      })
      host.registerStoryboardOwnerGuard(new StoryboardGenerationOwnerGuard(store))
      const register = vi.spyOn(host, 'registerStoryboardSnapshotValidator')
      const core = {
        getGenerationStorageRuntime: () => ({ writable: true, workbenchStore: store }),
        readVideoToolData: async () => ({ workspaceItems: [] }),
        getStoryboardRuntime: () => ({ media: { original: calls } }),
        getMediaConfigurationV5Service: () => ({ listRuntimeCatalog: calls }),
      }
      const composition = createMainIpcComposition({
        core,
        workflows: {
          getGenerationRuntimeHost: () => host,
          getTextGenerationRuntime: () => ({ prepareStandalone: calls }),
        },
        mainModuleDirectory: directory,
        isTrustedRenderer: () => false,
      } as unknown as Parameters<typeof createMainIpcComposition>[0])
      try {
        composition.initializeStoryboardExecution()
        expect(register).toHaveBeenCalledTimes(1)
        await host.recoverOnStartup({ strict: true })
        expect(() => composition.initializeStoryboardExecution()).not.toThrow()
        expect(register).toHaveBeenCalledTimes(1)
        expect(() => host.registerStoryboardSnapshotValidator(async () => true)).toThrow('registration is closed')
        expect(calls).not.toHaveBeenCalled()
      } finally {
        await host.dispose()
        await store.close()
      }
    }
    const source = await readFile(
      new URL('./MainProcessComposition.ts', import.meta.url),
      'utf8',
    )
    const block = source.slice(source.indexOf('recoverDurableGeneration: async'))
    expect(block.indexOf('ipc.initializeStoryboardExecution()')).toBeGreaterThanOrEqual(0)
    expect(block.indexOf('.recoverOnStartup(')).toBeGreaterThanOrEqual(0)
    expect(block.indexOf('ipc.initializeStoryboardExecution()')).toBeLessThan(block.indexOf('.recoverOnStartup('))
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}, 30000)
