import { createHash } from 'node:crypto'
import type { Stats } from 'node:fs'
import { lstat, mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import type { ImageArtifact } from '@hoodmagic/image-core'
import sharp from 'sharp'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import { ImageReferenceStagingService } from './imageReferenceStagingService'
import {
  type ImageArtifactProtocolHandler,
  type ImageArtifactProtocolRegistrar,
  registerImageArtifactProtocol,
  toControlledImageArtifactUrl,
} from './registerImageArtifactProtocol'

const PROMOTED_ID = `artifact-${'a1'.repeat(16)}`
const FORMATS = [
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['webp', 'image/webp'],
] as const
type Format = (typeof FORMATS)[number][0]
let images: Record<Format, Buffer>

beforeAll(async () => {
  const image = sharp({ create: { width: 3, height: 2, channels: 4, background: '#123456' } })
  const [png, jpg, webp] = await Promise.all([
    image.clone().png().toBuffer(),
    image.clone().jpeg().toBuffer(),
    image.clone().webp().toBuffer(),
  ])
  images = { png, jpg, webp }
})

const readers = (
  root: string,
  localDirectory: string,
  lookupArtifact: (id: string) => ImageArtifact | undefined,
  readArtifact: (artifact: ImageArtifact) => Promise<Buffer>,
  fileSystem?: ImageArtifactProtocolRegistrar['fileSystem'],
) => {
  const generated = join(root, 'generated')
  const service = new ImageReferenceStagingService({
    directory: join(root, 'staging'),
    artifactDirectory: generated,
    additionalArtifactDirectories: [localDirectory],
    lookupArtifact,
    readArtifact,
    ...(fileSystem?.lstat ? { fileSystem: { lstat: fileSystem.lstat } } : {}),
  })
  let handler: ImageArtifactProtocolHandler | undefined
  registerImageArtifactProtocol(
    {
      rootDirectory: generated,
      additionalRootDirectories: [localDirectory],
      ...(fileSystem ? { fileSystem } : {}),
      handle: (_scheme, next) => {
        handler = next
      },
    },
    lookupArtifact,
  )
  if (!handler) throw Error('Image protocol was not registered')
  return { service, handler }
}

const fixture = async (
  format: Format = 'png',
  id = PROMOTED_ID,
  fileSystem?: ImageArtifactProtocolRegistrar['fileSystem'],
) => {
  const parent = resolve('../../tmp/promoted-image-preview')
  await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, 'case-'))
  const localDirectory = join(root, 'local-assets')
  await Promise.all([mkdir(localDirectory), mkdir(join(root, 'generated'))])
  const bytes = images[format]
  const filePath = join(localDirectory, `${id}.${format}`)
  await writeFile(filePath, bytes)
  const contentHash = createHash('sha256').update(bytes).digest('hex')
  // Match MainCoreImageProviderService's authoritative local-library projection.
  const canonical: ImageArtifact = {
    id,
    taskId: `local-asset:${id}`,
    outputId: `local-asset:${id}`,
    outputIndex: 0,
    filePath,
    fileUrl: toControlledImageArtifactUrl(id),
    mimeType: format === 'png' ? 'image/png' : format === 'jpg' ? 'image/jpeg' : 'image/webp',
    width: 3,
    height: 2,
    sizeBytes: bytes.length,
    source: 'provider_base64',
    contentHash,
    contentIdentity: `sha256:${contentHash}`,
    promotions: [],
    createdAt: '2026-10-13T00:00:00.000Z',
  }
  const authority: { artifact: ImageArtifact | undefined } = { artifact: canonical }
  const lookupArtifact = vi.fn((_id: string) => authority.artifact)
  const readArtifact = vi.fn((artifact: ImageArtifact) => readFile(artifact.filePath))
  return {
    ...readers(root, localDirectory, lookupArtifact, readArtifact, fileSystem),
    root,
    localDirectory,
    canonical,
    authority,
    lookupArtifact,
    readArtifact,
    bytes,
    filePath,
  }
}

const expectRejected = async (f: Awaited<ReturnType<typeof fixture>>) => {
  await expect(f.service.readOwnedArtifact(f.canonical)).rejects.toMatchObject({ code: 'image_artifact_invalid' })
  const response = await f.handler(new Request(toControlledImageArtifactUrl(f.canonical.id)))
  expect(response.status).toBe(404)
  expect((await response.arrayBuffer()).byteLength).toBe(0)
}

