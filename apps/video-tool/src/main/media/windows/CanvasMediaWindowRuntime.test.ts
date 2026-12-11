import { trackOpenedMediaSessions } from './MediaSessionTestSupport'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CANVAS_MEDIA_WINDOW_CHANNELS as C,
  type OpenCanvasMediaWindowRequest,
} from '../../../shared/ipc/canvasMediaWindow'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { registerWindowCloseGuard } from '../../security/ElectronWindowCloseBarrier'
import { createCanvasMediaWindowRuntime } from './CanvasMediaWindowRuntime'

const mocks = vi.hoisted(() => ({
  windows: [] as any[],
  created: [] as any[],
  handlers: new Map<string, (...args: any[]) => any>(),
  source: vi.fn(),
  validateDraft: vi.fn(async (_request, _source, draft) => draft),
  submit: vi.fn(),
  findSubmission: vi.fn(async () => undefined),
  catalog: vi.fn(),
  showMessageBox: vi.fn(async () => ({ response: 0 })),
  showSaveDialog: vi.fn<(...args: any[]) => Promise<{ canceled: boolean; filePath?: string }>>(),
}))
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  class Window extends EventEmitter {
    static getAllWindows() {
      return mocks.windows
    }
    destroyed = false
    webContents = Object.assign(new EventEmitter(), {
      id: 500 + mocks.created.length,
      session: {},
      isDestroyed: () => this.destroyed,
      send: vi.fn(),
      mainFrame: undefined as any,
    })
    constructor(readonly options: any = {}) {
      super()
      mocks.created.push(this)
      mocks.windows.push(this)
    }
    isDestroyed() {
      return this.destroyed
    }
    destroy() {
      if (!this.destroyed) {
        this.destroyed = true
        this.emit('closed')
      }
    }
    removeMenu() {}
    loadFile = vi.fn(async (file: string) => {
      this.webContents.mainFrame = { url: pathToFileURL(file).href, parent: null, isDestroyed: () => this.destroyed }
    })
    show = vi.fn()
    focus = vi.fn()
    restore = vi.fn()
    close = vi.fn()
    isMinimized() {
      return false
    }
    bounds: any
    getBounds() {
      return this.bounds ?? this.options
    }
    setBounds = vi.fn((bounds: any) => {
      this.bounds = bounds
    })
  }
  return {
    BrowserWindow: Window,
    dialog: { showMessageBox: mocks.showMessageBox, showSaveDialog: mocks.showSaveDialog },
    screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1280, height: 900 } }) },
    ipcMain: {
      handle: (channel: string, handler: (...args: any[]) => any) => mocks.handlers.set(channel, handler),
      removeHandler: (channel: string) => mocks.handlers.delete(channel),
    },
  }
})
vi.mock('./CanvasMediaWindowSource', () => ({ createCanvasMediaSourceResolver: () => mocks.source }))
vi.mock('./CanvasMediaWindowGeneration', () => ({
  createCanvasMediaGeneration: () => ({
    validateDraft: mocks.validateDraft,
    submit: mocks.submit,
    findSubmission: mocks.findSubmission,
    cancelSubmission: vi.fn(),
  }),
}))
vi.mock('../../security/ElectronWindowSecurityPolicy', () => ({ installElectronWindowSecurityPolicy: vi.fn() }))
vi.mock('../../security/ElectronWindowCloseBarrier', () => ({
  registerWindowCloseGuard: vi.fn(() => vi.fn()),
  withWindowCloseDecision: vi.fn((_window, decision) => decision()),
}))

