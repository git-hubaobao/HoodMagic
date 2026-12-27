import { describe, expect, it, vi } from 'vitest'
import type { CanvasMediaWindowDraft, CanvasMediaWindowSession, OpenCanvasMediaWindowRequest } from '../../../../shared/ipc/canvasMediaWindow'
import { MediaWorkspaceCoordinator, registerMediaWorkspaceOpener, withMediaWorkspace, type MediaWorkspaceDesktopApi } from './MediaWorkspaceCoordinator'

const intent = {
  workspaceItemId: 'canvas-A', workflowId: 'workflow-A', nodeId: 'node-A',
  source: { kind: 'image_artifact', artifactId: 'image-2' }, target: { kind: 'derived' }, initialMode: 'preview',
} as const satisfies OpenCanvasMediaWindowRequest
const otherBoard = { ...intent, workspaceItemId: 'canvas-B', workflowId: 'workflow-B', nodeId: 'node-B' }
function fixture() {
  let count = 0
  const sessions = new Map<string, CanvasMediaWindowSession>()
  const callbacks = new Set<(session: CanvasMediaWindowSession) => void>()
  const canvas = {
    readSession: vi.fn(async (sessionId: string) => sessions.get(sessionId)),
    close: vi.fn(async (_sessionId: string) => {}),
    setMode: vi.fn(async (sessionId: string, request: { mode: 'preview' | 'edit' }) => {
      const session = sessions.get(sessionId)!
      const next = { ...session, mode: request.mode }
      sessions.set(sessionId, next)
      return next
    }),
    onSessionChanged: (callback: (session: CanvasMediaWindowSession) => void) => {
      callbacks.add(callback)
      return () => { callbacks.delete(callback) }
    },
    onPlaybackChanged: () => () => {},
    submit: vi.fn(async (_sessionId: string, _value: unknown) => ({ status: 'accepted' })),
  }
  const desktop = {
    canvasMediaSessions: canvas,
    openCanvasMediaWindow: vi.fn(async (value: OpenCanvasMediaWindowRequest) => {
      const session: CanvasMediaWindowSession = {
        ...value, sessionId: 'canvas-' + (++count), kind: value.source.kind === 'video_task' ? 'video' : 'image',
        mediaUrl: 'hoodmagic-image://artifact/image-2', title: 'Image 2', mode: value.initialMode,
        theme: 'dark', language: 'en', models: [], availability: 'available', draftRevision: 0, workflowRevision: 1,
      }
      sessions.set(session.sessionId, session)
      return { sessionId: session.sessionId }
    }),
  } as unknown as MediaWorkspaceDesktopApi
  return { desktop, canvas, sessions, emit: (session: CanvasMediaWindowSession) => callbacks.forEach(callback => { callback(session) }) }
}

