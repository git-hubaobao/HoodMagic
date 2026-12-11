import { describe, expect, it, vi } from 'vitest'
import { createChatMediaSessionsApi, createChatMediaWindowMainApi } from './chatMediaWindowApi'
import { CHAT_MEDIA_WINDOW_CHANNELS as C } from '../shared/ipc/chatMediaWindow'
describe('narrow media-window bridge', () => {
  it('does not expose settings, paths, providers, Canvas or ordinary task APIs; removes exact subscriptions', async () => {
    const ipc = { invoke: vi.fn(async () => ({})), on: vi.fn(), removeListener: vi.fn() }
    const api = createChatMediaSessionsApi(ipc)
    for (const forbidden of ['saveWorkflow','startCanvasNodeGeneration','createVideoTask','getSettings','saveSettings','uploadLocalAssetFile','openChatMediaWindow']) expect(api).not.toHaveProperty(forbidden)
    await api.download('session'); expect(ipc.invoke).toHaveBeenCalledWith(C.download, 'session')
    await api.importLocalAssets('session', { assetType: 'Video', allowMultiple: false })
    expect(ipc.invoke).toHaveBeenCalledWith(C.importAssets, 'session', { assetType: 'Video', allowMultiple: false })
    const callback = vi.fn(), stop = api.onSessionChanged(callback)
    const listener = ipc.on.mock.calls[0]![1] as unknown as (event: unknown, value: unknown) => void
    listener({}, { sessionId: 'safe' }); expect(callback).toHaveBeenCalledWith({ sessionId: 'safe' })
    stop(); expect(ipc.removeListener).toHaveBeenCalledWith(C.changed, listener)
    const main = createChatMediaWindowMainApi(ipc)
    expect(Object.keys(main).sort()).toEqual(['chatMediaSessions','notifyChatMediaPlayback','onChatMediaPlayback','openChatMediaWindow','readChatVideoOperationDraft','writeChatVideoOperationDraft','saveChatVideoAnnotationTarget','onChatVideoOperationDraftChanged'].sort())
  })
  it('returns cancellation and safe import results without invoking the ordinary asset API', async () => {
    const ipc = { invoke: vi.fn(), on: vi.fn(), removeListener: vi.fn() }
    const api = createChatMediaSessionsApi(ipc)
    ipc.invoke.mockResolvedValueOnce({ cancelled: true, items: [] })
    await expect(api.importLocalAssets('session', { assetType: 'Audio', allowMultiple: false })).resolves.toEqual({ cancelled: true, items: [] })
    const imported = { cancelled: false, items: [{ id: 'local-image', assetType: 'Image', assetUrl: 'hoodmagic-image://artifact/local-image' }] }
    ipc.invoke.mockResolvedValueOnce(imported)
    await expect(api.importLocalAssets('session', { assetType: 'Image', allowMultiple: false })).resolves.toEqual(imported)
    expect(ipc.invoke.mock.calls.map(call => call[0])).toEqual([C.importAssets, C.importAssets])
  })
  it('forwards a video asset identity and frame hint through the ordinary main entry', async () => {
    const ipc = { invoke: vi.fn(async () => ({ sessionId: 'asset-session' })), on: vi.fn(), removeListener: vi.fn() }
    const intent = { workspaceItemId: 'chat', source: { kind: 'asset' as const, assetId: 'uploaded' },
      initialMode: 'edit' as const, initialFrameId: 'frame-a' }
    expect(await createChatMediaWindowMainApi(ipc).openChatMediaWindow(intent)).toEqual({ sessionId: 'asset-session' })
    expect(ipc.invoke).toHaveBeenCalledExactlyOnceWith(C.open, intent)
  })
})
