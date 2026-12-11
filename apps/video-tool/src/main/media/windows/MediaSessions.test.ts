import { describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ChatMediaWindowService, type ChatMediaWindowDependencies, type ChatMediaWindowJournal } from './ChatMediaWindowService'
import { CanvasMediaWindowService, type CanvasMediaWindowDependencies, type CanvasMediaWindowJournal } from './CanvasMediaWindowService'
import { createMediaPreviewFullscreenPolicy } from './MediaPreviewFullscreenPolicy'
import { createMediaSessionMainSenderTrust } from './MediaSessionSenderTrust'
import { installElectronWindowSecurityPolicy, type ElectronSessionSecurityTarget } from '../../security/ElectronWindowSecurityPolicy'

function fixture(scope: 'chat' | 'canvas', kind: 'image' | 'video' = 'image') {
  const journals = new Map<string, ChatMediaWindowJournal | CanvasMediaWindowJournal>()
  const nativeWindow = vi.fn(async () => 999)
  const publish = vi.fn()
  const dependencies = {
    createWindow: nativeWindow, focusWindow: vi.fn(), destroyWindow: vi.fn(), requestCloseWindow: vi.fn(),
    publish, resolveSource: vi.fn(async () => ({ kind, revision: 'bytes-v1',
      mediaUrl: kind === 'image' ? 'hoodmagic-image://artifact/image-v1' : 'hoodmagic-media://artifact/video-v1',
      title: 'Original', availability: 'available', workflowRevision: 1 })),
    readEnvironment: async () => ({ theme: 'dark', language: 'zh', models: [] }),
    loadJournal: async (key: string) => journals.get(key),
    mutateJournal: async (key: string, update: (value: any) => any) => {
      const result = update(journals.get(key)); journals.set(key, result); return result
    },
    findSubmission: vi.fn(async () => undefined), cancelSubmission: vi.fn(),
    submit: vi.fn(), validateDraft: vi.fn(async (_request, _source, value) => value),
    exportOriginal: vi.fn(async () => ({ cancelled: true })),
    captureAnnotation: vi.fn(), loadAnnotation: vi.fn(), saveAnnotation: vi.fn(),
  }
  const service = scope === 'chat'
    ? new ChatMediaWindowService(dependencies as unknown as ChatMediaWindowDependencies)
    : new CanvasMediaWindowService(dependencies as unknown as CanvasMediaWindowDependencies)
  const request = scope === 'chat'
    ? { workspaceItemId: 'chat-a', source: kind === 'image' ? { kind: 'image_artifact', artifactId: 'image-v1' }
        : { kind: 'video_task', taskId: 'video-v1' }, initialMode: 'preview' }
    : { workspaceItemId: 'canvas-a', workflowId: 'workflow-a', nodeId: 'source-a',
        source: { kind: 'generation_artifact', runId: 'run-a', artifactId: kind === 'image' ? 'image-v1' : 'video-v1' },
        target: { kind: 'derived' }, initialMode: 'preview' }
  return { service, request, dependencies, nativeWindow, publish, journals }
}

