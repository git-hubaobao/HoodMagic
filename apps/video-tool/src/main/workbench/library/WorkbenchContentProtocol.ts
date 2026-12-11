import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import type { ManagedContentStore } from './ManagedContentStore'
import { parseManagedContentLocator } from '../../../shared/workbench/managedContentLocator'
import { isControlledMediaRecoveryQuery } from '../../media/ControlledMediaResourceUrl'
import { parseLibraryThumbnailLocator, type LibraryThumbnailLocator } from '../../../shared/workbench/libraryThumbnailLocator'

/** A lazy cloud cover reuses the same immutable content handler after Main preparation. */
export function createLibraryThumbnailHandler(
  prepare: (capture: LibraryThumbnailLocator) => Promise<string>,
  contentHandler: (request: Request) => Promise<Response>,
): (request: Request) => Promise<Response> {
  return async request => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 })
    const capture = parseLibraryThumbnailLocator(request.url)
    if (!capture) return new Response(null, { status: 400 })
    try {
      const url = await prepare(capture)
      return contentHandler(new Request(url, { method: request.method, headers: request.headers }))
    } catch { return new Response(null, { status: 404 }) }
  }
}

/** Does not expose filesystem locators and never serves arbitrary HTML, SVG or scripts. */
export function createWorkbenchContentHandler(contentStore: Pick<ManagedContentStore, 'resolve'>): (request: Request) => Promise<Response> {
  return async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 })
    const url = new URL(request.url)
    if (!isControlledMediaRecoveryQuery(url.search)) return new Response(null, { status: 400 })
    // A recovery key affects Chromium caching only. The identity parser stays
    // query-free for all graph/asset authority and the store revalidates bytes.
    url.search = ''
    const locator = parseManagedContentLocator(url.href)
    if (!locator) return new Response(null, { status: 400 })
    try {
      const { content, filePath } = await contentStore.resolve(locator.id)
      if (locator.presentation === 'image' && content.contentKind !== 'image' || locator.presentation === 'media' && !['video', 'audio'].includes(content.contentKind)) return new Response(null, { status: 415 })
      if (!['image', 'video', 'audio'].includes(content.contentKind) || !/^(image\/(png|jpeg|webp|gif)|video\/(mp4|webm)|audio\/(mpeg|wav|flac|ogg|mp4|aac))$/u.test(content.mimeType)) return new Response(null, { status: 415 })
      const headers = new Headers({ 'content-type': content.mimeType, 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox", 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=86400, immutable', etag: `"${content.sha256}"` })
      let start = 0, end = content.sizeBytes - 1, status = 200
      const range = request.headers.get('range')
      if (range) {
        const match = /^bytes=(\d*)-(\d*)$/u.exec(range)
        if (!match || (!match[1] && !match[2]) || content.sizeBytes === 0) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${content.sizeBytes}` } })
        if (!match[1]) { const suffix = Number(match[2]); start = Math.max(0, content.sizeBytes - suffix) }
        else { start = Number(match[1]); if (match[2]) end = Math.min(Number(match[2]), end) }
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || start >= content.sizeBytes) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${content.sizeBytes}` } })
        status = 206; headers.set('content-range', `bytes ${start}-${end}/${content.sizeBytes}`)
      }
      headers.set('content-length', String(Math.max(0, end - start + 1)))
      if (request.method === 'HEAD' || content.sizeBytes === 0) return new Response(null, { status, headers })
      const stream = createReadStream(filePath, { start, end })
      return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { status, headers })
    } catch { return new Response(null, { status: 404 }) }
  }
}
