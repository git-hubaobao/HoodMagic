import {
  parseWindowBackdropLayers,
  WINDOW_FRAME_BACKDROP_CHANGED,
  WINDOW_FRAME_FULLSCREEN_CHANGED,
  type WindowFrame,
} from '../shared/windowAppearance'

export function createWindowFrameApi(
  ipc: {
    on(channel: string, listener: (_event: unknown, value: unknown) => void): unknown
    send(channel: string, value: unknown): void
  },
  startup: Pick<WindowFrame, 'titleBarOverlay' | 'initialTheme'>,
): WindowFrame {
  let fullScreen = false
  const listeners = new Set<(value: boolean) => void>()
  ipc.on(WINDOW_FRAME_FULLSCREEN_CHANGED, (_event, value) => {
    if (typeof value !== 'boolean') return
    fullScreen = value
    for (const listener of listeners) listener(value)
  })
  return {
    ...startup,
    isFullScreen: () => fullScreen,
    onFullScreenChanged: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    setBackdrop: (layers) => {
      const parsed = parseWindowBackdropLayers(layers)
      if (startup.titleBarOverlay && parsed) ipc.send(WINDOW_FRAME_BACKDROP_CHANGED, parsed)
    },
  }
}
