import { describe, expect, it, vi } from 'vitest'

import {
  createPinnedRemoteLookup,
  SafeRemoteImageDownloadError,
  downloadSafeRemoteImage,
  isPublicRemoteAddress,
  type PinnedRemoteResponse,
  type PinnedRemoteTransport,
} from './safeRemoteImageDownload'

const body = (chunks: Uint8Array[]): AsyncIterable<Uint8Array> => ({
  async *[Symbol.asyncIterator]() {
    for (const chunk of chunks) yield chunk
  },
})

const response = (
  status: number,
  chunks: Uint8Array[] = [],
  headers: Record<string, string> = {},
): PinnedRemoteResponse => ({ status, headers, body: body(chunks), cancel: vi.fn() })

const publicLookup = vi.fn(async () => [{ address: '93.184.216.34', family: 4 as const }])

describe('downloadSafeRemoteImage', () => {
  it('implements both Node single-address and all-address pinned lookup callback contracts', () => {
    const address = { address: '93.184.216.34', family: 4 as const }
    const lookup = createPinnedRemoteLookup(address)
    const singleCallback = vi.fn()
    const allCallback = vi.fn()

    lookup('cdn.example', { all: false }, singleCallback)
    lookup('cdn.example', { all: true }, allCallback)

    expect(singleCallback).toHaveBeenCalledExactlyOnceWith(null, address.address, address.family)
    expect(allCallback).toHaveBeenCalledExactlyOnceWith(null, [address])
  })
  it.each([
    '::ffff:7f00:1',
    '::ffff:a00:1',
    '::ffff:c000:201',
    '64:ff9b::7f00:1',
    '2001:0:4136:e378:8000:63bf:3fff:fdd2',
    '2001:2::1',
    '2001:db8::1',
    '2002:7f00:1::',
  ])('conservatively rejects special or translated address %s', (address) => {
    expect(isPublicRemoteAddress(address)).toBe(false)
  })

  it.each(['93.184.216.34', '::ffff:5db8:d822', '2606:2800:220:1:248:1893:25c8:1946'])(
    'accepts globally routable address %s',
    (address) => {
      expect(isPublicRemoteAddress(address)).toBe(true)
    },
  )

  it('pins the request to validated DNS and streams a bounded HTTPS response', async () => {
    const transport = vi.fn<PinnedRemoteTransport>(async () =>
      response(200, [new Uint8Array([1, 2]), new Uint8Array([3])], { 'content-length': '3' }),
    )

    const result = await downloadSafeRemoteImage('https://cdn.example/image.png', {
      lookup: publicLookup,
      transport,
      maxBytes: 3,
    })

    expect([...result.bytes]).toEqual([1, 2, 3])
    expect(transport).toHaveBeenCalledWith(
      expect.objectContaining({ hostname: 'cdn.example' }),
      { address: '93.184.216.34', family: 4 },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    )
  })

  it('uses the Main external transport without resolving the target locally', async () => {
    const lookup = vi.fn(async () => [{ address: '127.0.0.1', family: 4 as const }])
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit, context?: unknown) => {
      expect(context).toMatchObject({ purpose: 'remote-image-download' })
      return new Response(new Uint8Array([4, 5, 6]), {
        status: 200,
        headers: { 'content-length': '3', 'content-type': 'image/png' },
      })
    })

    const downloaded = await downloadSafeRemoteImage('https://cdn.example/image.png', {
      lookup,
      networkTransport: { fetch },
      maxBytes: 3,
    })

    expect([...downloaded.bytes]).toEqual([4, 5, 6])
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(lookup).not.toHaveBeenCalled()
  })

  it.each([
    'http://cdn.example/image.png',
    'https://user:pass@cdn.example/image.png',
    'file:///tmp/image.png',
    'https://127.0.0.1/image.png',
    'https://[::1]/image.png',
  ])('rejects unsafe URL %s before transport', async (url) => {
    const transport = vi.fn<PinnedRemoteTransport>()
    await expect(downloadSafeRemoteImage(url, { lookup: publicLookup, transport })).rejects.toBeInstanceOf(
      SafeRemoteImageDownloadError,
    )
    expect(transport).not.toHaveBeenCalled()
  })

  it.each(['10.0.0.1', '100.64.0.1', '169.254.1.1', '192.0.2.1', 'fc00::1', 'fe80::1', '2001:db8::1'])(
    'rejects non-public DNS result %s',
    async (address) => {
      const transport = vi.fn<PinnedRemoteTransport>()
      await expect(
        downloadSafeRemoteImage('https://cdn.example/image.png', {
          lookup: async () => [{ address, family: address.includes(':') ? 6 : 4 } as const],
          transport,
        }),
      ).rejects.toMatchObject({ code: 'remote_address_not_public' })
      expect(transport).not.toHaveBeenCalled()
    },
  )

  it('rejects a DNS answer set containing any private address', async () => {
    const transport = vi.fn<PinnedRemoteTransport>()
    await expect(
      downloadSafeRemoteImage('https://cdn.example/image.png', {
        lookup: async () => [
          { address: '93.184.216.34', family: 4 },
          { address: '127.0.0.1', family: 4 },
        ],
        transport,
      }),
    ).rejects.toMatchObject({ code: 'remote_address_not_public' })
  })

  it('uses the next verified public address when the first pinned HTTPS connection fails', async () => {
    const transport = vi
      .fn<PinnedRemoteTransport>()
      .mockRejectedValueOnce(new Error('first public address unavailable'))
      .mockResolvedValueOnce(response(200, [new Uint8Array([1, 2, 3])], { 'content-length': '3' }))

    const downloaded = await downloadSafeRemoteImage('https://cdn.example/image.png', {
      lookup: async () => [
        { address: '93.184.216.34', family: 4 },
        { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
      ],
      transport,
    })
    expect([...downloaded.bytes]).toEqual([1, 2, 3])
    expect(transport).toHaveBeenCalledTimes(2)
    expect(transport.mock.calls.map((call) => call[1].address)).toEqual([
      '93.184.216.34',
      '2606:2800:220:1:248:1893:25c8:1946',
    ])
  })

  it('validates every redirect and rejects a fourth redirect', async () => {
    const transport = vi.fn<PinnedRemoteTransport>(async (url) =>
      response(302, [], { location: `https://cdn.example/r${Number(url.pathname.slice(2) || 0) + 1}` }),
    )
    await expect(
      downloadSafeRemoteImage('https://cdn.example/r0', { lookup: publicLookup, transport }),
    ).rejects.toMatchObject({ code: 'remote_redirect_limit' })
    expect(transport).toHaveBeenCalledTimes(4)
  })

  it('rejects declared and live response sizes above the bound', async () => {
    await expect(
      downloadSafeRemoteImage('https://cdn.example/image.png', {
        lookup: publicLookup,
        transport: async () => response(200, [], { 'content-length': '4' }),
        maxBytes: 3,
      }),
    ).rejects.toMatchObject({ code: 'remote_image_too_large' })

    await expect(
      downloadSafeRemoteImage('https://cdn.example/image.png', {
        lookup: publicLookup,
        transport: async () => response(200, [new Uint8Array([1, 2]), new Uint8Array([3, 4])]),
        maxBytes: 3,
      }),
    ).rejects.toMatchObject({ code: 'remote_image_too_large' })
  })

  it('preserves the first external-abort cause over a later timeout', async () => {
    const controller = new AbortController()
    const transport = vi.fn<PinnedRemoteTransport>(
      async (_url, _address, options) =>
        new Promise((_resolve, reject) =>
          options.signal.addEventListener('abort', () => reject(options.signal.reason)),
        ),
    )
    const pending = downloadSafeRemoteImage('https://cdn.example/image.png', {
      lookup: publicLookup,
      transport,
      signal: controller.signal,
      timeoutMs: 5,
    })
    controller.abort(new DOMException('cancelled', 'AbortError'))
    await expect(pending).rejects.toMatchObject({ code: 'remote_download_aborted' })
  })

  it('aborts a pending DNS lookup with the stable first external cause', async () => {
    const controller = new AbortController()
    const lateLookup = new Promise<never>((_resolve, reject) => {
      setTimeout(() => reject(new Error('late DNS failure')), 25)
    })
    const pending = downloadSafeRemoteImage('https://cdn.example/image.png', {
      lookup: () => lateLookup,
      transport: vi.fn<PinnedRemoteTransport>(),
      signal: controller.signal,
      timeoutMs: 20,
    })

    controller.abort(new DOMException('cancelled', 'AbortError'))
    await expect(pending).rejects.toMatchObject({ code: 'remote_download_aborted' })
    await new Promise((resolve) => setTimeout(resolve, 30))
  })

  it('times out a pending DNS lookup instead of waiting forever', async () => {
    await expect(
      downloadSafeRemoteImage('https://cdn.example/image.png', {
        lookup: () => new Promise(() => undefined),
        transport: vi.fn<PinnedRemoteTransport>(),
        timeoutMs: 5,
      }),
    ).rejects.toMatchObject({ code: 'remote_download_timeout' })
  })

  it('aborts an uncooperative response body immediately and consumes its late rejection', async () => {
    const controller = new AbortController()
    const cancel = vi.fn(() => new Promise<void>(() => undefined))
    let rejectNext: ((error: Error) => void) | undefined
    const next = vi.fn(
      () =>
        new Promise<IteratorResult<Uint8Array>>((_resolve, reject) => {
          rejectNext = reject
        }),
    )
    const pending = downloadSafeRemoteImage('https://cdn.example/image.png', {
      lookup: publicLookup,
      transport: async () => ({
        status: 200,
        headers: {},
        body: { [Symbol.asyncIterator]: () => ({ next }) },
        cancel,
      }),
      signal: controller.signal,
      timeoutMs: 1_000,
    })

    await vi.waitFor(() => expect(next).toHaveBeenCalledTimes(1))
    controller.abort(new DOMException('cancelled', 'AbortError'))
    await expect(
      Promise.race([
        pending,
        new Promise((_, reject) => setTimeout(() => reject(new Error('response body stayed pending')), 25)),
      ]),
    ).rejects.toMatchObject({ code: 'remote_download_aborted' })
    expect(cancel).toHaveBeenCalledTimes(1)

    rejectNext?.(new Error('late body rejection'))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })

  it('times out an uncooperative response body and cancels it immediately', async () => {
    const cancel = vi.fn(() => new Promise<void>(() => undefined))
    let rejectNext: ((error: Error) => void) | undefined
    const next = vi.fn(
      () =>
        new Promise<IteratorResult<Uint8Array>>((_resolve, reject) => {
          rejectNext = reject
        }),
    )
    const pending = downloadSafeRemoteImage('https://cdn.example/image.png', {
      lookup: publicLookup,
      transport: async () => ({
        status: 200,
        headers: {},
        body: { [Symbol.asyncIterator]: () => ({ next }) },
        cancel,
      }),
      timeoutMs: 5,
    })

    await expect(
      Promise.race([
        pending,
        new Promise((_, reject) => setTimeout(() => reject(new Error('response body stayed pending')), 50)),
      ]),
    ).rejects.toMatchObject({ code: 'remote_download_timeout' })
    expect(cancel).toHaveBeenCalledTimes(1)

    rejectNext?.(new Error('late body rejection'))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })

  it.each([
    [{ status: 302, headers: {} }, 'remote_redirect_invalid'],
    [{ status: 503, headers: {} }, 'remote_response_rejected'],
    [{ status: 200, headers: { 'content-length': '4' }, maxBytes: 3 }, 'remote_image_too_large'],
  ] as const)('does not await a stuck cancel before returning terminal error %s', async (scenario, code) => {
    const cancel = vi.fn(() => new Promise<void>(() => undefined))
    const pending = downloadSafeRemoteImage('https://cdn.example/image.png', {
      lookup: publicLookup,
      transport: async () => ({
        status: scenario.status,
        headers: scenario.headers,
        body: body([]),
        cancel,
      }),
      ...('maxBytes' in scenario ? { maxBytes: scenario.maxBytes } : {}),
      timeoutMs: 1_000,
    })

    await expect(
      Promise.race([
        pending,
        new Promise((_, reject) => setTimeout(() => reject(new Error('terminal cancel stayed pending')), 25)),
      ]),
    ).rejects.toMatchObject({ code })
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('observes a rejected fire-and-forget cancel without replacing the terminal error', async () => {
    const cancel = vi.fn(() => Promise.reject(new Error('late cancel rejection')))
    await expect(
      downloadSafeRemoteImage('https://cdn.example/image.png', {
        lookup: publicLookup,
        transport: async () => ({ status: 503, headers: {}, body: body([]), cancel }),
      }),
    ).rejects.toMatchObject({ code: 'remote_response_rejected' })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('rejects a DNS result whose declared family does not match its parsed address', async () => {
    const transport = vi.fn<PinnedRemoteTransport>()
    await expect(
      downloadSafeRemoteImage('https://cdn.example/image.png', {
        lookup: async () => [{ address: '::ffff:5db8:d822', family: 4 }],
        transport,
      }),
    ).rejects.toMatchObject({ code: 'remote_address_not_public' })
    expect(transport).not.toHaveBeenCalled()
  })
})
