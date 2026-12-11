import { createHash } from 'node:crypto'
import type { Stats } from 'node:fs'
import { mkdir, mkdtemp, readFile, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

import { type ImageArtifact, toImageArtifactPublicDto } from '@hoodmagic/image-core'
import sharp from 'sharp'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import {
  type ImageArtifactProtocolHandler,
  type ImageArtifactProtocolOptions,
  type ImageArtifactProtocolRegistrar,
  type NativeImageContent,
  registerImageArtifactProtocol,
  toControlledImageArtifactUrl,
} from './registerImageArtifactProtocol'

const ARTIFACT_ID = '11111111-1111-4111-8111-111111111111'
let png: Buffer

beforeAll(async () => {
  png = await sharp({
    create: { width: 3, height: 2, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 1 } },
  })
    .png()
    .toBuffer()
})

const artifactAt = (filePath: string, overrides: Partial<ImageArtifact> = {}): ImageArtifact => ({
  id: ARTIFACT_ID,
  taskId: 'task-1',
  outputId: '22222222-2222-4222-8222-222222222222',
  outputIndex: 0,
  filePath,
  fileUrl: 'file:///C:/private/provider-result.png?credential=secret',
  mimeType: 'image/png',
  width: 3,
  height: 2,
  sizeBytes: png.byteLength,
  source: 'provider_url',
  contentHash: createHash('sha256').update(png).digest('hex'),
  contentIdentity: `sha256:${createHash('sha256').update(png).digest('hex')}`,
  revisedPrompt: 'output-specific prompt',
  promotions: [
    {
      contentHash: 'internal-content-hash',
      targetKey: 'private-target-key',
      targetKind: 'public_url',
      status: 'ready',
      objectKey: 'private/object/key',
      publicUrl: 'https://signed.example.test/file?token=secret',
      seedanceAssetId: 'private-asset-id',
      cleanupRequired: true,
      error: 'C:\\private\\raw-error',
      userMessage: 'Ready',
      updatedAt: '2026-07-17T00:00:00.000Z',
    },
  ],
  createdAt: '2026-07-17T00:00:00.000Z',
  ...overrides,
})

const createHarness = async (
  artifactOverride?: Partial<ImageArtifact>,
  fileSystem?: NonNullable<ImageArtifactProtocolRegistrar['fileSystem']>,
  options?: ImageArtifactProtocolOptions,
) => {
  const rootDirectory = await mkdtemp(join(tmpdir(), 'hoodmagic-protocol-'))
  const filePath = join(rootDirectory, `${ARTIFACT_ID}.png`)
  await writeFile(filePath, png)
  const artifact = artifactAt(filePath, artifactOverride)
  let handler: ImageArtifactProtocolHandler | undefined
  const registrar = {
    rootDirectory,
    ...(fileSystem ? { fileSystem } : {}),
    handle: vi.fn((scheme: string, nextHandler: ImageArtifactProtocolHandler) => {
      expect(scheme).toBe('hoodmagic-image')
      handler = nextHandler
    }),
  }
  const lookupArtifact = vi.fn(async (artifactId: string) => (artifactId === artifact.id ? artifact : undefined))
  registerImageArtifactProtocol(registrar, lookupArtifact, options)
  if (!handler) throw new Error('Protocol handler was not registered')
  return { rootDirectory, filePath, artifact, registrar, lookupArtifact, handler }
}

describe('controlled image artifact public boundary', () => {
  it('encodes stable IDs into exactly one controlled URL shape', () => {
    expect(toControlledImageArtifactUrl(ARTIFACT_ID)).toBe(`hoodmagic-image://artifact/${ARTIFACT_ID}`)
    expect(toControlledImageArtifactUrl('stable id')).toBe('hoodmagic-image://artifact/stable%20id')
    expect(() => toControlledImageArtifactUrl('')).toThrow()
  })

  it('projects exact controlled URLs without any real path or internal promotion identity', async () => {
    const { artifact, rootDirectory } = await createHarness()
    const controlledUrl = toControlledImageArtifactUrl(artifact.id)
    const dto = toImageArtifactPublicDto(artifact, controlledUrl)
    const serialized = JSON.stringify(dto)

    expect(dto.fileUrl).toBe(controlledUrl)
    expect(dto.revisedPrompt).toBe('output-specific prompt')
    expect(dto.promotions).toEqual([
      {
        targetKind: 'public_url',
        status: 'ready',
        updatedAt: '2026-07-17T00:00:00.000Z',
        userMessage: 'Ready',
      },
    ])
    for (const sentinel of [
      rootDirectory,
      'file:///',
      'private-target-key',
      'internal-content-hash',
      'private/object/key',
      'signed.example.test',
      'private-asset-id',
      'raw-error',
      'cleanupRequired',
    ]) {
      expect(serialized).not.toContain(sentinel)
    }
  })
})

