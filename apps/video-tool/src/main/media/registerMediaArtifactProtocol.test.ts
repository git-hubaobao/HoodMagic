import { createReadStream, type Stats } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  type MediaArtifactProtocolHandler,
  type MediaArtifactProtocolRegistrar,
  registerMediaArtifactProtocol,
  toControlledMediaArtifactUrl,
} from './registerMediaArtifactProtocol'

const ARTIFACT_ID = 'video-artifact-1'
const VIDEO_BYTES = Buffer.from([0, 1, 2, 3, 4, 5, 6, 7])
const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const temporaryDirectory = async (prefix: string): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), prefix))
  temporaryDirectories.push(directory)
  return directory
}

describe('preview transformation containment', () => {
  it('does not prepare an out-of-root source', async () => {
    const outside = await temporaryDirectory('outside-preview-'),
      filePath = join(outside, 'private.mov')
    await writeFile(filePath, VIDEO_BYTES)
    const preparePreview = vi.fn(async (artifact: { filePath: string; mimeType: string }) => artifact)
    const harness = await createHarness({
      resolve: async () => ({ filePath, mimeType: 'video/quicktime' }),
      preparePreview,
    })
    expect((await harness.handler(new Request(toControlledMediaArtifactUrl(ARTIFACT_ID)))).status).toBe(404)
    expect(preparePreview).not.toHaveBeenCalled()
  })
  it('revalidates a derived preview before serving bytes', async () => {
    const outside = await temporaryDirectory('outside-derived-'),
      filePath = join(outside, 'private.mp4')
    await writeFile(filePath, VIDEO_BYTES)
    const preparePreview = vi.fn(async () => ({ filePath, mimeType: 'video/mp4' }))
    const harness = await createHarness({ preparePreview })
    expect((await harness.handler(new Request(toControlledMediaArtifactUrl(ARTIFACT_ID)))).status).toBe(404)
    expect(preparePreview).toHaveBeenCalledTimes(1)
  })
})

const createHarness = async (
  overrides: Partial<MediaArtifactProtocolRegistrar> = {},
): Promise<{
  filePath: string
  handler: MediaArtifactProtocolHandler
  resolveArtifact: ReturnType<typeof vi.fn>
}> => {
  const rootDirectory = await temporaryDirectory('hoodmagic-media-protocol-')
  const filePath = join(rootDirectory, 'nested', 'result.mp4')
  await mkdir(join(rootDirectory, 'nested'))
  await writeFile(filePath, VIDEO_BYTES)

  let handler: MediaArtifactProtocolHandler | undefined
  const resolveArtifact = vi.fn(async (artifactId: string) =>
    artifactId === ARTIFACT_ID ? { filePath, mimeType: 'video/mp4' } : undefined,
  )
  registerMediaArtifactProtocol({
    allowedRootDirectories: [rootDirectory],
    resolve: resolveArtifact,
    handle: (scheme, registeredHandler) => {
      expect(scheme).toBe('hoodmagic-media')
      handler = registeredHandler
    },
    ...overrides,
  })
  if (!handler) throw new Error('Media artifact protocol handler was not registered.')
  return { filePath, handler, resolveArtifact }
}

describe('controlled media artifact URL', () => {
  it('creates only the canonical pathless public locator', () => {
    expect(toControlledMediaArtifactUrl(ARTIFACT_ID)).toBe('hoodmagic-media://artifact/video-artifact-1')
    for (const invalidId of ['', '.', '..', 'two/segments', 'encoded%2Fseparator', 'space id']) {
      expect(() => toControlledMediaArtifactUrl(invalidId)).toThrow(TypeError)
    }
  })
})

