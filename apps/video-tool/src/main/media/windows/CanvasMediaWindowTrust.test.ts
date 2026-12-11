import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createMediaSessionMainSenderTrust } from './MediaSessionSenderTrust'
const entry = resolve('tmp/media-security/out/renderer/index.html')
const event = (url: string, id = 1) => {
  const frame = { url, parent: null, isDestroyed: () => false }
  return { sender: { id, mainFrame: frame }, senderFrame: frame }
}
describe('Canvas sessions use real App sender trust, not a child role', () => {
  it('requires an inventoried live main frame at exact packaged index and rejects legacy media/director entries', () => {
    const policy = createMediaSessionMainSenderTrust({ packagedRendererPath: entry, isApplicationWebContents: sender => sender.id === 1 })
    const url = pathToFileURL(entry).href
    expect(policy(event(url))).toBe(true)
    for (const name of ['media-window.html', 'canvas-media-window.html', 'director-render.html']) expect(policy(event(url.replace('index.html', name)))).toBe(false)
    for (const unsafe of [url + '?session=other', url + '#source', 'https://untrusted.invalid/']) expect(policy(event(unsafe))).toBe(false)
    expect(policy(event(url, 2))).toBe(false)
    expect(policy({ ...event(url), senderFrame: { url, parent: null } })).toBe(false)
    const destroyed = event(url); destroyed.senderFrame.isDestroyed = () => true
    expect(policy(destroyed)).toBe(false)
  })
  it('rejects same-origin auxiliary pages, query/hash tricks and foreign origins in development', () => {
    const origin = 'http://127.0.0.1:5173/'
    const policy = createMediaSessionMainSenderTrust({ packagedRendererPath: entry, developmentRendererUrl: origin, isApplicationWebContents: sender => sender.id === 1 })
    expect(policy(event(origin))).toBe(true)
    expect(policy(event(origin + 'index.html'))).toBe(true)
    for (const page of ['media-window.html', 'canvas-media-window.html', 'director-render.html', 'index.html?session=x', 'index.html#other']) expect(policy(event(origin + page))).toBe(false)
    expect(policy(event('http://foreign.invalid/index.html'))).toBe(false)
  })
})
