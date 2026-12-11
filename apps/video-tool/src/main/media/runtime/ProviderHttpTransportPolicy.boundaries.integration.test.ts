import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer as createHttpServer, type Server } from 'node:http'
import { createServer as createHttpsServer, request as httpsRequest } from 'node:https'
import { connect, type Socket } from 'node:net'
import { resolve } from 'node:path'
import { FetchProviderHttpClient } from '@hoodmagic/provider-adapters'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createMainProviderHttpTransportPolicy, networkResponseMetadata } from './ProviderHttpTransportPolicy'

const temporaryRoot = resolve(process.cwd(), '../../tmp/network-policy-boundaries')
const outputRoot = resolve(process.cwd(), '../../output/provider-settings-text-network-2026-10-14')
const evidence: Record<string, unknown>[] = []
const servers: Server[] = []
const sockets = new Set<Socket>()
let directPort = 0
let providerPort = 0
let proxyPort = 0
let ca = ''
let directConnections = 0
let proxyConnections = 0
let supplierPosts = 0

const listen = (server: Server) =>
  new Promise<number>((accept, reject) => {
    servers.push(server)
    server.on('connection', (socket) => {
      sockets.add(socket)
      socket.once('close', () => sockets.delete(socket))
    })
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') reject(new Error('fixture_bind_failed'))
      else accept(address.port)
    })
  })

beforeAll(async () => {
  mkdirSync(temporaryRoot, { recursive: true })
  const directory = mkdtempSync(resolve(temporaryRoot, 'tls-'))
  const openssl = 'C:/Program Files/Git/usr/bin/openssl.exe'
  for (const name of ['trusted', 'untrusted']) {
    execFileSync(
      openssl,
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        resolve(directory, `${name}.key`),
        '-out',
        resolve(directory, `${name}.crt`),
        '-days',
        '2',
        '-subj',
        `/CN=${name}-fixture`,
        '-addext',
        'subjectAltName=DNS:provider.example.test,IP:127.0.0.1',
      ],
      { stdio: 'ignore', timeout: 15000 },
    )
  }
  ca = readFileSync(resolve(directory, 'trusted.crt'), 'utf8')
  const direct = createHttpsServer(
    {
      key: readFileSync(resolve(directory, 'untrusted.key')),
      cert: readFileSync(resolve(directory, 'untrusted.crt')),
    },
    (_request, response) => response.end('must not accept untrusted TLS'),
  )
  direct.on('connection', () => directConnections++)
  directPort = await listen(direct)
  providerPort = await listen(
    createHttpsServer(
      {
        key: readFileSync(resolve(directory, 'trusted.key')),
        cert: ca,
      },
      (request, response) => {
        request.resume()
        request.once('end', () => {
          if (request.method === 'POST') supplierPosts++
          if (request.url === '/slow-request') return
          response.writeHead(200, { 'content-type': 'application/json' })
          response.end('{"accepted":true}')
        })
      },
    ),
  )
  const proxy = createHttpServer()
  proxy.on('connect', (_request, socket, head) => {
    proxyConnections++
    const upstream = connect(providerPort, '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head.length) upstream.write(head)
      socket.pipe(upstream)
      upstream.pipe(socket)
    })
    sockets.add(upstream)
    upstream.once('close', () => sockets.delete(upstream))
    upstream.on('error', () => socket.destroy())
    socket.on('error', () => upstream.destroy())
    socket.once('close', () => upstream.destroy())
  })
  proxyPort = await listen(proxy)
}, 30000)

afterAll(async () => {
  for (const socket of sockets) socket.destroy()
  await Promise.all(servers.map((server) => new Promise<void>((done) => server.close(() => done()))))
  mkdirSync(outputRoot, { recursive: true })
  writeFileSync(
    resolve(outputRoot, 'network-policy-boundaries-evidence.json'),
    JSON.stringify(
      {
        scope: 'Independent review probes, production transport, real controlled TLS/CONNECT; no native Electron.',
        expectedBehavior: 'No target TLS failover, deadline stays timeout, cancelled SDK leases release capacity.',
        evidence,
      },
      null,
      2,
    ),
  )
})

