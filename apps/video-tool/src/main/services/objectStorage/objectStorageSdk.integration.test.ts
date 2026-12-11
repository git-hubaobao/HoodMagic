import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, type IncomingHttpHeaders } from 'node:http'
import { join, resolve } from 'node:path'
import { createDefaultObjectStorageConfig } from '@hoodmagic/storage'
import COS from 'cos-nodejs-sdk-v5'
import { describe, expect, it } from 'vitest'
import { createAliyunOssProvider } from './aliyunOssProvider'
import { decodeTemporaryCredentials } from './objectStorageStsDecoder'
import { createTencentCosProvider } from './tencentCosProvider'
import { createVolcengineTosProvider } from './volcengineTosProvider'
import type { MainExternalRequestContext } from '../../network/MainExternalNetworkTransport'

describe('official object storage SDK HTTP contracts (synthetic credentials)', () => {
  it.each(['aliyun-oss', 'volcengine-tos', 'tencent-cos'] as const)(
    '%s signs and transmits upload, HEAD, delete and read-only test requests',
    async (vendor) => {
      const requests: { method: string; url: string; headers: IncomingHttpHeaders; body: Buffer }[] = []
      let deleted = false
      const server = createServer(async (request, response) => {
        const chunks: Buffer[] = []
        for await (const chunk of request) chunks.push(Buffer.from(chunk))
        requests.push({
          method: request.method!,
          url: request.url!,
          headers: request.headers,
          body: Buffer.concat(chunks),
        })
        if (request.url?.includes('denied')) {
          response.statusCode = 403
          response.setHeader('content-type', vendor === 'volcengine-tos' ? 'application/json' : 'application/xml')
          response.end(
            vendor === 'volcengine-tos'
              ? '{"Code":"ExpiredToken","Message":"Synthetic expired credentials"}'
              : '<Error><Code>AccessDenied</Code><Message>Synthetic denied credentials</Message></Error>',
          )
          return
        }
        if (request.method === 'DELETE') {
          deleted = true
          response.statusCode = 204
        }
        if (request.method === 'HEAD' && request.url!.includes('image') && deleted) {
          response.writeHead(404)
          response.end()
          return
        }
        response.setHeader('ETag', '"synthetic-etag"')
        response.setHeader('x-oss-request-id', 'synthetic-request')
        response.setHeader('x-tos-request-id', 'synthetic-request')
        response.setHeader('x-cos-request-id', 'synthetic-request')
        if (request.method === 'HEAD') {
          response.setHeader('content-length', '4')
          for (const prefix of ['oss', 'tos', 'cos'])
            response.setHeader(`x-${prefix}-meta-hoodmagic-content-sha256`, 'a'.repeat(64))
          response.end()
          return
        }
        if (request.method === 'GET') {
          response.setHeader('content-type', 'application/xml')
          response.end(
            '<ListBucketResult><Name>test</Name><Prefix></Prefix><MaxKeys>1</MaxKeys><IsTruncated>false</IsTruncated></ListBucketResult>',
          )
          return
        }
        response.end()
      })
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('missing address')
      const endpoint = `127.0.0.1:${address.port}`
      const directory = await mkdtemp(resolve('../../tmp/object-sdk-'))
      const path = join(directory, 'image.png')
      await writeFile(path, Buffer.from([1, 2, 3, 4]))
      try {
        const contexts: MainExternalRequestContext[] = []
        const targets: URL[] = []
        const networkTransport = {
          fetch: async (input: RequestInfo | URL, init?: RequestInit, context?: MainExternalRequestContext) => {
            if (context) contexts.push(context)
            const target = new URL(input instanceof Request ? input.url : String(input))
            targets.push(target)
            // Only this isolated fixture translates the signed HTTPS target
            // into a loopback service. Production always uses Main policy.
            return fetch(`http://${endpoint}${target.pathname}${target.search}`, {
              ...init,
              headers: { ...Object.fromEntries(new Headers(init?.headers).entries()), host: target.host },
            })
          },
        }
        const config = {
          ...createDefaultObjectStorageConfig(),
          enabled: true,
          vendor,
          bucket: 'test-1250000000',
          region: 'ap-beijing',
          publicDomain: 'https://assets.example.com',
          connectionId: 'test-connection',
          endpoint: vendor === 'aliyun-oss'
            ? 'https://oss-cn-beijing.aliyuncs.com'
            : 'https://tos-cn-beijing.volces.com',
          accessKeyId: 'synthetic-id',
          accessKeySecret: 'synthetic-secret',
        }
        const provider =
          vendor === 'aliyun-oss'
            ? createAliyunOssProvider(
                undefined,
                networkTransport,
              )
            : vendor === 'volcengine-tos'
              ? createVolcengineTosProvider(
                  undefined,
                networkTransport,
                )
              : createTencentCosProvider(
                  async () =>
                    new COS({
                      SecretId: 'synthetic-id',
                      SecretKey: 'synthetic-secret',
                      Domain: endpoint,
                      Protocol: 'http:',
                      Timeout: 3_000,
                      FollowRedirect: false,
                    }),
                )
        const input = {
          filePath: path,
          fileName: 'image.png',
          objectKey: 'folder/image 空格.png',
          mimeType: 'image/png',
          size: 4,
          contentHash: 'a'.repeat(64),
        }
        const result = await provider.uploadFile(input, config)
        expect(result.publicUrl).toBe('https://assets.example.com/folder/image%20%E7%A9%BA%E6%A0%BC.png')
        const upload = requests.find((request) => request.method === 'PUT')!
        expect(decodeURIComponent(upload.url)).toBe('/folder/image 空格.png')
        expect(upload.headers.authorization).toBeTruthy()
        expect(upload.headers['content-type']).toContain('image/png')
        expect(
          upload.headers[
            `x-${vendor === 'aliyun-oss' ? 'oss' : vendor === 'volcengine-tos' ? 'tos' : 'cos'}-meta-hoodmagic-content-sha256`
          ],
        ).toBe('a'.repeat(64))
        expect(upload.body).toEqual(Buffer.from([1, 2, 3, 4]))
        expect(await provider.headObject(input.objectKey, config)).toMatchObject({
          exists: true,
          size: 4,
          contentHash: 'a'.repeat(64),
        })
        expect(await provider.testConnection(config)).toMatchObject({ ok: true })
        await provider.deleteObject(input.objectKey, config)
        expect(await provider.headObject(input.objectKey, config)).toEqual({ exists: false })
        if (vendor !== 'tencent-cos') {
          expect(contexts.length).toBeGreaterThan(0)
          expect(contexts.every((context) => context.purpose === 'object-storage')).toBe(true)
          expect(targets.every(target => target.protocol === 'https:')).toBe(true)
          expect(targets.every(target => target.hostname.startsWith(config.bucket))).toBe(true)
          expect(requests).toHaveLength(contexts.length)
        }
        const aborted = new AbortController()
        aborted.abort()
        const count = requests.length
        await expect(provider.uploadFile({ ...input, signal: aborted.signal }, config)).rejects.toThrow()
        expect(requests).toHaveLength(count)
        await expect(provider.uploadFile({ ...input, objectKey: 'denied.png' }, config)).rejects.toThrow()
        expect(requests.filter((request) => request.method === 'PUT' && request.url.includes('denied'))).toHaveLength(1)
      } finally {
        server.closeAllConnections()
        await new Promise<void>((resolve) => server.close(() => resolve()))
        await rm(directory, { recursive: true, force: true })
      }
    },
  )

  it('requires the Main COS Node agent capability instead of silently using a direct route', async () => {
    const config = {
      ...createDefaultObjectStorageConfig(),
      enabled: true,
      vendor: 'tencent-cos' as const,
      bucket: 'test-1250000000',
      region: 'ap-beijing',
      publicDomain: 'https://assets.example.com',
    }
    const networkTransport = {
      fetch: async () => new Response(null, { status: 200 }),
    }
    const provider = createTencentCosProvider(
      async () =>
        new COS({
          SecretId: 'synthetic-id',
          SecretKey: 'synthetic-secret',
          Domain: '127.0.0.1:1',
          Protocol: 'http:',
        }),
      networkTransport,
    )

    await expect(provider.testConnection(config)).rejects.toThrow('object_storage_node_https_agent_required:tencent-cos')
  })
  it('keeps vendor STS envelopes and tokens distinct', () => {
    expect(
      decodeTemporaryCredentials(
        {
          Result: {
            Credentials: {
              AccessKeyId: 'tos-id',
              SecretAccessKey: 'tos-secret',
              SessionToken: 'tos-token',
              Expiration: '2099-01-01T00:00:00Z',
            },
          },
        },
        'volcengine-tos',
      ),
    ).toMatchObject({ accessKeyId: 'tos-id', accessKeySecret: 'tos-secret', securityToken: 'tos-token' })
    expect(
      decodeTemporaryCredentials(
        {
          Response: {
            Credentials: { TmpSecretId: 'cos-id', TmpSecretKey: 'cos-secret', Token: 'cos-token' },
            ExpiredTime: 4102444800,
          },
        },
        'tencent-cos',
      ),
    ).toMatchObject({
      secretId: 'cos-id',
      secretKey: 'cos-secret',
      securityToken: 'cos-token',
      expiration: '4102444800',
    })
    expect(() =>
      decodeTemporaryCredentials(
        { Credentials: { AccessKeyId: 'oss-id', AccessKeySecret: 'oss-secret', SecurityToken: 'oss-token' } },
        'tencent-cos',
      ),
    ).toThrow('object_storage_sts_response_invalid')
    expect(() => decodeTemporaryCredentials({ accessKeyId: 'id', accessKeySecret: 'secret' }, 'aliyun-oss')).toThrow(
      'object_storage_sts_response_invalid',
    )
  })
})
