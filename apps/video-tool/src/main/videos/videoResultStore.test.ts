import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { fetch as undiciFetch } from 'undici'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  createPinnedVideoDownloadDispatcher,
  mimeTypeForVideoResultPath,
  VideoResultStore,
  VideoResultStoreError,
} from './videoResultStore'

const directories: string[] = []
const publicLookup = vi.fn(async () => [{ address: '93.184.216.34', family: 4 as const }])
const mp4Bytes = new Uint8Array([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x00, 0x00,
])
const webmBytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81])

const createDirectory = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-results-'))
  directories.push(directory)
  return directory
}

const response = (bytes: Uint8Array = mp4Bytes, init: ResponseInit = {}): Response =>
  new Response(bytes, {
    ...init,
    headers: {
      'content-type': 'video/mp4',
      ...init.headers,
    },
  })

// Undici's Fetch bad-port guard also applies to a pinned loopback socket.
// Bind and retain a safe dynamic-range port instead of trusting OS port 0.
const listenOnSafeLoopbackPort = async (server: ReturnType<typeof createServer>): Promise<number> => {
  for (let port = 49152; port < 49184; port += 1) {
    try {
      await new Promise<void>((resolvePromise, rejectPromise) => {
        const onError = (error: Error): void => {
          server.off('listening', onListening)
          rejectPromise(error)
        }
        const onListening = (): void => {
          server.off('error', onError)
          resolvePromise()
        }
        server.once('error', onError)
        server.once('listening', onListening)
        server.listen(port, '127.0.0.1')
      })
      return port
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error
    }
  }
  throw new Error('No safe loopback port available for the pinned download fixture.')
}

const closeTestServer = async (server: ReturnType<typeof createServer>): Promise<void> => {
  if (!server.listening) return
  await new Promise<void>((resolvePromise, rejectPromise) => {
    server.close((error) => (error ? rejectPromise(error) : resolvePromise()))
  })
}