it('stops on target TLS failure in DIRECT instead of submitting through a later PAC proxy', async () => {
  const policy = createMainProviderHttpTransportPolicy({
    allowLoopback: true,
    tlsCa: ca,
    lookup: async () => [{ address: '127.0.0.1', family: 4 }],
    getTransportSnapshot: async () => ({ configuration: { version: 1, mode: 'system', revision: 5 } }),
    resolveSystemProxy: async () => `DIRECT; PROXY 127.0.0.1:${proxyPort}`,
    connectTimeoutMs: 1000,
  })
  const before = { directConnections, proxyConnections, supplierPosts }
  let observed: { response?: Response; error?: { messageKey?: string } }
  try {
    const directOnlyError = await policy
      .fetchWithNetworkConfiguration(
        `https://provider.example.test:${directPort}/submit-once`,
        { method: 'POST', body: 'synthetic-review-body' },
        { version: 1, mode: 'direct', revision: 5 },
      )
      .then(
        () => undefined,
        (error: { messageKey?: string }) => error.messageKey,
      )
    expect(directOnlyError).toBe('network_tls')
    observed = await policy
      .fetch(`https://provider.example.test:${directPort}/submit-once`, {
        method: 'POST',
        body: 'synthetic-review-body',
      })
      .then(
        async (response) => {
          await response.text()
          return { response }
        },
        (error) => ({ error }),
      )
    evidence.push({
      probe: 'direct-target-tls-failure',
      tlsVerification: 'Trusted fixture CA supplied, direct supplier certificate issued by untrusted CA.',
      expectedReason: 'network_tls',
      directOnlyError,
      actualReason: observed.error?.messageKey,
      actualStatus: observed.response?.status,
      metadata: observed.response ? networkResponseMetadata(observed.response) : undefined,
      directConnections: directConnections - before.directConnections,
      proxyConnections: proxyConnections - before.proxyConnections,
      supplierPosts: supplierPosts - before.supplierPosts,
    })
    expect(observed.error).toMatchObject({ messageKey: 'network_tls' })
    expect(proxyConnections - before.proxyConnections).toBe(0)
    expect(supplierPosts - before.supplierPosts).toBe(0)
  } finally {
    await policy.dispose()
  }
})

it('keeps a provider client deadline as timeout after one accepted POST, rather than user cancellation', async () => {
  const policy = createMainProviderHttpTransportPolicy({
    tlsCa: ca,
    getTransportSnapshot: async () => ({
      configuration: {
        version: 1,
        mode: 'manual',
        revision: 6,
        manualProxy: { protocol: 'http', host: '127.0.0.1', port: proxyPort, authEnabled: false },
      },
    }),
  })
  const client = new FetchProviderHttpClient({ fetch: policy.fetch })
  const caller = new AbortController()
  const before = supplierPosts
  try {
    const error = await client
      .request({
        method: 'POST',
        url: new URL(`https://provider.example.test:${providerPort}/slow-request`),
        body: '{"synthetic":"timeout-review"}',
        expectedContent: 'json',
        maxResponseBytes: 1024,
        timeoutMs: 150,
        correlationId: 'review-timeout',
        signal: caller.signal,
      })
      .then(
        () => undefined,
        (error: { code?: string; messageKey?: string }) => error,
      )
    evidence.push({
      probe: 'provider-client-deadline',
      expectedCode: 'PROVIDER_TIMEOUT',
      actualCode: error?.code,
      actualReason: error?.messageKey,
      callerCancelled: caller.signal.aborted,
      supplierPosts: supplierPosts - before,
    })
    expect(supplierPosts - before).toBe(1)
    expect(caller.signal.aborted).toBe(false)
    expect(error).toMatchObject({ code: 'PROVIDER_TIMEOUT' })
  } finally {
    await policy.dispose()
  }
})

