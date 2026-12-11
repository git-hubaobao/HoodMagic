import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCanvasMediaSessionsApi, createCanvasMediaWindowMainApi } from '../../preload/canvasMediaWindowApi'
import { createChatMediaSessionsApi, createChatMediaWindowMainApi } from '../../preload/chatMediaWindowApi'
import { CANVAS_MEDIA_WINDOW_CHANNELS as Canvas } from '../../shared/ipc/canvasMediaWindow'
import { CHAT_MEDIA_WINDOW_CHANNELS as Chat } from '../../shared/ipc/chatMediaWindow'
import { markDirectorRenderWindow } from '../workbench/director/DirectorFrameProtocol'
import { broadcastMediaPlayback } from './MediaPlaybackArbitration'

const electron = vi.hoisted(() => ({ windows: [] as any[] }))
vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => electron.windows } }))
afterEach(() => { electron.windows.length = 0 })

function surface(id: number) {
  const events = new EventEmitter()
  const transport = {
    invoke: vi.fn(async () => {}),
    on: (channel: string, callback: (...args: any[]) => void) => events.on(channel, callback),
    removeListener: (channel: string, callback: (...args: any[]) => void) => events.removeListener(channel, callback),
  }
  const window = {
    destroyed: false, contentsDestroyed: false,
    isDestroyed: () => window.destroyed,
    webContents: {
      id, isDestroyed: () => window.contentsDestroyed,
      send: vi.fn((channel: string, event: unknown) => events.emit(channel, undefined, event)),
    },
  }
  electron.windows.push(window)
  return { window, transport }
}

describe('stateless Main cross-surface playback arbitration', () => {
  it('arbitrates different players in the same owner webContents without suppressing its own-window event', () => {
    const owner = surface(1)
    const playing = new Map([['inline', true], ['preview', false], ['editor', true]])
    for (const playerId of playing.keys()) createChatMediaSessionsApi(owner.transport).onPlaybackChanged(event => {
      if (event.playerId !== playerId) playing.set(playerId, false)
    })
    playing.set('preview', true)
    broadcastMediaPlayback({ playerId: 'preview', webContentsId: 1 })
    expect([...playing]).toEqual([['inline', false], ['preview', true], ['editor', false]])
    expect(owner.window.webContents.send).toHaveBeenCalledWith(Chat.playbackChanged, { playerId: 'preview', webContentsId: 1 })
  })
  it.each(['canvas', 'chat'] as const)('%s play reaches both real child preloads and both main-window subscriptions exactly once', origin => {
    expect(Canvas.playbackChanged).not.toBe(Chat.playbackChanged)
    const canvas = surface(10), chat = surface(20), main = surface(1)
    const canvasChanged = vi.fn(), chatChanged = vi.fn(), mainCanvasChanged = vi.fn(), mainChatChanged = vi.fn()
    const unsubscribe = [
      createCanvasMediaSessionsApi(canvas.transport).onPlaybackChanged(canvasChanged),
      createChatMediaSessionsApi(chat.transport).onPlaybackChanged(chatChanged),
      createCanvasMediaWindowMainApi(main.transport).onCanvasMediaPlayback(mainCanvasChanged),
      createChatMediaWindowMainApi(main.transport).onChatMediaPlayback(mainChatChanged),
    ]
    let canvasPlaying = origin === 'chat', chatPlaying = origin === 'canvas'
    createCanvasMediaSessionsApi(canvas.transport).onPlaybackChanged(event => { if (event.playerId !== 'canvas-player') canvasPlaying = false })
    createChatMediaSessionsApi(chat.transport).onPlaybackChanged(event => { if (event.playerId !== 'chat-player') chatPlaying = false })
    const event = { playerId: `${origin}-player`, webContentsId: origin === 'canvas' ? 10 : 20 }
    broadcastMediaPlayback(event)
    for (const callback of [canvasChanged, chatChanged, mainCanvasChanged, mainChatChanged]) {
      expect(callback).toHaveBeenCalledTimes(1)
      expect(callback).toHaveBeenCalledWith(event)
    }
    expect(canvasPlaying).toBe(false); expect(chatPlaying).toBe(false)
    for (const { window } of [canvas, chat, main]) {
      expect(window.webContents.send.mock.calls).toEqual([[Chat.playbackChanged, event], [Canvas.playbackChanged, event]])
    }
    unsubscribe.forEach(remove => { remove() })
    broadcastMediaPlayback(event)
    for (const callback of [canvasChanged, chatChanged, mainCanvasChanged, mainChatChanged]) expect(callback).toHaveBeenCalledTimes(1)
  })

  it('skips closed native windows, destroyed contents and dedicated Director renderers without retaining state', () => {
    const live = surface(1), closed = surface(2), contents = surface(3), director = surface(4)
    closed.window.destroyed = true; contents.window.contentsDestroyed = true
    const unmark = markDirectorRenderWindow(4)
    try {
      broadcastMediaPlayback({ playerId: 'opaque-player', webContentsId: 1 })
      expect(live.window.webContents.send).toHaveBeenCalledTimes(2)
      for (const { window } of [closed, contents, director]) expect(window.webContents.send).not.toHaveBeenCalled()
      const later = surface(5)
      expect(later.window.webContents.send).not.toHaveBeenCalled()
    } finally { unmark() }
  })
})
