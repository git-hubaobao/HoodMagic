import { readFileSync } from 'node:fs'
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const main = readFileSync(new URL('../../../../test-support/electronRendererAuditMain.cjs', import.meta.url), 'utf8')

// Execute the actual test-only Main with mocked native surfaces before allowing
// a WebGL audit to run alongside the user's production acceptance window.
describe('Director audit window ownership', () => {
  it.each(['software', 'warp-offscreen', 'warp'] as const)(
    '%s preserves its explicit visibility policy',
    async (graphics) => {
      const config = {
        token: '00000000-0000-4000-8000-000000000000',
        profile: path.resolve('tmp/renderer-tests/window-policy/profile'),
        output: path.resolve('output/renderer-audits/window-policy'),
        url: 'http://127.0.0.1:12345/__owned-audit',
        width: 1440,
        height: 1000,
        zoom: 1,
        graphics,
      }
      const show = vi.fn()
      const showInactive = vi.fn()
      const focus = vi.fn()
      const disableHardwareAcceleration = vi.fn()
      const appendSwitch = vi.fn()
      const exit = vi.fn()
      const failureWrite = vi.fn()
      const constructed = vi.fn()
      const webContents = {
        setZoomFactor: vi.fn(),
        setWindowOpenHandler: vi.fn(),
        session: { webRequest: { onBeforeRequest: vi.fn() } },
        on: vi.fn(),
      }
      let loaded!: () => void
      let rejectLoad!: (error: Error) => void
      const loading = new Promise<void>((resolve, reject) => {
        loaded = resolve
        rejectLoad = reject
      })
      exit.mockImplementation(() => rejectLoad(new Error('The audit failed before loading its owned page')))
      class BrowserWindow {
        webContents = webContents
        show = show
        showInactive = showInactive
        focus = focus
        constructor(options: unknown) {
          constructed(options)
        }
        async loadURL(url: string) {
          expect(url).toBe(config.url)
          loaded()
        }
      }
      const app = {
        setPath: vi.fn(),
        commandLine: { appendSwitch },
        disableHardwareAcceleration,
        whenReady: async () => {},
        on: vi.fn(),
        exit,
      }
      const sharp = () => ({ png: () => ({ toBuffer: async () => Buffer.from('fixture') }) })
      runInNewContext(main, {
        require: (id: string) => {
          if (id === 'electron') {
            return {
              app,
              BrowserWindow,
              ipcMain: { handle: vi.fn(), on: vi.fn() },
              protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
            }
          }
          if (id === 'node:fs') {
            return { readFileSync: () => JSON.stringify(config), writeFileSync: failureWrite }
          }
          if (id === 'node:path') return path
          if (id === 'sharp') return sharp
          throw new Error(`Unexpected audit dependency: ${id}`)
        },
        process: {
          platform: 'win32',
          argv: ['electron', 'owned-audit.cjs', 'configuration.json'],
          on: vi.fn(),
        },
        __dirname: path.resolve('apps/video-tool/src/test-support'),
        Buffer,
        console,
        URL,
      })
      await loading
      expect(failureWrite).not.toHaveBeenCalled()
      expect(constructed).toHaveBeenCalledWith(
        expect.objectContaining({
          show: false,
          webPreferences: expect.objectContaining({
            offscreen: graphics !== 'warp',
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
            backgroundThrottling: false,
          }),
        }),
      )
      expect(show).not.toHaveBeenCalled()
      expect(focus).not.toHaveBeenCalled()
      expect(showInactive).toHaveBeenCalledTimes(graphics === 'warp' ? 1 : 0)
      if (graphics === 'software') {
        expect(disableHardwareAcceleration).toHaveBeenCalledOnce()
        expect(appendSwitch).not.toHaveBeenCalled()
      } else {
        expect(disableHardwareAcceleration).not.toHaveBeenCalled()
        expect(appendSwitch).toHaveBeenCalledWith('use-angle', 'd3d11-warp')
      }
    },
  )
})
