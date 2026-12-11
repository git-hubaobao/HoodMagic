import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createChatMediaWindowRuntime } from './ChatMediaWindowRuntime'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'

const electron = vi.hoisted(() => ({
  windows: [] as any[],
  created: [] as any[],
  handle: vi.fn(), removeHandler: vi.fn(), on: vi.fn(),
}))
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  class Window extends EventEmitter {
    static getAllWindows() { return electron.windows }
    webContents = Object.assign(new EventEmitter(), {
      id: 500 + electron.created.length,
      session: {}, isDestroyed: () => this.destroyed, send: vi.fn(),
    })
    destroyed = false
    constructor(readonly options: { backgroundColor?: string } = {}) {
      super(); electron.created.push(this); electron.windows.push(this)
    }
    isDestroyed() { return this.destroyed }
    destroy() { this.destroyed = true; this.emit('closed') }
    removeMenu() {}
    loadFile = vi.fn(async () => {})
    show = vi.fn()
  }
  return {
    BrowserWindow: Window,
    dialog: { showMessageBox: vi.fn() },
    screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1280, height: 900 } }) },
    ipcMain: { handle: electron.handle, removeHandler: electron.removeHandler, on: electron.on },
  }
})
vi.mock('../../security/ElectronWindowSecurityPolicy', () => ({ installElectronWindowSecurityPolicy: vi.fn() }))
vi.mock('../../security/ElectronWindowCloseBarrier', () => ({
  registerWindowCloseGuard: vi.fn(() => vi.fn()),
  withWindowCloseDecision: vi.fn((_window, decision) => decision()),
}))

let dispose: (() => void) | undefined
afterEach(() => {
  dispose?.(); dispose = undefined
  for (const window of electron.created) if (!window.isDestroyed()) window.destroy()
  electron.windows.length = 0; electron.created.length = 0
  vi.clearAllMocks()
})

describe('native media-window construction cleanup', () => {
  for (const parentDestroyed of [true, false]) {
    it(parentDestroyed
      ? 'does not construct a child after the owner closes during preference loading'
      : 'destroys and unregisters a child when its session expires before attachment', async () => {
      const parent = Object.assign(new EventEmitter(), {
        webContents: { id: 1, isDestroyed: () => false, send: vi.fn() }, destroyed: false,
        isDestroyed() { return this.destroyed },
        getBounds: () => ({ x: 0, y: 0, width: 1264, height: 781 }),
      })
      electron.windows.push(parent)
      const directory = resolve('tmp/chat-media-runtime-lifecycle', randomUUID())
      const artifactId = randomUUID()
      const data = {
        settings: {}, workspaceItems: [{ id: 'chat-original', kind: 'chat' }],
        imageArtifacts: [{ id: artifactId, taskId: 'image-task', contentHash: 'a'.repeat(64), width: 300, height: 400 }],
        imageTasks: [{ id: 'image-task', request: { prompt: 'Original', origin: { kind: 'chat', workspaceItemId: 'chat-original' } }, result: { artifactIds: [artifactId] } }],
      }
      const core = {
        readVideoToolData: async () => data,
        getVideoToolDataDir: () => directory,
        getVideoToolDataStore: () => ({ dataPath: resolve(directory, 'video-tool.json') }),
        getImageReferenceStagingService: () => ({ readOwnedArtifact: async () => Buffer.from('fixture-owned-by-main') }),
        getMediaConfigurationV5Service: () => ({
          listRendererGenerationRuntimeCatalog: async () => {
            runtime.service.closeOwner(1)
            if (parentDestroyed) parent.destroyed = true
            return { models: [] }
          },
        }),
      } as unknown as MainCoreRuntime
      const runtime = createChatMediaWindowRuntime({
        core, workflows: {} as MainWorkflowRuntime,
        mainModuleDirectory: resolve('out/main'), isTrustedMain: event => event.sender.id === 1,
      })
      dispose = runtime.dispose
      await expect(runtime.service.open(1, {
        workspaceItemId: 'chat-original', source: { kind: 'image_artifact', artifactId }, initialMode: 'preview',
      })).rejects.toThrow()
      expect(electron.created).toHaveLength(0)

    })
  }
})

describe('media-window preferences after asynchronous catalog loading', () => {
  for (const operation of ['construction', 'projection'] as const) {
    it(`uses the latest committed settings for ${operation}, not the snapshot before catalog loading`, async () => {
      const parent = Object.assign(new EventEmitter(), {
        webContents: { id: 1, isDestroyed: () => false, send: vi.fn() },
        isDestroyed: () => false,
        getBounds: () => ({ x: 0, y: 0, width: 1264, height: 781 }),
      })
      electron.windows.push(parent)
      const directory = resolve('tmp/chat-media-runtime-preferences', randomUUID())
      const artifactId = randomUUID()
      const data = {
        settings: { appearanceTheme: 'dark', interfaceLanguage: 'zh' },
        workspaceItems: [{ id: 'chat-original', kind: 'chat' }],
        imageArtifacts: [{ id: artifactId, taskId: 'image-task', contentHash: 'a'.repeat(64) }],
        imageTasks: [{
          id: 'image-task',
          request: { prompt: 'Original', origin: { kind: 'chat', workspaceItemId: 'chat-original' } },
          result: { artifactIds: [artifactId] },
        }],
      }
      const catalog = vi.fn(async () => ({ models: [] }))
      const core = {
        // Real store reads return an independent document, not a live settings object.
        readVideoToolData: vi.fn(async () => structuredClone(data)),
        getVideoToolDataDir: () => directory,
        getVideoToolDataStore: () => ({ dataPath: resolve(directory, 'video-tool.json') }),
        getImageReferenceStagingService: () => ({ readOwnedArtifact: async () => Buffer.from('owned-fixture') }),
        getMediaConfigurationV5Service: () => ({ listRendererGenerationRuntimeCatalog: catalog }),
      } as unknown as MainCoreRuntime
      const runtime = createChatMediaWindowRuntime({
        core, workflows: {} as MainWorkflowRuntime,
        mainModuleDirectory: resolve('out/main'), isTrustedMain: event => event.sender.id === 1,
      })
      dispose = runtime.dispose
      const request = {
        workspaceItemId: 'chat-original',
        source: { kind: 'image_artifact', artifactId },
        initialMode: 'preview',
      }
      const opened = operation === 'projection' ? await runtime.service.open(1, request) : undefined
      catalog.mockClear()
      let finish!: (value: { models: [] }) => void
      catalog.mockImplementationOnce(() => new Promise((done) => { finish = done }))
      const pending = operation === 'construction'
        ? runtime.service.open(1, request)
        : runtime.service.read(1, opened!.sessionId)
      await vi.waitFor(() => expect(catalog).toHaveBeenCalledTimes(1))
      data.settings = { appearanceTheme: 'light', interfaceLanguage: 'en' }
      finish({ models: [] })
      const result = await pending

      expect(electron.created).toHaveLength(0)
      if (operation === 'construction') {
        expect(parent.webContents.send).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ theme: 'light', language: 'en' }))
      } else expect(result).toMatchObject({ theme: 'light', language: 'en', models: [] })

    })
  }
})
