import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer as httpServer, type Server } from 'node:http'
import { createServer as httpsServer } from 'node:https'
import { connect, type Socket } from 'node:net'
import { resolve } from 'node:path'
import { createDefaultObjectStorageConfig, type NetworkConfiguration } from '@hoodmagic/storage'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createMainProviderHttpTransportPolicy } from '../../media/runtime/ProviderHttpTransportPolicy'
import { createMainExternalNetworkTransport } from '../../network/MainExternalNetworkTransport'
import { createAliyunOssProvider } from './aliyunOssProvider'
import { ObjectStorageService } from './objectStorageService'
import { createTencentCosProvider } from './tencentCosProvider'
import { createVolcengineTosProvider } from './volcengineTosProvider'

const listen = (server: Server): Promise<number> =>
  new Promise((accept, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') reject(new Error('fixture_bind_failed'))
      else accept(address.port)
    })
  })
const manual = (port: number, revision = 1): NetworkConfiguration => ({
  version: 1,
  mode: 'manual',
  revision,
  manualProxy: { protocol: 'http', host: '127.0.0.1', port, authEnabled: false },
})
const configFor = (vendor: 'aliyun-oss' | 'volcengine-tos' | 'tencent-cos') => ({
  ...createDefaultObjectStorageConfig(),
  vendor,
  enabled: true,
  authMode: 'long_term_key' as const,
  bucket: 'test-1250000000',
  region: vendor === 'tencent-cos' ? 'ap-beijing' : 'cn-beijing',
  connectionId: 'synthetic-connection',
  publicDomain: 'https://assets.example.test',
  endpoint:
    vendor === 'aliyun-oss'
      ? 'https://oss-cn-beijing.aliyuncs.com'
      : vendor === 'volcengine-tos'
        ? 'https://tos-cn-beijing.volces.com'
        : 'https://cos.ap-beijing.myqcloud.com',
  accessKeyId: 'synthetic-id',
  accessKeySecret: 'synthetic-secret',
  secretId: 'synthetic-id',
  secretKey: 'synthetic-secret',
})

