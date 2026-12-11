import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { describe, expect, it, vi } from 'vitest'

import {
  createApplicationUrlPolicy,
  type ElectronSessionSecurityTarget,
  type ElectronWebContentsSecurityEventMap,
  type ElectronWebContentsSecurityTarget,
  installElectronWindowSecurityPolicy,
} from './ElectronWindowSecurityPolicy'

type WebContentsListeners = ElectronWebContentsSecurityEventMap

const fixture = () => {
  const listeners: Partial<WebContentsListeners> = {}
  let openHandler: ((details: Readonly<{ url: string }>) => Readonly<{ action: 'deny' }>) | undefined
  let permissionCheck: Parameters<ElectronSessionSecurityTarget['setPermissionCheckHandler']>[0] | undefined
  let permissionRequest: Parameters<ElectronSessionSecurityTarget['setPermissionRequestHandler']>[0] | undefined
  const webContents: ElectronWebContentsSecurityTarget = {
    setWindowOpenHandler: (handler) => {
      openHandler = handler
    },
    on: <EventName extends keyof WebContentsListeners>(event: EventName, listener: WebContentsListeners[EventName]) => {
      Object.assign(listeners, { [event]: listener })
    },
  }
  const session: ElectronSessionSecurityTarget = {
    setPermissionCheckHandler: (handler) => {
      permissionCheck = handler
    },
    setPermissionRequestHandler: (handler) => {
      permissionRequest = handler
    },
  }
  return {
    listeners,
    session,
    webContents,
    openHandler: () => openHandler,
    permissionCheck: () => permissionCheck,
    permissionRequest: () => permissionRequest,
  }
}

describe('createApplicationUrlPolicy', () => {
  const packagedRendererPath = resolve('C:/hoodmagic/resources/app.asar/out/renderer/index.html')
  const policy = createApplicationUrlPolicy({
    developmentRendererUrl: 'http://127.0.0.1:5173/',
    packagedRendererPath,
  })

  it('accepts only the configured development origin or exact packaged renderer file', () => {
    expect(policy('http://127.0.0.1:5173/workflow/one')).toBe(true)
    expect(policy(pathToFileURL(packagedRendererPath).toString())).toBe(true)
    expect(policy('http://localhost:5173/')).toBe(false)
    expect(policy('https://example.test/')).toBe(false)
    expect(policy(pathToFileURL(resolve(packagedRendererPath, '..', 'attacker.html')).toString())).toBe(false)
    expect(policy(`${pathToFileURL(packagedRendererPath)}?untrusted=1`)).toBe(false)
    expect(policy(`${pathToFileURL(packagedRendererPath)}#untrusted`)).toBe(false)
    expect(policy('not a url')).toBe(false)
  })

  it('rejects a non-HTTP development renderer configuration', () => {
    expect(() =>
      createApplicationUrlPolicy({
        developmentRendererUrl: 'file:///tmp/index.html',
        packagedRendererPath,
      }),
    ).toThrow(/HTTP or HTTPS/u)
  })
})

describe('installElectronWindowSecurityPolicy', () => {
  it('denies popups, webviews and permissions and blocks foreign navigation', () => {
    const harness = fixture()
    const packagedRendererPath = resolve('C:/hoodmagic/resources/app.asar/out/renderer/index.html')
    installElectronWindowSecurityPolicy(harness.webContents, harness.session, {
      packagedRendererPath,
      production: true,
    })

    expect(harness.openHandler()?.({ url: 'https://example.test/' })).toEqual({ action: 'deny' })
    expect(harness.permissionCheck()?.(null, 'fullscreen', 'file://', {})).toBe(false)
    const permissionResult = vi.fn()
    harness.permissionRequest()?.({}, 'media', permissionResult, {})
    expect(permissionResult).toHaveBeenCalledExactlyOnceWith(false)

    const navigationEvent = { preventDefault: vi.fn() }
    harness.listeners['will-navigate']?.(navigationEvent, pathToFileURL(packagedRendererPath).toString())
    expect(navigationEvent.preventDefault).not.toHaveBeenCalled()
    harness.listeners['will-navigate']?.(navigationEvent, 'https://attacker.test/')
    expect(navigationEvent.preventDefault).toHaveBeenCalledTimes(1)

    const webviewEvent = { preventDefault: vi.fn() }
    harness.listeners['will-attach-webview']?.(webviewEvent)
    expect(webviewEvent.preventDefault).toHaveBeenCalledTimes(1)
  })

  it('blocks foreign redirects and frame navigation with the same application URL policy', () => {
    const harness = fixture()
    const packagedRendererPath = resolve('C:/hoodmagic/resources/app.asar/out/renderer/index.html')
    installElectronWindowSecurityPolicy(harness.webContents, harness.session, {
      developmentRendererUrl: 'http://127.0.0.1:5173/',
      packagedRendererPath,
      production: true,
    })

    const allowedRedirect = { preventDefault: vi.fn() }
    harness.listeners['will-redirect']?.(allowedRedirect, 'http://127.0.0.1:5173/after-redirect')
    expect(allowedRedirect.preventDefault).not.toHaveBeenCalled()

    const foreignRedirect = { preventDefault: vi.fn() }
    harness.listeners['will-redirect']?.(foreignRedirect, 'https://attacker.test/redirected')
    expect(foreignRedirect.preventDefault).toHaveBeenCalledTimes(1)

    const foreignFrameNavigation = { preventDefault: vi.fn() }
    harness.listeners['will-frame-navigate']?.(foreignFrameNavigation, 'https://attacker.test/frame')
    expect(foreignFrameNavigation.preventDefault).toHaveBeenCalledTimes(1)
  })

  it('blocks production DevTools shortcuts without intercepting ordinary or development input', () => {
    const production = fixture()
    installElectronWindowSecurityPolicy(production.webContents, production.session, {
      packagedRendererPath: 'C:/hoodmagic/index.html',
      production: true,
    })
    const blocked = { preventDefault: vi.fn() }
    production.listeners['before-input-event']?.(blocked, {
      type: 'keyDown',
      key: 'I',
      control: true,
      shift: true,
    })
    production.listeners['before-input-event']?.(blocked, { type: 'keyDown', key: 'F12' })
    production.listeners['before-input-event']?.(blocked, { type: 'keyDown', key: 'K' })
    expect(blocked.preventDefault).toHaveBeenCalledTimes(2)

    const development = fixture()
    installElectronWindowSecurityPolicy(development.webContents, development.session, {
      packagedRendererPath: 'C:/hoodmagic/index.html',
      production: false,
    })
    const allowed = { preventDefault: vi.fn() }
    development.listeners['before-input-event']?.(allowed, { type: 'keyDown', key: 'F12' })
    expect(allowed.preventDefault).not.toHaveBeenCalled()
  })
})
