import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WINDOW_FRAME_BACKDROP_CHANGED } from '../../shared/windowAppearance'

const fixture = vi.hoisted(() => ({
  options: [] as Record<string, unknown>[],
  windows: [] as Array<{
    destroyed: boolean
    closed: (() => void) | undefined
    overlay: ReturnType<typeof vi.fn>
    background: ReturnType<typeof vi.fn>
    send: ReturnType<typeof vi.fn>
    events: Map<string, () => void>
    webEvents: Map<string, (...args: unknown[]) => void>
    ipcEvents: Map<string, (event: { senderFrame: unknown }, value: unknown) => void>
    frame: object
  }>,
  nativeTheme: { themeSource: 'system' },
}))
vi.mock('electron', () => ({
  screen: { getCursorScreenPoint: () => ({}), getDisplayNearestPoint: () => ({workArea:{x:0,y:0,width:1920,height:1080}}), on:vi.fn(), off:vi.fn() },
  app: { getPath: () => '/fixture', commandLine: {hasSwitch:()=>false}, isPackaged: false, getAppPath: () => '/fixture' },
  nativeTheme: fixture.nativeTheme,
  BrowserWindow: class {
    webEvents = new Map<string, (...args: unknown[]) => void>()
    ipcEvents = new Map<string, (event: { senderFrame: unknown }, value: unknown) => void>()
    frame = {}
    webContents = {
      mainFrame: this.frame,
      ipc: {
        on: vi.fn((channel: string, listener: (event: { senderFrame: unknown }, value: unknown) => void) => this.ipcEvents.set(channel, listener)),
        removeListener: vi.fn((channel: string) => this.ipcEvents.delete(channel)),
      },
      session: {},
      on: vi.fn((event: string, listener: (...args: unknown[]) => void) => {
        this.webEvents.set(event, listener)
      }),
      removeListener: vi.fn((event: string) => this.webEvents.delete(event)),
      send: vi.fn(),
      isDestroyed: () => false,
    }
    entry = {
      destroyed: false,
      overlay: vi.fn(),
      background: vi.fn(),
      closed: undefined as (() => void) | undefined,
      send: this.webContents.send,
      events: new Map<string, () => void>(),
      webEvents: this.webEvents,
      ipcEvents: this.ipcEvents,
      frame: this.frame,
    }
    constructor(options: Record<string, unknown>) {
      fixture.options.push(options)
      fixture.windows.push(this.entry)
    }
    isDestroyed() {
      return this.entry.destroyed
    }
    setTitleBarOverlay(value: unknown) {
      this.entry.overlay(value)
    }
    setBackgroundColor(value: unknown) {
      this.entry.background(value)
    }
    once(_event: string, listener: () => void) {
      this.entry.closed = listener
    }
    on(event: string, listener: () => void) {
      this.entry.events.set(event, listener)
    }
    isFullScreen() {
      return false
    }
    removeMenu() {}
    setAutoHideMenuBar() {}
    setMenuBarVisibility() {}
    async loadFile() {}
    async loadURL() {}
  },
}))
vi.mock('./ElectronWindowSecurityPolicy', () => ({ installElectronWindowSecurityPolicy: vi.fn() }))
vi.mock('./ElectronWindowCloseBarrier', () => ({ installWindowCloseBarrier: vi.fn() }))

