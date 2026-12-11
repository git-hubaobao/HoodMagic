import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import { parseManagedContentLocator } from '../../../shared/workbench/managedContentLocator'
import { withControlledMediaRecoveryUrl } from '../ControlledMediaResourceUrl'
import { createWorkbenchContentHandler } from '../../workbench/library/WorkbenchContentProtocol'
import { ManagedContentStore } from '../../workbench/library/ManagedContentStore'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { registerImageArtifactProtocol, type ImageArtifactProtocolHandler } from '../../images/registerImageArtifactProtocol'
import { withCanvasMediaRecoveryUrl } from './CanvasMediaWindowResourceUrl'

const recovery = '11111111-1111-4111-8111-111111111111', hash = 'a'.repeat(64)
describe('Canvas-only controlled preview/cache-recovery locators', () => {
  it('mints only canonical artifact/native-image/workbench previews and leaves Chat minting strictly artifact-only', () => {
    for (const url of [`hoodmagic-image://artifact/a1`, `hoodmagic-media://artifact/v1`, `hoodmagic-image://generation-content/${hash}`, `hoodmagic-image://workbench/${hash}.png`, `hoodmagic-media://workbench/${hash}.mp4`]) {
      expect(withCanvasMediaRecoveryUrl(url, recovery)).toBe(`${url}?recovery=${recovery}`)
      if (!url.includes('://artifact/')) expect(() => withControlledMediaRecoveryUrl(url, recovery)).toThrow()
    }
    expect(withCanvasMediaRecoveryUrl(`hoodmagic-workbench://content/${hash}.png`, recovery)).toBe(`hoodmagic-image://workbench/${hash}.png?recovery=${recovery}`)
  })
  it.each([
    `https://example.invalid/${hash}.mp4`, 'file:///C:/private.png', `hoodmagic-image://generation-content/${hash}?token=private`,
    `hoodmagic-image://generation-content/${hash}#other`, `hoodmagic-image://generation-content/${hash.toUpperCase()}`,
    `hoodmagic-media://generation-content/${hash}`, `hoodmagic-image://workbench/${hash}.mp4`, `hoodmagic-media://workbench/${hash}.png`,
    `hoodmagic-workbench://content/${hash}.html`, `hoodmagic-image://workbench/${hash}.png?recovery=${recovery}`,
    `hoodmagic-image://workbench/${hash}.png/other`, `hoodmagic-image://user:password@workbench/${hash}.png`,
  ])('rejects unsupported, encoded, credentialed or pre-keyed resources: %s', url => {
    expect(() => withCanvasMediaRecoveryUrl(url, recovery)).toThrow()
  })
  it('the actual workbench protocol serves the same verified bytes and ranges with only an opaque recovery key; identity parser remains strict', async () => {
    const directory = resolve(import.meta.dirname, '../../../../../..', 'tmp/canvas-preview-protocol', randomUUID())
    await mkdir(directory, { recursive: true })
    const filePath = resolve(directory, 'original.mp4'); await writeFile(filePath, 'video')
    const resolveContent = vi.fn(async () => ({ content: { contentKind: 'video', mimeType: 'video/mp4', sizeBytes: 5, sha256: hash }, filePath }))
    const handler = createWorkbenchContentHandler({ resolve: resolveContent as never })
    const original = `hoodmagic-media://workbench/${hash}.mp4`, url = withCanvasMediaRecoveryUrl(original, recovery)
    expect(parseManagedContentLocator(url)).toBeUndefined()
    const response = await handler(new Request(url, { headers: { range: 'bytes=1-3' } }))
    expect(response.status).toBe(206); expect(await response.text()).toBe('ide')
    expect(resolveContent).toHaveBeenCalledWith(`${hash}.mp4`)
    for (const search of ['?token=secret', '?recovery=arbitrary', `?recovery=${recovery}&url=file`, `?recovery=${recovery}&recovery=${recovery}`]) {
      expect((await handler(new Request(original + search))).status).toBe(400)
    }
  })
  it('native-image and real managed-store recovery routes verify the original bytes independently of cache keys', async () => {
    const directory = resolve(import.meta.dirname, '../../../../../..', 'tmp/canvas-preview-protocol', randomUUID())
    await mkdir(directory, { recursive: true })
    const bytes = await sharp({ create: { width: 4, height: 6, channels: 4, background: '#123456' } }).png().toBuffer()
    const contentHash = createHash('sha256').update(bytes).digest('hex')
    const lookupNativeContent = vi.fn(async () => ({ contentHash, mimeType: 'image/png' as const, sizeBytes: bytes.byteLength, bytes }))
    let native!: ImageArtifactProtocolHandler
    registerImageArtifactProtocol({ rootDirectory: directory, handle: (_scheme, handler) => { native = handler } }, async () => undefined, { lookupNativeContent })
    const nativeUrl = withCanvasMediaRecoveryUrl(`hoodmagic-image://generation-content/${contentHash}`, recovery)
    const full = await native(new Request(nativeUrl))
    expect(full.status).toBe(200); expect(Buffer.from(await full.arrayBuffer())).toEqual(bytes)
    expect(lookupNativeContent).toHaveBeenCalledWith(contentHash)
    for (const search of ['?recovery=invalid', `?recovery=${recovery}&recovery=${recovery}`, `?recovery=${recovery}&signed=secret`]) {
      expect((await native(new Request(nativeUrl.split('?')[0] + search))).status).toBe(400)
    }
    lookupNativeContent.mockResolvedValueOnce({ contentHash, mimeType: 'image/png', sizeBytes: bytes.byteLength + 1, bytes })
    expect((await native(new Request(nativeUrl))).status).toBe(404)

    const database = new SqliteGenerationRepository(resolve(directory, 'generation.sqlite'))
    try {
      const source = resolve(directory, 'source.png'); await writeFile(source, bytes)
      const store = new ManagedContentStore(directory, database), { content } = await store.importFile(source)
      const managed = createWorkbenchContentHandler(store)
      const managedUrl = withCanvasMediaRecoveryUrl(`hoodmagic-workbench://content/${content.id}`, recovery)
      const ranged = await managed(new Request(managedUrl, { headers: { range: 'bytes=1-3' } }))
      expect(ranged.status).toBe(206); expect(Buffer.from(await ranged.arrayBuffer())).toEqual(bytes.subarray(1, 4))
      const head = await managed(new Request(managedUrl, { method: 'HEAD' }))
      expect(head.status).toBe(200); expect(await head.text()).toBe('')
      await writeFile((await store.resolve(content.id)).filePath, Buffer.concat([bytes, Buffer.from('tampered')]))
      expect((await managed(new Request(managedUrl))).status).toBe(404)
    } finally { await database.close() }
  })
})
