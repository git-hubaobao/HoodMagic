import type { ObjectStorageConfig } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import { buildPublicUrl, getTemporaryCredentials, resolvePublicDomain } from './objectStoragePolicies'

const config = (patch: Partial<ObjectStorageConfig> = {}): ObjectStorageConfig => ({
  enabled: true,
  vendor: 'aliyun-oss',
  authMode: 'sts',
  credentialRefreshBeforeExpireSeconds: 300,
  region: 'cn-test',
  endpoint: 'oss.example.com',
  bucket: 'bucket',
  generatePublicUrl: true,
  autoCreateSeedanceAsset: false,
  autoPollAssetActive: false,
  stsEndpointUrl: 'https://sts.example.com/credentials',
  ...patch,
})

const publicLookup = async (): Promise<readonly string[]> => ['93.184.216.34']
const jsonResponse = (body: unknown, init: ResponseInit = {}): Response =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', ...init.headers },
    ...init,
  })

describe('object-storage public URL policy', () => {
  it('derives an Aliyun OSS public domain without an explicit publicDomain', () => {
    const storage = config({
      endpoint: 'https://oss-cn-beijing.aliyuncs.com/',
      bucket: 'hoodmagic',
      publicDomain: '   ',
    })

    expect(resolvePublicDomain(storage)).toBe('https://hoodmagic.oss-cn-beijing.aliyuncs.com')
    expect(buildPublicUrl(storage, 'generated image/one.png')).toBe(
      'https://hoodmagic.oss-cn-beijing.aliyuncs.com/generated%20image/one.png',
    )
    expect(resolvePublicDomain(config({ publicDomain: ' https://cdn.example.test/ ' }))).toBe(
      'https://cdn.example.test',
    )
  })
})