describe.each(['chat', 'canvas'] as const)('%s owner-scoped Main media sessions', scope => {
  it('allows fullscreen only for the sole available video preview owned by that caller', async () => {
    const f = fixture(scope, 'video')
    expect(f.service.hasActiveVideoPreview(10)).toBe(false)
    const { sessionId } = await f.service.open(10, f.request)
    expect(f.service.hasActiveVideoPreview(10)).toBe(true)
    expect(f.service.hasActiveVideoPreview(11)).toBe(false)
    await f.service.setMode(10, sessionId, { mode: 'edit' })
    expect(f.service.hasActiveVideoPreview(10)).toBe(false)
    await f.service.setMode(10, sessionId, { mode: 'preview' })
    expect(f.service.hasActiveVideoPreview(10)).toBe(true)
    f.service.close(10, sessionId)
    expect(f.service.hasActiveVideoPreview(10)).toBe(false)
    expect(f.service.hasOwnedSession(10)).toBe(false)
  })
  it('never grants fullscreen for image, unavailable video or a retired/disposed owner', async () => {
    const f = fixture(scope)
    const image = await f.service.open(10, f.request)
    expect(f.service.hasActiveVideoPreview(10)).toBe(false)
    f.service.close(10, image.sessionId)
    f.dependencies.resolveSource.mockResolvedValue({
      kind: 'video', revision: 'bytes-v1', mediaUrl: 'hoodmagic-media://artifact/video-v1',
      title: 'Original', availability: 'missing', workflowRevision: 1,
    })
    const missing = await f.service.open(10, f.request)
    expect(f.service.hasActiveVideoPreview(10)).toBe(false)
    f.service.close(10, missing.sessionId)
    f.dependencies.resolveSource.mockResolvedValue({
      kind: 'video', revision: 'bytes-v1', mediaUrl: 'hoodmagic-media://artifact/video-v1',
      title: 'Original', availability: 'available', workflowRevision: 1,
    })
    await f.service.open(10, f.request)
    await f.service.open(11, f.request)
    f.service.closeOwner(10)
    expect(f.service.hasActiveVideoPreview(10)).toBe(false)
    expect(f.service.hasActiveVideoPreview(11)).toBe(true)
    f.service.dispose()
    expect(f.service.hasActiveVideoPreview(11)).toBe(false)
    expect(f.service.hasOwnedSession(11)).toBe(false)
  })
  it('fails closed if the owner has multiple live media sessions', async () => {
    const f = fixture(scope, 'video')
    await f.service.open(10, f.request)
    const other = await f.service.open(10, { ...f.request, workspaceItemId: 'other-project' })
    expect(f.service.hasActiveVideoPreview(10)).toBe(false)
    f.service.close(10, other.sessionId)
    expect(f.service.hasActiveVideoPreview(10)).toBe(true)
  })
  it('revokes fullscreen after source verification reports that the original is missing', async () => {
    const f = fixture(scope, 'video')
    const opened = await f.service.open(10, f.request)
    expect(f.service.hasActiveVideoPreview(10)).toBe(true)
    f.dependencies.resolveSource.mockResolvedValue({
      kind: 'video', revision: 'bytes-v1', mediaUrl: 'hoodmagic-media://artifact/video-v1',
      title: 'Original', availability: 'missing', workflowRevision: 1,
    })
    expect((await f.service.read(10, opened.sessionId)).availability).toBe('missing')
    expect(f.service.hasActiveVideoPreview(10)).toBe(false)
  })
  it('opens and deduplicates without native media windows; publishes only to its owner', async () => {
    const f = fixture(scope)
    const [a, b] = await Promise.all([f.service.open(10, f.request), f.service.open(10, f.request)])
    expect(a.sessionId).toBe(b.sessionId)
    expect(f.nativeWindow).not.toHaveBeenCalled()
    expect(await f.service.read(10, a.sessionId)).toMatchObject({ sessionId: a.sessionId, mode: 'preview' })
    expect(f.publish).toHaveBeenCalledWith(10, expect.objectContaining({ sessionId: a.sessionId }))
    await f.service.setMode(10, a.sessionId, { mode: 'edit' })
    await f.service.open(10, f.request)
    expect((await f.service.read(10, a.sessionId)).mode).toBe('edit')
  })
  it('rejects forged, foreign-owner and expired sessions, including no-payload operations', async () => {
    const f = fixture(scope), { sessionId } = await f.service.open(10, f.request)
    for (const [owner, id] of [[11, sessionId], [10, 'forged-session']] as const) {
      await expect(f.service.read(owner, id)).rejects.toThrow(/caller|session/i)
      await expect(f.service.download(owner, id)).rejects.toThrow(/caller|session/i)
      expect(() => f.service.close(owner, id)).toThrow(/caller|session/i)
    }
    f.service.close(10, sessionId)
    await expect(f.service.read(10, sessionId)).rejects.toThrow(/caller|session/i)
    expect(f.dependencies.destroyWindow).not.toHaveBeenCalled()
    expect(f.dependencies.requestCloseWindow).not.toHaveBeenCalled()
    expect(f.dependencies.cancelSubmission).not.toHaveBeenCalled()
  })
  it('retiring an owner during open cannot resurrect a late session or event', async () => {
    const f = fixture(scope)
    let resolve!: (value: any) => void
    f.dependencies.resolveSource.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    const pending = f.service.open(10, f.request)
    f.service.closeOwner(10)
    resolve({ kind: 'image', revision: 'bytes-v1', mediaUrl: 'hoodmagic-image://artifact/image-v1',
      title: 'Original', availability: 'available', workflowRevision: 1 })
    await expect(pending).rejects.toThrow(/closed/i)
    expect(f.nativeWindow).not.toHaveBeenCalled()
    expect(f.publish).not.toHaveBeenCalled()
  })
})

