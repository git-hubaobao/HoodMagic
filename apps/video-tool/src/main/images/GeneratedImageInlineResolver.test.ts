import { createHash } from 'node:crypto'
import type { GenerationArtifact } from '@hoodmagic/generation-core'
import sharp from 'sharp'
import { expect, it, vi } from 'vitest'
import { createGeneratedImageInlineResolver } from './GeneratedImageInlineResolver'
const fixture = async () => {
  const bytes = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#ffffff' } }).png().toBuffer()
  const identity = `sha256:${createHash('sha256').update(bytes).digest('hex')}`
  const artifact = { id: 'a', mediaKind: 'image', availability: 'available', contentIdentity: identity, locator: { kind: 'controlled_local', url: 'hoodmagic-image://generation-content/test' }, metadata: { mimeType: 'image/png' } } as unknown as GenerationArtifact
  const read = vi.fn(async (_artifact: GenerationArtifact) => bytes)
  return { bytes, identity, artifact, read, resolve: createGeneratedImageInlineResolver(read) }
}
it('uses verified owned bytes for inline input without uploading or fetching the artifact locator', async () => {
  const f = await fixture()
  expect(await f.resolve(f.artifact, f.identity)).toBe(`data:image/png;base64,${f.bytes.toString('base64')}`)
  expect(f.read).toHaveBeenCalledExactlyOnceWith(f.artifact)
})
it('rejects a changed identity before touching local bytes', async () => {
  const f = await fixture()
  expect(await f.resolve(f.artifact, 'sha256:' + '0'.repeat(64))).toBeUndefined()
  expect(f.read).not.toHaveBeenCalled()
})
it('rejects bytes which no longer match their immutable content identity', async () => {
  const f = await fixture()
  f.read.mockResolvedValue(Buffer.from('changed'))
  await expect(f.resolve(f.artifact, f.identity)).rejects.toThrow('identity changed')
})
it('never turns a remote artifact into an implicit remote fetch', async () => {
  const f = await fixture()
  const artifact = { ...f.artifact, locator: { kind: 'provider_remote', url: 'https://foreign.invalid/a' } } as unknown as GenerationArtifact
  expect(await f.resolve(artifact, f.identity)).toBeUndefined()
  expect(f.read).not.toHaveBeenCalled()
})
it('honors a cancelled input operation before reading bytes', async () => {
  const f = await fixture(), controller = new AbortController()
  controller.abort()
  await expect(f.resolve(f.artifact, f.identity, controller.signal)).rejects.toThrow('cancelled')
  expect(f.read).not.toHaveBeenCalled()
})