describe('retained local promoted image preview', () => {
  it.each(FORMATS)(
    'reads and stages the canonical promoted %s original while keeping staged IDs as UUIDs',
    async (format, mimeType) => {
      const f = await fixture(format)
      const caller = { ...f.canonical, filePath: join(f.root, 'forged.png'), contentHash: 'forged' }
      await expect(f.service.readOwnedArtifact(caller)).resolves.toEqual(f.bytes)
      const staged = await f.service.stageArtifact(caller)
      expect(staged.mimeType).toBe(mimeType)
      expect(staged.referenceId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu)
      expect(await readFile(join(f.root, 'staging', `${staged.referenceId}.${format}`))).toEqual(f.bytes)
      expect(f.readArtifact).toHaveBeenCalledWith(f.canonical)
    },
  )

  it.each(FORMATS)('serves the exact promoted %s original through GET, HEAD and ranges', async (format, mimeType) => {
    const f = await fixture(format)
    const url = toControlledImageArtifactUrl(f.canonical.id)
    const response = await f.handler(new Request(url))
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe(mimeType)
    expect(response.headers.get('content-length')).toBe(String(f.bytes.length))
    expect(Buffer.from(await response.arrayBuffer())).toEqual(f.bytes)
    const head = await f.handler(new Request(url, { method: 'HEAD' }))
    expect(head.status).toBe(200)
    expect((await head.arrayBuffer()).byteLength).toBe(0)
    const partial = await f.handler(new Request(url, { headers: { range: 'bytes=1-3' } }))
    expect(partial.status).toBe(206)
    expect(Buffer.from(await partial.arrayBuffer())).toEqual(f.bytes.subarray(1, 4))
  })

  it.each([
    { taskId: 'generation-task', outputId: 'generation-output' },
    { taskId: 'generation-task' },
    { outputId: 'generation-output' },
    { outputIndex: 1 },
    { source: 'provider_url' as const },
    { fileUrl: 'hoodmagic-image://artifact/another-asset' },
    { contentIdentity: `sha256:${'b'.repeat(64)}` },
  ])('rejects promoted-shaped IDs without the exact canonical local identity: %j', async (override) => {
    const f = await fixture()
    Object.assign(f.canonical, override)
    await expectRejected(f)
    expect(f.readArtifact).not.toHaveBeenCalled()
  })

  it.each([
    'arbitrary-id',
    `artifact-${'a'.repeat(31)}`,
    `artifact-${'a'.repeat(33)}`,
    `artifact-${'A'.repeat(32)}`,
    `artifact-${'a'.repeat(32)}-extra`,
    `public-${'a'.repeat(32)}`,
  ])('does not admit arbitrary or malformed local IDs: %s', async (id) => {
    const f = await fixture('png', id)
    await expectRejected(f)
    expect(f.readArtifact).not.toHaveBeenCalled()
  })

  it('rejects missing or mismatched canonical catalog identities before reading', async () => {
    const f = await fixture()
    f.authority.artifact = undefined
    await expectRejected(f)
    f.authority.artifact = { ...f.canonical, id: `artifact-${'b'.repeat(32)}` }
    await expectRejected(f)
    expect(f.readArtifact).not.toHaveBeenCalled()
  })

  it.each(['outside root', 'wrong filename', 'wrong extension'] as const)(
    'retains exact roots and file names: %s',
    async (kind) => {
      const f = await fixture()
      const outside = join(f.root, 'outside')
      await mkdir(outside)
      f.canonical.filePath =
        kind === 'outside root'
          ? join(outside, `${PROMOTED_ID}.png`)
          : join(f.localDirectory, kind === 'wrong filename' ? 'other.png' : `${PROMOTED_ID}.webp`)
      await writeFile(f.canonical.filePath, f.bytes)
      await expectRejected(f)
      expect(f.readArtifact).not.toHaveBeenCalled()
    },
  )

  it('rejects symlink files before reading', async () => {
    const f = await fixture('png', PROMOTED_ID, {
      lstat: async (path) =>
        path.endsWith(`${PROMOTED_ID}.png`)
          ? ({ isFile: () => true, isSymbolicLink: () => true } as Stats)
          : lstat(path),
    })
    await expectRejected(f)
    expect(f.readArtifact).not.toHaveBeenCalled()
  })

  it('rejects an explicitly configured root junction without following its original', async () => {
    const f = await fixture()
    const alias = join(f.root, 'local-assets-junction')
    await symlink(f.localDirectory, alias, 'junction')
    f.canonical.filePath = join(alias, `${PROMOTED_ID}.png`)
    Object.assign(f, readers(f.root, alias, f.lookupArtifact, f.readArtifact))
    await expectRejected(f)
    expect(f.readArtifact).not.toHaveBeenCalled()
  })

  it('rejects an ancestor junction even when the final root directory is regular', async () => {
    const f = await fixture()
    const alias = join(f.root, 'parent-junction')
    await symlink(f.root, alias, 'junction')
    const redirectedRoot = join(alias, 'local-assets')
    f.canonical.filePath = join(redirectedRoot, `${PROMOTED_ID}.png`)
    Object.assign(f, readers(f.root, redirectedRoot, f.lookupArtifact, f.readArtifact))
    await expectRejected(f)
    expect(f.readArtifact).not.toHaveBeenCalled()
  })

  it.each(['bytes', 'hash', 'size', 'mime', 'width', 'height'] as const)(
    'still verifies original %s facts',
    async (kind) => {
      const f = await fixture()
      if (kind === 'bytes') await writeFile(f.filePath, f.bytes.subarray(0, 20))
      if (kind === 'hash') {
        f.canonical.contentHash = 'b'.repeat(64)
        f.canonical.contentIdentity = `sha256:${f.canonical.contentHash}`
      }
      if (kind === 'size') f.canonical.sizeBytes++
      if (kind === 'mime') {
        f.canonical.mimeType = 'image/jpeg'
        f.canonical.filePath = join(f.localDirectory, `${PROMOTED_ID}.jpg`)
        await writeFile(f.canonical.filePath, f.bytes)
      }
      if (kind === 'width') f.canonical.width = 4
      if (kind === 'height') f.canonical.height = 3
      await expectRejected(f)
    },
  )

  it('keeps promoted IDs out of the UUID staged-reference protocol', async () => {
    const f = await fixture()
    const response = await f.handler(new Request(`hoodmagic-image://staged-reference/${PROMOTED_ID}`))
    expect(response.status).toBe(400)
    expect(f.lookupArtifact).not.toHaveBeenCalled()
  })
})