describe.each(['chat', 'canvas'] as const)('%s fullscreen permission with real Service and Main sender trust', scope => {
  it('uses only the trusted requesting window and current sole scope without mutating journals', async () => {
    const active = fixture(scope, 'video')
    const other = fixture(scope === 'chat' ? 'canvas' : 'chat')
    const path = resolve('tmp/fullscreen-session/index.html'), url = pathToFileURL(path).href
    const window = Object.assign(new EventEmitter(), {
      id: 10, mainFrame: { url, parent: null, isDestroyed: () => false },
      isDestroyed: () => false, setWindowOpenHandler: vi.fn(),
    })
    const authorize = createMediaPreviewFullscreenPolicy({
      isTrustedMain: createMediaSessionMainSenderTrust({ packagedRendererPath: path,
        isApplicationWebContents: sender => sender === window }),
      chatSessions: () => scope === 'chat' ? active.service : other.service,
      canvasSessions: () => scope === 'canvas' ? active.service : other.service,
    })
    let check!: Parameters<ElectronSessionSecurityTarget['setPermissionCheckHandler']>[0]
    let request!: Parameters<ElectronSessionSecurityTarget['setPermissionRequestHandler']>[0]
    installElectronWindowSecurityPolicy(window, {
      setPermissionCheckHandler: handler => { check = handler },
      setPermissionRequestHandler: handler => { request = handler },
    }, { packagedRendererPath: path, production: true, canFullscreenVideoPreview: authorize })
    const details = { isMainFrame: true, requestingUrl: url }
    const permission = () => check(window, 'fullscreen', 'file://', details)
    expect(permission()).toBe(false)
    const opened = await active.service.open(10, active.request)
    const baseline = structuredClone([...active.journals.entries()])
    const resolveCalls = active.dependencies.resolveSource.mock.calls.length
    expect(permission()).toBe(true)
    expect(check({ ...window, id: 11 }, 'fullscreen', 'file://', details)).toBe(false)
    expect(check({ ...window }, 'fullscreen', 'file://', details)).toBe(false)
    expect([...active.journals.entries()]).toEqual(baseline)
    expect(active.dependencies.resolveSource.mock.calls).toHaveLength(resolveCalls)
    const crossScope = await other.service.open(10, other.request)
    expect(permission()).toBe(false)
    other.service.close(10, crossScope.sessionId)
    expect(permission()).toBe(true)
    await active.service.setMode(10, opened.sessionId, { mode: 'edit' })
    expect(permission()).toBe(false)
    await active.service.setMode(10, opened.sessionId, { mode: 'preview' })
    expect(permission()).toBe(true)
    active.service.close(10, opened.sessionId)
    const callback = vi.fn()
    request(window, 'fullscreen', callback, details)
    expect(callback).toHaveBeenCalledExactlyOnceWith(false)
    expect(permission()).toBe(false)
  })
  it('rejects auxiliary dev paths, query/hash navigation and a destroyed requesting main frame', async () => {
    const f = fixture(scope, 'video')
    await f.service.open(10, f.request)
    const owner = { id: 10, mainFrame: { url: 'http://127.0.0.1:5173/', parent: null as unknown, isDestroyed: () => false }, isDestroyed: () => false }
    const policy = createMediaPreviewFullscreenPolicy({
      isTrustedMain: createMediaSessionMainSenderTrust({ developmentRendererUrl: 'http://127.0.0.1:5173/',
        packagedRendererPath: resolve('tmp/fullscreen-session/index.html'), isApplicationWebContents: sender => sender === owner }),
      chatSessions: () => scope === 'chat' ? f.service : undefined,
      canvasSessions: () => scope === 'canvas' ? f.service : undefined,
    })
    expect(policy(owner)).toBe(true)
    for (const path of ['auxiliary.html', '?foreign=1', '#foreign']) {
      owner.mainFrame.url = `http://127.0.0.1:5173/${path}`
      expect(policy(owner)).toBe(false)
    }
    owner.mainFrame.url = 'http://127.0.0.1:5173/'
    owner.mainFrame.parent = {}
    expect(policy(owner)).toBe(false)
    owner.mainFrame.parent = null
    owner.mainFrame.isDestroyed = () => true
    expect(policy(owner)).toBe(false)
    f.service.dispose()
    expect(policy(owner)).toBe(false)
  })
})
