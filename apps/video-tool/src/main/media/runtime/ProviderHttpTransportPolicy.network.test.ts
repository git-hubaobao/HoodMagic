import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { createServer as createHttpServer, type Server } from 'node:http'
import { createServer as createHttpsServer, request as httpsRequest } from 'node:https'
import { connect, type Socket } from 'node:net'
import { resolve } from 'node:path'

import type { NetworkConfiguration } from '@hoodmagic/storage'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { parseSystemProxyCandidates } from '../../network/MainNetworkConnectors'
import { createMainProviderHttpTransportPolicy, networkResponseMetadata } from './ProviderHttpTransportPolicy'

const listen = (server: Server): Promise<number> =>
  new Promise((accept, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') reject(new Error('fixture_bind_failed'))
      else accept(address.port)
    })
  })
const manual = (port: number, revision = 1, protocol: 'http' | 'https' = 'http'): NetworkConfiguration => ({
  version: 1,
  mode: 'manual',
  revision,
  manualProxy: { protocol, host: '127.0.0.1', port, authEnabled: false },
})

describe('Main outbound transport with real controlled TLS and CONNECT services', () => {
  const servers: Server[] = []
  const sockets = new Set<Socket>()
  const submissions: { path: string; body: string; authorization?: string }[] = []
  const tunnels: { authority: string; authorization?: string; proxy: string }[] = []
  let providerPort = 0
  let proxyPort = 0
  let secureProxyPort = 0
  let rejectedProxyPort = 0
  let hangingProxyPort = 0
  let ca = ''
  let releaseStream: (() => void) | undefined
  const target = (path = '/v1/models') => `https://provider.example.test:${providerPort}${path}`
  const track = <T extends Server>(server: T): T => {
    servers.push(server)
    server.on('connection', (socket) => {
      sockets.add(socket)
      socket.once('close', () => sockets.delete(socket))
    })
    return server
  }
  beforeAll(async () => {
    const temporaryRoot = resolve(process.cwd(), '../../tmp')
    mkdirSync(temporaryRoot, { recursive: true })
    const directory = mkdtempSync(resolve(temporaryRoot, 'network-transport-tls-'))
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
        '/CN=provider.example.test',
        '-addext',
        'subjectAltName=DNS:provider.example.test,DNS:proxy.example.test,IP:127.0.0.1',
      ],
      { stdio: 'ignore' },
    )
    ca = readFileSync(resolve(directory, 'fixture.crt'), 'utf8')
    const key = readFileSync(resolve(directory, 'fixture.key'), 'utf8')
    providerPort = await listen(
      track(
        createHttpsServer({ key, cert: ca }, (request, response) => {
          const parts: Buffer[] = []
          request.on('data', (part: Buffer) => parts.push(part))
          request.on('end', () => {
            submissions.push({
              path: request.url ?? '',
              body: Buffer.concat(parts).toString(),
              ...(request.headers.authorization ? { authorization: request.headers.authorization } : {}),
            })
            if (request.url === '/stream') {
              response.writeHead(200, { 'content-type': 'text/event-stream' })
              response.write('data: {"delta":"first"}\n\n')
              releaseStream = () => response.end('data: [DONE]\n\n')
            } else {
              response.writeHead(200, { 'content-type': 'application/json' })
              response.end('{"data":[{"id":"future-test-model","type":"text"}]}')
            }
          })
        }),
      ),
    )
    const tunnel = (server: Server, name: string) =>
      server.on('connect', (request, socket, head) => {
        tunnels.push({
          authority: request.url ?? '',
          proxy: name,
          ...(request.headers['proxy-authorization'] ? { authorization: request.headers['proxy-authorization'] } : {}),
        })
        const upstream = connect(providerPort, '127.0.0.1', () => {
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
    const proxy = track(createHttpServer())
    tunnel(proxy, 'http')
    proxyPort = await listen(proxy)
    const secureProxy = track(createHttpsServer({ key, cert: ca }))
    tunnel(secureProxy, 'https')
    secureProxyPort = await listen(secureProxy)
    const rejected = track(createHttpServer())
    rejected.on('connect', (_request, socket) =>
      socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n'),
    )
    rejectedProxyPort = await listen(rejected)
    const hanging = track(createHttpServer())
    hanging.on('connect', () => {})
    hangingProxyPort = await listen(hanging)
  }, 20_000)
  afterAll(async () => {
    for (const socket of sockets) socket.destroy()
    await Promise.all(servers.map((server) => new Promise<void>((done) => server.close(() => done()))))
  })

  it('parses ordered PAC candidates including HTTPS and IPv6; rejects unsupported routes', () => {
    const routes = parseSystemProxyCandidates('HTTPS [::1]:9443; PROXY 127.0.0.1:8080; DIRECT')
    expect(routes.map((entry) => entry.kind)).toEqual(['proxy', 'proxy', 'direct'])
    expect(routes[0]).toMatchObject({ url: new URL('https://[::1]:9443') })
    expect(() => parseSystemProxyCandidates('SOCKS5 localhost:1080; DIRECT')).toThrow('network_unsupported_proxy')
    expect(() => parseSystemProxyCandidates('PROXY user:password@localhost:8080')).toThrow('network_unsupported_proxy')
  })
  it('uses the HTTP proxy for a Fake-IP domain, sends supplier auth only to supplier, and never looks up supplier locally', async () => {
    const lookup = vi.fn(async () => [{ address: '198.18.0.16', family: 4 as const }])
    const policy = createMainProviderHttpTransportPolicy({
      tlsCa: ca,
      lookup,
      getNetworkConfiguration: async () => ({
        ...manual(proxyPort),
        proxyCredentialId: 'fixture-reference',
        manualProxy: { ...manual(proxyPort).manualProxy!, authEnabled: true },
      }),
      getProxyCredential: async () => ({ username: 'fixture-user', password: 'fixture-password' }),
    })
    try {
      const response = await policy.fetch(target(), { headers: { authorization: 'Bearer fixture-provider' } })
      expect(await response.json()).toMatchObject({ data: [{ id: 'future-test-model' }] })
      expect(lookup).not.toHaveBeenCalled()
      expect(tunnels.at(-1)).toMatchObject({
        authority: `provider.example.test:${providerPort}`,
        authorization: `Basic ${Buffer.from('fixture-user:fixture-password').toString('base64')}`,
      })
      expect(submissions.at(-1)?.authorization).toBe('Bearer fixture-provider')
    } finally {
      await policy.dispose()
    }
  })
  it('performs verified TLS to an HTTPS proxy and supplier', async () => {
    const policy = createMainProviderHttpTransportPolicy({
      tlsCa: ca,
      getNetworkConfiguration: async () => manual(secureProxyPort, 2, 'https'),
    })
    try {
      const response = await policy.fetch(target())
      expect(await response.json()).toHaveProperty('data')
      expect(tunnels.at(-1)?.proxy).toBe('https')
    } finally {
      await policy.dispose()
    }
  })
  it('uses the next PAC candidate only during connection establishment and submits a POST once', async () => {
    const before = submissions.length
    const policy = createMainProviderHttpTransportPolicy({
      tlsCa: ca,
      getNetworkConfiguration: async () => ({ version: 1, mode: 'system', revision: 3 }),
      resolveSystemProxy: async () => `PROXY 127.0.0.1:1; PROXY 127.0.0.1:${proxyPort}; DIRECT`,
    })
    try {
      const response = await policy.fetch(target('/submit-once'), {
        method: 'POST',
        body: '{"model":"future-test-model"}',
      })
      await response.text()
      expect(submissions.length - before).toBe(1)
      expect(submissions.at(-1)?.body).toBe('{"model":"future-test-model"}')
    } finally {
      await policy.dispose()
    }
  })
  it('does not silently add a DIRECT route when all proxy candidates fail', async () => {
    const lookup = vi.fn()
    const policy = createMainProviderHttpTransportPolicy({
      lookup,
      getNetworkConfiguration: async () => ({ version: 1, mode: 'system', revision: 0 }),
      resolveSystemProxy: async () => 'PROXY 127.0.0.1:1',
    })
    try {
      await expect(policy.fetch(target())).rejects.toMatchObject({ messageKey: 'network_proxy_unreachable' })
      expect(lookup).not.toHaveBeenCalled()
    } finally {
      await policy.dispose()
    }
  })
  it.each(['fake-ip', 'dns-error'] as const)(
    'tries an explicit later PAC proxy after a rejected DIRECT %s candidate, submitting once',
    async (failure) => {
      const before = submissions.length
      const lookup = vi.fn(async () => {
        if (failure === 'dns-error') throw Object.assign(new Error('fixture dns error'), { code: 'ENOTFOUND' })
        return [{ address: '198.18.0.16', family: 4 as const }]
      })
      const policy = createMainProviderHttpTransportPolicy({
        tlsCa: ca,
        lookup,
        getNetworkConfiguration: async () => ({ version: 1, mode: 'system', revision: 7 }),
        resolveSystemProxy: async () => `DIRECT; PROXY 127.0.0.1:${proxyPort}`,
      })
      try {
        const response = await policy.fetch(target('/direct-then-proxy'), { method: 'POST', body: 'single submission' })
        await response.text()
        expect(lookup).toHaveBeenCalledOnce()
        expect(submissions.length - before).toBe(1)
        expect(networkResponseMetadata(response)).toMatchObject({ networkRevision: 7, actualRoute: 'proxy' })
      } finally {
        await policy.dispose()
      }
    },
  )
  it('stops on proxy authentication failure even if PAC lists DIRECT next', async () => {
    const lookup = vi.fn()
    const policy = createMainProviderHttpTransportPolicy({
      lookup,
      getNetworkConfiguration: async () => ({ version: 1, mode: 'system', revision: 0 }),
      resolveSystemProxy: async () => `PROXY 127.0.0.1:${rejectedProxyPort}; DIRECT`,
    })
    try {
      await expect(policy.fetch(target())).rejects.toMatchObject({ messageKey: 'network_proxy_authentication' })
      expect(lookup).not.toHaveBeenCalled()
    } finally {
      await policy.dispose()
    }
  })
  it('rejects private literal proxy targets before opening a tunnel and rejects Fake-IP in direct mode', async () => {
    const before = tunnels.length
    const policy = createMainProviderHttpTransportPolicy({
      lookup: async () => [{ address: '198.18.0.16', family: 4 }],
      getNetworkConfiguration: async () => manual(proxyPort),
    })
    try {
      await expect(policy.fetch('https://10.0.0.1/private')).rejects.toMatchObject({
        messageKey: 'provider_transport_target_forbidden',
      })
      expect(tunnels.length).toBe(before)
      await expect(
        policy.fetchWithNetworkConfiguration(target(), {}, { version: 1, mode: 'direct', revision: 4 }),
      ).rejects.toMatchObject({ messageKey: 'network_fake_ip', networkRevision: 4 })
    } finally {
      await policy.dispose()
    }
  })
  it('preserves an active SSE stream across saved configuration changes and uses the new route on the next request', async () => {
    let config = manual(proxyPort, 1)
    const policy = createMainProviderHttpTransportPolicy({
      tlsCa: ca,
      lookup: async () => [{ address: '198.18.0.16', family: 4 }],
      getNetworkConfiguration: async () => config,
    })
    try {
      const response = await policy.fetch(target('/stream'), { method: 'POST', body: '{"stream":true}' })
      const reader = response.body!.getReader()
      expect(new TextDecoder().decode((await reader.read()).value)).toContain('first')
      config = { version: 1, mode: 'direct', revision: 2 }
      await expect(policy.fetch(target())).rejects.toMatchObject({ messageKey: 'network_fake_ip', networkRevision: 2 })
      releaseStream?.()
      expect(new TextDecoder().decode((await reader.read()).value)).toContain('[DONE]')
      expect((await reader.read()).done).toBe(true)
      config = manual(secureProxyPort, 3, 'https')
      const next = await policy.fetch(target())
      await next.text()
      expect(tunnels.at(-1)?.proxy).toBe('https')
    } finally {
      await policy.dispose()
    }
  })
  it('cancels a hanging CONNECT and never sends a supplier request', async () => {
    const before = submissions.length
    const controller = new AbortController()
    const policy = createMainProviderHttpTransportPolicy({
      getNetworkConfiguration: async () => manual(hangingProxyPort),
    })
    try {
      const pending = policy.fetch(target(), { signal: controller.signal })
      setTimeout(() => controller.abort(), 30)
      await expect(pending).rejects.toMatchObject({ messageKey: 'network_cancelled' })
      expect(submissions.length).toBe(before)
    } finally {
      await policy.dispose()
    }
  })
  it('bounds PAC and DNS waits and preserves structured request identity without raw URLs', async () => {
    const policy = createMainProviderHttpTransportPolicy({ routeTimeoutMs: 25, lookup: () => new Promise(() => {}) })
    try {
      await expect(policy.fetch(target())).rejects.toMatchObject({
        messageKey: 'network_timeout',
        stage: 'dns',
        details: { networkStage: 'dns', networkRevision: 0 },
      })
    } finally {
      await policy.dispose()
    }
  })
  it('never disables certificate checking or resubmits after a TLS failure', async () => {
    const before = submissions.length
    const policy = createMainProviderHttpTransportPolicy({ getNetworkConfiguration: async () => manual(proxyPort) })
    try {
      await expect(
        policy.fetch(target('/tls-failed-submit'), { method: 'POST', body: 'fixture' }),
      ).rejects.toMatchObject({ messageKey: 'network_tls' })
      expect(submissions.length).toBe(before)
    } finally {
      await policy.dispose()
    }
  })
  it('tries approved direct addresses without a second hostname lookup', async () => {
    const lookup = vi.fn(async () => [
      { address: '127.0.0.2', family: 4 as const },
      { address: '127.0.0.1', family: 4 as const },
    ])
    const policy = createMainProviderHttpTransportPolicy({
      tlsCa: ca,
      allowLoopback: true,
      lookup,
      getNetworkConfiguration: async () => ({ version: 1, mode: 'direct', revision: 5 }),
    })
    try {
      const response = await policy.fetch(target())
      await response.text()
      expect(lookup).toHaveBeenCalledOnce()
    } finally {
      await policy.dispose()
    }
  })
  it('gives Node SDK agents the same remote-DNS CONNECT route and verified TLS without changing request signatures', async () => {
    const lookup = vi.fn()
    const policy = createMainProviderHttpTransportPolicy({
      tlsCa: ca,
      lookup,
      getTransportSnapshot: async () => ({ configuration: manual(proxyPort) }),
    })
    const lease = policy.createNodeHttpsAgent(target('/node-sdk'))
    try {
      const result = await new Promise<string>((accept, reject) => {
        const request = httpsRequest(
          target('/node-sdk'),
          {
            method: 'PUT',
            agent: lease.agent,
            headers: { authorization: 'fixture-signed-request' },
          },
          (response) => {
            const chunks: Buffer[] = []
            response.on('data', (chunk: Buffer) => chunks.push(chunk))
            response.once('end', () => accept(Buffer.concat(chunks).toString()))
            response.once('error', reject)
          },
        )
        request.once('error', reject)
        request.end('unchanged-sdk-body')
      })
      expect(JSON.parse(result)).toHaveProperty('data')
      expect(submissions.at(-1)).toMatchObject({
        path: '/node-sdk',
        body: 'unchanged-sdk-body',
        authorization: 'fixture-signed-request',
      })
      expect(lookup).not.toHaveBeenCalled()
      expect(tunnels.at(-1)?.authority).toBe(`provider.example.test:${providerPort}`)
    } finally {
      lease.dispose()
      await policy.dispose()
    }
  })
  it('bounds and cancels an SDK agent connection before any supplier submission', async () => {
    const before = submissions.length
    const controller = new AbortController()
    const policy = createMainProviderHttpTransportPolicy({
      getNetworkConfiguration: async () => manual(hangingProxyPort),
    })
    const lease = policy.createNodeHttpsAgent(target(), controller.signal, 1_000)
    try {
      const pending = new Promise<void>((accept, reject) => {
        const request = httpsRequest(target(), { agent: lease.agent }, () => accept())
        request.once('error', reject)
        request.end()
      })
      setTimeout(() => controller.abort(), 25)
      await expect(pending).rejects.toMatchObject({ messageKey: 'network_cancelled' })
      expect(submissions.length).toBe(before)
    } finally {
      lease.dispose()
      await policy.dispose()
    }
  })
})
