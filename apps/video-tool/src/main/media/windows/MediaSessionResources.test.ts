import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mediaSessionResourceUrl, releaseMediaSessionResource, withMediaSessionResourceGuard } from './MediaSessionResources'

const sessions: string[] = []
function resource(original = 'hoodmagic-media://workbench/video/content-a?recovery=cache-a', verify = async () => {}) {
  const id = randomUUID()
  sessions.push(id)
  return { id, original, url: mediaSessionResourceUrl(10, 'canvas', id, original, verify) }
}
afterEach(() => sessions.splice(0).forEach(releaseMediaSessionResource))

describe('Main-issued media session display locators', () => {
  it.each(['hoodmagic-image://artifact/image-a', 'hoodmagic-media://artifact/video-a', 'hoodmagic-workbench://content-a'])(
    'keeps the existing %s reader and HEAD/Range semantics', async original => {
      const verify = vi.fn(async () => {}), value = resource(`${original}?recovery=cache-a`, verify)
      const handler = vi.fn(async (request: Request) => {
        expect(request.url).toBe(value.original)
        expect(request.method).toBe('HEAD')
        expect(request.headers.get('range')).toBe('bytes=20-40')
        return new Response(null, { status: 206, headers: { 'content-range': 'bytes 20-40/100' } })
      })
      const response = await withMediaSessionResourceGuard(handler)(new Request(value.url, {
        method: 'HEAD', headers: { range: 'bytes=20-40' },
      }))
      expect(response.status).toBe(206)
      expect(response.headers.get('content-range')).toBe('bytes 20-40/100')
      expect(response.headers.get('cache-control')).toBe('private, no-store')
      expect(verify).toHaveBeenCalledOnce()
      expect(handler).toHaveBeenCalledOnce()
    })
  it('rejects forged, closed, duplicate-id and different-resource requests before reading bytes', async () => {
    const value = resource(), handler = vi.fn(async () => new Response('bytes'))
    const guard = withMediaSessionResourceGuard(handler)
    for (const url of [
      value.url.replace(value.id, randomUUID()), `${value.url}&mediaSession=${value.id}`,
      value.url.replace('content-a', 'content-b'),
    ]) expect((await guard(new Request(url))).status).toBe(403)
    releaseMediaSessionResource(value.id)
    expect((await guard(new Request(value.url))).status).toBe(403)
    expect(handler).not.toHaveBeenCalled()
  })
  it('denies an owner/source that loses Main trust or no longer resolves to its pinned source', async () => {
    const value = resource(undefined, async () => { throw Error('owner/source unavailable') })
    const handler = vi.fn(async () => new Response('bytes'))
    expect((await withMediaSessionResourceGuard(handler)(new Request(value.url))).status).toBe(403)
    expect(handler).not.toHaveBeenCalled()
  })
  it('does not reject an in-flight request when the same session publishes an unchanged locator', async () => {
    let verified!: () => void
    const verification = new Promise<void>(resolve => { verified = resolve })
    const value = resource(undefined, () => verification)
    const handler = vi.fn(async () => new Response('bytes'))
    const response = withMediaSessionResourceGuard(handler)(new Request(value.url))
    expect(mediaSessionResourceUrl(10, 'canvas', value.id, value.original, () => verification)).toBe(value.url)
    verified()
    expect((await response).status).toBe(200)
    expect(handler).toHaveBeenCalledOnce()
  })
  it('does not release bytes after close while verification or the byte reader is pending', async () => {
    for (const stage of ['verify', 'read'] as const) {
      let finish!: () => void
      const pending = new Promise<void>(resolve => { finish = resolve })
      const value = resource(undefined, stage === 'verify' ? () => pending : async () => {})
      const handler = vi.fn(async () => { if (stage === 'read') await pending; return new Response('bytes') })
      const response = withMediaSessionResourceGuard(handler)(new Request(value.url))
      if (stage === 'read') await vi.waitFor(() => expect(handler).toHaveBeenCalledOnce())
      releaseMediaSessionResource(value.id)
      finish()
      expect((await response).status).toBe(403)
      if (stage === 'verify') expect(handler).not.toHaveBeenCalled()
    }
  })
  it('leaves existing non-session library and Director content readers in control', async () => {
    const request = new Request('hoodmagic-workbench://content-a')
    const handler = vi.fn(async () => new Response('existing controlled content'))
    expect(await (await withMediaSessionResourceGuard(handler)(request)).text()).toBe('existing controlled content')
    expect(handler).toHaveBeenCalledWith(request)
  })
})
