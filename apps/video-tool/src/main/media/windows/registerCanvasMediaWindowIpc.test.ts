import { describe, expect, it, vi } from 'vitest'
import { CANVAS_MEDIA_WINDOW_CHANNELS as C } from '../../../shared/ipc/canvasMediaWindow'
import { registerCanvasMediaWindowIpc } from './registerCanvasMediaWindowIpc'
import { CanvasMediaWindowInputError, type CanvasMediaWindowService } from './CanvasMediaWindowService'

function fixture() {
  const handlers = new Map<string, Function>()
  const service = {
    assertOwnedSession: vi.fn((owner: number, id: unknown) => {
      if (owner !== 1 || id !== 'canvas-session') throw new CanvasMediaWindowInputError('Session does not belong to the caller.')
    }),
    open: vi.fn(), read: vi.fn(), setMode: vi.fn(), save: vi.fn(), submit: vi.fn(),
    download: vi.fn(), requestClose: vi.fn(), markDirty: vi.fn(), capture: vi.fn(),
    loadAnnotation: vi.fn(), saveAnnotation: vi.fn(), projectAnnotation: vi.fn(), saveAnnotationTarget: vi.fn(), recover: vi.fn(), cancel: vi.fn(),
  }
  const dependencies = { service: service as unknown as CanvasMediaWindowService,
    isMain: (event: any) => [1, 2].includes(event.sender.id) && event.senderFrame === event.sender.mainFrame,
    playback: vi.fn(), listAssets: vi.fn(), importDocument: vi.fn(), importLocalAssets: vi.fn(),
  }
  const registration = registerCanvasMediaWindowIpc({ handle: (channel, handler) => { handlers.set(channel, handler) }, removeHandler: channel => { handlers.delete(channel) } }, dependencies)
  const frame = { url: 'file:///app/index.html', parent: null }
  const event = (owner = 1) => ({ sender: { id: owner, mainFrame: frame }, senderFrame: frame })
  return { handlers, service, dependencies, registration, event }
}
const operations = [
  [C.read, undefined], [C.mode, { mode: 'edit' }], [C.save, { draft: {} }], [C.submit, { commandId: 'cmd', draft: {} }],
  [C.download, undefined], [C.close, undefined], [C.draftChanged, { dirty: true }],
  [C.capture, { source: { kind: 'video_task', taskId: 'v' }, timestamp: 0 }], [C.loadAnnotation, {}],
  [C.saveAnnotation, {}], [C.projectAnnotation, {}], [C.saveAnnotationTarget, {}],
  [C.listAssets, undefined], [C.importDocument, undefined], [C.importAssets, { assetType: 'Video', allowMultiple: false }], [C.recover, undefined], [C.cancel, undefined],
] as const

describe('Canvas Main-owner scoped IPC', () => {
  it.each(operations)('requires an explicit owner-bound scope session on %s', async (channel, value) => {
    const f = fixture(), handler = f.handlers.get(channel)!
    const args = value === undefined ? [] : [value]
    expect(() => handler(f.event(), ...args)).toThrow(/argument/i)
    for (const id of ['forged', 'expired', 'chat-session']) expect(() => handler(f.event(), id, ...args)).toThrow(/caller/i)
    expect(() => handler(f.event(2), 'canvas-session', ...args)).toThrow(/caller/i)
    expect(() => handler(f.event(3), 'canvas-session', ...args)).toThrow(/role/i)
    expect(() => handler({ ...f.event(), senderFrame: {} }, 'canvas-session', ...args)).toThrow(/role/i)
    await handler(f.event(), 'canvas-session', ...args)
    expect(f.service.assertOwnedSession).toHaveBeenLastCalledWith(1, 'canvas-session')
    f.registration.dispose(); expect(f.handlers.size).toBe(0)
  })
  it('gets owner from sender, not a renderer supplied owner or media role', async () => {
    const f = fixture()
    await f.handlers.get(C.open)!(f.event(), { source: 'opaque-intent' })
    expect(f.service.open).toHaveBeenCalledWith(1, { source: 'opaque-intent' })
    await f.handlers.get(C.read)!(f.event(), 'canvas-session')
    expect(f.service.read).toHaveBeenCalledWith(1, 'canvas-session')
    await f.handlers.get(C.close)!(f.event(), 'canvas-session')
    expect(f.service.requestClose).toHaveBeenCalledWith(1, 'canvas-session')
  })
  it('supports root playback and scoped playback without opening session authority to foreign callers', async () => {
    const f = fixture(), handler = f.handlers.get(C.playback)!, value = { playerId: 'preview', playing: true }
    await handler(f.event(), value)
    await handler(f.event(), 'canvas-session', value)
    expect(f.dependencies.playback).toHaveBeenCalledTimes(2)
    expect(() => handler(f.event(2), 'canvas-session', value)).toThrow(/caller/i)
  })
  it('sanitizes paths/provider failures and preserves declared safe input errors', async () => {
    const f = fixture(), handler = f.handlers.get(C.importDocument)!
    f.dependencies.importDocument.mockRejectedValueOnce(new Error('C:/private/provider-key at https://secret.invalid/'))
    const error = await Promise.resolve(handler(f.event(), 'canvas-session')).catch(error => error as Error)
    expect(error.message).toMatch(/media operation/i)
    expect(error.message).not.toMatch(/private|key|https:/u)
    f.dependencies.importDocument.mockRejectedValueOnce(new CanvasMediaWindowInputError('A reference import is already pending.'))
    await expect(handler(f.event(), 'canvas-session')).rejects.toThrow(/already pending/u)
    for (const value of [{ filePath: 'C:/private' }, { assetType: 'Image', ownerId: 99 }, { assetType: 'Document' }])
      expect(() => f.handlers.get(C.importAssets)!(f.event(), 'canvas-session', value)).toThrow()
  })
})