describe('object-storage STS transport policy', () => {
  it('decodes bounded JSON credentials without exposing request headers', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      expect(init?.redirect).toBe('manual')
      expect(init?.headers).toEqual({ Authorization: 'Bearer secret-value' })
      return jsonResponse({
        Credentials: {
          AccessKeyId: 'temporary-id',
          AccessKeySecret: 'temporary-secret',
          SecurityToken: 'temporary-token',
          Expiration: '2026-07-28T12:30:00.000Z',
        },
      })
    }) as typeof fetch

    await expect(
      getTemporaryCredentials(config({ stsRequestHeaders: '{"Authorization":"Bearer secret-value"}' }), {
        fetchImpl,
        lookup: publicLookup,
        now: () => Date.parse('2026-07-28T12:00:00.000Z'),
      }),
    ).resolves.toMatchObject({
      accessKeyId: 'temporary-id',
      accessKeySecret: 'temporary-secret',
      securityToken: 'temporary-token',
      expiration: '2026-07-28T12:30:00.000Z',
    })
  })

  it.each([
    ['plain HTTP', 'http://sts.example.com/credentials', 'object_storage_sts_url_invalid'],
    ['credential query', 'https://sts.example.com/credentials?token=secret', 'object_storage_sts_url_invalid'],
    ['loopback literal', 'https://127.0.0.1/credentials', 'object_storage_sts_host_forbidden'],
  ])('rejects %s endpoints before fetch', async (_name, stsEndpointUrl, message) => {
    const fetchImpl = vi.fn() as typeof fetch
    await expect(
      getTemporaryCredentials(config({ stsEndpointUrl }), { fetchImpl, lookup: publicLookup }),
    ).rejects.toThrow(message)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('rejects DNS answers containing private addresses before fetch', async () => {
    const fetchImpl = vi.fn() as typeof fetch
    await expect(
      getTemporaryCredentials(config(), {
        fetchImpl,
        lookup: async () => ['93.184.216.34', '10.0.0.8'],
      }),
    ).rejects.toThrow('object_storage_sts_host_forbidden')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('validates every redirect target and never follows a private hop', async () => {
    const fetchImpl = vi.fn(
      async () => new Response(null, { status: 302, headers: { location: 'https://private.example.com/credentials' } }),
    ) as typeof fetch
    await expect(
      getTemporaryCredentials(config(), {
        fetchImpl,
        lookup: async (hostname) => (hostname === 'private.example.com' ? ['192.168.1.5'] : ['93.184.216.34']),
      }),
    ).rejects.toThrow('object_storage_sts_host_forbidden')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('removes all custom headers before following a cross-origin redirect', async () => {
    let requestCount = 0
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      requestCount += 1
      if (requestCount === 1) {
        expect(init?.headers).toEqual({ Authorization: 'Bearer secret-value' })
        return new Response(null, {
          status: 302,
          headers: { location: 'https://credentials.example.net/final' },
        })
      }
      expect(init?.headers).toEqual({})
      return jsonResponse({
        accessKeyId: 'temporary-id',
        accessKeySecret: 'temporary-secret',
        securityToken: 'temporary-token',
      })
    }) as typeof fetch

    await expect(
      getTemporaryCredentials(config({ stsRequestHeaders: '{"Authorization":"Bearer secret-value"}' }), {
        fetchImpl,
        lookup: publicLookup,
      }),
    ).resolves.toMatchObject({ accessKeyId: 'temporary-id' })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('rejects credentials hidden in an arbitrary recursive envelope', async () => {
    await expect(
      getTemporaryCredentials(config(), {
        fetchImpl: vi.fn(async () =>
          jsonResponse({
            arbitrary: {
              nested: {
                accessKeyId: 'temporary-id',
                accessKeySecret: 'temporary-secret',
              },
            },
          }),
        ) as typeof fetch,
        lookup: publicLookup,
      }),
    ).rejects.toThrow('object_storage_sts_response_invalid')
  })

  it('applies the request timeout while DNS resolution is pending', async () => {
    vi.useFakeTimers()
    try {
      const pending = getTemporaryCredentials(config(), {
        fetchImpl: vi.fn() as typeof fetch,
        lookup: async () => new Promise<readonly string[]>(() => undefined),
        timeoutMs: 1_000,
      })
      const expectation = expect(pending).rejects.toThrow('object_storage_sts_timeout')
      await vi.advanceTimersByTimeAsync(1_000)
      await expectation
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([
    [
      'HTML',
      new Response('<html>not credentials</html>', { headers: { 'content-type': 'text/html' } }),
      'object_storage_sts_content_type_invalid',
    ],
    [
      'malformed JSON',
      new Response('{', { headers: { 'content-type': 'application/json' } }),
      'object_storage_sts_response_invalid',
    ],
    [
      'invalid UTF-8 JSON',
      new Response(new Uint8Array([0xff]), { headers: { 'content-type': 'application/json' } }),
      'object_storage_sts_response_invalid',
    ],
    [
      'oversized JSON',
      new Response(JSON.stringify({ value: 'x'.repeat(2048) }), { headers: { 'content-type': 'application/json' } }),
      'object_storage_sts_response_too_large',
    ],
  ])('rejects %s responses without returning their body', async (_name, response, message) => {
    await expect(
      getTemporaryCredentials(config(), {
        fetchImpl: vi.fn(async () => response.clone()) as typeof fetch,
        lookup: publicLookup,
        maxResponseBytes: 1024,
      }),
    ).rejects.toThrow(message)
  })

  it('rejects credentials that are expired inside the refresh window', async () => {
    await expect(
      getTemporaryCredentials(config(), {
        fetchImpl: vi.fn(async () =>
          jsonResponse({
            accessKeyId: 'id',
            accessKeySecret: 'secret',
            securityToken: 'token',
            expiration: '2026-07-28T12:04:59.000Z',
          }),
        ) as typeof fetch,
        lookup: publicLookup,
        now: () => Date.parse('2026-07-28T12:00:00.000Z'),
      }),
    ).rejects.toThrow('object_storage_sts_credentials_expired')
  })

  it('aborts a stalled request at the bounded timeout', async () => {
    vi.useFakeTimers()
    try {
      const fetchImpl = vi.fn(
        async (_url: string | URL | Request, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('secret endpoint', 'AbortError')))
          }),
      ) as typeof fetch
      const pending = getTemporaryCredentials(config(), {
        fetchImpl,
        lookup: publicLookup,
        timeoutMs: 1_000,
      })
      const expectation = expect(pending).rejects.toThrow('object_storage_sts_timeout')
      await vi.advanceTimersByTimeAsync(1_000)
      await expectation
    } finally {
      vi.useRealTimers()
    }
  })

  it('rejects unsafe custom request headers before fetch', async () => {
    const fetchImpl = vi.fn() as typeof fetch
    await expect(
      getTemporaryCredentials(
        config({ stsRequestHeaders: '{"Host":"metadata.internal","Authorization":"Bearer secret"}' }),
        { fetchImpl, lookup: publicLookup },
      ),
    ).rejects.toThrow('forbidden transport header')
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
