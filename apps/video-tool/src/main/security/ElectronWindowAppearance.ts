import type { DesktopPreferences } from '@hoodmagic/storage'
import { type BrowserWindow, type IpcMainEvent, nativeTheme } from 'electron'
import {
  parseWindowBackdropLayers,
  windowBackdropColor,
  WINDOW_FRAME_BACKDROP_CHANGED,
  WINDOW_TITLEBAR_HEIGHT,
  type WindowAppearanceTheme,
  type WindowBackdropLayer,
} from '../../shared/windowAppearance'

// Native controls cannot read CSS. Keep this small mirror aligned with
// --surface-sidebar / --text-primary in tokens.css (covered by the appearance test).
export function windowAppearance(theme: WindowAppearanceTheme, layers: readonly WindowBackdropLayer[] = []) {
  const base = theme === 'light'
    ? { color: '#eeeeec', symbolColor: '#17171c', height: WINDOW_TITLEBAR_HEIGHT }
    : { color: '#0c0c0c', symbolColor: '#f5f5f5', height: WINDOW_TITLEBAR_HEIGHT }
  if (!layers.length) return base
  const color = windowBackdropColor(base.color, layers)
  const channels = [1, 3, 5].map(index => Number.parseInt(color.slice(index, index + 2), 16) / 255)
  const linear = channels.map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
  const luminance = (linear[0] ?? 0) * 0.2126 + (linear[1] ?? 0) * 0.7152 + (linear[2] ?? 0) * 0.0722
  // Caption controls remain usable on dark media scrims even in the light theme.
  return { ...base, color, symbolColor: luminance > 0.179 ? '#17171c' : '#f5f5f5' }
}

const windows = new Map<BrowserWindow, { theme: WindowAppearanceTheme; layers: readonly WindowBackdropLayer[] }>()
let desktop: DesktopPreferences | undefined
export function rememberWindow() { return desktop?.rememberWindow ?? true }
export function currentTheme() { return committedTheme }
let committedTheme: WindowAppearanceTheme = 'dark'

function applyAppearance(window: BrowserWindow): void {
  const state = windows.get(window)
  if (!state || window.isDestroyed()) return
  try {
    const appearance = windowAppearance(state.theme, state.layers)
    window.setBackgroundColor(appearance.color)
    if (process.platform === 'win32') window.setTitleBarOverlay(appearance)
  } catch {
    // An unavailable/disappearing native window must never affect a settings save.
    console.warn('[window appearance] window update unavailable')
  }
}

export function trackElectronMainWindowAppearance(window: BrowserWindow): void {
  windows.set(window, { theme: committedTheme, layers: [] })
  const contents = window.webContents
  const systemChanged = () => {
    if (!desktop?.followSystem) return
    const state = windows.get(window)
    if (!state) return
    state.theme = committedTheme = nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
    applyAppearance(window)
  }
  nativeTheme.on?.('updated',systemChanged)
  const ipc = contents.ipc
  const changed = (event: IpcMainEvent, value: unknown): void => {
    if (window.isDestroyed() || event.senderFrame !== contents.mainFrame) return
    const layers = parseWindowBackdropLayers(value)
    const state = windows.get(window)
    if (!state || !layers) return
    state.layers = layers
    applyAppearance(window)
  }
  const reset = (): void => {
    const state = windows.get(window)
    if (!state) return
    state.layers = []
    applyAppearance(window)
  }
  const navigating = (_event: unknown, _url: string, inPlace: boolean, mainFrame: boolean): void => {
    if (mainFrame && !inPlace) reset()
  }
  ipc.on(WINDOW_FRAME_BACKDROP_CHANGED, changed)
  contents.on('did-start-navigation', navigating)
  contents.on('render-process-gone', reset)
  window.once('closed', () => {
    nativeTheme.off?.('updated',systemChanged)
    windows.delete(window)
    ipc.removeListener(WINDOW_FRAME_BACKDROP_CHANGED, changed)
    contents.removeListener('did-start-navigation', navigating)
    contents.removeListener('render-process-gone', reset)
  })
}

/** Called with committed settings, never with renderer-supplied CSS or window IDs. */
export function updateElectronMainWindowAppearance(theme: WindowAppearanceTheme, preferences?: DesktopPreferences): void {
  desktop = preferences
  committedTheme = theme
  try {
    nativeTheme.themeSource = desktop?.followSystem ? 'system' : theme
    if (desktop?.followSystem) committedTheme = nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
  } catch {
    console.warn('[window appearance] system theme update unavailable')
  }
  for (const [window, state] of windows) {
    state.theme = committedTheme
    if (!window.isDestroyed()) window.webContents.setZoomFactor?.((desktop?.zoom ?? 100)/100)
    applyAppearance(window)
  }
}
