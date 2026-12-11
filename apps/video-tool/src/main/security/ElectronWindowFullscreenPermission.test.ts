import { EventEmitter } from 'node:events'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import {
  installElectronWindowSecurityPolicy,
  type ElectronSessionSecurityTarget,
} from './ElectronWindowSecurityPolicy'

type Check = (contents: unknown, permission: string, origin: string, details?: unknown) => boolean
type Request = (contents: unknown, permission: string, callback: (allowed: boolean) => void, details?: unknown) => void
function fixture() {
  let check: Check = () => false, request: Request = (_contents, _permission, callback) => callback(false)
  const session: ElectronSessionSecurityTarget = {
    setPermissionCheckHandler: handler => { check = handler },
    setPermissionRequestHandler: handler => { request = handler },
  }
  const path = resolve('tmp/fullscreen-permission/index.html'), url = pathToFileURL(path).href
  const approved = new Set<number>()
  function window(id: number, trusted = true) {
    const contents = Object.assign(new EventEmitter(), {
      id, mainFrame: { url, parent: null as unknown, isDestroyed: (): boolean => false },
      isDestroyed: (): boolean => false, setWindowOpenHandler: vi.fn(),
    })
    const authorize = vi.fn((sender: { id: number }) => trusted && sender === contents && approved.has(sender.id))
    installElectronWindowSecurityPolicy(contents, session, {
      packagedRendererPath: path, production: true, canFullscreenVideoPreview: authorize,
    })
    return { contents, authorize }
  }
  const details = { isMainFrame: true, requestingUrl: url }
  return { window, approved, details, url,
    check: (contents: unknown, permission = 'fullscreen', value: unknown = details) => check(contents, permission, 'file://', value),
    request: (contents: unknown, permission = 'fullscreen', value: unknown = details) => {
      const callback = vi.fn(); request(contents, permission, callback, value)
      expect(callback).toHaveBeenCalledOnce()
      return callback.mock.calls[0]![0]
    },
  }
}

describe('fullscreen permission for a real registered media preview owner', () => {
  it('allows only fullscreen and passes the actual registered webContents to the Main predicate', () => {
    const f = fixture(), a = f.window(10); f.approved.add(10)
    expect(f.check(a.contents)).toBe(true)
    expect(f.request(a.contents)).toBe(true)
    expect(a.authorize).toHaveBeenCalledWith(a.contents)
  })
  it('supports two owners in one Session without allowing auxiliary windows or borrowing an owner id', () => {
    const f = fixture(), a = f.window(10), b = f.window(11), aux = f.window(12, false)
    f.approved.add(10); f.approved.add(11); f.approved.add(12)
    expect(f.check(a.contents)).toBe(true); expect(f.request(a.contents)).toBe(true)
    expect(f.check(b.contents)).toBe(true); expect(f.request(b.contents)).toBe(true)
    expect(f.check(aux.contents)).toBe(false); expect(f.request(aux.contents)).toBe(false)
    expect(f.check({ ...a.contents })).toBe(false)
    expect(f.request({ ...a.contents })).toBe(false)
  })
  it.each(['media', 'notifications', 'clipboard-read', 'pointerLock', 'keyboardLock', 'display-capture', 'automatic-fullscreen'])(
    'keeps %s denied even with an active video preview', permission => {
      const f = fixture(), a = f.window(10); f.approved.add(10)
      expect(f.check(a.contents, permission)).toBe(false)
      expect(f.request(a.contents, permission)).toBe(false)
      expect(a.authorize).not.toHaveBeenCalled()
    },
  )
  it.each([
    null, {}, { isMainFrame: false }, { isMainFrame: 'true' },
    { isMainFrame: true, requestingUrl: 'https://foreign.test/' },
    { isMainFrame: true, requestingUrl: 'file:///auxiliary.html' },
  ])('denies unknown/subframe/foreign document details: %j', details => {
    const f = fixture(), a = f.window(10); f.approved.add(10)
    expect(f.check(a.contents, 'fullscreen', details)).toBe(false)
    expect(f.request(a.contents, 'fullscreen', details)).toBe(false)
    expect(a.authorize).not.toHaveBeenCalled()
  })
  it('rechecks the live predicate after a check, rather than persisting permission per origin/session', () => {
    const f = fixture(), a = f.window(10); f.approved.add(10)
    expect(f.check(a.contents)).toBe(true)
    f.approved.delete(10)
    expect(f.request(a.contents)).toBe(false)
    expect(f.check(a.contents)).toBe(false)
  })
  it('denies destroyed or navigated owners and fails closed if the Main predicate throws', () => {
    const f = fixture(), a = f.window(10); f.approved.add(10)
    expect(f.check(a.contents)).toBe(true)
    a.contents.mainFrame.url = `${f.url}?foreign=1`
    expect(f.request(a.contents)).toBe(false)
    a.contents.mainFrame.url = f.url
    a.authorize.mockImplementation(() => { throw Error('service disposed') })
    expect(f.check(a.contents)).toBe(false)
    expect(f.request(a.contents)).toBe(false)
    a.authorize.mockImplementation(() => true)
    expect(f.check(a.contents)).toBe(true)
    a.contents.emit('destroyed')
    expect(f.check(a.contents)).toBe(false)
    expect(f.request(a.contents)).toBe(false)
  })
  it('denies destroyed contents and main frames independently of an available preview', () => {
    const f = fixture(), a = f.window(10); f.approved.add(10)
    a.contents.isDestroyed = () => true
    expect(f.check(a.contents)).toBe(false); expect(f.request(a.contents)).toBe(false)
    a.contents.isDestroyed = () => false
    a.contents.mainFrame.isDestroyed = () => true
    expect(f.check(a.contents)).toBe(false); expect(f.request(a.contents)).toBe(false)
    a.contents.mainFrame.isDestroyed = () => false
    a.contents.mainFrame.parent = {}
    expect(f.check(a.contents)).toBe(false); expect(f.request(a.contents)).toBe(false)
    expect(a.authorize).not.toHaveBeenCalled()
  })
})