const request: OpenCanvasMediaWindowRequest = {
  workspaceItemId: 'canvas',
  workflowId: 'wf',
  nodeId: 'source',
  source: { kind: 'generation_artifact', runId: 'v1', artifactId: 'a1' },
  target: { kind: 'derived' },
  initialMode: 'edit',
}
const draft = {
  kind: 'image' as const,
  modelConfigId: 'model',
  prompt: 'private Canvas draft',
  size: '1024x1024',
  quality: 'auto' as const,
  outputFormat: 'png' as const,
}
const disposals: (() => void)[] = []
afterEach(() => {
  disposals.splice(0).forEach((dispose) => {
    dispose()
  })
  mocks.created.forEach((window) => {
    window.destroy()
  })
  mocks.created.length = 0
  mocks.windows.length = 0
  mocks.handlers.clear()
  vi.clearAllMocks()
})
function fixture() {
  const directory = resolve(import.meta.dirname, '../../../../../..', 'tmp/canvas-media-runtime', randomUUID())
  const settings = { appearanceTheme: 'dark', interfaceLanguage: 'zh' }
  const parent = Object.assign(new EventEmitter(), {
    webContents: { id: 1, mainFrame: {}, isDestroyed: () => false, send: vi.fn() },
    destroyed: false,
    isDestroyed() {
      return this.destroyed
    },
    getBounds: () => ({ x: 0, y: 0, width: 1264, height: 781 }),
  })
  mocks.windows.push(parent)
  mocks.source.mockImplementation(async () => ({
    kind: 'image',
    revision: 'a'.repeat(64),
    mediaUrl: 'hoodmagic-image://artifact/a1',
    title: 'V1',
    availability: 'available',
    workflowRevision: 3,
  }))
  mocks.catalog.mockImplementation(async () => ({ models: [] }))
  mocks.showSaveDialog.mockResolvedValue({ canceled: true })
  const core = {
    readVideoToolData: async () => ({ settings: { ...settings }, assetCache: { items: [] } }),
    getVideoToolDataDir: () => directory,
    getVideoToolDataStore: () => ({ dataPath: resolve(directory, 'data.json') }),
    getMediaConfigurationV5Service: () => ({ listRendererGenerationRuntimeCatalog: mocks.catalog }),
  } as unknown as MainCoreRuntime
  const workflows = {
    getWorkflowRepository: () => ({ getWorkflow: vi.fn(), applyCanvasCommand: vi.fn() }),
    getGenerationRuntimeHost: () => ({ registerRunUpdatedListener: vi.fn(() => vi.fn()) }),
  } as unknown as MainWorkflowRuntime
  const sessions: { owner: number; sessionId: string }[] = []
  const create = () => {
    const runtime = createCanvasMediaWindowRuntime({
      core,
      workflows,
      mainModuleDirectory: resolve('apps/video-tool/out/main'),
      isTrustedMain: event => event.sender.id === 1,
    })
    trackOpenedMediaSessions(runtime.service, sessions)
    disposals.push(runtime.dispose)
    return runtime
  }
  return { directory, settings, parent, create, runtime: create(), sessions }
}

