import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { resolve } from 'node:path'
import type { LocalAssetImportResult } from '@hoodmagic/video-core'
import type { BrowserWindow } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatMediaWindowApi, ChatMediaWindowSession } from '../../../shared/ipc/chatMediaWindow'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { withWindowCloseDecision } from '../../security/ElectronWindowCloseBarrier'
import { createChatMediaWindowRuntime } from './ChatMediaWindowRuntime'
import type { registerChatMediaWindowIpc } from './registerChatMediaWindowIpc'

type DocumentResult = Awaited<ReturnType<ChatMediaWindowApi['importVideoDocument']>>
type Registration = Parameters<typeof registerChatMediaWindowIpc>[1]
type StubWindow = {
  webContents: { id: number; isDestroyed(): boolean; send: ReturnType<typeof vi.fn> }
  isDestroyed(): boolean
  destroy(): void
}
const electron = vi.hoisted(() => ({
  windows: [] as unknown[],
  created: [] as StubWindow[],
  registration: undefined as Registration | undefined,
}))
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  class Window extends EventEmitter {
    static getAllWindows() {
      return electron.windows
    }
    destroyed = false
    webContents = Object.assign(new EventEmitter(), {
      id: 600 + electron.created.length,
      session: {},
      send: vi.fn(),
      isDestroyed: () => this.destroyed,
    })
    constructor() {
      super()
      electron.created.push(this)
      electron.windows.push(this)
    }
    isDestroyed() {
      return this.destroyed
    }
    destroy() {
      this.destroyed = true
      this.emit('closed')
    }
    removeMenu() {}
    loadFile = vi.fn(async () => {})
    show = vi.fn()
  }
  return {
    BrowserWindow: Window,
    dialog: { showMessageBox: vi.fn() },
    screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1280, height: 900 } }) },
    ipcMain: {},
  }
})
vi.mock('../../security/ElectronWindowSecurityPolicy', () => ({
  installElectronWindowSecurityPolicy: vi.fn(),
}))
vi.mock('../../security/ElectronWindowCloseBarrier', () => ({
  registerWindowCloseGuard: vi.fn(() => vi.fn()),
  withWindowCloseDecision: vi.fn((_window, decision) => decision()),
}))
vi.mock('./registerChatMediaWindowIpc', () => ({
  registerChatMediaWindowIpc: (_registrar: unknown, registration: Registration) => {
    electron.registration = registration
    return { dispose: vi.fn() }
  },
}))

const disposers: (() => void)[] = []
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose()
  for (const window of electron.created) if (!window.isDestroyed()) window.destroy()
  electron.windows.length = 0
  electron.created.length = 0
  electron.registration = undefined
  vi.clearAllMocks()
})

function deferred<T>() {
  let settle!: (value: T) => void
  const promise = new Promise<T>((resolve) => {
    settle = resolve
  })
  return { promise, resolve: settle }
}
const document = { assetId: 'c63bb1fc-a37b-4fc0-87ec-1b31278184d2', name: 'reference.pdf' }

async function fixture(kind: 'image' | 'video' = 'video', mode: 'preview' | 'edit' = 'edit') {
  const parent = Object.assign(new EventEmitter(), {
    webContents: { id: 1, send: vi.fn(), isDestroyed: () => false },
    destroyed: false,
    isDestroyed() { return this.destroyed },
    destroy() { this.destroyed = true; EventEmitter.prototype.emit.call(this, 'closed') },
    getBounds: () => ({ x: 0, y: 0, width: 1264, height: 781 }),
  })
  electron.windows.push(parent)
  const directory = resolve('../../tmp/chat-media-document-import', randomUUID())
  const data = {
    settings: {},
    workspaceItems: [{ id: 'original-chat', kind: 'chat' }],
    tasks: [{ id: 'original-video', conversationId: 'original-chat', status: 'succeeded' }],
    imageArtifacts: [
      { id: 'original-image', taskId: 'image-task', contentHash: 'a'.repeat(64), width: 300, height: 400 },
    ],
    imageTasks: [
      {
        id: 'image-task',
        request: { prompt: 'Original image', origin: { kind: 'chat', workspaceItemId: 'original-chat' } },
        result: { artifactIds: ['original-image'] },
      },
    ],
    assetCache: { items: [] },
  }
  const importDocument = vi.fn(async (_owner?: BrowserWindow): Promise<DocumentResult> => ({ cancelled: true }))
  const importAssets = vi.fn(async (): Promise<LocalAssetImportResult> => ({ cancelled: true, items: [] }))
  const core = {
    readVideoToolData: async () => data,
    getVideoToolDataDir: () => directory,
    getVideoToolDataStore: () => ({ dataPath: resolve(directory, 'video-tool.json') }),
    getImageReferenceStagingService: () => ({ readOwnedArtifact: async () => Buffer.from('owned-image') }),
    getMediaConfigurationV5Service: () => ({ listRendererGenerationRuntimeCatalog: async () => ({ models: [] }) }),
    getVideoDocumentService: () => ({ import: importDocument }),
    getLocalAssetUploadService: () => ({ importLocalAssets: importAssets }),
  } as unknown as MainCoreRuntime
  const runtime = createChatMediaWindowRuntime({
    core,
    workflows: {} as MainWorkflowRuntime,
    mainModuleDirectory: resolve('out/main'),
    isTrustedMain: event => event.sender.id === 1,
  })
  disposers.push(runtime.dispose)
  const opened = await runtime.service.open(1, {
    workspaceItemId: 'original-chat',
    source:
      kind === 'video'
        ? { kind: 'video_task', taskId: 'original-video' }
        : { kind: 'image_artifact', artifactId: 'original-image' },
    initialMode: mode,
  })
  const owner = parent
  const registration = electron.registration
  if (!registration) throw new Error('The fixture did not register media IPC.')
  const child = 1, sessionId = opened.sessionId
  return { runtime, data, owner, child, sessionId, importDocument, importAssets, registration }

}

