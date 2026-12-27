import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { ManagedContentStore, managedContentUrl } from '../workbench/library/ManagedContentStore'
import { createLibraryThumbnailHandler, createWorkbenchContentHandler } from '../workbench/library/WorkbenchContentProtocol'
import { withMediaSessionResourceGuard } from '../media/windows/MediaSessionResources'

const stores: SqliteGenerationRepository[] = []
afterEach(async () => { for (const store of stores.splice(0)) await store.close() })
async function domain(byte: number) {
  const base = resolve('../../tmp/project-canvas')
  await mkdir(base, { recursive: true })
  const root = await mkdtemp(join(base, 'media-'))
  const store = new SqliteGenerationRepository(join(root, 'generation.sqlite'))
  stores.push(store)
  const content = new ManagedContentStore(root, store)
  const source = join(root, 'same.wav')
  await writeFile(source, Buffer.concat([Buffer.from('RIFF0000WAVE'), Buffer.alloc(24, byte)]))
  const { content: original } = await content.importFile(source)
  const url = managedContentUrl(original.id)
  const lifetime = new AbortController()
  const read = createWorkbenchContentHandler(content)
  const thumbnail = createLibraryThumbnailHandler(async capture => {
    if (capture.entryId !== original.id) throw Error('Foreign entry')
    return url
  }, read)
  return { url, lifetime, thumb: `hoodmagic-image://library-thumbnail/${original.id}/cover/cloud/1/1`,
    preview: withMediaSessionResourceGuard(read, lifetime.signal), cover: withMediaSessionResourceGuard(thumbnail, lifetime.signal) }
}

it('rechecks the local store for original, HEAD, Range and cover without sharing caches across domains', async () => {
  const a = await domain(17), b = await domain(18)
  const request = new Request(a.url, { headers: { Range: 'bytes=12-14' } })
  const bytes = await a.preview(request)
  expect(bytes.status).toBe(206)
  expect(bytes.headers.get('cache-control')).toContain('no-store')
  expect([...new Uint8Array(await bytes.arrayBuffer())]).toEqual([17,17,17])
  expect((await b.preview(request)).status).toBe(404)
  expect((await b.preview(new Request(a.url, { method:'HEAD' }))).status).toBe(404)
  expect((await a.cover(new Request(a.thumb, { method:'HEAD' }))).headers.get('cache-control')).toContain('no-store')
  expect((await b.cover(new Request(a.thumb))).status).toBe(404)
  a.lifetime.abort()
  expect((await a.preview(request)).status).toBe(403)
  expect((await a.cover(new Request(a.thumb))).status).toBe(403)
  expect((await b.preview(new Request(b.url, { method:'HEAD' }))).status).toBe(200)
})

it('discards an in-flight lookup when its domain closes', async () => {
  const lifetime = new AbortController()
  let cancelled = false
  const guarded = withMediaSessionResourceGuard(async () => {
    lifetime.abort()
    return new Response(new ReadableStream({ cancel() { cancelled = true } }))
  }, lifetime.signal)
  expect((await guarded(new Request('hoodmagic-media://artifact/old'))).status).toBe(403)
  expect(cancelled).toBe(true)
})