describe('Main-window Canvas media runtime', () => {
  it.each(['close-and-reopen', 'dispose'] as const)('does not export bytes after the media session expires while the native picker is pending (%s)', async expiry => {
    const f = fixture(), opened = await f.runtime.service.open(1, request)
    const destination = resolve(f.directory, '..', `export-${randomUUID()}.png`)
    await writeFile(destination, 'Existing destination must not be replaced')
    const source = await mocks.source(request)
    mocks.source.mockResolvedValue({ ...source, bytes: Buffer.from('Pinned Canvas original') })
    let finish!: (result: { canceled: boolean; filePath: string }) => void
    mocks.showSaveDialog.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const download = f.runtime.service.download(1, opened.sessionId)
    await vi.waitFor(() => expect(mocks.showSaveDialog).toHaveBeenCalledOnce())
    if (expiry === 'dispose') f.runtime.dispose()
    else {
      f.runtime.service.close(1, opened.sessionId)
      const reopened = await f.runtime.service.open(1, request)
      expect(reopened.sessionId).not.toBe(opened.sessionId)
    }
    const journals = await readdir(resolve(f.directory, 'canvas-media-drafts'))
    const before = await Promise.all(journals.map(file => readFile(resolve(f.directory, 'canvas-media-drafts', file), 'utf8')))
    finish({ canceled: false, filePath: destination })
    await expect(download).rejects.toThrow(/session|caller|closed/u)
    expect(await readFile(destination, 'utf8')).toBe('Existing destination must not be replaced')
    expect(await Promise.all(journals.map(file => readFile(resolve(f.directory, 'canvas-media-drafts', file), 'utf8')))).toEqual(before)
    expect(f.parent.isDestroyed()).toBe(false)
    expect(mocks.created).toHaveLength(0)
  })
  it('exports the verified original from a still-owned session using its owner native picker', async () => {
    const f = fixture(), opened = await f.runtime.service.open(1, request)
    const source = await mocks.source(request), bytes = Buffer.from('Pinned Canvas original')
    mocks.source.mockResolvedValue({ ...source, bytes })
    const destination = resolve(f.directory, '..', `export-${randomUUID()}.png`)
    mocks.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: destination })
    await expect(f.runtime.service.download(1, opened.sessionId)).resolves.toEqual({ cancelled: false })
    expect(mocks.showSaveDialog).toHaveBeenCalledWith(f.parent, expect.objectContaining({ defaultPath: 'canvas-original.png' }))
    expect(await readFile(destination)).toEqual(bytes)
    expect(f.parent.isDestroyed()).toBe(false)
  })
  it('deduplicates and changes mode without creating or resizing native windows; disposal leaves the App open', async () => {
    const f = fixture()
    const [a, b] = await Promise.all([f.runtime.service.open(1, request), f.runtime.service.open(1, request)])
    expect(a).toEqual(b)
    expect(mocks.created).toHaveLength(0)
    expect(f.parent.webContents.send).toHaveBeenCalledWith(C.changed, expect.objectContaining({ sessionId: a.sessionId }))
    await f.runtime.service.setMode(1, a.sessionId, { mode: 'preview' })
    await f.runtime.service.setMode(1, a.sessionId, { mode: 'edit' })
    expect(mocks.created).toHaveLength(0)
    f.runtime.dispose()
    expect(f.parent.isDestroyed()).toBe(false)
    expect(mocks.handlers.size).toBe(0)
  })
  it('stores and restores drafts only in canvas-media-drafts and refuses corrupt journals without overwriting', async () => {
    const f = fixture()
    await f.runtime.service.open(1, request)
    await f.runtime.service.save(1, f.sessions[0]!.sessionId, { draft })
    f.runtime.service.close(1, f.sessions[0]!.sessionId)
    const files = await readdir(resolve(f.directory, 'canvas-media-drafts'))
    expect(files).toHaveLength(1)
    expect(await readdir(f.directory)).toEqual(['canvas-media-drafts'])
    const restarted = f.create()
    await restarted.service.open(1, request)
    expect((await restarted.service.read(1, f.sessions[1]!.sessionId)).draft).toEqual(draft)
    restarted.service.close(1, f.sessions[1]!.sessionId)
    const file = resolve(f.directory, 'canvas-media-drafts', files[0]!)
    await writeFile(file, '{"version":broken')
    await expect(f.create().service.open(1, request)).rejects.toThrow(/not been overwritten/i)
    expect(await readFile(file, 'utf8')).toBe('{"version":broken')
  })
  it('rejects a new command at the 2048 receipt admission limit without damaging the readable journal; replay remains query-only', async () => {
    const f = fixture()
    await f.runtime.service.open(1, request)
    await f.runtime.service.save(1, f.sessions[0]!.sessionId, { draft })
    const file = resolve(
      f.directory,
      'canvas-media-drafts',
      (await readdir(resolve(f.directory, 'canvas-media-drafts')))[0]!,
    )
    const saved = JSON.parse(await readFile(file, 'utf8'))
    saved.commands = Object.fromEntries(
      Array.from({ length: 2048 }, (_, i) => [
        `command-${i}`,
        {
          fingerprint: 'b'.repeat(64),
          command: { commandId: `run-${i}`, graphCommandId: `graph-${i}`, targetNodeId: 'editor' },
          submission: {
            status: 'accepted',
            commandId: `run-${i}`,
            runId: `r-${i}`,
            workflowId: 'wf',
            nodeId: 'editor',
          },
        },
      ]),
    )
    const { canvasMediaFingerprint } = await import('./CanvasMediaWindowService')
    saved.commands['command-0'].fingerprint = canvasMediaFingerprint(draft)
    const bytes = JSON.stringify(saved)
    await writeFile(file, bytes)
    f.runtime.service.close(1, f.sessions[0]!.sessionId)
    const restarted = f.create()
    await restarted.service.open(1, request)
    const beforeDenied = await readFile(file, 'utf8')
    await expect(restarted.service.submit(1, f.sessions[1]!.sessionId, { commandId: 'overflow', draft })).rejects.toThrow(/limit|full|2048/i)
    expect(mocks.submit).not.toHaveBeenCalled()
    expect(await readFile(file, 'utf8')).toBe(beforeDenied)
    expect((await restarted.service.read(1, f.sessions[1]!.sessionId)).draft).toEqual(draft)
    expect(await restarted.service.submit(1, f.sessions[1]!.sessionId, { commandId: 'command-0', draft })).toMatchObject({
      status: 'accepted',
      runId: 'r-0',
    })
    expect(mocks.submit).not.toHaveBeenCalled()
    restarted.service.close(1, f.sessions[1]!.sessionId)
    const reopened = f.create()
    await reopened.service.open(1, request)
    expect((await reopened.service.read(1, f.sessions[2]!.sessionId)).draft).toEqual(draft)
  })
  it('migrates an actual old planned-target journal without exposing a phantom or unlocking unknown dispatch, then pins query-proven graph identity', async () => {
    const f = fixture()
    await f.runtime.service.open(1, request)
    await f.runtime.service.save(1, f.sessions[0]!.sessionId, { draft })
    const file = resolve(
      f.directory,
      'canvas-media-drafts',
      (await readdir(resolve(f.directory, 'canvas-media-drafts')))[0]!,
    )
    const saved = JSON.parse(await readFile(file, 'utf8'))
    const planned = `canvas-media-edit-${basename(file, '.json').slice(0, 40)}`
    const { canvasMediaFingerprint } = await import('./CanvasMediaWindowService')
    const submission = { status: 'acceptance_unknown', commandId: 'old-run', workflowId: 'wf', nodeId: planned }
    Object.assign(saved, {
      targetNodeId: planned,
      commandId: 'old',
      fingerprint: canvasMediaFingerprint(draft),
      submission,
      commands: {
        old: {
          fingerprint: canvasMediaFingerprint(draft),
          command: { commandId: 'old-run', graphCommandId: 'old-graph', targetNodeId: planned },
          submission,
        },
      },
    })
    await writeFile(file, JSON.stringify(saved))
    f.runtime.service.close(1, f.sessions[0]!.sessionId)
    const restarted = f.create()
    await restarted.service.open(1, request)
    expect(await restarted.service.read(1, f.sessions[1]!.sessionId)).toMatchObject({ submission: { status: 'acceptance_unknown' }, draft })
    expect((await restarted.service.read(1, f.sessions[1]!.sessionId)).targetNodeId).toBeUndefined()
    expect((await restarted.service.read(1, f.sessions[1]!.sessionId)).submission?.nodeId).toBeUndefined()
    const migrated = JSON.parse(await readFile(file, 'utf8'))
    expect(migrated.targetNodeId).toBeUndefined()
    expect(migrated.commands.old.command.targetNodeId).toBe(planned)
    await restarted.service.save(1, f.sessions[1]!.sessionId, { draft })
    expect((await restarted.service.submit(1, f.sessions[1]!.sessionId, { commandId: 'new', draft })).status).toBe('acceptance_unknown')
    expect(mocks.submit).not.toHaveBeenCalled()
    mocks.findSubmission.mockResolvedValueOnce({
      status: 'acceptance_unknown',
      commandId: 'old-run',
      workflowId: 'wf',
      nodeId: 'image-2',
    } as never)
    expect(await restarted.service.recover(1, f.sessions[1]!.sessionId)).toMatchObject({ status: 'acceptance_unknown', nodeId: 'image-2' })
    expect((await restarted.service.read(1, f.sessions[1]!.sessionId)).targetNodeId).toBe('image-2')
    restarted.service.close(1, f.sessions[1]!.sessionId)
    const reopened = f.create()
    await reopened.service.open(1, request)
    expect((await reopened.service.read(1, f.sessions[2]!.sessionId)).targetNodeId).toBe('image-2')
    expect((await reopened.service.submit(1, f.sessions[2]!.sessionId, { commandId: 'later', draft })).status).toBe('acceptance_unknown')
    expect(mocks.submit).not.toHaveBeenCalled()
  })
  it('shares only explicit playback arbitration with other windows and validates player intent', async () => {
    const f = fixture()
    await f.runtime.service.open(1, request)
    f.parent.webContents.send.mockClear()
    const event = { sender: f.parent.webContents, senderFrame: f.parent.webContents.mainFrame }
    const playback = mocks.handlers.get(C.playback)!
    await playback(event, { playerId: 'canvas-player', playing: false })
    expect(f.parent.webContents.send).not.toHaveBeenCalled()
    await playback(event, { playerId: 'canvas-player', playing: true })
    expect(f.parent.webContents.send).toHaveBeenCalledWith(C.playbackChanged, {
      playerId: 'canvas-player',
      webContentsId: 1,
    })
    expect(() => playback(event, { playerId: 'file:///untrusted', playing: true })).toThrow()
  })
  it('uses latest preferences after awaited catalog loading for construction and live projection', async () => {
    const f = fixture()
    mocks.catalog.mockImplementationOnce(async () => {
      f.settings.appearanceTheme = 'light'
      f.settings.interfaceLanguage = 'en'
      return { models: [] }
    })
    await f.runtime.service.open(1, request)
    expect(mocks.created).toHaveLength(0)
    expect(await f.runtime.service.read(1, f.sessions[0]!.sessionId)).toMatchObject({ theme: 'light', language: 'en' })
    f.settings.appearanceTheme = 'dark'
    await f.runtime.service.synchronize()
    expect(f.parent.webContents.send).toHaveBeenLastCalledWith(
      C.changed,
      expect.objectContaining({ theme: 'dark' }),
    )
  })
  it('keeps native close dirty decisions local while retaining already saved drafts', async () => {
    const f = fixture()
    await f.runtime.service.open(1, request)
    await f.runtime.service.save(1, f.sessions[0]!.sessionId, { draft })
    f.runtime.service.markDirty(1, f.sessions[0]!.sessionId, { dirty: true })
    const prepare = vi.mocked(registerWindowCloseGuard).mock.calls[0]![1]!
    mocks.showMessageBox.mockResolvedValueOnce({ response: 0 })
    expect(await prepare()).toBe(false)
    mocks.showMessageBox.mockResolvedValueOnce({ response: 1 })
    expect(await prepare()).toBe(true)
    expect((await f.runtime.service.read(1, f.sessions[0]!.sessionId)).draft).toEqual(draft)
  })
  it.each([true, false])(
    'does not leave a child registered when its owner retires during construction (destroyed=%s)',
    async (destroyed) => {
      const f = fixture()
      mocks.catalog.mockImplementationOnce(async () => {
        f.runtime.service.closeOwner(1)
        f.parent.destroyed = destroyed
        return { models: [] }
      })
      await expect(f.runtime.service.open(1, request)).rejects.toThrow()
      for (const window of mocks.created) {
        expect(window.isDestroyed()).toBe(true)
        expect(window.show).not.toHaveBeenCalled()
      }
    },
  )
})
