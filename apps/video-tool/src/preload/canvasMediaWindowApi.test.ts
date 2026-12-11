import { describe, expect, it, vi } from 'vitest'
import { CANVAS_MEDIA_WINDOW_CHANNELS as C } from '../shared/ipc/canvasMediaWindow'
import { createCanvasMediaSessionsApi, createCanvasMediaWindowMainApi } from './canvasMediaWindowApi'
describe('dedicated Canvas media bridge', () => {
  it('exposes only scoped operations and exact channels, with disposable subscriptions', async () => {
    const transport = { invoke: vi.fn(async (_channel: string, ..._args: unknown[]) => undefined), on: vi.fn((_channel: string, _listener: (event: unknown, value: any) => void) => {}), removeListener: vi.fn((_channel: string, _listener: (event: unknown, value: any) => void) => {}) }
    const api = createCanvasMediaSessionsApi(transport)
    await api.readSession('session'); await api.recoverSubmission('session'); await api.cancelGeneration('session')
    expect(transport.invoke.mock.calls.map(call => call[0])).toEqual([C.read, C.recover, C.cancel])
    expect(api).not.toHaveProperty('createVideoTask'); expect(api).not.toHaveProperty('saveWorkflow'); expect(api).not.toHaveProperty('openChatMediaWindow')
    const callback = vi.fn(), off = api.onSessionChanged(callback)
    const listener = transport.on.mock.calls[0]![1] as (event: unknown, value: unknown) => void
    listener({}, { sessionId: 'session' }); expect(callback).toHaveBeenCalledWith({ sessionId: 'session' })
    off(); expect(transport.removeListener).toHaveBeenCalledWith(C.changed, listener)
    expect(Object.keys(createCanvasMediaWindowMainApi(transport))).toEqual(['canvasMediaSessions', 'onCanvasVideoAnnotationSaved', 'listCanvasVideoAnnotationSaves', 'prepareCanvasNodePickBinding', 'saveCanvasVideoAnnotationTarget', 'openCanvasMediaWindow', 'notifyCanvasMediaPlayback', 'onCanvasMediaPlayback'])
  })
})