describe('production SDK -> unified Main transport -> controlled CONNECT -> verified TLS', () => {
  const servers: Server[] = []
  const sockets = new Set<Socket>()
  const requests: { method: string; path: string; host: string; bytes: Buffer; signed: boolean }[] = []
  const tunnels: { authority: string; proxy: number }[] = []
  const held = new Map<string, () => void>()
  const reached = new Map<string, () => void>()
  let cosBucketStatus = 200
  let ca = ''
  let servicePort = 0
  let proxyPort = 0
  let secondProxyPort = 0
  let imagePath = ''
  const track = <T extends Server>(server: T): T => {
    servers.push(server)
    server.on('connection', (socket) => {
      sockets.add(socket)
      socket.once('close', () => sockets.delete(socket))
    })
    return server
  }
  beforeAll(async () => {
    const root = resolve(process.cwd(), process.cwd().endsWith('video-tool') ? '../../tmp' : 'tmp')
    mkdirSync(root, { recursive: true })
    const directory = mkdtempSync(resolve(root, 'object-sdk-connect-'))
    const openssl =
      process.platform === 'win32' && existsSync('C:/Program Files/Git/usr/bin/openssl.exe')
        ? 'C:/Program Files/Git/usr/bin/openssl.exe'
        : 'openssl'
    execFileSync(
      openssl,
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        resolve(directory, 'fixture.key'),
        '-out',
        resolve(directory, 'fixture.crt'),
        '-days',
        '2',
        '-subj',
        '/CN=storage.example.test',
        '-addext',
        'subjectAltName=DNS:*.oss-cn-beijing.aliyuncs.com,DNS:*.tos-cn-beijing.volces.com,DNS:*.cos.ap-beijing.myqcloud.com,DNS:sts.example.test',
      ],
      { stdio: 'ignore' },
    )
    ca = readFileSync(resolve(directory, 'fixture.crt'), 'utf8')
    imagePath = resolve(directory, 'image.png')
    writeFileSync(imagePath, Buffer.from([1, 2, 3, 4]))
    servicePort = await listen(
      track(
        httpsServer(
          {
            key: readFileSync(resolve(directory, 'fixture.key')),
            cert: ca,
          },
          async (request, response) => {
            const chunks: Buffer[] = []
            for await (const chunk of request) chunks.push(Buffer.from(chunk))
            const path = request.url ?? '/'
            requests.push({
              method: request.method ?? '',
              path,
              host: request.headers.host ?? '',
              bytes: Buffer.concat(chunks),
              signed: Boolean(request.headers.authorization),
            })
            const end = () => {
              const vendor = request.headers.host?.includes('.cos.')
                ? 'cos'
                : request.headers.host?.includes('tos')
                  ? 'tos'
                  : 'oss'
              response.setHeader(`x-${vendor}-request-id`, 'synthetic-request')
              response.setHeader('etag', '"synthetic-etag"')
              if (vendor === 'cos' && path === '/' && cosBucketStatus !== 200) {
                response.writeHead(cosBucketStatus)
                response.end()
              } else if (path.startsWith('/missing')) {
                response.writeHead(404)
                response.end()
              } else if (path.startsWith('/denied')) {
                response.writeHead(403, { 'content-type': vendor === 'tos' ? 'application/json' : 'application/xml' })
                response.end(
                  vendor === 'tos'
                    ? '{"Code":"AccessDenied","Message":"Synthetic denial","RequestId":"synthetic-request"}'
                    : '<Error><Code>AccessDenied</Code><Message>Synthetic denial</Message></Error>',
                )
              } else if (path.startsWith('/unavailable')) {
                response.writeHead(503)
                response.end()
              } else if (path.startsWith('/connection-lost')) {
                response.destroy()
              } else if (path.startsWith('/redirect')) {
                response.writeHead(307, { location: 'https://other.example.test/do-not-follow' })
                response.end()
              } else if (path === '/cos-credentials') {
                response.writeHead(200, { 'content-type': 'application/json' })
                response.end(
                  '{"Response":{"Credentials":{"TmpSecretId":"synthetic-sts-id","TmpSecretKey":"synthetic-sts-secret","Token":"synthetic-token"},"ExpiredTime":4102444800}}',
                )
              } else if (path === '/credentials') {
                response.writeHead(200, { 'content-type': 'application/json' })
                response.end(
                  '{"Credentials":{"AccessKeyId":"synthetic-sts-id","AccessKeySecret":"synthetic-sts-secret","SecurityToken":"synthetic-token"}}',
                )
              } else if (request.method === 'DELETE') {
                response.writeHead(204)
                response.end()
              } else if (request.method === 'HEAD') {
                response.setHeader('content-length', '4')
                response.setHeader(`x-${vendor}-meta-hoodmagic-content-sha256`, 'a'.repeat(64))
                response.end()
              } else if (request.method === 'GET') {
                response.setHeader('content-type', 'application/xml')
                response.end(
                  '<ListBucketResult><Name>test</Name><MaxKeys>1</MaxKeys><IsTruncated>false</IsTruncated></ListBucketResult>',
                )
              } else response.end()
            }
            if (request.method === 'PUT' && path.includes('hold')) {
              held.set(path, end)
              reached.get(path)?.()
            } else end()
          },
        ),
      ),
    )
    const proxy = async (id: number) => {
      const server = track(httpServer())
      server.on('connect', (request, socket, head) => {
        tunnels.push({ authority: request.url ?? '', proxy: id })
        const upstream = connect(servicePort, '127.0.0.1', () => {
          socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
          if (head.length) upstream.write(head)
          upstream.pipe(socket)
          socket.pipe(upstream)
        })
        sockets.add(upstream)
        upstream.once('close', () => sockets.delete(upstream))
        upstream.on('error', () => socket.destroy())
        socket.on('error', () => upstream.destroy())
        socket.once('close', () => upstream.destroy())
      })
      return listen(server)
    }
    proxyPort = await proxy(1)
    secondProxyPort = await proxy(2)
  }, 20_000)
  afterAll(async () => {
    for (const socket of sockets) socket.destroy()
    await Promise.all(servers.map((server) => new Promise<void>((done) => server.close(() => done()))))
  })
  const upload = (key: string) => ({
    filePath: imagePath,
    fileName: 'image.png',
    objectKey: key,
    mimeType: 'image/png',
    size: 4,
    contentHash: 'a'.repeat(64),
  })
  const fakeIpLookup = () => vi.fn(async () => [{ address: '198.18.0.16', family: 4 as const }])

  const transportFor = (policy: ReturnType<typeof createMainProviderHttpTransportPolicy>) =>
    createMainExternalNetworkTransport(policy.fetch, policy.createNodeHttpsAgent)
  const providerFor = (
    vendor: 'aliyun-oss' | 'volcengine-tos' | 'tencent-cos',
    transport: ReturnType<typeof createMainExternalNetworkTransport>,
  ) =>
    vendor === 'aliyun-oss'
      ? createAliyunOssProvider(undefined, transport)
      : vendor === 'volcengine-tos'
        ? createVolcengineTosProvider(undefined, transport)
        : createTencentCosProvider(undefined, transport)

  it.each(['aliyun-oss', 'volcengine-tos', 'tencent-cos'] as const)(
    '%s production factory transmits PUT, HEAD, DELETE and read-only check through CONNECT',
    async (vendor) => {
      const lookup = fakeIpLookup()
      const policy = createMainProviderHttpTransportPolicy({
        tlsCa: ca,
        lookup,
        getNetworkConfiguration: async () => manual(proxyPort),
      })
      const storage = new ObjectStorageService({ networkTransport: transportFor(policy) })
      const config = configFor(vendor)
      const before = requests.length
      const beforeTunnels = tunnels.length
      try {
        expect(await storage.uploadFile(upload('folder/image 空格.png'), config)).toMatchObject({
          etag: '"synthetic-etag"',
          size: 4,
          connectionId: 'synthetic-connection',
        })
        expect(await storage.headObject('folder/image 空格.png', config)).toMatchObject({
          exists: true,
          size: 4,
          contentHash: 'a'.repeat(64),
        })
        await storage.deleteObject('folder/image 空格.png', config)
        expect(await storage.testConnection(config)).toMatchObject({ ok: true })
        const sent = requests.slice(before)
        expect(sent.map((item) => item.method)).toEqual([
          'PUT',
          'HEAD',
          'DELETE',
          vendor === 'aliyun-oss' ? 'GET' : 'HEAD',
        ])
        expect(sent.every((item) => item.signed)).toBe(true)
        expect(sent[0]?.bytes).toEqual(Buffer.from([1, 2, 3, 4]))
        expect(decodeURIComponent(sent[0]!.path)).toBe('/folder/image 空格.png')
        expect(tunnels.slice(beforeTunnels)).toHaveLength(4)
        expect(
          tunnels
            .slice(beforeTunnels)
            .every((item) => item.authority === `${config.bucket}.${new URL(config.endpoint).hostname}:443`),
        ).toBe(true)
        expect(lookup).not.toHaveBeenCalled()
        await expect(storage.uploadFile(upload('denied.png'), config)).rejects.toThrow()
        expect(
          requests.slice(before).filter((item) => item.path === '/denied.png' && item.method === 'PUT'),
        ).toHaveLength(1)
      } finally {
        await policy.dispose()
      }
    },
  )

  it.each(['aliyun-oss', 'volcengine-tos', 'tencent-cos'] as const)(
    '%s does not resubmit an in-flight upload when settings change; next HEAD uses the saved route',
    async (vendor) => {
      let configuration = manual(proxyPort)
      const policy = createMainProviderHttpTransportPolicy({
        tlsCa: ca,
        getNetworkConfiguration: async () => configuration,
      })
      const provider = providerFor(vendor, transportFor(policy))
      const key = `hold-${vendor}.png`
      const ready = new Promise<void>((done) => reached.set(`/${key}`, done))
      const before = requests.length
      try {
        const pending = provider.uploadFile(upload(key), configFor(vendor))
        await ready
        expect(tunnels.at(-1)?.proxy).toBe(1)
        configuration = manual(secondProxyPort, 2)
        held.get(`/${key}`)?.()
        await pending
        await provider.headObject(key, configFor(vendor))
        expect(tunnels.at(-1)?.proxy).toBe(2)
        expect(requests.slice(before).filter((item) => item.path === `/${key}` && item.method === 'PUT')).toHaveLength(
          1,
        )
      } finally {
        await policy.dispose()
      }
    },
  )

  it.each(['aliyun-oss', 'volcengine-tos', 'tencent-cos'] as const)(
    '%s cancels a real SDK upload waiting for its TLS response without retry',
    async (vendor) => {
      const policy = createMainProviderHttpTransportPolicy({
        tlsCa: ca,
        getNetworkConfiguration: async () => manual(proxyPort),
      })
      const provider = providerFor(vendor, transportFor(policy))
      const controller = new AbortController()
      const key = `hold-cancel-${vendor}.png`
      const ready = new Promise<void>((done) => reached.set(`/${key}`, done))
      const before = requests.length
      try {
        const pending = provider.uploadFile({ ...upload(key), signal: controller.signal }, configFor(vendor))
        const rejected = expect(pending).rejects.toThrow()
        await ready
        controller.abort()
        await rejected
        expect(requests.slice(before).filter((item) => item.method === 'PUT')).toHaveLength(1)
      } finally {
        await policy.dispose()
      }
    },
  )

  it('production OSS STS and upload share the same CONNECT route without local DNS', async () => {
    const lookup = fakeIpLookup()
    const policy = createMainProviderHttpTransportPolicy({
      tlsCa: ca,
      lookup,
      getNetworkConfiguration: async () => manual(proxyPort),
    })
    const storage = new ObjectStorageService({ networkTransport: transportFor(policy) })
    const before = requests.length
    try {
      await storage.uploadFile(upload('sts-image.png'), {
        ...configFor('aliyun-oss'),
        authMode: 'sts',
        stsEndpointUrl: 'https://sts.example.test/credentials',
      })
      expect(requests.slice(before).map((item) => item.method)).toEqual(['GET', 'PUT'])
      expect(requests[before]?.host).toBe('sts.example.test')
      expect(lookup).not.toHaveBeenCalled()
    } finally {
      await policy.dispose()
    }
  })

  it('COS without the Main Node agent capability fails closed; pre-cancellation takes priority', async () => {
    const policy = createMainProviderHttpTransportPolicy({
      tlsCa: ca,
      getNetworkConfiguration: async () => manual(proxyPort),
    })
    const factory = vi.fn()
    const provider = createTencentCosProvider(factory, createMainExternalNetworkTransport(policy.fetch))
    const before = tunnels.length
    const config = configFor('tencent-cos')
    try {
      for (const operation of [
        () => provider.uploadFile(upload('cos.png'), config),
        () => provider.headObject('cos.png', config),
        () => provider.deleteObject('cos.png', config),
        () => provider.testConnection(config),
      ])
        await expect(operation()).rejects.toThrow('object_storage_node_https_agent_required:tencent-cos')
      const controller = new AbortController()
      controller.abort(new DOMException('Synthetic cancellation.', 'AbortError'))
      await expect(
        provider.uploadFile({ ...upload('cos.png'), signal: controller.signal }, config),
      ).rejects.toMatchObject({ name: 'AbortError' })
      expect(factory).not.toHaveBeenCalled()
      expect(tunnels.length).toBe(before)
    } finally {
      await policy.dispose()
    }
  })

  it('production COS STS and signed upload share the CONNECT route', async () => {
    const lookup = fakeIpLookup()
    const policy = createMainProviderHttpTransportPolicy({
      tlsCa: ca,
      lookup,
      getNetworkConfiguration: async () => manual(proxyPort),
    })
    const storage = new ObjectStorageService({ networkTransport: transportFor(policy) })
    const before = requests.length
    try {
      await storage.uploadFile(upload('cos-sts-image.png'), {
        ...configFor('tencent-cos'),
        authMode: 'sts',
        stsEndpointUrl: 'https://sts.example.test/cos-credentials',
      })
      expect(requests.slice(before).map((item) => item.method)).toEqual(['GET', 'PUT'])
      expect(requests[before]?.host).toBe('sts.example.test')
      expect(requests[before + 1]?.signed).toBe(true)
      expect(lookup).not.toHaveBeenCalled()
    } finally {
      await policy.dispose()
    }
  })

  it('COS absent object stays a read result; HEAD bucket 503 remains one real request', async () => {
    const policy = createMainProviderHttpTransportPolicy({
      tlsCa: ca,
      getNetworkConfiguration: async () => manual(proxyPort),
    })
    const provider = createTencentCosProvider(undefined, transportFor(policy))
    try {
      expect(await provider.headObject('missing.png', configFor('tencent-cos'))).toEqual({ exists: false })
      const before = requests.length
      const beforeTunnels = tunnels.length
      cosBucketStatus = 503
      await expect(provider.testConnection(configFor('tencent-cos'))).rejects.toMatchObject({
        messageKey: 'object_storage_http_error',
        statusCode: 503,
      })
      expect(requests.slice(before).map((item) => [item.method, item.path])).toEqual([['HEAD', '/']])
      expect(tunnels.slice(beforeTunnels)).toHaveLength(1)
    } finally {
      cosBucketStatus = 200
      await policy.dispose()
    }
  })

  it.each(['unavailable', 'connection-lost', 'redirect'])(
    'COS %s never retries or follows a different host after a real HEAD / DELETE',
    async (failure) => {
      const policy = createMainProviderHttpTransportPolicy({
        tlsCa: ca,
        getNetworkConfiguration: async () => manual(proxyPort),
      })
      const provider = createTencentCosProvider(undefined, transportFor(policy))
      try {
        for (const method of ['HEAD', 'DELETE']) {
          const before = requests.length
          const beforeTunnels = tunnels.length
          const pending =
            method === 'HEAD'
              ? provider.headObject(`${failure}.png`, configFor('tencent-cos'))
              : provider.deleteObject(`${failure}.png`, configFor('tencent-cos'))
          const rejection =
            failure === 'connection-lost'
              ? { messageKey: 'network_connection', retryable: false }
              : {
                  messageKey: 'object_storage_http_error',
                  statusCode: failure === 'unavailable' ? 503 : 307,
                  diagnostic: { httpStatus: failure === 'unavailable' ? 503 : 307 },
                  retryable: false,
                }
          await expect(pending).rejects.toMatchObject(rejection)
          expect(requests.slice(before).map((item) => item.method)).toEqual([method])
          expect(tunnels.slice(beforeTunnels)).toHaveLength(1)
          await new Promise((done) => setTimeout(done, 20))
          expect(requests.slice(before)).toHaveLength(1)
        }
      } finally {
        await policy.dispose()
      }
    },
  )

  it('COS rejects an untrusted TLS certificate once, preserving Main structured error', async () => {
    const policy = createMainProviderHttpTransportPolicy({
      getNetworkConfiguration: async () => manual(proxyPort),
    })
    const before = requests.length
    const beforeTunnels = tunnels.length
    try {
      const provider = createTencentCosProvider(undefined, transportFor(policy))
      await expect(provider.testConnection(configFor('tencent-cos'))).rejects.toMatchObject({
        messageKey: 'network_tls',
        stage: 'connection',
        networkRevision: 1,
      })
      expect(requests).toHaveLength(before)
      expect(tunnels.slice(beforeTunnels)).toHaveLength(1)
    } finally {
      await policy.dispose()
    }
  })

  it('COS 407 stays a proxy authentication error; no direct SDK fallback', async () => {
    const rejectedProxy = track(httpServer())
    let rejectedConnects = 0
    rejectedProxy.on('connect', (_request, socket) => {
      rejectedConnects++
      socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n')
    })
    const port = await listen(rejectedProxy)
    const lookup = fakeIpLookup()
    const policy = createMainProviderHttpTransportPolicy({
      tlsCa: ca,
      lookup,
      getNetworkConfiguration: async () => manual(port),
    })
    const before = requests.length
    try {
      const provider = createTencentCosProvider(undefined, transportFor(policy))
      await expect(provider.testConnection(configFor('tencent-cos'))).rejects.toMatchObject({
        messageKey: 'network_proxy_authentication',
        stage: 'connection',
        networkRevision: 1,
      })
      expect(requests).toHaveLength(before)
      expect(rejectedConnects).toBe(1)
      expect(lookup).not.toHaveBeenCalled()
    } finally {
      await policy.dispose()
    }
  })

  it('COS binds only the unified agent, ignoring request env proxies and releasing each lease', async () => {
    const policy = createMainProviderHttpTransportPolicy({
      tlsCa: ca,
      maxActiveRequests: 1,
      getNetworkConfiguration: async () => manual(proxyPort),
    })
    const disposals: ReturnType<typeof vi.fn>[] = []
    const createAgent = vi.fn((target: string | URL, signal?: AbortSignal, timeoutMs?: number) => {
      const lease = policy.createNodeHttpsAgent(target, signal, timeoutMs)
      const dispose = vi.fn(() => lease.dispose())
      disposals.push(dispose)
      return { agent: lease.agent, dispose }
    })
    vi.stubEnv('HTTPS_PROXY', 'http://127.0.0.1:1')
    vi.stubEnv('HTTP_PROXY', 'http://127.0.0.1:1')
    try {
      const storage = new ObjectStorageService({
        networkTransport: createMainExternalNetworkTransport(policy.fetch, createAgent),
      })
      const config = configFor('tencent-cos')
      await storage.uploadFile(upload('cos-leases.png'), config)
      await storage.headObject('cos-leases.png', config)
      await storage.deleteObject('cos-leases.png', config)
      await storage.testConnection(config)
      expect(createAgent).toHaveBeenCalledTimes(4)
      expect(
        createAgent.mock.calls.every(([, signal, timeout]) => signal instanceof AbortSignal && timeout === 120_000),
      ).toBe(true)
      expect(disposals.every((dispose) => dispose.mock.calls.length === 1)).toBe(true)
    } finally {
      vi.unstubAllEnvs()
      await policy.dispose()
    }
  })

  it('COS upload agent timeout is bounded and never resubmits the accepted PUT', async () => {
    const policy = createMainProviderHttpTransportPolicy({
      tlsCa: ca,
      maxActiveRequests: 1,
      getNetworkConfiguration: async () => manual(proxyPort),
    })
    const disposals: ReturnType<typeof vi.fn>[] = []
    const transport = createMainExternalNetworkTransport(policy.fetch, (target, signal) => {
      // Only this fixture shortens Main's absolute agent budget.
      const lease = policy.createNodeHttpsAgent(target, signal, 150)
      const dispose = vi.fn(() => lease.dispose())
      disposals.push(dispose)
      return { agent: lease.agent, dispose }
    })
    const provider = createTencentCosProvider(undefined, transport)
    const key = 'hold-timeout-cos.png'
    const ready = new Promise<void>((done) => reached.set(`/${key}`, done))
    const before = requests.length
    try {
      const pending = provider.uploadFile(upload(key), configFor('tencent-cos'))
      const rejection = expect(pending).rejects.toMatchObject({
        messageKey: 'network_timeout',
        retryable: false,
      })
      await ready
      await rejection
      expect(requests.slice(before).filter((item) => item.method === 'PUT')).toHaveLength(1)
      expect(disposals[0]).toHaveBeenCalledTimes(1)
      // Capacity-one context is free; this is a new read, not a resubmission.
      await provider.headObject('after-timeout.png', configFor('tencent-cos'))
      expect(disposals[1]).toHaveBeenCalledTimes(1)
    } finally {
      await policy.dispose()
    }
  })

  it('COS canceled upload releases its agent despite the SDK deleting the task callback', async () => {
    const policy = createMainProviderHttpTransportPolicy({
      tlsCa: ca,
      maxActiveRequests: 1,
      getNetworkConfiguration: async () => manual(proxyPort),
    })
    const disposals: ReturnType<typeof vi.fn>[] = []
    const transport = createMainExternalNetworkTransport(policy.fetch, (target, signal, timeout) => {
      const lease = policy.createNodeHttpsAgent(target, signal, timeout)
      const dispose = vi.fn(() => lease.dispose())
      disposals.push(dispose)
      return { agent: lease.agent, dispose }
    })
    const provider = createTencentCosProvider(undefined, transport)
    const controller = new AbortController()
    const key = 'hold-cancel-lease-cos.png'
    const ready = new Promise<void>((done) => reached.set(`/${key}`, done))
    const before = requests.length
    try {
      const pending = provider.uploadFile({ ...upload(key), signal: controller.signal }, configFor('tencent-cos'))
      const rejection = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
      await ready
      controller.abort()
      await rejection
      expect(disposals[0]).toHaveBeenCalledTimes(1)
      held.get(`/${key}`)?.()
      await provider.headObject('after-cancel.png', configFor('tencent-cos'))
      expect(disposals[1]).toHaveBeenCalledTimes(1)
      expect(requests.slice(before).filter((item) => item.method === 'PUT')).toHaveLength(1)
    } finally {
      await policy.dispose()
    }
  })

  it('COS direct mode rejects Fake-IP before any outbound connection', async () => {
    const lookup = fakeIpLookup()
    const policy = createMainProviderHttpTransportPolicy({
      tlsCa: ca,
      lookup,
      getNetworkConfiguration: async () => ({ version: 1, mode: 'direct', revision: 3 }),
    })
    const provider = createTencentCosProvider(undefined, transportFor(policy))
    const before = requests.length
    const beforeTunnels = tunnels.length
    try {
      await expect(provider.testConnection(configFor('tencent-cos'))).rejects.toMatchObject({
        messageKey: 'network_fake_ip',
        networkRevision: 3,
      })
      expect(lookup).toHaveBeenCalledTimes(1)
      expect(requests).toHaveLength(before)
      expect(tunnels).toHaveLength(beforeTunnels)
    } finally {
      await policy.dispose()
    }
  })

  it.each(['aliyun-oss', 'volcengine-tos', 'tencent-cos'] as const)(
    '%s default production factory requires unified transport before SDK/STS networking',
    async (vendor) => {
      const provider =
        vendor === 'aliyun-oss'
          ? createAliyunOssProvider()
          : vendor === 'volcengine-tos'
            ? createVolcengineTosProvider()
            : createTencentCosProvider()
      const before = requests.length
      const beforeTunnels = tunnels.length
      await expect(
        provider.testConnection({
          ...configFor(vendor),
          authMode: 'sts',
          stsEndpointUrl: 'https://sts.example.test/credentials',
        }),
      ).rejects.toThrow('object_storage_network_transport_required')
      expect(requests).toHaveLength(before)
      expect(tunnels).toHaveLength(beforeTunnels)
    },
  )
})
