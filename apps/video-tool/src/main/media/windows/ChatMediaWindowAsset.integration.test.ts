import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve, toNamespacedPath } from 'node:path'
import { promisify } from 'node:util'
import type { AssetItem } from '@hoodmagic/video-core'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { CHAT_MEDIA_WINDOW_CHANNELS as C, parseOpenChatMediaWindow } from '../../../shared/ipc/chatMediaWindow'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { bundledVideoTranscoder } from '../../videos/videoPreviewProxy'
import { createChatMediaWindowRuntime } from './ChatMediaWindowRuntime'

const electron = vi.hoisted(() => ({
  windows: [] as any[],
  handlers: new Map<string, Function>(),
  showSaveDialog: vi.fn(),
}))
vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => electron.windows },
  dialog: { showSaveDialog: electron.showSaveDialog, showMessageBox: vi.fn() },
  ipcMain: {
    on: vi.fn(),
    handle: (channel: string, handler: Function) => {
      electron.handlers.set(channel, handler)
    },
    removeHandler: (channel: string) => {
      electron.handlers.delete(channel)
    },
  },
}))
vi.mock('../../security/ElectronWindowCloseBarrier', () => ({
  registerWindowCloseGuard: vi.fn(() => vi.fn()),
  withWindowCloseDecision: (_owner: unknown, action: () => unknown) => action(),
}))
let bytes: Buffer
beforeAll(async () => {
  const directory = resolve(process.cwd(), '../../tmp/chat-video-asset-original', randomUUID())
  await mkdir(directory, { recursive: true })
  const file = join(directory, 'fixture.mp4')
  await promisify(execFile)(
    bundledVideoTranscoder(),
    [
      '-nostdin',
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=blue:s=64x48:r=12:d=1',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      toNamespacedPath(file),
    ],
    { windowsHide: true },
  )
  bytes = await readFile(file)
})
const disposals: (() => void)[] = []
afterEach(() => {
  disposals.splice(0).forEach((dispose) => {
    dispose()
  })
  electron.handlers.clear()
  electron.windows.splice(0)
  vi.clearAllMocks()
})
async function fixture(managed = false) {
  const directory = resolve(process.cwd(), '../../tmp/chat-video-asset-original', randomUUID())
  const dataDir = join(directory, 'data'),
    local = join(dataDir, 'local'),
    generated = join(dataDir, 'video')
  await Promise.all([mkdir(local, { recursive: true }), mkdir(generated, { recursive: true })])
  const hash = createHash('sha256').update(bytes).digest('hex'),
    contentId = `${hash}.mp4`
  const filePath = join(local, 'uploaded.mp4')
  await writeFile(filePath, bytes)
  const asset: AssetItem = {
    id: 'uploaded-video',
    assetType: 'Video',
    status: 'Active',
    libraryKind: 'local',
    name: 'Uploaded',
    assetUrl: managed ? `hoodmagic-media://workbench/${contentId}` : 'hoodmagic-media://artifact/uploaded-video',
    localFilePath: filePath,
    contentHash: hash,
    sizeBytes: bytes.length,
    mimeType: 'video/mp4',
  }
  const data = {
    settings: {},
    workspaceItems: [
      { id: 'chat-original', kind: 'chat' },
      { id: 'canvas-other', kind: 'canvas' },
    ],
    imageArtifacts: [],
    imageTasks: [],
    tasks: [],
    assetCache: { items: [asset] },
  }
  const parent = Object.assign(new EventEmitter(), {
    webContents: {
      id: 1,
      mainFrame: { parent: null, url: 'file:///main/index.html' },
      isDestroyed: () => false,
      send: vi.fn(),
    },
    isDestroyed: () => false,
  })
  electron.windows.push(parent)
  const library = {
    initialize: vi.fn(async () => {}),
    managed: {
      resolve: vi.fn(async () => ({
        filePath,
        content: {
          id: contentId,
          sha256: hash,
          sizeBytes: bytes.length,
          contentKind: 'video',
          mimeType: 'video/mp4',
          originalName: 'Uploaded.mp4',
        },
      })),
    },
  }
  const core = {
    readVideoToolData: async () => structuredClone(data),
    getVideoToolDataDir: () => dataDir,
    getVideoToolDataStore: () => ({ dataPath: join(dataDir, 'video-tool.json') }),
    getLocalAssetResultsDir: () => local,
    getGeneratedVideoResultsDir: () => generated,
    getWorkbenchLibraryService: () => library,
    getMediaConfigurationV5Service: () => ({ listRendererGenerationRuntimeCatalog: async () => ({ models: [] }) }),
    getVideoAnnotationService: () => ({ project: async () => [] }),
  } as unknown as MainCoreRuntime
  const runtime = createChatMediaWindowRuntime({
    core,
    workflows: {} as MainWorkflowRuntime,
    mainModuleDirectory: directory,
    isTrustedMain: (event) => event.sender.id === 1 && event.senderFrame === parent.webContents.mainFrame,
  })
  disposals.push(runtime.dispose)
  const request = {
    workspaceItemId: 'chat-original',
    source: { kind: 'asset' as const, assetId: asset.id },
    initialMode: 'edit' as const,
    initialFrameId: 'frame-a',
  }
  const event = { sender: parent.webContents, senderFrame: parent.webContents.mainFrame }
  return { directory, filePath, asset, data, hash, library, core, runtime, request, event }
}
describe('Chat Main video assets through the real owner-scoped runtime', () => {
  it('parses only an asset identity and a stable frame id, never renderer locators or owners', () => {
    const intent = {
      workspaceItemId: 'chat',
      source: { kind: 'asset', assetId: 'uploaded' },
      initialMode: 'edit',
      initialFrameId: 'frame-a',
    }
    expect(parseOpenChatMediaWindow(intent)).toEqual(intent)
    for (const invalid of [
      { ...intent, source: { ...intent.source, url: 'file:///private/original.mp4' } },
      { ...intent, initialFrameId: '../arbitrary' },
      { ...intent, ownerId: 7 },
      { ...intent, source: { kind: 'asset', assetId: '../private' } },
    ])
      expect(() => parseOpenChatMediaWindow(invalid)).toThrow()
  })
  it.each([false, true])(
    'opens a verified uploaded/managed original (managed=%s) and downloads the same bytes',
    async (managed) => {
      const f = await fixture(managed)
      const opened = await electron.handlers.get(C.open)!(f.event, f.request)
      const session = await electron.handlers.get(C.read)!(f.event, opened.sessionId)
      expect(session).toMatchObject({
        kind: 'video',
        primarySource: f.request.source,
        source: f.request.source,
        width: 64,
        height: 48,
        initialFrameId: 'frame-a',
        frameSelectionRevision: 0,
      })
      const url = new URL(session.mediaUrl)
      expect(url.protocol).toBe('hoodmagic-media:')
      expect(url.hostname).toBe(managed ? 'workbench' : 'artifact')
      expect(url.searchParams.get('mediaSession')).toBe(opened.sessionId)
      const destination = join(f.directory, 'export.mp4')
      electron.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: destination })
      expect(await electron.handlers.get(C.download)!(f.event, opened.sessionId)).toEqual({ cancelled: false })
      expect(await readFile(destination)).toEqual(bytes)
      expect(electron.windows).toHaveLength(1)
    },
  )
  it('rejects foreign owners and subframes at the asset IPC entry before issuing any session', async () => {
    const f = await fixture(),
      open = electron.handlers.get(C.open)!
    expect(() => open({ ...f.event, sender: { ...f.event.sender, id: 2 } }, f.request)).toThrow(/role/u)
    expect(() => open({ ...f.event, senderFrame: {} }, f.request)).toThrow(/role/u)
    expect(f.event.sender.send).not.toHaveBeenCalled()
    expect(electron.windows).toHaveLength(1)
  })
  it('rejects a managed locator whose resolved original does not match the asset hash', async () => {
    const f = await fixture(true)
    const original = await f.library.managed.resolve()
    f.library.managed.resolve.mockResolvedValue({
      ...original,
      content: { ...original.content, sha256: 'b'.repeat(64) },
    })
    await expect(f.runtime.service.open(1, f.request)).rejects.toThrow(/unavailable|changed/u)
    expect(f.event.sender.send).not.toHaveBeenCalled()
  })
  it.each(['inactive', 'image', 'remote', 'hash', 'url', 'outside', 'canvas'] as const)(
    'rejects an invalid Chat asset before creating a session: %s',
    async (defect) => {
      const f = await fixture()
      if (defect === 'inactive') f.asset.status = 'Failed'
      if (defect === 'image') f.asset.assetType = 'Image'
      if (defect === 'remote') f.asset.libraryKind = 'virtual_human'
      if (defect === 'hash') f.asset.contentHash = 'b'.repeat(64)
      if (defect === 'url') f.asset.assetUrl = 'https://untrusted.invalid/video.mp4'
      if (defect === 'outside') {
        f.asset.localFilePath = join(f.directory, 'outside.mp4')
        await writeFile(f.asset.localFilePath, bytes)
      }
      await expect(
        f.runtime.service.open(1, {
          ...f.request,
          ...(defect === 'canvas' ? { workspaceItemId: 'canvas-other' } : {}),
        }),
      ).rejects.toThrow()
      expect(electron.windows).toHaveLength(1)
    },
  )
  it('reads and recovers asset operation drafts in the existing Chat namespace without an external prompt write', async () => {
    const f = await fixture()
    const draft = {
      source: f.request.source,
      modelConfigId: '',
      prompt: 'saved asset instruction',
      duration: -1,
      resolution: '720p',
      outputFormat: 'mp4',
      direction: 'forward',
    }
    await electron.handlers.get(C.writeOperationDraft)!(f.event, {
      workspaceItemId: f.request.workspaceItemId,
      source: f.request.source,
      draft,
      operationId: 'draft-asset-a',
      expectedRevision: 0,
      activate: false,
    })
    const opened = await f.runtime.service.open(1, f.request)
    const migratedDraft = { ...draft, annotationPrompt: { schemaVersion: 1, bindings: [] } }
    expect((await f.runtime.service.read(1, opened.sessionId)).draft).toEqual({
      kind: 'video',
      operationDraft: migratedDraft,
    })
    f.runtime.service.close(1, opened.sessionId)
    const reopened = await f.runtime.service.open(1, f.request)
    expect((await f.runtime.service.read(1, reopened.sessionId)).draft).toEqual({
      kind: 'video',
      operationDraft: migratedDraft,
    })
    expect(
      await electron.handlers.get(C.readOperationDraft)!(f.event, { workspaceItemId: f.request.workspaceItemId }),
    ).toEqual({ revision: 0, materials: [] })
  })
  it('revalidates the exact session after the system save picker before exporting an asset', async () => {
    const f = await fixture(),
      opened = await f.runtime.service.open(1, f.request)
    let choose!: (value: { canceled: false; filePath: string }) => void
    electron.showSaveDialog.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          choose = resolve
        }),
    )
    const download = f.runtime.service.download(1, opened.sessionId)
    await vi.waitFor(() => expect(electron.showSaveDialog).toHaveBeenCalledOnce())
    f.runtime.service.close(1, opened.sessionId)
    const destination = join(f.directory, 'closed-export.mp4')
    choose({ canceled: false, filePath: destination })
    await expect(download).rejects.toThrow(/caller|session/u)
    await expect(readFile(destination)).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