describe('Main-owned media workspace UI lifetime', () => {
  it('preserves a fallback bridge when unknown namespace properties are generic functions', () => {
    const fallback = new Proxy({}, { get: () => () => Promise.resolve() }) as MediaWorkspaceDesktopApi
    expect(withMediaWorkspace(fallback)).toBe(fallback)
    expect(typeof withMediaWorkspace(fallback).getSettings).toBe('function')
  })
  it('adapts the frozen contextBridge object without Proxy invariant violations', () => {
    const f = fixture()
    Object.freeze(f.desktop)
    const api = withMediaWorkspace(f.desktop)
    expect(api).not.toHaveProperty('openChatMediaWindow')
    expect(api).not.toHaveProperty('chatMediaSessions')
    expect(api.openCanvasMediaWindow).not.toBe(f.desktop.openCanvasMediaWindow)
    expect(withMediaWorkspace(f.desktop)).toBe(api)
    expect(api.canvasMediaSessions).toBe(f.desktop.canvasMediaSessions)
  })
  it('rejects a retired workspace-only request before opening a Canvas session', async () => {
    const f = fixture(), host = new MediaWorkspaceCoordinator()
    const legacy = { workspaceItemId: 'retired', source: intent.source, initialMode: 'preview' }
    await expect(host.open(f.desktop, legacy as OpenCanvasMediaWindowRequest)).rejects.toThrow('Invalid Canvas media window intent')
    expect(f.desktop.openCanvasMediaWindow).not.toHaveBeenCalled()
    expect(host.getSnapshot()).toBeUndefined()
  })
  it('binds submission to the exact clicked Canvas source session', async () => {
    const f = fixture(), host = new MediaWorkspaceCoordinator()
    const opened = await host.open(f.desktop, intent)
    const state = host.getSnapshot()!
    await state.api.submit({ commandId: 'edit-once', draft: { kind: 'image', modelConfigId: 'm', prompt: 'latest', size: 'auto', quality: 'auto', outputFormat: 'png' } })
    expect(f.canvas.submit.mock.calls[0]?.[0]).toBe(opened.sessionId)
    expect(f.canvas.submit).toHaveBeenCalledOnce()
    expect(state.session.source).toEqual(intent.source)
  })
  it('reuses repeated opens without new drafts; preview clicks do not downgrade a dirty editor', async () => {
    const f = fixture(), host = new MediaWorkspaceCoordinator()
    const opened = await host.open(f.desktop, intent)
    await host.open(f.desktop, { ...intent, initialMode: 'edit' })
    expect(host.getSnapshot()?.session.mode).toBe('edit')
    expect(await host.open(f.desktop, intent)).toEqual(opened)
    expect(f.desktop.openCanvasMediaWindow).toHaveBeenCalledTimes(1)
    expect(f.canvas.setMode).toHaveBeenCalledTimes(1)
  })
  it('advances a repeated frame navigation on the same session without replacing its draft', async () => {
    const f = fixture(), host = new MediaWorkspaceCoordinator()
    const videoIntent = { ...intent, source: { kind: 'video_task' as const, taskId: 'video-one' } }
    const opened = await host.open(f.desktop, { ...videoIntent, initialMode: 'edit', initialFrameId: 'frame-one' })
    const previous = f.sessions.get(opened.sessionId) as CanvasMediaWindowSession
    const draft: CanvasMediaWindowDraft = { kind: 'video', operationDraft: { source: { kind: 'video_task', taskId: 'video-one' },
      modelConfigId: 'm', prompt: 'Authored', duration: -1, resolution: '720p', outputFormat: 'mp4', direction: 'forward' } }
    f.sessions.set(opened.sessionId, { ...previous, kind: 'video', initialFrameId: 'frame-two', frameSelectionRevision: 1, draft })
    vi.mocked(f.desktop.openCanvasMediaWindow).mockResolvedValueOnce(opened)
    expect(await host.open(f.desktop, { ...videoIntent, initialMode: 'edit', initialFrameId: 'frame-two' })).toEqual(opened)
    expect(host.getSnapshot()?.session).toMatchObject({ sessionId: opened.sessionId, initialFrameId: 'frame-two', frameSelectionRevision: 1, draft })
    expect(f.canvas.close).not.toHaveBeenCalled()
    expect(f.canvas.submit).not.toHaveBeenCalled()
  })
  it('keeps the original source and draft when the user cancels switching', async () => {
    const f = fixture(), host = new MediaWorkspaceCoordinator()
    const opened = await host.open(f.desktop, intent)
    host.register(opened.sessionId, { prepareLeave: async () => { throw Error('Keep editing') } })
    await expect(host.open(f.desktop, { ...intent, source: { kind: 'image_artifact', artifactId: 'image-3' } })).rejects.toThrow('Keep editing')
    expect(host.getSnapshot()?.session.sessionId).toBe(opened.sessionId)
    expect(f.desktop.openCanvasMediaWindow).toHaveBeenCalledTimes(1)
    expect(f.canvas.close).not.toHaveBeenCalled()
  })
  it('awaits the old editor close before opening the same source in another board', async () => {
    const f = fixture(), host = new MediaWorkspaceCoordinator()
    const opened = await host.open(f.desktop, intent)
    let release!: () => void
    const decision = new Promise<void>(resolve => { release = resolve })
    const old = host.getSnapshot()!
    host.register(opened.sessionId, { prepareLeave: async () => { await decision; await old.api.close() } })
    const next = host.open(f.desktop, otherBoard)
    await Promise.resolve(); await Promise.resolve()
    expect(f.desktop.openCanvasMediaWindow).toHaveBeenCalledTimes(1)
    release()
    await next
    expect(f.canvas.close).toHaveBeenCalledWith(opened.sessionId)
    expect(host.getSnapshot()?.session).toMatchObject(otherBoard)
    expect(f.desktop.openCanvasMediaWindow).toHaveBeenCalledTimes(2)
  })
  it('ignores late events/close receipts from a prior session after switching', async () => {
    const f = fixture(), host = new MediaWorkspaceCoordinator()
    const first = await host.open(f.desktop, intent), old = host.getSnapshot()!
    old.api.onSessionChanged(() => {})
    host.register(first.sessionId, { prepareLeave: () => old.api.close() })
    const second = await host.open(f.desktop, { ...intent, source: { kind: 'image_artifact', artifactId: 'image-3' } })
    f.emit({ ...(f.sessions.get(first.sessionId) as CanvasMediaWindowSession), title: 'Late old receipt' })
    await old.api.close()
    expect(host.getSnapshot()?.session.sessionId).toBe(second.sessionId)
    expect(host.getSnapshot()?.session.title).not.toBe('Late old receipt')
  })
  it('cleans a failed initial read without mounting a broken workspace', async () => {
    const f = fixture(), host = new MediaWorkspaceCoordinator()
    f.canvas.readSession.mockRejectedValueOnce(Error('Original unavailable'))
    await expect(host.open(f.desktop, intent)).rejects.toThrow('Original unavailable')
    expect(f.canvas.close).toHaveBeenCalledOnce()
    expect(host.getSnapshot()).toBeUndefined()
  })
  it('captures preview editing permission from the clicked intent without adding IPC fields', async () => {
    const f = fixture(), host = new MediaWorkspaceCoordinator()
    const request = { ...intent }
    const presentation = { previewEditAllowed: false }
    const release = registerMediaWorkspaceOpener(request, null, presentation)
    const pending = host.open(f.desktop, request)
    presentation.previewEditAllowed = true
    release()
    await pending
    expect(host.getSnapshot()?.previewEditAllowed).toBe(false)
    expect(f.desktop.openCanvasMediaWindow).toHaveBeenCalledWith(intent)
    expect(request).toStrictEqual(intent)
    expect(request).not.toHaveProperty('previewEditAllowed')
  })
  it('refreshes presentation on same-key opens and defaults ordinary or direct-edit entries to allowed', async () => {
    const f = fixture(), host = new MediaWorkspaceCoordinator()
    const request = { ...intent }
    registerMediaWorkspaceOpener(request, null, { previewEditAllowed: false })
    const opened = await host.open(f.desktop, request)
    expect(host.getSnapshot()?.previewEditAllowed).toBe(false)
    expect(await host.open(f.desktop, { ...intent })).toEqual(opened)
    expect(host.getSnapshot()?.previewEditAllowed).toBe(true)
    registerMediaWorkspaceOpener(request, null, { previewEditAllowed: false })
    await host.open(f.desktop, request)
    const editRequest = { ...intent, initialMode: 'edit' as const }
    registerMediaWorkspaceOpener(editRequest, null, { previewEditAllowed: false })
    await host.open(f.desktop, editRequest)
    expect(host.getSnapshot()).toMatchObject({ previewEditAllowed: true, session: { mode: 'edit' } })
    expect(f.desktop.openCanvasMediaWindow).toHaveBeenCalledOnce()
  })
  it('does not replace the current presentation when a repeated frame open fails', async () => {
    const f = fixture(), host = new MediaWorkspaceCoordinator()
    await host.open(f.desktop, intent)
    const request = { ...intent, initialFrameId: 'frame-unavailable' }
    registerMediaWorkspaceOpener(request, null, { previewEditAllowed: false })
    vi.mocked(f.desktop.openCanvasMediaWindow).mockRejectedValueOnce(Error('Frame unavailable'))
    await expect(host.open(f.desktop, request)).rejects.toThrow('Frame unavailable')
    expect(host.getSnapshot()?.previewEditAllowed).toBe(true)
  })
  it('keeps preview presentation local through session events and late receipts from another board', async () => {
    const f = fixture(), host = new MediaWorkspaceCoordinator()
    const first = await host.open(f.desktop, intent), old = host.getSnapshot()!
    old.api.onSessionChanged(() => {})
    host.register(first.sessionId, { prepareLeave: () => old.api.close() })
    const request = { ...otherBoard }
    registerMediaWorkspaceOpener(request, null, { previewEditAllowed: false })
    const opened = await host.open(f.desktop, request)
    const current = host.getSnapshot()!
    current.api.onSessionChanged(() => {})
    f.emit({ ...old.session, title: 'Late prior-board update' })
    await old.api.close()
    f.emit({ ...current.session, title: 'Current update' })
    expect(host.getSnapshot()).toMatchObject({ scope: 'canvas', previewEditAllowed: false, session: { sessionId: opened.sessionId, title: 'Current update' } })
    expect(f.desktop.openCanvasMediaWindow).toHaveBeenCalledWith(request)
  })
  it('discards a failed open permission rather than carrying it into the next ordinary preview', async () => {
    const f = fixture(), host = new MediaWorkspaceCoordinator()
    const request = { ...intent }
    registerMediaWorkspaceOpener(request, null, { previewEditAllowed: false })
    f.canvas.readSession.mockRejectedValueOnce(Error('Original unavailable'))
    await expect(host.open(f.desktop, request)).rejects.toThrow('Original unavailable')
    expect(host.getSnapshot()).toBeUndefined()
    await host.open(f.desktop, request)
    expect(host.getSnapshot()?.previewEditAllowed).toBe(true)
  })
  it('uses existing leave protection when an extension preview reopens a same-source editor', async () => {
    const f = fixture(), host = new MediaWorkspaceCoordinator()
    const opened = await host.open(f.desktop, { ...intent, initialMode: 'edit' })
    const old = host.getSnapshot()!
    const leave = vi.fn(async () => { throw Error('Keep authored draft') })
    host.register(opened.sessionId, { prepareLeave: leave })
    const request = { ...intent }
    registerMediaWorkspaceOpener(request, null, { previewEditAllowed: false })
    await expect(host.open(f.desktop, request)).rejects.toThrow('Keep authored draft')
    expect(leave).toHaveBeenCalledOnce()
    expect(host.getSnapshot()).toMatchObject({ previewEditAllowed: true, session: { sessionId: opened.sessionId, mode: 'edit' } })
    expect(f.canvas.close).not.toHaveBeenCalled()
    host.register(opened.sessionId, { prepareLeave: () => old.api.close() })
    registerMediaWorkspaceOpener(request, null, { previewEditAllowed: false })
    await host.open(f.desktop, request)
    expect(f.canvas.close).toHaveBeenCalledWith(opened.sessionId)
    expect(host.getSnapshot()).toMatchObject({ previewEditAllowed: false, session: { mode: 'preview' } })
  })
})