describe('registerImageArtifactProtocol', () => {
  it('has no registration side effect until called and serves full GET plus HEAD with authoritative headers', async () => {
    const { handler, registrar, lookupArtifact } = await createHarness()
    expect(registrar.handle).toHaveBeenCalledTimes(1)

    const response = await handler(new Request(toControlledImageArtifactUrl(ARTIFACT_ID)))
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(response.headers.get('content-length')).toBe(String(png.byteLength))
    expect(Buffer.from(await response.arrayBuffer())).toEqual(png)
    expect(lookupArtifact).toHaveBeenCalledWith(ARTIFACT_ID)

    const head = await handler(new Request(toControlledImageArtifactUrl(ARTIFACT_ID), { method: 'HEAD' }))
    expect(head.status).toBe(200)
    expect(head.headers.get('content-length')).toBe(String(png.byteLength))
    expect((await head.arrayBuffer()).byteLength).toBe(0)
  })

  it('supports one valid byte range and rejects malformed, multiple, and unsatisfiable ranges without content', async () => {
    const { handler } = await createHarness()
    const url = toControlledImageArtifactUrl(ARTIFACT_ID)
    const partial = await handler(new Request(url, { headers: { range: 'bytes=1-3' } }))
    expect(partial.status).toBe(206)
    expect(partial.headers.get('content-range')).toBe(`bytes 1-3/${png.byteLength}`)
    expect(Buffer.from(await partial.arrayBuffer())).toEqual(png.subarray(1, 4))

    for (const range of ['items=1-3', 'bytes=1-2,4-5', 'bytes=abc', `bytes=${png.byteLength}-`]) {
      const rejected = await handler(new Request(url, { headers: { range } }))
      expect([400, 416]).toContain(rejected.status)
      expect((await rejected.arrayBuffer()).byteLength).toBe(0)
    }
  })

  it('serves verified V2 content-addressed bytes with GET, HEAD, and ranges without consulting legacy IDs', async () => {
    const contentHash = createHash('sha256').update(png).digest('hex')
    const lookupNativeContent = vi.fn(async (requestedHash: string) =>
      requestedHash === contentHash
        ? { contentHash, mimeType: 'image/png' as const, sizeBytes: png.byteLength, bytes: new Uint8Array(png) }
        : undefined,
    )
    const { handler, lookupArtifact } = await createHarness(undefined, undefined, { lookupNativeContent })
    const url = `hoodmagic-image://generation-content/${contentHash}`

    const full = await handler(new Request(url))
    expect(full.status).toBe(200)
    expect(full.headers.get('content-type')).toBe('image/png')
    expect(Buffer.from(await full.arrayBuffer())).toEqual(png)

    const rangedHead = await handler(new Request(url, { method: 'HEAD', headers: { range: 'bytes=2-5' } }))
    expect(rangedHead.status).toBe(206)
    expect(rangedHead.headers.get('content-range')).toBe(`bytes 2-5/${png.byteLength}`)
    expect((await rangedHead.arrayBuffer()).byteLength).toBe(0)
    expect(lookupNativeContent).toHaveBeenCalledWith(contentHash)
    expect(lookupArtifact).not.toHaveBeenCalled()
  })

  it('rejects malformed or mismatched V2 native content without paths, legacy IDs, or response bytes', async () => {
    const contentHash = createHash('sha256').update(png).digest('hex')
    const lookupNativeContent = vi.fn<() => Promise<NativeImageContent | undefined>>(async () =>
      Object.freeze({
        contentHash: 'b'.repeat(64),
        mimeType: 'image/png' as const,
        sizeBytes: png.byteLength,
        bytes: new Uint8Array(png),
      }),
    )
    const { handler, lookupArtifact, rootDirectory } = await createHarness(undefined, undefined, {
      lookupNativeContent,
    })
    const malformedRequest = (url: string): Request =>
      url.includes('@') ? ({ url, method: 'GET', headers: new Headers() } as Request) : new Request(url)
    for (const url of [
      'hoodmagic-image://generation-content/',
      `hoodmagic-image://generation-content/${contentHash.toUpperCase()}`,
      `hoodmagic-image://generation-content/${contentHash}/extra`,
      `hoodmagic-image://generation-content/${contentHash}?token=secret`,
      `hoodmagic-image://user:password@generation-content/${contentHash}`,
    ]) {
      const response = await handler(malformedRequest(url))
      expect(response.status).toBe(400)
      expect(await response.text()).not.toContain(rootDirectory)
    }
    expect(lookupNativeContent).not.toHaveBeenCalled()
    expect(lookupArtifact).not.toHaveBeenCalled()

    const mismatch = await handler(new Request(`hoodmagic-image://generation-content/${contentHash}`))
    expect(mismatch.status).toBe(404)
    expect((await mismatch.arrayBuffer()).byteLength).toBe(0)

    lookupNativeContent.mockResolvedValueOnce({
      contentHash,
      mimeType: 'image/jpeg',
      sizeBytes: png.byteLength,
      bytes: new Uint8Array(png),
    })
    const mimeMismatch = await handler(new Request(`hoodmagic-image://generation-content/${contentHash}`))
    expect(mimeMismatch.status).toBe(404)
  })

  it('serves a verified artifact from an explicitly trusted legacy root', async () => {
    const parentDirectory = await mkdtemp(join(tmpdir(), 'hoodmagic-protocol-roots-'))
    const currentDirectory = join(parentDirectory, 'generated-results', 'images')
    const legacyDirectory = join(parentDirectory, 'image-artifacts')
    await mkdir(currentDirectory, { recursive: true })
    await mkdir(legacyDirectory, { recursive: true })
    const filePath = join(legacyDirectory, `${ARTIFACT_ID}.png`)
    await writeFile(filePath, png)
    const artifact = artifactAt(filePath)
    let handler: ImageArtifactProtocolHandler | undefined

    registerImageArtifactProtocol(
      {
        rootDirectory: currentDirectory,
        additionalRootDirectories: [legacyDirectory],
        handle: (_scheme, nextHandler) => {
          handler = nextHandler
        },
      },
      async (artifactId) => (artifactId === artifact.id ? artifact : undefined),
    )

    if (!handler) throw new Error('Protocol handler was not registered')
    const response = await handler(new Request(toControlledImageArtifactUrl(ARTIFACT_ID)))
    expect(response.status).toBe(200)
    expect(Buffer.from(await response.arrayBuffer())).toEqual(png)
  })

  it('admits an explicitly configured image root that is created after an earlier request', async () => {
    const rootDirectory = await mkdtemp(join(tmpdir(), 'hoodmagic-protocol-late-root-'))
    const laterRootDirectory = join(rootDirectory, 'created-later')
    const initialPath = join(rootDirectory, `${ARTIFACT_ID}.png`)
    const laterPath = join(laterRootDirectory, `${ARTIFACT_ID}.png`)
    await writeFile(initialPath, png)
    let activeArtifact = artifactAt(initialPath)
    let handler: ImageArtifactProtocolHandler | undefined
    registerImageArtifactProtocol(
      {
        rootDirectory,
        additionalRootDirectories: [laterRootDirectory],
        handle: (_scheme, registeredHandler) => {
          handler = registeredHandler
        },
      },
      async () => activeArtifact,
    )
    if (!handler) throw new Error('Image artifact protocol handler was not registered')

    expect((await handler(new Request(toControlledImageArtifactUrl(ARTIFACT_ID)))).status).toBe(200)
    await mkdir(laterRootDirectory)
    await writeFile(laterPath, png)
    activeArtifact = artifactAt(laterPath)

    const response = await handler(new Request(toControlledImageArtifactUrl(ARTIFACT_ID)))
    expect(response.status).toBe(200)
    expect(Buffer.from(await response.arrayBuffer())).toEqual(png)
  })

  it('accepts the bounded recovery cache key without changing original ownership or verified bytes', async () => {
    const { handler, lookupArtifact } = await createHarness()
    const response = await handler(
      new Request(`${toControlledImageArtifactUrl(ARTIFACT_ID)}?recovery=11111111-1111-4111-8111-111111111111`),
    )
    expect(response.status).toBe(200)
    expect(Buffer.from(await response.arrayBuffer())).toEqual(png)
    expect(lookupArtifact).toHaveBeenCalledWith(ARTIFACT_ID)
  })

  it.each([
    ['empty', 'hoodmagic-image://artifact/'],
    ['traversal', 'hoodmagic-image://artifact/%2e%2e'],
    ['encoded separator', 'hoodmagic-image://artifact/a%2Fb'],
    ['malformed encoding', 'hoodmagic-image://artifact/%E0%A4%A'],
    ['query', `${toControlledImageArtifactUrl(ARTIFACT_ID)}?token=secret`],
    ['malformed recovery', `${toControlledImageArtifactUrl(ARTIFACT_ID)}?recovery=file-path`],
    [
      'duplicate recovery',
      `${toControlledImageArtifactUrl(ARTIFACT_ID)}?recovery=11111111-1111-4111-8111-111111111111&recovery=11111111-1111-4111-8111-111111111111`,
    ],
    ['fragment', `${toControlledImageArtifactUrl(ARTIFACT_ID)}#secret`],
    ['extra segment', `${toControlledImageArtifactUrl(ARTIFACT_ID)}/extra`],
  ])('rejects %s URL shapes before lookup', async (_kind, url) => {
    const { handler, lookupArtifact, rootDirectory } = await createHarness()
    const response = await handler(new Request(url))
    expect(response.status).toBe(400)
    expect(await response.text()).not.toContain(rootDirectory)
    expect(lookupArtifact).not.toHaveBeenCalled()
  })

  it('rejects unsupported methods, unknown IDs, missing files, and tampered bytes with generic pathless responses', async () => {
    const { handler, filePath, rootDirectory } = await createHarness()
    const url = toControlledImageArtifactUrl(ARTIFACT_ID)
    expect((await handler(new Request(url, { method: 'POST' }))).status).toBe(405)
    expect((await handler(new Request(toControlledImageArtifactUrl('unknown')))).status).toBe(404)

    const missing = await createHarness()
    await unlink(missing.filePath)
    expect((await missing.handler(new Request(url))).status).toBe(404)

    await writeFile(filePath, png.subarray(0, 10))
    const tampered = await handler(new Request(url))
    expect(tampered.status).toBe(404)
    const tamperedBody = Buffer.from(await tampered.arrayBuffer())
    expect(tamperedBody.byteLength).toBe(0)
    expect(tamperedBody.toString()).not.toContain(rootDirectory)
  })

  it('rejects root escape, strict-name violations, and symlink files without following or leaking them', async () => {
    const outsideDirectory = await mkdtemp(join(tmpdir(), 'hoodmagic-protocol-outside-'))
    const outsidePath = join(outsideDirectory, `${ARTIFACT_ID}.png`)
    await writeFile(outsidePath, png)

    const escaped = await createHarness({ filePath: outsidePath })
    const escapedResponse = await escaped.handler(new Request(toControlledImageArtifactUrl(ARTIFACT_ID)))
    expect(escapedResponse.status).toBe(404)
    expect(await escapedResponse.text()).not.toContain(outsideDirectory)

    const wrongName = await createHarness({ filePath: join(escaped.rootDirectory, 'not-a-uuid.png') })
    await writeFile(wrongName.artifact.filePath, png)
    expect((await wrongName.handler(new Request(toControlledImageArtifactUrl(ARTIFACT_ID)))).status).toBe(404)

    const symlinkHarness = await createHarness(undefined, {
      lstat: async () => ({ isFile: () => true, isSymbolicLink: () => true }) as Stats,
      readFile,
    })
    expect((await symlinkHarness.handler(new Request(toControlledImageArtifactUrl(ARTIFACT_ID)))).status).toBe(404)

    const outsideCanonicalPath = join(outsideDirectory, `${ARTIFACT_ID}.png`)
    const readFileSpy = vi.fn(async (path: string): Promise<Buffer> => readFile(path))
    const canonicalEscape = await createHarness(undefined, {
      realpath: async (path: string) => (basename(path) === `${ARTIFACT_ID}.png` ? outsideCanonicalPath : path),
      readFile: readFileSpy,
    })
    expect((await canonicalEscape.handler(new Request(toControlledImageArtifactUrl(ARTIFACT_ID)))).status).toBe(404)
    expect(readFileSpy).not.toHaveBeenCalled()
  })
})
