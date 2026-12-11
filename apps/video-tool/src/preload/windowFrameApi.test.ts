import { expect, it, vi } from 'vitest'
import { WINDOW_FRAME_BACKDROP_CHANGED, WINDOW_FRAME_FULLSCREEN_CHANGED } from '../shared/windowAppearance'
import { createWindowFrameApi } from './windowFrameApi'

it('retains native fullscreen state, rejects non-boolean events and cleans up subscriptions', () => {
  let receive: ((_event: unknown, value: unknown) => void) | undefined
  const ipc = {
    send: vi.fn(),
    on: vi.fn((_channel: string, listener: typeof receive) => {
      receive = listener
    }),
  }
  const api = createWindowFrameApi(ipc, { initialTheme: 'light', titleBarOverlay: true })
  const changed = vi.fn()
  const remove = api.onFullScreenChanged(changed)
  expect(ipc.on).toHaveBeenCalledWith(WINDOW_FRAME_FULLSCREEN_CHANGED, expect.any(Function))
  expect(api.isFullScreen()).toBe(false)
  receive?.({}, true)
  expect(api.isFullScreen()).toBe(true)
  expect(changed).toHaveBeenLastCalledWith(true)
  receive?.({}, { fullScreen: false })
  expect(changed).toHaveBeenCalledTimes(1)
  remove()
  receive?.({}, false)
  expect(changed).toHaveBeenCalledTimes(1)
  expect(api.isFullScreen()).toBe(false)
  expect(api).not.toHaveProperty('setFullScreen')
  const layers = [{ red: 0, green: 0, blue: 0, alpha: 0.4 }]
  api.setBackdrop(layers)
  expect(ipc.send).toHaveBeenLastCalledWith(WINDOW_FRAME_BACKDROP_CHANGED, layers)
  api.setBackdrop([])
  expect(ipc.send).toHaveBeenLastCalledWith(WINDOW_FRAME_BACKDROP_CHANGED, [])
  // Runtime callers do not gain a CSS/native-window escape hatch.
  api.setBackdrop([{ red: 0, green: 0, blue: 0, alpha: Number.NaN }])
  expect(ipc.send).toHaveBeenCalledTimes(2)
  const nativeFrame = createWindowFrameApi(ipc, { initialTheme: 'light', titleBarOverlay: false })
  nativeFrame.setBackdrop(layers)
  expect(ipc.send).toHaveBeenCalledTimes(2)
})