afterEach(async () => {
  vi.restoreAllMocks()
  publicLookup.mockClear()
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('VideoResultStore', () => {
  it('uses an all-address DNS reply when pinning a verified download socket', async () => {
    const server = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/plain' })
      response.end('pinned')
    })
    let dispatcher: ReturnType<typeof createPinnedVideoDownloadDispatcher> | undefined
    try {
      const port = await listenOnSafeLoopbackPort(server)
      dispatcher = createPinnedVideoDownloadDispatcher({
        url: new URL(`http://video-provider.test:${port}/result.mp4`),
        address: { address: '127.0.0.1', family: 4 },
      })
      const response = await undiciFetch(`http://video-provider.test:${port}/result.mp4`, {
        dispatcher,
        redirect: 'manual',
      })
      expect(response.status).toBe(200)
      await expect(response.text()).resolves.toBe('pinned')
    } finally {
      try {
        await dispatcher?.close()
      } finally {
        await closeTestServer(server)
      }
    }
  })

  it('skips occupied safe loopback ports without releasing the selected listener', async () => {
    const first = createServer()
    const second = createServer()
    try {
      const firstPort = await listenOnSafeLoopbackPort(first)
      const secondPort = await listenOnSafeLoopbackPort(second)
      expect(firstPort).toBeGreaterThanOrEqual(49152)
      expect(secondPort).toBeGreaterThanOrEqual(49152)
      expect(secondPort).not.toBe(firstPort)
      expect(secondPort).toBeLessThan(49184)
      expect(first.listening).toBe(true)
      expect(second.listening).toBe(true)
    } finally {
      await Promise.all([closeTestServer(first), closeTestServer(second)])
    }
    expect(first.listening).toBe(false)
    expect(second.listening).toBe(false)
  })

  it('keeps Fetch bad-port rejection before pinned socket dispatch', async () => {
    const url = new URL('http://video-provider.test:10080/result.mp4')
    const dispatcher = createPinnedVideoDownloadDispatcher({
      url,
      address: { address: '127.0.0.1', family: 4 },
    })
    const dispatch = vi.spyOn(dispatcher, 'dispatch')
    try {
      await expect(undiciFetch(url, { dispatcher })).rejects.toMatchObject({
        cause: { message: 'bad port' },
      })
      expect(dispatch).not.toHaveBeenCalled()
    } finally {
      await dispatcher.close()
    }
  })

  it('maps only supported local video extensions to protocol-safe MIME types', () => {
    expect(mimeTypeForVideoResultPath('C:\\results\\clip.MP4')).toBe('video/mp4')
    expect(mimeTypeForVideoResultPath('/results/clip.mov')).toBe('video/quicktime')
    expect(mimeTypeForVideoResultPath('/results/clip.webm')).toBe('video/webm')
    expect(mimeTypeForVideoResultPath('/results/clip.exe')).toBeUndefined()
  })

  it('streams a verified provider response into the stable result path using a pinned dispatcher', async () => {
    const directory = await createDirectory()
    const fetchImpl = vi.fn(async () => response())
    const store = new VideoResultStore({ directory, fetchImpl, lookup: publicLookup })

    const result = await store.persist('task-id', 'https://provider.test/result.mp4?signature=secret')

    expect(publicLookup).toHaveBeenCalledExactlyOnceWith('provider.test', expect.any(AbortSignal))
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://provider.test/result.mp4?signature=secret',
      expect.objectContaining({
        dispatcher: expect.anything(),
        redirect: 'manual',
        signal: expect.any(AbortSignal),
      }),
    )
    expect(result.filePath).toBe(join(directory, 'task-id.mp4'))
    expect(result.fileUrl).toBe('hoodmagic-media://artifact/task-id')
    expect(new Uint8Array(await readFile(result.filePath))).toEqual(mp4Bytes)
    expect((await readdir(directory)).some((name) => name.endsWith('.tmp'))).toBe(false)
  })

  it('uses strict MIME types and verifies the corresponding container signature', async () => {
    const directory = await createDirectory()
    const store = new VideoResultStore({
      directory,
      lookup: publicLookup,
      fetchImpl: vi.fn(async () =>
        response(webmBytes, {
          headers: { 'content-type': 'video/webm; charset=binary' },
        }),
      ),
    })

    await expect(store.persist('webm-task', 'https://provider.test/result.bin')).resolves.toMatchObject({
      filePath: join(directory, 'webm-task.webm'),
    })
    expect(new Uint8Array(await readFile(join(directory, 'webm-task.webm')))).toEqual(webmBytes)
  })

  it('rejects non-http URLs, credentials, and fragments before DNS or transport', async () => {
    const directory = await createDirectory()
    const fetchImpl = vi.fn(async () => response())
    const store = new VideoResultStore({ directory, fetchImpl, lookup: publicLookup })

    for (const url of [
      'file:///private/result.mp4',
      'https://user:password@provider.test/result.mp4',
      'https://provider.test/result.mp4#fragment',
    ]) {
      await expect(store.persist('task-id', url)).rejects.toEqual(new VideoResultStoreError('invalid_video_url'))
    }
    expect(publicLookup).not.toHaveBeenCalled()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('rejects task IDs that cannot form one canonical controlled artifact path', async () => {
    const directory = await createDirectory()
    const fetchImpl = vi.fn(async () => response())
    const store = new VideoResultStore({ directory, fetchImpl, lookup: publicLookup })

    for (const taskId of ['../escape', 'task.with.dot', 'space id', 'encoded%2Fseparator']) {
      await expect(store.persist(taskId, 'https://provider.test/result.mp4')).rejects.toEqual(
        new VideoResultStoreError('video_result_write_failed'),
      )
    }
    expect(publicLookup).not.toHaveBeenCalled()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it.each([
    ['loopback', '127.0.0.1'],
    ['private', '10.0.0.8'],
    ['link-local metadata', '169.254.169.254'],
    ['IPv6 loopback', '::1'],
  ])('rejects %s addresses before transport', async (_label, address) => {
    const directory = await createDirectory()
    const fetchImpl = vi.fn(async () => response())
    const family = address.includes(':') ? (6 as const) : (4 as const)
    const store = new VideoResultStore({
      directory,
      fetchImpl,
      lookup: vi.fn(async () => [{ address, family }]),
    })

    await expect(store.persist('task-id', 'https://provider.test/result.mp4')).rejects.toEqual(
      new VideoResultStoreError('video_address_not_public'),
    )
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('rejects a hostname when any DNS answer is not public', async () => {
    const directory = await createDirectory()
    const fetchImpl = vi.fn(async () => response())
    const store = new VideoResultStore({
      directory,
      fetchImpl,
      lookup: vi.fn(async () => [
        { address: '93.184.216.34', family: 4 as const },
        { address: '192.168.1.4', family: 4 as const },
      ]),
    })

    await expect(store.persist('task-id', 'https://provider.test/result.mp4')).rejects.toEqual(
      new VideoResultStoreError('video_address_not_public'),
    )
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('rejects private IP literals without consulting DNS', async () => {
    const directory = await createDirectory()
    const fetchImpl = vi.fn(async () => response())
    const store = new VideoResultStore({ directory, fetchImpl, lookup: publicLookup })

    await expect(store.persist('task-id', 'http://127.0.0.1/result.mp4')).rejects.toEqual(
      new VideoResultStoreError('video_address_not_public'),
    )
    expect(publicLookup).not.toHaveBeenCalled()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('re-resolves and validates every redirect target', async () => {
    const directory = await createDirectory()
    const lookup = vi.fn(async (hostname: string) => {
      if (hostname === 'provider.test') return [{ address: '93.184.216.34', family: 4 as const }]
      return [{ address: '142.250.72.14', family: 4 as const }]
    })
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: 'https://cdn.test/final.webm' },
        }),
      )
      .mockResolvedValueOnce(
        response(webmBytes, {
          headers: { 'content-type': 'video/webm' },
        }),
      )
    const store = new VideoResultStore({ directory, fetchImpl, lookup })

    await expect(store.persist('task-id', 'https://provider.test/result')).resolves.toMatchObject({
      filePath: join(directory, 'task-id.webm'),
    })
    expect(lookup.mock.calls.map(([hostname]) => hostname)).toEqual(['provider.test', 'cdn.test'])
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('rejects redirects to private addresses and HTTPS downgrades', async () => {
    const directory = await createDirectory()
    const privateLookup = vi.fn(async (hostname: string) => [
      {
        address: hostname === 'provider.test' ? '93.184.216.34' : '127.0.0.1',
        family: 4 as const,
      },
    ])
    const privateRedirectStore = new VideoResultStore({
      directory,
      lookup: privateLookup,
      fetchImpl: vi.fn(
        async () =>
          new Response(null, {
            status: 302,
            headers: { location: 'https://internal.test/video.mp4' },
          }),
      ),
    })

    await expect(privateRedirectStore.persist('private-target', 'https://provider.test/result')).rejects.toEqual(
      new VideoResultStoreError('video_address_not_public'),
    )

    const downgradeStore = new VideoResultStore({
      directory,
      lookup: publicLookup,
      fetchImpl: vi.fn(
        async () =>
          new Response(null, {
            status: 302,
            headers: { location: 'http://provider.test/video.mp4' },
          }),
      ),
    })
    await expect(downgradeStore.persist('downgrade', 'https://provider.test/result')).rejects.toEqual(
      new VideoResultStoreError('video_redirect_invalid'),
    )
  })

  it('enforces the redirect limit', async () => {
    const directory = await createDirectory()
    const fetchImpl = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: '/again' },
        }),
    )
    const store = new VideoResultStore({
      directory,
      fetchImpl,
      lookup: publicLookup,
      maxRedirects: 1,
    })

    await expect(store.persist('task-id', 'https://provider.test/result')).rejects.toEqual(
      new VideoResultStoreError('video_redirect_limit'),
    )
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(publicLookup).toHaveBeenCalledTimes(2)
  })

  it('times out DNS and transport work with a stable URL-free error', async () => {
    vi.useFakeTimers()
    const directory = await createDirectory()
    const lookup = vi.fn(() => new Promise<readonly { address: string; family: 4 }[]>(() => undefined))
    const store = new VideoResultStore({ directory, lookup, timeoutMs: 25 })
    const result = store
      .persist('task-id', 'https://provider.test/private-token.mp4')
      .catch((caught: unknown) => caught)

    await vi.advanceTimersByTimeAsync(25)
    const error = await result

    expect(error).toEqual(new VideoResultStoreError('video_download_timeout'))
    expect((error as Error).message).not.toContain('provider.test')
    expect((error as Error).message).not.toContain('private-token')

    const fetchImpl = vi.fn(() => new Promise<Response>(() => undefined))
    const transportStore = new VideoResultStore({
      directory,
      fetchImpl,
      lookup: publicLookup,
      timeoutMs: 25,
    })
    const transportResult = transportStore
      .persist('transport', 'https://provider.test/another-private-token.mp4')
      .catch((caught: unknown) => caught)
    await vi.advanceTimersByTimeAsync(25)
    const transportError = await transportResult

    expect(fetchImpl).toHaveBeenCalledOnce()
    expect(transportError).toEqual(new VideoResultStoreError('video_download_timeout'))
    expect((transportError as Error).message).not.toContain('another-private-token')

    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(mp4Bytes)
      },
    })
    const streamStore = new VideoResultStore({
      directory,
      lookup: publicLookup,
      timeoutMs: 25,
      fetchImpl: vi.fn(
        async () =>
          new Response(body, {
            headers: { 'content-type': 'video/mp4' },
          }),
      ),
    })
    const streamResult = streamStore
      .persist('stream', 'https://provider.test/stream-private-token.mp4')
      .catch((caught: unknown) => caught)
    await vi.advanceTimersByTimeAsync(25)
    const streamError = await streamResult

    expect(streamError).toEqual(new VideoResultStoreError('video_download_timeout'))
    expect(await readdir(directory)).toEqual([])
    vi.useRealTimers()
  })

  it('rejects declared and streamed bodies over the configured byte limit', async () => {
    const directory = await createDirectory()
    const declaredStore = new VideoResultStore({
      directory,
      lookup: publicLookup,
      maxBytes: mp4Bytes.byteLength - 1,
      fetchImpl: vi.fn(async () =>
        response(mp4Bytes, {
          headers: {
            'content-length': String(mp4Bytes.byteLength),
            'content-type': 'video/mp4',
          },
        }),
      ),
    })

    await expect(declaredStore.persist('declared', 'https://provider.test/result.mp4')).rejects.toEqual(
      new VideoResultStoreError('video_too_large'),
    )

    const chunks = [mp4Bytes.subarray(0, 8), mp4Bytes.subarray(8)]
    const streamedStore = new VideoResultStore({
      directory,
      lookup: publicLookup,
      maxBytes: mp4Bytes.byteLength - 1,
      fetchImpl: vi.fn(
        async () =>
          new Response(
            new ReadableStream<Uint8Array>({
              pull(controller) {
                const chunk = chunks.shift()
                if (chunk) controller.enqueue(chunk)
                else controller.close()
              },
            }),
            { headers: { 'content-type': 'video/mp4' } },
          ),
      ),
    })

    await expect(streamedStore.persist('streamed', 'https://provider.test/result.mp4')).rejects.toEqual(
      new VideoResultStoreError('video_too_large'),
    )
    expect(await readdir(directory)).toEqual([])
  })

  it('rejects unsupported MIME types and MIME-signature mismatches', async () => {
    const directory = await createDirectory()
    const invalidMimeStore = new VideoResultStore({
      directory,
      lookup: publicLookup,
      fetchImpl: vi.fn(async () =>
        response(mp4Bytes, {
          headers: { 'content-type': 'application/octet-stream' },
        }),
      ),
    })
    await expect(invalidMimeStore.persist('mime', 'https://provider.test/result.mp4')).rejects.toEqual(
      new VideoResultStoreError('video_mime_invalid'),
    )

    const invalidBinaryStore = new VideoResultStore({
      directory,
      lookup: publicLookup,
      fetchImpl: vi.fn(async () => response(new TextEncoder().encode('not a video'))),
    })
    await expect(invalidBinaryStore.persist('binary', 'https://provider.test/result.mp4')).rejects.toEqual(
      new VideoResultStoreError('video_binary_invalid'),
    )
    expect(await readdir(directory)).toEqual([])
  })

  it('fails safely for an unsuccessful provider response without exposing its body', async () => {
    const directory = await createDirectory()
    const store = new VideoResultStore({
      directory,
      lookup: publicLookup,
      fetchImpl: vi.fn(async () => new Response('private response', { status: 403 })),
    })

    const error = await store.persist('task-id', 'https://provider.test/result.mp4').catch((caught: unknown) => caught)
    expect(error).toEqual(new VideoResultStoreError('video_download_failed'))
    expect((error as Error).message).not.toContain('private response')
    expect(await readdir(directory)).toEqual([])
  })

  it('removes the temporary file when the response stream fails', async () => {
    const directory = await createDirectory()
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(mp4Bytes.subarray(0, 8))
        controller.error(new Error('signed URL expired'))
      },
    })
    const store = new VideoResultStore({
      directory,
      lookup: publicLookup,
      fetchImpl: vi.fn(
        async () =>
          new Response(body, {
            status: 200,
            headers: { 'content-type': 'video/mp4' },
          }),
      ),
    })

    await expect(store.persist('task-id', 'https://provider.test/result.mp4')).rejects.toEqual(
      new VideoResultStoreError('video_download_failed'),
    )
    expect(await readdir(directory)).toEqual([])
  })
})