describe('registerMediaArtifactProtocol', () => {
  it('accepts only the bounded recovery cache key while resolving the same original', async () => {
    const { handler, resolveArtifact } = await createHarness()
    const response = await handler(
      new Request(`${toControlledMediaArtifactUrl(ARTIFACT_ID)}?recovery=11111111-1111-4111-8111-111111111111`),
    )
    expect(response.status).toBe(200)
    expect(Buffer.from(await response.arrayBuffer())).toEqual(VIDEO_BYTES)
    expect(resolveArtifact).toHaveBeenCalledWith(ARTIFACT_ID)
  })
  it('serves GET and HEAD from an allowed nested path without exposing a file URL', async () => {
    const { handler, filePath, resolveArtifact } = await createHarness()
    const url = toControlledMediaArtifactUrl(ARTIFACT_ID)

    const response = await handler(new Request(url))
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('video/mp4')
    expect(response.headers.get('content-length')).toBe(String(VIDEO_BYTES.byteLength))
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(Buffer.from(await response.arrayBuffer())).toEqual(VIDEO_BYTES)
    expect(JSON.stringify([...response.headers])).not.toContain(filePath)
    expect(JSON.stringify([...response.headers])).not.toContain('file:')
    expect(resolveArtifact).toHaveBeenCalledWith(ARTIFACT_ID)

    const head = await handler(new Request(url, { method: 'HEAD' }))
    expect(head.status).toBe(200)
    expect(head.headers.get('content-length')).toBe(String(VIDEO_BYTES.byteLength))
    expect((await head.arrayBuffer()).byteLength).toBe(0)
  })

  it('supports a single byte range needed by media playback', async () => {
    const { handler } = await createHarness()
    const response = await handler(
      new Request(toControlledMediaArtifactUrl(ARTIFACT_ID), {
        headers: { range: 'bytes=2-5' },
      }),
    )

    expect(response.status).toBe(206)
    expect(response.headers.get('content-range')).toBe(`bytes 2-5/${VIDEO_BYTES.byteLength}`)
    expect(response.headers.get('content-length')).toBe('4')
    expect(Buffer.from(await response.arrayBuffer())).toEqual(VIDEO_BYTES.subarray(2, 6))

    for (const range of ['items=0-1', 'bytes=0-1,3-4', 'bytes=abc', 'bytes=8-']) {
      const rejected = await handler(
        new Request(toControlledMediaArtifactUrl(ARTIFACT_ID), {
          headers: { range },
        }),
      )
      expect([400, 416]).toContain(rejected.status)
      expect((await rejected.arrayBuffer()).byteLength).toBe(0)
    }
  })

  it.each([
    ['wrong scheme', `https://artifact/${ARTIFACT_ID}`],
    ['wrong host', `hoodmagic-media://assets/${ARTIFACT_ID}`],
    ['empty ID', 'hoodmagic-media://artifact/'],
    ['traversal', 'hoodmagic-media://artifact/%2e%2e'],
    ['encoded separator', 'hoodmagic-media://artifact/a%2Fb'],
    ['encoded ID', 'hoodmagic-media://artifact/video%2Dartifact%2D1'],
    ['query', `hoodmagic-media://artifact/${ARTIFACT_ID}?token=secret`],
    ['malformed recovery', `hoodmagic-media://artifact/${ARTIFACT_ID}?recovery=private-path`],
    [
      'duplicate recovery',
      `hoodmagic-media://artifact/${ARTIFACT_ID}?recovery=11111111-1111-4111-8111-111111111111&recovery=11111111-1111-4111-8111-111111111111`,
    ],
    ['fragment', `hoodmagic-media://artifact/${ARTIFACT_ID}#secret`],
    ['extra segment', `hoodmagic-media://artifact/${ARTIFACT_ID}/extra`],
  ])('rejects %s before resolving an artifact', async (_kind, url) => {
    const { handler, resolveArtifact } = await createHarness()
    const response = await handler(new Request(url))

    expect(response.status).toBe(400)
    expect((await response.arrayBuffer()).byteLength).toBe(0)
    expect(resolveArtifact).not.toHaveBeenCalled()
  })

  it('fails closed for unsupported methods, unknown artifacts, and unsafe MIME types', async () => {
    const { handler } = await createHarness()
    const url = toControlledMediaArtifactUrl(ARTIFACT_ID)
    expect((await handler(new Request(url, { method: 'POST' }))).status).toBe(405)
    expect((await handler(new Request(toControlledMediaArtifactUrl('unknown')))).status).toBe(404)

    const unsafe = await createHarness({
      resolve: async () => ({
        filePath: 'C:\\private\\secret.mp4',
        mimeType: 'video/mp4\r\nx-private-path: C:\\private',
      }),
    })
    const rejected = await unsafe.handler(new Request(url))
    expect(rejected.status).toBe(404)
    expect((await rejected.arrayBuffer()).byteLength).toBe(0)
  })

  it('allows the uppercase subtype token used by PCM speech artifacts', async () => {
    const pcm = await createHarness()
    pcm.resolveArtifact.mockResolvedValue({ filePath: pcm.filePath, mimeType: 'audio/L16' })

    const response = await pcm.handler(new Request(toControlledMediaArtifactUrl(ARTIFACT_ID)))
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('audio/L16')
  })

  it('keeps existing roots available when another configured root has not been created yet', async () => {
    const artifact = await createHarness()
    const rootDirectory = dirname(dirname(artifact.filePath))
    let handler: MediaArtifactProtocolHandler | undefined
    registerMediaArtifactProtocol({
      allowedRootDirectories: [join(rootDirectory, 'not-created'), rootDirectory],
      resolve: async () => ({ filePath: artifact.filePath, mimeType: 'video/mp4' }),
      handle: (_scheme, registeredHandler) => {
        handler = registeredHandler
      },
    })
    if (!handler) throw new Error('Media artifact protocol handler was not registered.')

    const response = await handler(new Request(toControlledMediaArtifactUrl(ARTIFACT_ID)))
    expect(response.status).toBe(200)
    expect(Buffer.from(await response.arrayBuffer())).toEqual(VIDEO_BYTES)
  })

  it('admits a configured root that is created after an earlier request', async () => {
    const parentDirectory = await temporaryDirectory('hoodmagic-media-late-root-')
    const existingRoot = join(parentDirectory, 'existing')
    const existingFilePath = join(existingRoot, 'result.mp4')
    const laterRoot = join(parentDirectory, 'created-later')
    const laterFilePath = join(laterRoot, 'result.mp4')
    const laterArtifactId = 'created-later'
    await mkdir(existingRoot)
    await writeFile(existingFilePath, VIDEO_BYTES)
    let handler: MediaArtifactProtocolHandler | undefined
    registerMediaArtifactProtocol({
      allowedRootDirectories: [existingRoot, laterRoot],
      resolve: async (artifactId) => {
        if (artifactId === ARTIFACT_ID) return { filePath: existingFilePath, mimeType: 'video/mp4' }
        return artifactId === laterArtifactId ? { filePath: laterFilePath, mimeType: 'video/mp4' } : undefined
      },
      handle: (_scheme, registeredHandler) => {
        handler = registeredHandler
      },
    })
    if (!handler) throw new Error('Media artifact protocol handler was not registered.')

    expect((await handler(new Request(toControlledMediaArtifactUrl(ARTIFACT_ID)))).status).toBe(200)
    await mkdir(laterRoot)
    await writeFile(laterFilePath, VIDEO_BYTES)

    const response = await handler(new Request(toControlledMediaArtifactUrl(laterArtifactId)))
    expect(response.status).toBe(200)
    expect(Buffer.from(await response.arrayBuffer())).toEqual(VIDEO_BYTES)
  })

  it('rejects a configured root that resolves through a symbolic link', async () => {
    const configuredRoot = join(await temporaryDirectory('hoodmagic-media-configured-'), 'alias')
    const outsideRoot = await temporaryDirectory('hoodmagic-media-outside-root-')
    const outsidePath = join(outsideRoot, 'result.mp4')
    await writeFile(outsidePath, VIDEO_BYTES)
    const directoryInfo = (symbolicLink: boolean): Stats =>
      ({ isDirectory: () => true, isFile: () => false, isSymbolicLink: () => symbolicLink }) as Stats
    const fileInfo = { isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false } as Stats
    const createReadStreamSpy = vi.fn((path: string, options: Readonly<{ start?: number; end?: number }>) =>
      createReadStream(path, options),
    )
    let handler: MediaArtifactProtocolHandler | undefined
    registerMediaArtifactProtocol({
      allowedRootDirectories: [configuredRoot],
      resolve: async () => ({ filePath: outsidePath, mimeType: 'video/mp4' }),
      handle: (_scheme, registeredHandler) => {
        handler = registeredHandler
      },
      fileSystem: {
        createReadStream: createReadStreamSpy,
        lstat: async (path) => {
          if (path === resolve(configuredRoot)) return directoryInfo(true)
          if (path === outsideRoot) return directoryInfo(false)
          return fileInfo
        },
        realpath: async (path) => (path === resolve(configuredRoot) ? outsideRoot : path),
      },
    })
    if (!handler) throw new Error('Media artifact protocol handler was not registered.')

    const response = await handler(new Request(toControlledMediaArtifactUrl(ARTIFACT_ID)))
    expect(response.status).toBe(404)
    expect(createReadStreamSpy).not.toHaveBeenCalled()
  })

  it('rejects missing files, direct symlinks, and canonical paths outside every allowed root', async () => {
    const missing = await createHarness({
      resolve: async () => ({ filePath: 'Z:\\missing\\result.mp4', mimeType: 'video/mp4' }),
    })
    expect((await missing.handler(new Request(toControlledMediaArtifactUrl(ARTIFACT_ID)))).status).toBe(404)

    const symlink = await createHarness({
      fileSystem: {
        lstat: async () => ({ isFile: () => true, isSymbolicLink: () => true }) as Stats,
        realpath: async (path) => path,
      },
    })
    expect((await symlink.handler(new Request(toControlledMediaArtifactUrl(ARTIFACT_ID)))).status).toBe(404)

    const rootDirectory = await temporaryDirectory('hoodmagic-media-root-')
    const outsideDirectory = await temporaryDirectory('hoodmagic-media-outside-')
    const outsidePath = join(outsideDirectory, 'secret.mp4')
    await writeFile(outsidePath, VIDEO_BYTES)
    const createReadStreamSpy = vi.fn((path: string) => createReadStream(path))
    let escapedHandler: MediaArtifactProtocolHandler | undefined
    registerMediaArtifactProtocol({
      allowedRootDirectories: [rootDirectory],
      resolve: async () => ({ filePath: outsidePath, mimeType: 'video/mp4' }),
      handle: (_scheme, handler) => {
        escapedHandler = handler
      },
      fileSystem: { createReadStream: createReadStreamSpy },
    })
    if (!escapedHandler) throw new Error('Media artifact protocol handler was not registered.')

    const escaped = await escapedHandler(new Request(toControlledMediaArtifactUrl(ARTIFACT_ID)))
    expect(escaped.status).toBe(404)
    expect((await escaped.arrayBuffer()).byteLength).toBe(0)
    expect(createReadStreamSpy).not.toHaveBeenCalled()
  })

  it('requires at least one explicit allowed root', () => {
    expect(() =>
      registerMediaArtifactProtocol({
        allowedRootDirectories: [],
        resolve: async () => undefined,
        handle: vi.fn(),
      }),
    ).toThrow(TypeError)
  })
})