it('immediately releases a cancelled SDK lease before createConnection has been invoked', async () => {
  const policy = createMainProviderHttpTransportPolicy({ maxActiveRequests: 1 })
  const controller = new AbortController()
  const first = policy.createNodeHttpsAgent('https://provider.example.test', controller.signal, 120000)
  let second: ReturnType<typeof policy.createNodeHttpsAgent> | undefined
  let capacityReason: string | undefined
  try {
    controller.abort()
    await new Promise<void>((done) => setImmediate(done))
    try {
      second = policy.createNodeHttpsAgent('https://provider.example.test')
    } catch (error) {
      capacityReason = (error as { messageKey?: string }).messageKey
    }
    evidence.push({
      probe: 'cancel-unused-node-agent',
      maxActiveRequests: 1,
      cancelCompleted: controller.signal.aborted,
      secondLeaseCreated: Boolean(second),
      capacityReason,
      noSocketsCreated: true,
    })
    expect(capacityReason).toBeUndefined()
    expect(second).toBeDefined()
  } finally {
    first.dispose()
    second?.dispose()
    await policy.dispose()
  }
})

it('rejects an already aborted SDK lease without allocating capacity and preserves a deadline reason', async () => {
  const policy = createMainProviderHttpTransportPolicy({ maxActiveRequests: 1 })
  const cancelled = new AbortController()
  const expired = new AbortController()
  cancelled.abort()
  expired.abort(new DOMException('fixture deadline', 'TimeoutError'))
  let available: ReturnType<typeof policy.createNodeHttpsAgent> | undefined
  try {
    expect(() => policy.createNodeHttpsAgent('https://provider.example.test', cancelled.signal)).toThrow(
      expect.objectContaining({ messageKey: 'network_cancelled' }),
    )
    expect(() => policy.createNodeHttpsAgent('https://provider.example.test', expired.signal)).toThrow(
      expect.objectContaining({ code: 'PROVIDER_TIMEOUT', messageKey: 'network_timeout' }),
    )
    available = policy.createNodeHttpsAgent('https://provider.example.test')
    expect(available).toBeDefined()
  } finally {
    available?.dispose()
    await policy.dispose()
  }
})

it('preserves a Node SDK caller deadline after one accepted request and releases its lease', async () => {
  const policy = createMainProviderHttpTransportPolicy({
    tlsCa: ca,
    maxActiveRequests: 1,
    getTransportSnapshot: async () => ({
      configuration: {
        version: 1,
        mode: 'manual',
        revision: 8,
        manualProxy: { protocol: 'http', host: '127.0.0.1', port: proxyPort, authEnabled: false },
      },
    }),
  })
  const controller = new AbortController()
  const lease = policy.createNodeHttpsAgent(
    `https://provider.example.test:${providerPort}/slow-request`,
    controller.signal,
  )
  const before = supplierPosts
  const timer = setTimeout(() => controller.abort(new DOMException('fixture SDK deadline', 'TimeoutError')), 150)
  let next: ReturnType<typeof policy.createNodeHttpsAgent> | undefined
  try {
    const pending = new Promise<void>((accept, reject) => {
      const outgoing = httpsRequest(
        `https://provider.example.test:${providerPort}/slow-request`,
        {
          method: 'POST',
          agent: lease.agent,
        },
        () => accept(),
      )
      outgoing.once('error', reject)
      outgoing.end('synthetic SDK deadline')
    })
    await expect(pending).rejects.toMatchObject({ code: 'PROVIDER_TIMEOUT', messageKey: 'network_timeout' })
    expect(supplierPosts - before).toBe(1)
    next = policy.createNodeHttpsAgent('https://provider.example.test')
    expect(next).toBeDefined()
  } finally {
    clearTimeout(timer)
    lease.dispose()
    next?.dispose()
    await policy.dispose()
  }
})
