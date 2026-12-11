import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  createWorkflowRemoteReferenceProbe,
  type RemoteProbeResponse,
  type RemoteProbeTransport,
  type WorkflowRemoteReferenceProbeError,
} from './workflowRemoteReferenceProbe'

const PUBLIC_ADDRESSES = [{ address: '93.184.216.34', family: 4 as const }]

const response = (status: number, location?: string): RemoteProbeResponse => ({
  status,
  headers: location ? { location } : {},
  cancel: vi.fn(),
})

const expectProbeError = async (
  promise: Promise<void>,
  code: WorkflowRemoteReferenceProbeError['code'],
): Promise<void> => {
  await expect(promise).rejects.toMatchObject({
    name: 'WorkflowRemoteReferenceProbeError',
    code,
    message: code,
  })
}

afterEach(() => {
  vi.useRealTimers()
})

describe('workflow remote reference probe', () => {
  it.each([
    '',
    '/relative/video.mp4',
    'C:\\videos\\local.mp4',
    'file:///tmp/local.mp4',
    'ftp://cdn.example/video.mp4',
    'http://cdn.example/video.mp4',
    'https://user:password@cdn.example/video.mp4',
    'https://cdn.example/video.mp4#fragment',
    'https://127.0.0.1/video.mp4',
    'https://[::1]/video.mp4',
  ])('rejects invalid or unsafe remote URL %j before lookup', async (url) => {
    const lookup = vi.fn(async () => PUBLIC_ADDRESSES)
    const probe = createWorkflowRemoteReferenceProbe({ lookup, transport: vi.fn() })

    await expectProbeError(probe(url), 'invalid_remote_url')
    expect(lookup).not.toHaveBeenCalled()
  })

  it.each(['127.0.0.1', '10.0.0.1', '169.254.169.254', '192.168.1.1', '::1', 'fc00::1', 'fe80::1', '::ffff:127.0.0.1'])(
    'rejects DNS resolution containing non-public address %s',
    async (address) => {
      const family = address.includes(':') ? 6 : 4
      const transport = vi.fn<RemoteProbeTransport>()
      const probe = createWorkflowRemoteReferenceProbe({
        lookup: async () => [...PUBLIC_ADDRESSES, { address, family }],
        transport,
      })

      await expectProbeError(probe('https://cdn.example/video.mp4'), 'remote_probe_address_not_public')
      expect(transport).not.toHaveBeenCalled()
    },
  )

  it('pins the validated DNS address and cancels a successful response', async () => {
    const success = response(206)
    const transport = vi.fn<RemoteProbeTransport>().mockResolvedValue(success)
    const probe = createWorkflowRemoteReferenceProbe({
      lookup: async () => PUBLIC_ADDRESSES,
      transport,
    })

    await expect(probe('https://cdn.example/video.mp4?signature=short-lived')).resolves.toBeUndefined()
    expect(transport).toHaveBeenCalledWith(
      new URL('https://cdn.example/video.mp4?signature=short-lived'),
      PUBLIC_ADDRESSES[0],
      { signal: expect.any(AbortSignal) },
    )
    expect(success.cancel).toHaveBeenCalledTimes(1)
  })

  it('re-resolves and validates every redirect before transport', async () => {
    const lookup = vi
      .fn<(hostname: string) => Promise<typeof PUBLIC_ADDRESSES>>()
      .mockResolvedValueOnce(PUBLIC_ADDRESSES)
      .mockResolvedValueOnce([{ address: '93.184.216.35', family: 4 }])
    const transport = vi
      .fn<RemoteProbeTransport>()
      .mockResolvedValueOnce(response(302, 'https://media.example/final.mp4'))
      .mockResolvedValueOnce(response(200))
    const probe = createWorkflowRemoteReferenceProbe({ lookup, transport })

    await expect(probe('https://cdn.example/start.mp4')).resolves.toBeUndefined()
    expect(lookup.mock.calls).toEqual([['cdn.example'], ['media.example']])
    expect(transport.mock.calls[1]?.[1]).toEqual({ address: '93.184.216.35', family: 4 })
  })

  it.each([
    ['missing location', undefined],
    ['protocol downgrade', 'http://media.example/final.mp4'],
    ['local redirect', 'https://127.0.0.1/final.mp4'],
    ['malformed redirect', 'https://[invalid'],
  ] as const)('rejects redirect with %s', async (_name, location) => {
    const probe = createWorkflowRemoteReferenceProbe({
      lookup: async () => PUBLIC_ADDRESSES,
      transport: async () => response(302, location),
    })

    await expectProbeError(probe('https://cdn.example/start.mp4'), 'remote_probe_redirect_invalid')
  })

  it('rejects a fourth redirect', async () => {
    const transport = vi.fn<RemoteProbeTransport>()
    for (const location of ['/one', '/two', '/three', '/four']) {
      transport.mockResolvedValueOnce(response(302, location))
    }
    const probe = createWorkflowRemoteReferenceProbe({
      lookup: async () => PUBLIC_ADDRESSES,
      transport,
    })

    await expectProbeError(probe('https://cdn.example/start'), 'remote_probe_redirect_limit')
    expect(transport).toHaveBeenCalledTimes(4)
  })

  it('rejects non-success responses after cancelling them', async () => {
    const rejected = response(403)
    const probe = createWorkflowRemoteReferenceProbe({
      lookup: async () => PUBLIC_ADDRESSES,
      transport: async () => rejected,
    })

    await expectProbeError(probe('https://cdn.example/forbidden'), 'remote_probe_rejected')
    expect(rejected.cancel).toHaveBeenCalledTimes(1)
  })

  it('times out a DNS lookup and ignores its later completion', async () => {
    vi.useFakeTimers()
    const probe = createWorkflowRemoteReferenceProbe({
      lookup: () => new Promise(() => undefined),
      transport: vi.fn(),
      timeoutMs: 5_000,
    })
    const pending = probe('https://cdn.example/slow')
    const outcome = expectProbeError(pending, 'remote_probe_timeout')

    await vi.advanceTimersByTimeAsync(5_000)
    await outcome
  })

  it('cancels an in-flight transport through its AbortSignal', async () => {
    const external = new AbortController()
    const transport = vi.fn<RemoteProbeTransport>(
      (_url, _address, options) =>
        new Promise((_resolve, reject) => {
          options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })
        }),
    )
    const probe = createWorkflowRemoteReferenceProbe({
      lookup: async () => PUBLIC_ADDRESSES,
      transport,
    })
    const pending = probe('https://cdn.example/slow', external.signal)
    await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(1))
    external.abort(new Error('cancelled'))

    await expectProbeError(pending, 'remote_probe_unreachable')
    expect(transport.mock.calls[0]?.[2].signal.aborted).toBe(true)
  })
})