describe('main window appearance', () => {
  it('allows the required 800px native window while retaining the desktop default and height floor', async () => {
    const { createElectronMainWindow } = await import('./ElectronMainWindow')
    await createElectronMainWindow({
      mainModuleDirectory: '/fixture/out/main',
      appearanceTheme: 'dark',
      canFullscreenVideoPreview: () => false,
    })
    expect(fixture.options[0]).toMatchObject({ width: 1440, height: 900, minWidth: 800, minHeight: 640 })
  })
  it('uses fullscreen event intent even when Windows has not updated its state getter', async () => {
    const { createElectronMainWindow } = await import('./ElectronMainWindow')
    await createElectronMainWindow({
      mainModuleDirectory: '/fixture/out/main',
      appearanceTheme: 'dark',
      canFullscreenVideoPreview: () => false,
    })
    const window = fixture.windows[0]
    if (!window) throw new Error('Window not constructed')
    window.events.get('enter-full-screen')?.()
    expect(window.send).toHaveBeenLastCalledWith('hoodmagic:window-frame:fullscreen-changed', true)
    window.webEvents.get('dom-ready')?.()
    expect(window.send).toHaveBeenLastCalledWith('hoodmagic:window-frame:fullscreen-changed', true)
    window.events.get('leave-full-screen')?.()
    expect(window.send).toHaveBeenLastCalledWith('hoodmagic:window-frame:fullscreen-changed', false)
  })
  it('mirrors the navigation surface for native window controls', async () => {
    const { windowAppearance } = await import('./ElectronWindowAppearance')
    const css = readFileSync(new URL('../../renderer/src/styles/tokens.css', import.meta.url), 'utf8')
    const [dark, light] = css.split('html[data-theme="light"]')
    for (const [theme, block] of [
      ['dark', dark],
      ['light', light],
    ] as const) {
      const values = windowAppearance(theme)
      expect(block).toMatch(new RegExp(`--surface-sidebar:\\s*${values.color};`, 'i'))
      expect(block).toMatch(new RegExp(`--text-primary:\\s*${values.symbolColor};`, 'i'))
      expect(values.height).toBe(28)
    }
    const frameCss = readFileSync(new URL('../../renderer/src/styles/base/window-frame.css', import.meta.url), 'utf8')
    expect(frameCss).toContain('height: env(titlebar-area-height, 28px)')
  })
  afterEach(() => {
    for (const window of fixture.windows) window.closed?.()
    fixture.options.length = 0
    fixture.windows.length = 0
    vi.resetModules()
  })

  it.each(['dark', 'light'] as const)('uses the saved %s theme before first navigation', async (theme) => {
    const { createElectronMainWindow } = await import('./ElectronMainWindow')
    await createElectronMainWindow({
      mainModuleDirectory: '/fixture/out/main',
      appearanceTheme: theme,
      canFullscreenVideoPreview: () => false,
    })
    expect(fixture.options[0]).toMatchObject({
      backgroundColor: theme === 'light' ? '#eeeeec' : '#0c0c0c',
      titleBarStyle: 'hidden',
      titleBarOverlay: {
        color: theme === 'light' ? '#eeeeec' : '#0c0c0c',
        symbolColor: theme === 'light' ? '#17171c' : '#f5f5f5',
        height: 28,
      },
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        additionalArguments: ['--hoodmagic-themed-titlebar', `--hoodmagic-window-theme=${theme}`],
      },
    })
    expect(fixture.nativeTheme.themeSource).toBe(theme)
  })

  it('switches existing windows and ignores closed windows', async () => {
    const { createElectronMainWindow } = await import('./ElectronMainWindow')
    const { updateElectronMainWindowAppearance } = await import('./ElectronWindowAppearance')
    await createElectronMainWindow({
      mainModuleDirectory: '/fixture/out/main',
      appearanceTheme: 'dark',
      canFullscreenVideoPreview: () => false,
    })
    const window = fixture.windows[0]
    if (!window) throw new Error('Window not constructed')
    updateElectronMainWindowAppearance('light')
    expect(window.overlay).toHaveBeenLastCalledWith({ color: '#eeeeec', symbolColor: '#17171c', height: 28 })
    expect(window.background).toHaveBeenLastCalledWith('#eeeeec')
    window.closed?.()
    window.overlay.mockClear()
    updateElectronMainWindowAppearance('dark')
    expect(window.overlay).not.toHaveBeenCalled()
  })

  it('scopes transient scrims to the owning main frame and retains them across saved theme changes', async () => {
    const { createElectronMainWindow } = await import('./ElectronMainWindow')
    const { updateElectronMainWindowAppearance } = await import('./ElectronWindowAppearance')
    for (let count = 0; count < 2; count++) await createElectronMainWindow({
      mainModuleDirectory: '/fixture/out/main', appearanceTheme: 'light', canFullscreenVideoPreview: () => false,
    })
    const [first, second] = fixture.windows
    if (!first || !second) throw new Error('Expected two windows')
    const receive = first.ipcEvents.get(WINDOW_FRAME_BACKDROP_CHANGED)
    const layers = [{ red: 0, green: 0, blue: 0, alpha: 0.4 }]
    first.overlay.mockClear()
    second.overlay.mockClear()
    receive?.({ senderFrame: {} }, layers)
    receive?.({ senderFrame: first.frame }, [{ ...layers[0], alpha: Number.NaN }])
    receive?.({ senderFrame: first.frame }, { windowId: 123, color: 'red' })
    expect(first.overlay).not.toHaveBeenCalled()
    receive?.({ senderFrame: first.frame }, layers)
    expect(first.overlay).toHaveBeenLastCalledWith({ color: '#8f8f8e', symbolColor: '#17171c', height: 28 })
    expect(second.overlay).not.toHaveBeenCalled()
    updateElectronMainWindowAppearance('dark')
    expect(first.overlay).toHaveBeenLastCalledWith({ color: '#070707', symbolColor: '#f5f5f5', height: 28 })
    expect(second.overlay).toHaveBeenLastCalledWith({ color: '#0c0c0c', symbolColor: '#f5f5f5', height: 28 })
    first.webEvents.get('did-start-navigation')?.({}, 'file:///', false, false)
    expect(first.overlay).toHaveBeenLastCalledWith(expect.objectContaining({ color: '#070707' }))
    first.webEvents.get('did-start-navigation')?.({}, 'file:///#canvas', true, true)
    expect(first.overlay).toHaveBeenLastCalledWith(expect.objectContaining({ color: '#070707' }))
    first.webEvents.get('did-start-navigation')?.({}, 'file:///', false, true)
    expect(first.overlay).toHaveBeenLastCalledWith(expect.objectContaining({ color: '#0c0c0c' }))
    receive?.({ senderFrame: first.frame }, layers)
    first.webEvents.get('render-process-gone')?.()
    expect(first.overlay).toHaveBeenLastCalledWith(expect.objectContaining({ color: '#0c0c0c' }))
    first.closed?.()
    expect(first.ipcEvents.size).toBe(0)
    expect(first.webEvents.has('render-process-gone')).toBe(false)
  })

  it('keeps caption glyphs readable on a dark media scrim in the light theme', async () => {
    const { windowAppearance } = await import('./ElectronWindowAppearance')
    expect(windowAppearance('light', [{ red: 0, green: 0, blue: 0, alpha: 0.85 }])).toEqual({
      color: '#242423', symbolColor: '#f5f5f5', height: 28,
    })
  })

  it('keeps committed settings successful if the OS theme service is unavailable', async () => {
    const { updateElectronMainWindowAppearance } = await import('./ElectronWindowAppearance')
    const previous = fixture.nativeTheme.themeSource
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    Object.defineProperty(fixture.nativeTheme, 'themeSource', {
      configurable: true,
      get: () => previous,
      set: () => {
        throw new Error('OS theme unavailable')
      },
    })
    try {
      expect(() => updateElectronMainWindowAppearance('light')).not.toThrow()
      expect(warning).toHaveBeenCalledOnce()
    } finally {
      Object.defineProperty(fixture.nativeTheme, 'themeSource', { configurable: true, writable: true, value: previous })
      warning.mockRestore()
    }
  })
})
