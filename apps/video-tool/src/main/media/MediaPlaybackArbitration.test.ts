import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCanvasMediaSessionsApi, createCanvasMediaWindowMainApi } from '../../preload/canvasMediaWindowApi'
import { CANVAS_MEDIA_WINDOW_CHANNELS as Canvas } from '../../shared/ipc/canvasMediaWindow'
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
    for (const playerId of playing.keys()) createCanvasMediaSessionsApi(owner.transport).onPlaybackChanged(event => {
      if (event.playerId !== playerId) playing.set(playerId, false)
    })
    playing.set('preview', true)
    broadcastMediaPlayback({ playerId: 'preview', webContentsId: 1 })
    expect([...playing]).toEqual([['inline', false], ['preview', true], ['editor', false]])
    expect(owner.window.webContents.send).toHaveBeenCalledWith(Canvas.playbackChanged, { playerId: 'preview', webContentsId: 1 })
  })
  it('delivers a single playback event to the Canvas session and main owner, until unsubscribe', () => {
    const canvas = surface(10), main = surface(1)
    const sessionChanged = vi.fn(), ownerChanged = vi.fn()
    const unsubscribe = [
      createCanvasMediaSessionsApi(canvas.transport).onPlaybackChanged(sessionChanged),
      createCanvasMediaWindowMainApi(main.transport).onCanvasMediaPlayback(ownerChanged),
    ]
    const event = { playerId: 'canvas-player', webContentsId: 10 }
    broadcastMediaPlayback(event)
    for (const callback of [sessionChanged, ownerChanged]) expect(callback).toHaveBeenCalledExactlyOnceWith(event)
    for (const { window } of [canvas, main]) expect(window.webContents.send.mock.calls).toEqual([[Canvas.playbackChanged, event]])
    unsubscribe.forEach(remove => remove())
    broadcastMediaPlayback(event)
    for (const callback of [sessionChanged, ownerChanged]) expect(callback).toHaveBeenCalledTimes(1)
  })

  it('skips closed native windows, destroyed contents and dedicated Director renderers without retaining state', () => {
    const live = surface(1), closed = surface(2), contents = surface(3), director = surface(4)
    closed.window.destroyed = true; contents.window.contentsDestroyed = true
    const unmark = markDirectorRenderWindow(4)
    try {
      broadcastMediaPlayback({ playerId: 'opaque-player', webContentsId: 1 })
      expect(live.window.webContents.send).toHaveBeenCalledTimes(1)
      for (const { window } of [closed, contents, director]) expect(window.webContents.send).not.toHaveBeenCalled()
      const later = surface(5)
      expect(later.window.webContents.send).not.toHaveBeenCalled()
    } finally { unmark() }
  })
})