describe('Chat media-window document import lifecycle', () => {
  it('binds the document picker and close decision to the exact child, preserving cancellation', async () => {
    const f = await fixture()
    const read = vi.spyOn(f.runtime.service, 'read')
    await expect(f.registration.importDocument(f.child, f.sessionId)).resolves.toEqual({ cancelled: true })
    expect(f.importDocument).toHaveBeenCalledExactlyOnceWith(f.owner)
    expect(withWindowCloseDecision).toHaveBeenCalledExactlyOnceWith(f.owner, expect.any(Function))
    expect(read.mock.calls).toEqual([[f.child, f.sessionId], [f.child, f.sessionId]])
  })

  it('returns only the opaque document identity and safe name after a successful import', async () => {
    const f = await fixture()
    f.importDocument.mockResolvedValueOnce({
      cancelled: false,
      document: { ...document, filePath: 'C:/private/input.pdf', contentHash: 'main-only-hash' },
      diagnostics: 'provider-secret',
    } as DocumentResult)
    const result = await f.registration.importDocument(f.child, f.sessionId)
    expect(result).toEqual({ cancelled: false, document })
    expect(JSON.stringify(result)).not.toMatch(/private|contentHash|diagnostics|secret|filePath/u)
  })

  it.each([
    ['image', 'edit'],
    ['video', 'preview'],
  ] as const)('rejects %s/%s before opening a picker', async (kind, mode) => {
    const f = await fixture(kind, mode)
    await expect(f.registration.importDocument(f.child, f.sessionId)).rejects.toThrow('video editor')
    expect(f.importDocument).not.toHaveBeenCalled()
    expect(withWindowCloseDecision).not.toHaveBeenCalled()
  })

  it('rejects a foreign caller without a live owning session', async () => {
    const f = await fixture()
    await expect(f.registration.importDocument(999, f.sessionId)).rejects.toThrow('caller')
    expect(f.importDocument).not.toHaveBeenCalled()
  })

  it.each([
    { sessionId: 'other-session' },
    { workspaceItemId: 'other-chat' },
    { source: { kind: 'video_task', taskId: 'other-video' } },
    { primarySource: { kind: 'video_task', taskId: 'other-video' } },
    { mode: 'preview' },
  ] as const)('rejects late results after the captured editor changes: %j', async (patch) => {
    const f = await fixture()
    const before = await f.runtime.service.read(f.child, f.sessionId)
    vi.spyOn(f.runtime.service, 'read')
      .mockResolvedValueOnce(before)
      .mockResolvedValueOnce({ ...before, ...patch } as ChatMediaWindowSession)
    f.importDocument.mockResolvedValueOnce({ cancelled: false, document })
    await expect(f.registration.importDocument(f.child, f.sessionId)).rejects.toThrow('source changed')
    expect(f.importDocument).toHaveBeenCalledTimes(1)
  })

  it('revalidates the original Chat after asynchronous selection rather than using the current project', async () => {
    const f = await fixture()
    f.importDocument.mockImplementationOnce(async () => {
      f.data.workspaceItems.length = 0
      return { cancelled: false, document }
    })
    await expect(f.registration.importDocument(f.child, f.sessionId)).rejects.toThrow('originating Chat')
  })

  it('allows a Main-controlled resource refresh without treating its URL as the business source', async () => {
    const f = await fixture()
    const before = await f.runtime.service.read(f.child, f.sessionId)
    const after = { ...before, mediaUrl: `${before.mediaUrl.split('?')[0]}?recovery=main-issued-refresh` }
    const original = structuredClone(after)
    vi.spyOn(f.runtime.service, 'read').mockResolvedValueOnce(before).mockResolvedValueOnce(after)
    f.importDocument.mockResolvedValueOnce({ cancelled: false, document })
    await expect(f.registration.importDocument(f.child, f.sessionId)).resolves.toEqual({ cancelled: false, document })
    expect(after).toEqual(original)
  })

  it('rejects a late result when the owning child closes during native selection', async () => {
    const f = await fixture()
    const selection = deferred<DocumentResult>()
    f.importDocument.mockImplementationOnce(() => selection.promise)
    const pending = f.registration.importDocument(f.child, f.sessionId)
    await vi.waitFor(() => expect(f.importDocument).toHaveBeenCalledTimes(1))
    f.owner.destroy()
    selection.resolve({ cancelled: false, document })
    await expect(pending).rejects.toThrow(/caller|closed/u)
  })

  it('deduplicates document pickers and releases the gate after cancellation', async () => {
    const f = await fixture()
    const selection = deferred<DocumentResult>()
    f.importDocument.mockImplementationOnce(() => selection.promise)
    const pending = f.registration.importDocument(f.child, f.sessionId)
    try {
      await vi.waitFor(() => expect(f.importDocument).toHaveBeenCalledTimes(1))
      await expect(f.registration.importDocument(f.child, f.sessionId)).rejects.toThrow('already pending')
      expect(f.importDocument).toHaveBeenCalledTimes(1)
    } finally {
      selection.resolve({ cancelled: true })
      await pending
    }
    await expect(f.registration.importDocument(f.child, f.sessionId)).resolves.toEqual({ cancelled: true })
    expect(f.importDocument).toHaveBeenCalledTimes(2)
  })

  it('does not open a local-media picker while a document picker owns the same child', async () => {
    const f = await fixture()
    const selection = deferred<DocumentResult>()
    f.importDocument.mockImplementationOnce(() => selection.promise)
    const pending = f.registration.importDocument(f.child, f.sessionId)
    try {
      await vi.waitFor(() => expect(f.importDocument).toHaveBeenCalledTimes(1))
      await expect(
        f.registration.importLocalAssets(f.child, f.sessionId, { assetType: 'Image', allowMultiple: false }),
      ).rejects.toThrow('already pending')
      expect(f.importAssets).not.toHaveBeenCalled()
    } finally {
      selection.resolve({ cancelled: true })
      await pending
    }
    await expect(
      f.registration.importLocalAssets(f.child, f.sessionId, { assetType: 'Image', allowMultiple: false }),
    ).resolves.toEqual({ cancelled: true, items: [] })
  })

  it('does not open a document picker while a local-media picker owns the same child', async () => {
    const f = await fixture()
    const selection = deferred<LocalAssetImportResult>()
    f.importAssets.mockImplementationOnce(() => selection.promise)
    const pending = f.registration.importLocalAssets(f.child, f.sessionId, { assetType: 'Image', allowMultiple: false })
    try {
      await vi.waitFor(() => expect(f.importAssets).toHaveBeenCalledTimes(1))
      await expect(f.registration.importDocument(f.child, f.sessionId)).rejects.toThrow('already pending')
      expect(f.importDocument).not.toHaveBeenCalled()
    } finally {
      selection.resolve({ cancelled: true, items: [] })
      await pending
    }
    await expect(f.registration.importDocument(f.child, f.sessionId)).resolves.toEqual({ cancelled: true })
  })

  it('releases the document gate after a failed import instead of treating it as cancellation', async () => {
    const f = await fixture()
    f.importDocument.mockRejectedValueOnce(Error('Document validation failed'))
    await expect(f.registration.importDocument(f.child, f.sessionId)).rejects.toThrow('validation failed')
    await expect(f.registration.importDocument(f.child, f.sessionId)).resolves.toEqual({ cancelled: true })
    expect(f.importDocument).toHaveBeenCalledTimes(2)
  })

  it('keeps a native picker gate per actual owner across multiple sessions', async () => {
    const f = await fixture()
    f.data.tasks.push({ id: 'second-video', conversationId: 'original-chat', status: 'succeeded' })
    const second = await f.runtime.service.open(1, {
      workspaceItemId: 'original-chat', source: { kind: 'video_task', taskId: 'second-video' }, initialMode: 'edit',
    })
    const selection = deferred<DocumentResult>()
    f.importDocument.mockImplementationOnce(() => selection.promise)
    const pending = f.registration.importDocument(1, f.sessionId)
    try {
      await vi.waitFor(() => expect(f.importDocument).toHaveBeenCalledTimes(1))
      await expect(f.registration.importDocument(1, second.sessionId)).rejects.toThrow('already pending')
      expect(f.importDocument).toHaveBeenCalledTimes(1)
    } finally { selection.resolve({ cancelled: true }); await pending }
    await expect(f.registration.importDocument(1, second.sessionId)).resolves.toEqual({ cancelled: true })
  })
})
