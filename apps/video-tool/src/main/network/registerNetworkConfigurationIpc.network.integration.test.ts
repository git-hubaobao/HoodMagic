import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer as createHttpServer, type Server } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import { connect, type Socket } from 'node:net'
import { resolve } from 'node:path'
import type { NetworkConfiguration } from '@hoodmagic/storage'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  NETWORK_CONFIGURATION_IPC_CHANNELS as C,
  type NetworkConfigurationDraft,
  type NetworkTestDirectoryProtocol,
  type NetworkTestRequest,
  type NetworkTestResult,
} from '../../shared/ipc/networkConfiguration'

const electron = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, value?: unknown) => Promise<unknown>>(),
}))
vi.mock('electron', () => ({
  ipcMain: {
    removeHandler: (channel: string) => electron.handlers.delete(channel),
    handle: (channel: string, handler: (event: unknown, value?: unknown) => Promise<unknown>) =>
      electron.handlers.set(channel, handler),
  },
}))

import { createMainProviderHttpTransportPolicy } from '../media/runtime/ProviderHttpTransportPolicy'
import { NetworkConfigurationService } from './NetworkConfigurationService'
import { registerNetworkConfigurationIpc, type NetworkTestTarget } from './registerNetworkConfigurationIpc'

// Windows port 0 can select a Fetch-forbidden port before the pinned connector
// gets a chance to resolve DNS or classify a real socket refusal.
const listen = async (server: Server): Promise<number> => {
  for (let port = 49216; port < 49248; port += 1) {
    try {
      await new Promise<void>((accept, reject) => {
        const onError = (error: Error): void => {
          server.off('listening', onListening)
          reject(error)
        }
        const onListening = (): void => {
          server.off('error', onError)
          accept()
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
  throw new Error('fixture_safe_port_unavailable')
}
let ownerSequence = 0
const owner = () => {
  const sender = Object.assign(new EventEmitter(), { id: ++ownerSequence, isDestroyed: () => false })
  return { sender, senderFrame: { processId: sender.id, routingId: sender.id } }
}
const proxyDraft = (port: number, expectedRevision = 0): NetworkConfigurationDraft => ({
  mode: 'manual', expectedRevision,
  manualProxy: {
    protocol: 'http', host: '127.0.0.1', port, authEnabled: true,
    username: 'fixture-user', passwordAction: 'replace', password: 'fixture-password',
  },
})
const request = (draft: NetworkConfigurationDraft, testId = 'controlled-ipc-test', draftVersion = 17): NetworkTestRequest => ({
  testId, draftVersion, draft, providerInstallationId: 'installation-fixture', useSavedProviderCredential: true,
})

describe('network IPC -> draft service -> real CONNECT -> verified supplier TLS', () => {
  const servers: Server[] = []
  const sockets = new Set<Socket>()
  const requests: {
    method: string; path: string; authorization?: string; apiKey?: string;
    hasProxyAuthorization: boolean; bodyBytes: number
  }[] = []
  const tunnels: { authority: string; authorization?: string; proxy: string }[] = []
  const evidence: { test: string; result: NetworkTestResult }[] = []
  let providerPort = 0
  let proxyPort = 0
  let unauthenticatedProxyPort = 0
  let hangingProxyPort = 0
  let ca = ''
  let responseMode: 'directory' | 'partial' | 'invalid' | 'sse' | 'unauthorized' = 'directory'
  let closedResponses = 0
  const cleanups: (() => void | Promise<void>)[] = []

  const track = <T extends Server>(server: T): T => {
    servers.push(server)
    server.on('connection', (socket) => {
      sockets.add(socket)
      socket.once('close', () => sockets.delete(socket))
    })
    return server
  }
  const target = (protocol: NetworkTestDirectoryProtocol = 'openai'): NetworkTestTarget => ({
    endpoint: `https://provider.example.test:${providerPort}${
      protocol === 'google' ? '/v1beta'
        : protocol === 'bailian' ? '/compatible-mode/v1'
          : protocol === 'unavailable' ? '/builtin-api' : '/v1'
    }`,
    headers: protocol === 'google'
      ? { 'x-goog-api-key': 'fixture-provider-key' }
      : { Authorization: 'Bearer fixture-provider-key' },
    directoryProtocol: protocol,
    connectionIdentity: 'fixture-connection-endpoint-1-credential-1',
  })

  beforeAll(async () => {
    const root = resolve(process.cwd(), process.cwd().endsWith('video-tool') ? '../../tmp' : 'tmp')
    mkdirSync(root, { recursive: true })
    const directory = mkdtempSync(resolve(root, 'network-ipc-tls-connect-'))
    const openssl = process.platform === 'win32' && existsSync('C:/Program Files/Git/usr/bin/openssl.exe')
      ? 'C:/Program Files/Git/usr/bin/openssl.exe' : 'openssl'
    execFileSync(openssl, [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', resolve(directory, 'fixture.key'), '-out', resolve(directory, 'fixture.crt'),
      '-days', '2', '-subj', '/CN=provider.example.test',
      '-addext', 'subjectAltName=DNS:provider.example.test,IP:127.0.0.1',
    ], { stdio: 'ignore', timeout: 15_000 })
    ca = readFileSync(resolve(directory, 'fixture.crt'), 'utf8')
    providerPort = await listen(track(createHttpsServer({
      key: readFileSync(resolve(directory, 'fixture.key')), cert: ca,
    }, (incoming, response) => {
      const parts: Buffer[] = []
      incoming.on('data', (part: Buffer) => parts.push(part))
      incoming.on('end', () => {
        const path = incoming.url ?? ''
        requests.push({
          method: incoming.method ?? '', path,
          ...(incoming.headers.authorization ? { authorization: incoming.headers.authorization } : {}),
          ...(incoming.headers['x-goog-api-key'] ? { apiKey: String(incoming.headers['x-goog-api-key']) } : {}),
          hasProxyAuthorization: Boolean(incoming.headers['proxy-authorization']),
          bodyBytes: Buffer.concat(parts).length,
        })
        response.once('close', () => { closedResponses++ })
        if (responseMode === 'unauthorized') {
          response.writeHead(401, { 'content-type': 'application/json' })
          response.end('{"error":"synthetic-key-denied"}')
        } else if (incoming.method === 'HEAD') {
          response.writeHead(404)
          response.end()
        } else if (responseMode === 'sse') {
          response.writeHead(200, { 'content-type': 'text/event-stream' })
          response.write('data: {"delta":"must-not-be-directory"}\n\n')
        } else {
          response.writeHead(200, { 'content-type': 'application/json' })
          if (responseMode === 'partial') {
            response.write('{"data":')
          } else if (responseMode === 'invalid') {
            response.end('{"data":')
          } else if (path.startsWith('/v1beta/models')) {
            response.end('{"models":[{"name":"models/gemini-fixture"}],"nextPageToken":"page-2"}')
          } else if (path.startsWith('/api/v1/models')) {
            response.end('{"output":{"models":[{"model":"qwen-fixture"}],"total":1,"page_no":1,"page_size":100}}')
          } else {
            response.end('{"data":[{"id":"future-arbitrary-text-model"}]}')
          }
        }
      })
    })))
    const proxy = track(createHttpServer())
    proxy.on('connect', (incoming, socket, head) => {
      const authorization = incoming.headers['proxy-authorization']
      tunnels.push({
        authority: incoming.url ?? '', proxy: 'authenticated-http',
        ...(authorization ? { authorization } : {}),
      })
      const expected = `Basic ${Buffer.from('fixture-user:fixture-password').toString('base64')}`
      if (authorization !== expected) {
        socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n')
        return
      }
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
    proxyPort = await listen(proxy)
    const unauthenticatedProxy = track(createHttpServer())
    unauthenticatedProxy.on('connect', (incoming, socket, head) => {
      tunnels.push({ authority: incoming.url ?? '', proxy: 'pac-http' })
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
    unauthenticatedProxyPort = await listen(unauthenticatedProxy)
    const hanging = track(createHttpServer())
    hanging.on('connect', (incoming) => {
      tunnels.push({ authority: incoming.url ?? '', proxy: 'hanging-http' })
    })
    hangingProxyPort = await listen(hanging)
  }, 20_000)

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) await cleanup()
    responseMode = 'directory'
  })
  afterAll(async () => {
    for (const socket of sockets) socket.destroy()
    await Promise.all(servers.map((server) => new Promise<void>((done) => server.close(() => done()))))
    const output = resolve(process.cwd(), process.cwd().endsWith('video-tool')
      ? '../../output/provider-settings-text-network-2026-10-14' : 'output/provider-settings-text-network-2026-10-14')
    mkdirSync(output, { recursive: true })
    writeFileSync(resolve(output, 'network-ipc-real-connect-evidence.json'), JSON.stringify({
      scope: 'Mocked Electron channel registry; production IPC handler, service, transport and real local TLS/CONNECT sockets.',
      tlsVerification: 'fixture CA added; certificate verification enabled',
      realProvider: false,
      results: evidence,
      requests: requests.map((row) => ({
        method: row.method, path: row.path, bodyBytes: row.bodyBytes,
        providerCredentialPresent: Boolean(row.authorization || row.apiKey),
        proxyCredentialInSupplierRequest: row.hasProxyAuthorization,
      })),
      tunnels: tunnels.map((row) => ({
        authority: row.authority, proxy: row.proxy, proxyCredentialPresent: Boolean(row.authorization),
      })),
    }, null, 2))
  })

  const harness = (protocol: NetworkTestDirectoryProtocol = 'openai', trustFixtureCa = true) => {
    let data: { settings: { network: NetworkConfiguration }; unrelated: string } = {
      settings: { network: { version: 1, mode: 'direct', revision: 0 } }, unrelated: 'preserve',
    }
    const values = new Map<string, string>()
    const transact = vi.fn(async (mutator: (input: typeof data) => typeof data) => { data = mutator(data) })
    const vault = {
      get: vi.fn(async (id: string) => values.get(id)),
      set: vi.fn(async (id: string, value: string) => { values.set(id, value) }),
      delete: vi.fn(async (id: string) => { values.delete(id) }),
    }
    const service = new NetworkConfigurationService({
      dataStore: { read: async () => structuredClone(data), transact }, credentials: vault,
    })
    const lookup = vi.fn(async () => [{ address: '198.18.0.16', family: 4 as const }])
    let systemProxy = `PROXY 127.0.0.1:${proxyPort}; DIRECT`
    const policy = createMainProviderHttpTransportPolicy({
      ...(trustFixtureCa ? { tlsCa: ca } : {}), lookup, allowLoopback: true,
      getTransportSnapshot: () => service.readTransportSnapshot(),
      resolveSystemProxy: async () => systemProxy,
      connectTimeoutMs: 1000,
    })
    let selectedTarget = target(protocol)
    const registration = registerNetworkConfigurationIpc({
      service, fetchWithNetworkConfiguration: policy.fetchWithNetworkConfiguration,
      resolveTestTarget: async () => selectedTarget,
      isTrustedRenderer: (event) => Boolean((event as { sender?: unknown }).sender),
    })
    cleanups.push(registration.dispose, () => policy.dispose())
    const invoke = async (channel: string, event: ReturnType<typeof owner>, input?: unknown) =>
      electron.handlers.get(channel)!(event, input)
    const test = async (input: NetworkTestRequest, event = owner()): Promise<NetworkTestResult> => {
      const result = await invoke(C.test, event, input) as NetworkTestResult
      evidence.push({ test: input.testId, result })
      return result
    }
    return { service, policy, values, vault, transact, lookup, invoke, test,
      data: () => structuredClone(data),
      setTarget: (next: NetworkTestTarget) => { selectedTarget = next },
      setSystemProxy: (next: string) => { systemProxy = next },
    }
  }

  it.each([
    ['openai', '/v1/models'],
    ['google', '/v1beta/models?pageSize=1000'],
    ['bailian', '/api/v1/models?page_no=1&page_size=100'],
  ] as const)('tests %s through authenticated CONNECT and never persists the draft', async (protocol, path) => {
    const h = harness(protocol)
    const before = h.data()
    const beforeRequests = requests.length
    const result = await h.test(request(proxyDraft(proxyPort), `real-${protocol}`))
    expect(result).toMatchObject({
      status: 'passed', directory: 'valid', authentication: 'accepted',
      directoryProtocol: protocol, draftRevision: 17, configurationRevision: 0,
      requestId: expect.any(String), networkRevision: 0, actualRoute: 'proxy',
      targetIdentity: expect.any(String),
    })
    expect(requests.length - beforeRequests).toBe(1)
    expect(requests.at(-1)).toMatchObject({ method: 'GET', path, bodyBytes: 0, hasProxyAuthorization: false })
    expect(tunnels.at(-1)).toMatchObject({
      authority: `provider.example.test:${providerPort}`,
      authorization: `Basic ${Buffer.from('fixture-user:fixture-password').toString('base64')}`,
    })
    expect(h.lookup).not.toHaveBeenCalled()
    expect(h.data()).toEqual(before)
    expect(h.transact).not.toHaveBeenCalled()
    expect(h.vault.set).not.toHaveBeenCalled()
    expect(h.values.size).toBe(0)
    expect(JSON.stringify(result)).not.toContain('fixture-password')
    expect(JSON.stringify(result)).not.toContain('fixture-provider-key')
  })

  it('keeps the saved secret Main-only and rebinds result identities after explicit save', async () => {
    const h = harness()
    await h.service.save(proxyDraft(proxyPort))
    const valuesBefore = [...h.values]
    const { password: _password, ...proxyWithoutPassword } = proxyDraft(proxyPort, 1).manualProxy!
    const draft: NetworkConfigurationDraft = {
      ...proxyDraft(proxyPort, 1),
      manualProxy: { ...proxyWithoutPassword, passwordAction: 'keep' },
    }
    h.transact.mockClear()
    h.vault.set.mockClear()
    const first = await h.test(request(draft, 'real-keep', 40))
    expect(first).toMatchObject({ status: 'passed', draftRevision: 40, networkRevision: 1, actualRoute: 'proxy' })
    expect(h.transact).not.toHaveBeenCalled()
    expect(h.vault.set).not.toHaveBeenCalled()
    expect([...h.values]).toEqual(valuesBefore)
    expect(JSON.stringify(await h.service.publicDto())).not.toContain('fixture-password')

    await h.invoke(C.save, owner(), { mode: 'direct', expectedRevision: 1 })
    expect(await h.service.read()).toMatchObject({ mode: 'direct', revision: 2 })
    expect(h.values.size).toBe(0)
    const beforeRequests = requests.length
    const direct = await h.test(request({ mode: 'direct', expectedRevision: 2 }, 'real-direct-fake-ip', 41))
    expect(direct).toMatchObject({
      status: 'failed', reasonCode: 'network_fake_ip', draftRevision: 41, networkRevision: 2,
      networkStage: 'dns', requestId: expect.any(String),
    })
    expect(direct.targetIdentity).not.toBe(first.targetIdentity)
    expect(requests.length).toBe(beforeRequests)
    expect(h.lookup).toHaveBeenCalledOnce()
    const stale = await h.test(request(draft, 'real-stale', 42))
    expect(stale).toMatchObject({ status: 'failed', reasonCode: 'network_configuration_conflict', draftRevision: 42 })
    expect(requests.length).toBe(beforeRequests)
  })

  it('classifies a real PAC proxy 407 without attempting the DIRECT candidate', async () => {
    const h = harness()
    // PAC proxies here intentionally do not have saved authentication, so a
    // 407 is a controlled proxy failure, not provider authentication.
    const beforeRequests = requests.length
    const result = await h.test(request({ mode: 'system', expectedRevision: 0 }, 'real-pac-auth'))
    expect(result).toMatchObject({ route: 'system', status: 'failed', reasonCode: 'network_proxy_authentication' })
    expect(result.requestId).toEqual(expect.any(String))
    expect(requests.length).toBe(beforeRequests)
    expect(h.lookup).not.toHaveBeenCalled()
  })

  it('reports the actual final PAC-selected proxy independently of the requested system mode', async () => {
    const h = harness()
    h.setSystemProxy(`PROXY 127.0.0.1:1; PROXY 127.0.0.1:${unauthenticatedProxyPort}; DIRECT`)
    const beforeRequests = requests.length
    const result = await h.test(request({ mode: 'system', expectedRevision: 0 }, 'real-pac-actual-proxy'))
    expect(result).toMatchObject({
      status: 'passed', directory: 'valid', route: 'system', actualRoute: 'proxy',
      requestId: expect.any(String), networkRevision: 0,
    })
    expect(tunnels.at(-1)?.proxy).toBe('pac-http')
    expect(h.lookup).not.toHaveBeenCalled()
    expect(requests.length - beforeRequests).toBe(1)
  })

  it('reports actual direct routing after a PAC DIRECT decision with a pinned fixture address', async () => {
    const h = harness()
    h.setSystemProxy('DIRECT')
    h.lookup.mockResolvedValue([{ address: '127.0.0.1', family: 4 }])
    const beforeTunnels = tunnels.length
    const result = await h.test(request({ mode: 'system', expectedRevision: 0 }, 'real-pac-actual-direct'))
    expect(result).toMatchObject({
      status: 'passed', directory: 'valid', route: 'system', actualRoute: 'direct',
      requestId: expect.any(String), networkRevision: 0,
    })
    expect(tunnels.length).toBe(beforeTunnels)
    expect(h.lookup).toHaveBeenCalledOnce()
  })

  it('classifies a refused direct socket as network_connection, not a proxy failure', async () => {
    const h = harness()
    const closedService = createHttpServer()
    const closedPort = await listen(closedService)
    await new Promise<void>((done) => closedService.close(() => done()))
    h.lookup.mockResolvedValue([{ address: '127.0.0.1', family: 4 }])
    h.setTarget({ ...target(), endpoint: `https://provider.example.test:${closedPort}/v1` })
    const beforeRequests = requests.length
    const beforeTunnels = tunnels.length
    const result = await h.test(request({ mode: 'direct', expectedRevision: 0 }, 'real-direct-refused'))
    expect(result).toMatchObject({
      status: 'failed', reasonCode: 'network_connection', networkRevision: 0,
      requestId: expect.any(String), networkStage: 'connection',
    })
    expect(requests.length).toBe(beforeRequests)
    expect(tunnels.length).toBe(beforeTunnels)
    expect(h.lookup).toHaveBeenCalledOnce()
  })

  it('keeps a forbidden private target distinct from a malformed target without opening a tunnel', async () => {
    const h = harness()
    h.setTarget({ ...target(), endpoint: 'https://10.0.0.1/v1' })
    const beforeTunnels = tunnels.length
    const forbidden = await h.test(request(proxyDraft(proxyPort), 'real-target-forbidden'))
    expect(forbidden).toMatchObject({
      status: 'failed', reasonCode: 'network_target_forbidden',
      requestId: expect.any(String), networkRevision: 0, networkStage: 'route',
    })
    h.setTarget({ ...target(), endpoint: 'not-a-url' })
    expect(await h.test(request(proxyDraft(proxyPort), 'real-target-invalid'))).toMatchObject({
      status: 'failed', reasonCode: 'network_target_invalid',
    })
    expect(tunnels.length).toBe(beforeTunnels)
    expect(h.lookup).not.toHaveBeenCalled()
  })

  it('cancels only its owner during an actual hanging CONNECT and sends no supplier request', async () => {
    const h = harness()
    const event = owner()
    const other = owner()
    const beforeRequests = requests.length
    const beforeTunnels = tunnels.length
    const operation = h.test(request(proxyDraft(hangingProxyPort), 'real-cancel-connect', 51), event)
    let settled = false
    void operation.then(() => { settled = true })
    await vi.waitFor(() => expect(tunnels.length).toBeGreaterThan(beforeTunnels))
    await h.invoke(C.cancelTest, other, 'real-cancel-connect')
    await new Promise<void>((done) => setTimeout(done, 20))
    expect(settled).toBe(false)
    await h.invoke(C.cancelTest, event, 'real-cancel-connect')
    expect(await operation).toMatchObject({ status: 'failed', reasonCode: 'network_cancelled', draftRevision: 51 })
    expect(requests.length).toBe(beforeRequests)
    expect(h.transact).not.toHaveBeenCalled()
  })

  it('cancels a real stalled JSON body and retains the real response metadata', async () => {
    responseMode = 'partial'
    const h = harness()
    const event = owner()
    const beforeRequests = requests.length
    const beforeClosed = closedResponses
    const operation = h.test(request(proxyDraft(proxyPort), 'real-cancel-body', 52), event)
    await vi.waitFor(() => expect(requests.length).toBeGreaterThan(beforeRequests))
    await h.invoke(C.cancelTest, event, 'real-cancel-body')
    expect(await operation).toMatchObject({
      status: 'failed', reasonCode: 'network_cancelled', draftRevision: 52,
      requestId: expect.any(String), networkRevision: 0, actualRoute: 'proxy',
    })
    await vi.waitFor(() => expect(closedResponses).toBeGreaterThan(beforeClosed))
    expect(requests.length - beforeRequests).toBe(1)
    expect(h.transact).not.toHaveBeenCalled()
  })

  it.each(['invalid', 'sse'] as const)('rejects a real %s directory body but preserves safe request evidence', async (mode) => {
    responseMode = mode
    const h = harness()
    const result = await h.test(request(proxyDraft(proxyPort), `real-${mode}`))
    expect(result).toMatchObject({
      status: 'failed', reasonCode: 'network_directory_invalid', requestId: expect.any(String),
      networkRevision: 0, actualRoute: 'proxy',
    })
    expect(h.transact).not.toHaveBeenCalled()
    expect(requests.at(-1)?.method).toBe('GET')
  })

  it('bounds a real stalled body by the complete IPC test deadline and retains response identity', async () => {
    responseMode = 'partial'
    const h = harness()
    const beforeRequests = requests.length
    const result = await h.test(request(proxyDraft(proxyPort), 'real-body-timeout', 53))
    expect(result).toMatchObject({
      status: 'failed', reasonCode: 'network_timeout', draftRevision: 53,
      requestId: expect.any(String), networkRevision: 0, actualRoute: 'proxy',
    })
    expect(result.durationMs).toBeGreaterThanOrEqual(19_900)
    expect(result.durationMs).toBeLessThan(24_000)
    expect(requests.length - beforeRequests).toBe(1)
    expect(h.transact).not.toHaveBeenCalled()
  }, 25_000)

  it('checks unknown builtins with HEAD only and distinguishes connectivity from directory validation', async () => {
    const h = harness('unavailable')
    const result = await h.test(request(proxyDraft(proxyPort), 'real-unavailable'))
    expect(result).toMatchObject({
      status: 'passed', connectivity: 'connected', directory: 'not_available',
      authentication: 'not_checked', actualRoute: 'proxy',
    })
    expect(requests.at(-1)).toMatchObject({ method: 'HEAD', path: '/builtin-api', bodyBytes: 0 })
    expect(h.transact).not.toHaveBeenCalled()
  })

  it('distinguishes provider 401 from a valid directory and retains transport metadata', async () => {
    responseMode = 'unauthorized'
    const h = harness()
    const first = await h.test(request(proxyDraft(proxyPort), 'real-provider-401'))
    expect(first).toMatchObject({
      status: 'failed', reasonCode: 'network_provider_authentication', httpStatus: 401,
      requestId: expect.any(String), networkRevision: 0, actualRoute: 'proxy',
    })
    const anonymous = await h.test({
      ...request(proxyDraft(proxyPort), 'real-anonymous-401'), useSavedProviderCredential: false,
    })
    expect(anonymous).toMatchObject({
      status: 'passed', connectivity: 'connected', authentication: 'rejected', directory: 'not_checked',
      actualRoute: 'proxy',
    })
    expect(requests.at(-1)?.authorization).toBeUndefined()
  })

  it('refuses untrusted TLS without retrying or submitting a generation', async () => {
    const h = harness('openai', false)
    const beforeRequests = requests.length
    const result = await h.test(request(proxyDraft(proxyPort), 'real-tls-failure'))
    expect(result).toMatchObject({
      status: 'failed', reasonCode: 'network_tls', networkRevision: 0,
      requestId: expect.any(String), networkStage: 'connection',
    })
    expect(requests.length).toBe(beforeRequests)
    expect(h.transact).not.toHaveBeenCalled()
  })
})
