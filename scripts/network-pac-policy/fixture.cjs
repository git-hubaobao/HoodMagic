'use strict'

// Main-only fixture: actual Electron PAC resolution feeds the unchanged policy.
// All network endpoints, configuration, certificate and output are test-owned.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const https = require('node:https')
const net = require('node:net')
const dns = require('node:dns')
const { randomUUID } = require('node:crypto')
const { app, session } = require('electron')

const listen = (server) =>
  new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve(server.address().port))
  })
const wait = async (condition, label, timeoutMs = 2_000) => {
  const deadline = Date.now() + timeoutMs
  while (!condition()) {
    if (Date.now() >= deadline) throw Error(`Timeout waiting for ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}
const safeError = (error) => ({
  messageKey: error?.messageKey,
  stage: error?.stage,
  networkRevision: error?.networkRevision,
  retryable: error?.retryable,
  requestId: error?.correlationId,
  message: String(error?.message ?? error),
})

async function run(config, production) {
  app.setName('HoodMagic PAC acceptance')
  app.setPath('userData', config.profile)
  app.commandLine.appendSwitch('disable-background-networking')
  app.commandLine.appendSwitch('disable-component-update')
  await app.whenReady()
  const report = {
    ...config,
    status: 'Unrun',
    checks: [],
    pacFetches: [],
    proxyResolutions: [],
    requests: [],
    tunnels: [],
    dnsLookups: [],
    osDnsLookups: [],
    socketConnections: [],
    providerTls: [],
    saves: [],
    cleanup: 'Unrun',
    blockedChromiumRequests: [],
    runtime: { versions: process.versions, userData: app.getPath('userData') },
  }
  const persist = () => {
    fs.writeFileSync(config.reportPath, JSON.stringify(report, null, 2))
    for (const key of [
      'pacFetches',
      'proxyResolutions',
      'requests',
      'tunnels',
      'dnsLookups',
      'osDnsLookups',
      'socketConnections',
      'providerTls',
      'saves',
      'blockedChromiumRequests',
    ]) {
      fs.writeFileSync(path.join(config.output, `${key}.json`), JSON.stringify(report[key], null, 2))
    }
  }
  const policies = []
  const servers = []
  const sockets = new Set()
  const heldResponses = new Map()
  const loopbacks = new Set(['127.0.0.1', '127.0.0.2', '::1'])
  const allowedPorts = new Set()
  let currentCase = 'setup'
  let outbound
  let oldConnect
  let oldLookup
  let savedQueue = Promise.resolve()
  const trackSocket = (socket) => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
    return socket
  }
  const track = (server) => {
    servers.push(server)
    server.on('connection', trackSocket)
    return server
  }
  const counts = () => ({
    requests: report.requests.length,
    tunnels: report.tunnels.length,
    dns: report.dnsLookups.length,
    osDns: report.osDnsLookups.length,
    sockets: report.socketConnections.length,
    resolutions: report.proxyResolutions.length,
  })
  const test = async (name, operation) => {
    currentCase = name
    const evidence = { name, status: 'Unrun', startedAt: new Date().toISOString(), before: counts() }
    report.checks.push(evidence)
    try {
      evidence.details = await operation()
      evidence.status = 'Passed'
    } catch (error) {
      evidence.status = 'Failed'
      evidence.error = String(error?.stack || error)
      evidence.errorMetadata = safeError(error)
    } finally {
      evidence.after = counts()
      evidence.finishedAt = new Date().toISOString()
      persist()
      console.log(`${evidence.status}: ${name}`)
    }
  }
  try {
    assert.equal(path.resolve(app.getPath('userData')), path.resolve(config.profile))
    const ca = fs.readFileSync(config.certificate, 'utf8')
    const key = fs.readFileSync(config.privateKey, 'utf8')
    const provider = track(
      https.createServer({ cert: ca, key }, (request, response) => {
        const entry = {
          sequence: report.requests.length + 1,
          case: currentCase,
          host: request.headers.host,
          method: request.method,
          path: request.url,
          receivedAt: new Date().toISOString(),
          body: '',
          closed: false,
          proxyCredentialAtSupplier: Boolean(request.headers['proxy-authorization']),
        }
        report.requests.push(entry)
        response.once('close', () => {
          entry.closed = true
        })
        const parts = []
        request.on('data', (part) => parts.push(part))
        request.on('end', () => {
          entry.body = Buffer.concat(parts).toString()
          if (request.url === '/drop-after-submit') {
            entry.failure = 'supplier-destroyed-after-reading-complete-POST-before-response-headers'
            request.socket.destroy()
          } else if (['/sse-drop', '/stream-save', '/cancel-stream'].includes(request.url)) {
            response.writeHead(200, { 'content-type': 'text/event-stream' })
            response.write('data: {"delta":"first","task_id":"isolated-task"}\n\n')
            heldResponses.set(request.url, response)
            entry.streamTaskId = 'isolated-task'
          } else {
            response.writeHead(200, { 'content-type': 'application/json' })
            response.end('{"data":[{"id":"pac-fixture-model","type":"text"}]}')
          }
        })
      }),
    )
    provider.on('secureConnection', (socket) =>
      report.providerTls.push({
        case: currentCase,
        servername: socket.servername,
        encrypted: socket.encrypted,
        localAddress: socket.localAddress,
        remoteAddress: socket.remoteAddress,
      }),
    )
    const providerPort = await listen(provider)
    allowedPorts.add(providerPort)
    const hosts = [
      'fallback',
      'direct',
      'secure',
      'after-http',
      'sse',
      'stream',
      'all-bad',
      'auth',
      'fake',
      'unsupported',
      'bad-tls',
      'sdk',
      'alternate',
      'refused',
      'hang',
      'cancel-stream',
      'direct-proxy-fake',
      'direct-proxy-dns',
      'direct-proxy-cancel',
      'direct-proxy-socket',
    ].map((name) => `${name}.pac-fixture.invalid`)
    const target = (host, requestPath = '/v1/models') =>
      `https://${host}.pac-fixture.invalid:${providerPort}${requestPath}`
    const proxy = async (name, kind = 'http', rejection) => {
      const server = track(
        kind === 'https'
          ? https.createServer({ cert: ca, key }, (_request, response) => response.writeHead(405).end())
          : http.createServer((_request, response) => response.writeHead(405).end()),
      )
      server.on('connect', (request, socket, head) => {
        const entry = {
          sequence: report.tunnels.length + 1,
          case: currentCase,
          proxy: name,
          authority: request.url,
          receivedAt: new Date().toISOString(),
          kind,
          hasCredential: Boolean(request.headers['proxy-authorization']),
          closed: false,
        }
        report.tunnels.push(entry)
        socket.once('close', () => {
          entry.closed = true
        })
        const accepted = hosts.some((host) => request.url === `${host}:${providerPort}`)
        if (accepted && rejection === 'hold') {
          entry.hangingBeforeHTTP = true
          // Node hands CONNECT sockets to the fixture paused. Consume EOF
          // and close the fixture's half when the client cancels; otherwise
          // a paused fixture cannot observe the client's already-sent FIN.
          socket.once('end', () => {
            entry.clientEnded = true
            socket.end()
          })
          socket.resume()
          return
        }
        if (!accepted || rejection) {
          entry.status = accepted ? rejection : 403
          socket.end(`HTTP/1.1 ${entry.status} Fixture Rejection\r\nContent-Length: 0\r\n\r\n`)
          return
        }
        const upstream = trackSocket(
          net.connect(providerPort, '127.0.0.1', () => {
            entry.status = 200
            socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
            if (head.length) upstream.write(head)
            socket.pipe(upstream)
            upstream.pipe(socket)
          }),
        )
        upstream.on('error', () => socket.destroy())
        socket.on('error', () => upstream.destroy())
        socket.once('close', () => upstream.destroy())
      })
      const port = await listen(server)
      allowedPorts.add(port)
      return port
    }
    const bad = await proxy('bad-before-http', 'http', 502)
    const good = await proxy('good-http')
    const alternate = await proxy('alternate-http')
    const secure = await proxy('verified-https', 'https')
    const auth = await proxy('auth-407', 'http', 407)
    const hanging = await proxy('hanging-before-http', 'http', 'hold')
    // Reserve an OS-selected port until all other services have bound, then
    // close it. This exercises ECONNREFUSED without guessing a user's port.
    const reserved = net.createServer()
    const refused = await listen(reserved)
    allowedPorts.add(refused)
    const pac = `function FindProxyForURL(url, host) {
  if (host === "direct.pac-fixture.invalid" || host === "fake.pac-fixture.invalid") return "DIRECT";
  if (host === "secure.pac-fixture.invalid") return "HTTPS 127.0.0.1:${secure}";
  if (host === "fallback.pac-fixture.invalid") return "PROXY 127.0.0.1:${bad}; PROXY 127.0.0.1:${good}";
  if (host === "all-bad.pac-fixture.invalid") return "PROXY 127.0.0.1:${bad}";
  if (host === "auth.pac-fixture.invalid") return "PROXY 127.0.0.1:${auth}; DIRECT";
  if (host === "unsupported.pac-fixture.invalid") return "SOCKS5 127.0.0.1:${good}; DIRECT";
  if (host === "alternate.pac-fixture.invalid") return "PROXY 127.0.0.1:${alternate}";
  if (host === "refused.pac-fixture.invalid") return "PROXY 127.0.0.1:${refused}; PROXY 127.0.0.1:${good}";
  if (host === "hang.pac-fixture.invalid") return "PROXY 127.0.0.1:${hanging}";
  if (host === "direct-proxy-fake.pac-fixture.invalid" || host === "direct-proxy-dns.pac-fixture.invalid" ||
      host === "direct-proxy-cancel.pac-fixture.invalid" || host === "direct-proxy-socket.pac-fixture.invalid")
      return "DIRECT; PROXY 127.0.0.1:${good}";
  if (host === "after-http.pac-fixture.invalid" || host === "sse.pac-fixture.invalid" ||
      host === "stream.pac-fixture.invalid" || host === "bad-tls.pac-fixture.invalid" ||
      host === "sdk.pac-fixture.invalid" || host === "cancel-stream.pac-fixture.invalid")
      return "PROXY 127.0.0.1:${good}; PROXY 127.0.0.1:${alternate}";
  return "PROXY 127.0.0.1:${bad}";
}`
    fs.writeFileSync(path.join(config.output, 'proxy.pac'), pac)
    const pacServer = track(
      http.createServer((request, response) => {
        report.pacFetches.push({
          method: request.method,
          path: request.url,
          remoteAddress: request.socket.remoteAddress,
          receivedAt: new Date().toISOString(),
        })
        if (request.url !== '/proxy.pac') {
          response.writeHead(404).end()
          return
        }
        response.writeHead(200, { 'content-type': 'application/x-ns-proxy-autoconfig', 'cache-control': 'no-store' })
        response.end(pac)
      }),
    )
    const pacPort = await listen(pacServer)
    allowedPorts.add(pacPort)
    await new Promise((resolve) => reserved.close(resolve))
    report.fixturePorts = { provider: providerPort, bad, good, alternate, secure, auth, hanging, refused, pac: pacPort }

    // These observers never fake a successful connection or resolve a target.
    // They delegate allowed operations and fail closed before any remote socket.
    oldConnect = net.Socket.prototype.connect
    net.Socket.prototype.connect = function (...args) {
      const first = Array.isArray(args[0]) ? args[0][0] : args[0]
      const options =
        first && typeof first === 'object'
          ? first
          : {
              port: first,
              host: typeof args[1] === 'string' ? args[1] : 'localhost',
            }
      const host = options.host ?? options.hostname ?? 'localhost'
      const entry = { case: currentCase, host, port: Number(options.port), blocked: false }
      report.socketConnections.push(entry)
      this.once('close', () => {
        entry.closed = true
      })
      if (!loopbacks.has(host) || !allowedPorts.has(Number(options.port))) {
        entry.blocked = true
        throw Error('Acceptance blocked an uncontrolled socket')
      }
      return oldConnect.apply(this, args)
    }
    oldLookup = dns.lookup
    dns.lookup = function (host, ...args) {
      report.osDnsLookups.push({ case: currentCase, host })
      if (!loopbacks.has(host)) throw Error('Acceptance blocked an uncontrolled OS DNS lookup')
      return oldLookup.call(this, host, ...args)
    }
    const partition = `hoodmagic-pac-acceptance-${randomUUID()}`
    outbound = session.fromPartition(partition, { cache: false })
    outbound.setSpellCheckerDictionaryDownloadURL(`http://127.0.0.1:${pacPort}/disabled-dictionaries/`)
    outbound.setSpellCheckerEnabled(false)
    // resolveProxy itself does not make supplier HTTP requests. Do not let
    // Chromium component/dictionary requests contaminate this Main-only run.
    outbound.webRequest.onBeforeRequest({ urls: ['*://*/*'] }, (details, callback) => {
      const url = new URL(details.url)
      const allowed = url.hostname === '127.0.0.1' && Number(url.port) === pacPort && url.pathname === '/proxy.pac'
      if (!allowed)
        report.blockedChromiumRequests.push({
          case: currentCase,
          hostname: url.hostname,
          method: details.method,
        })
      callback({ cancel: !allowed })
    })
    report.session = {
      partition,
      persistent: outbound.isPersistent(),
      storagePath: outbound.getStoragePath(),
      proxyConfig: { mode: 'pac_script', pacScript: `http://127.0.0.1:${pacPort}/proxy.pac` },
    }
    assert.equal(report.session.persistent, false)
    assert.equal(report.session.storagePath, null)
    await outbound.setProxy(report.session.proxyConfig)
    const resolveProxy = async (url, purpose = 'policy') => {
      assert.ok(hosts.includes(new URL(url).hostname), 'PAC target must be fixture-owned')
      const started = Date.now()
      const directive = await outbound.resolveProxy(url)
      report.proxyResolutions.push({
        case: currentCase,
        target: url,
        purpose,
        directive,
        durationMs: Date.now() - started,
      })
      return directive
    }
    const stateFile = path.join(config.temporary, 'network-configuration.json')
    fs.writeFileSync(stateFile, JSON.stringify({ settings: {}, unrelated: 'preserved-fixture-sentinel' }))
    const service = new production.NetworkConfigurationService({
      dataStore: {
        read: async () => JSON.parse(fs.readFileSync(stateFile, 'utf8')),
        transact: (mutate) => {
          const operation = savedQueue.then(() => {
            const value = mutate(JSON.parse(fs.readFileSync(stateFile, 'utf8')))
            fs.writeFileSync(`${stateFile}.next`, JSON.stringify(value))
            fs.renameSync(`${stateFile}.next`, stateFile)
            report.saves.push({
              case: currentCase,
              mode: value.settings.network.mode,
              revision: value.settings.network.revision,
            })
            return value
          })
          savedQueue = operation.catch(() => undefined)
          return operation
        },
      },
    })
    const lookup = async (hostname) => {
      if (hostname === 'direct-proxy-dns.pac-fixture.invalid') {
        report.dnsLookups.push({ case: currentCase, hostname, failure: 'controlled-ENOTFOUND' })
        throw Object.assign(Error('fixture-controlled-DNS-failure'), { code: 'ENOTFOUND' })
      }
      if (hostname === 'direct-proxy-cancel.pac-fixture.invalid') {
        report.dnsLookups.push({ case: currentCase, hostname, waitingUntilCancelled: true })
        return new Promise(() => {})
      }
      const addresses =
        hostname === 'direct.pac-fixture.invalid'
          ? [{ address: '127.0.0.1', family: 4 }]
          : hostname === 'direct-proxy-socket.pac-fixture.invalid'
            ? [{ address: '127.0.0.2', family: 4 }]
            : [{ address: '198.18.0.16', family: 4 }]
      report.dnsLookups.push({ case: currentCase, hostname, addresses })
      return addresses
    }
    const makePolicy = (overrides = {}) => {
      const value = production.createMainProviderHttpTransportPolicy({
        tlsCa: ca,
        allowLoopback: true,
        lookup,
        getTransportSnapshot: () => service.readTransportSnapshot(),
        resolveSystemProxy: resolveProxy,
        routeTimeoutMs: 1_500,
        connectTimeoutMs: 500,
        requestTimeoutMs: 5_000,
        ...overrides,
      })
      policies.push(value)
      return value
    }
    const policy = makePolicy()
    const fetchJson = async (url, init) => {
      const response = await policy.fetch(url, init)
      const metadata = production.networkResponseMetadata(response)
      assert.equal(response.status, 200)
      const body = await response.json()
      assert.equal(body.data[0].id, 'pac-fixture-model')
      assert.ok(metadata?.requestId)
      return metadata
    }
    const rejectRequest = async (pending) => {
      try {
        await pending
        assert.fail('Expected a transport failure')
      } catch (error) {
        if (error?.code === 'ERR_ASSERTION') throw error
        const entry = safeError(error)
        assert.ok(entry.requestId, 'Transport failure lost request identity')
        assert.equal(entry.retryable, false)
        return entry
      }
    }

    await test('actual-nonpersist-PAC-target-dependent-readback', async () => {
      const readbacks = {}
      for (const host of ['fallback', 'direct', 'secure', 'alternate'])
        readbacks[host] = await resolveProxy(target(host), 'explicit-readback')
      assert.deepEqual(
        readbacks.fallback.split(';').map((entry) => entry.trim()),
        [`PROXY 127.0.0.1:${bad}`, `PROXY 127.0.0.1:${good}`],
      )
      assert.equal(readbacks.direct, 'DIRECT')
      assert.equal(readbacks.secure, `HTTPS 127.0.0.1:${secure}`)
      assert.equal(readbacks.alternate, `PROXY 127.0.0.1:${alternate}`)
      assert.ok(report.pacFetches.some((entry) => entry.path === '/proxy.pac' && entry.method === 'GET'))
      return { readbacks, session: report.session, pacFetchCount: report.pacFetches.length }
    })
    await test('PAC-beforeHTTP-failover-remoteDNS-POST-exactly-once', async () => {
      const before = counts()
      const metadata = await fetchJson(target('fallback', '/submit-once'), {
        method: 'POST',
        body: '{"model":"pac-fixture-model","fixture":"submit-once"}',
      })
      assert.equal(report.requests.length - before.requests, 1)
      assert.equal(report.dnsLookups.length, before.dns)
      assert.equal(report.osDnsLookups.length, before.osDns)
      const tunnels = report.tunnels.slice(before.tunnels)
      assert.deepEqual(
        tunnels.map((entry) => [entry.proxy, entry.status]),
        [
          ['bad-before-http', 502],
          ['good-http', 200],
        ],
      )
      assert.equal(report.requests.at(-1).body, '{"model":"pac-fixture-model","fixture":"submit-once"}')
      assert.equal(metadata.actualRoute, 'proxy')
      assert.equal(metadata.networkRevision, 0)
      return { metadata, tunnels, request: report.requests.at(-1), targetDnsCalls: 0 }
    })
    await test('PAC-DIRECT-validated-address-pinned-without-OS-target-DNS', async () => {
      const before = counts()
      const metadata = await fetchJson(target('direct'))
      assert.equal(report.dnsLookups.length - before.dns, 1)
      assert.equal(report.osDnsLookups.length, before.osDns)
      assert.equal(report.tunnels.length, before.tunnels)
      const connections = report.socketConnections.slice(before.sockets)
      assert.deepEqual(
        connections.map((entry) => [entry.host, entry.port]),
        [['127.0.0.1', providerPort]],
      )
      assert.equal(metadata.actualRoute, 'direct')
      assert.ok(
        report.providerTls.some(
          (entry) => entry.case === currentCase && entry.servername === 'direct.pac-fixture.invalid' && entry.encrypted,
        ),
      )
      return { metadata, lookup: report.dnsLookups.at(-1), connections }
    })
    for (const failure of ['fake', 'dns', 'socket']) {
      await test(`actual-PAC-DIRECT-${failure}-failure-continues-only-explicit-PROXY`, async () => {
        const before = counts()
        const metadata = await fetchJson(target(`direct-proxy-${failure}`, `/direct-${failure}-submit`), {
          method: 'POST',
          body: JSON.stringify({ task: `direct-${failure}-once` }),
        })
        const resolution = report.proxyResolutions.at(-1)
        assert.deepEqual(
          resolution.directive.split(';').map((entry) => entry.trim()),
          ['DIRECT', `PROXY 127.0.0.1:${good}`],
        )
        assert.equal(report.dnsLookups.length - before.dns, 1)
        assert.equal(report.osDnsLookups.length, before.osDns)
        assert.deepEqual(
          report.tunnels.slice(before.tunnels).map((entry) => entry.proxy),
          ['good-http'],
        )
        assert.equal(report.requests.length - before.requests, 1)
        assert.equal(report.requests.at(-1).body, JSON.stringify({ task: `direct-${failure}-once` }))
        assert.equal(metadata.actualRoute, 'proxy')
        const connections = report.socketConnections.slice(before.sockets)
        if (failure === 'socket') {
          assert.deepEqual([connections[0].host, connections[0].port], ['127.0.0.2', providerPort])
        } else {
          assert.deepEqual([connections[0].host, connections[0].port], ['127.0.0.1', good])
        }
        return { metadata, resolution, lookup: report.dnsLookups.at(-1), connections, submissions: 1 }
      })
    }
    await test('actual-PAC-DIRECT-lookup-cancel-terminates-before-next-PROXY', async () => {
      const before = counts()
      const controller = new AbortController()
      const pending = rejectRequest(policy.fetch(target('direct-proxy-cancel'), { signal: controller.signal }))
      await wait(() => report.dnsLookups.length > before.dns, 'DIRECT lookup waiting before cancellation')
      const cancelledAt = Date.now()
      controller.abort()
      const error = await pending
      assert.equal(error.messageKey, 'network_cancelled')
      assert.equal(report.requests.length, before.requests)
      assert.equal(report.tunnels.length, before.tunnels)
      assert.equal(report.socketConnections.length, before.sockets)
      assert.equal(report.dnsLookups.length - before.dns, 1)
      return {
        error,
        cancellationLatencyMs: Date.now() - cancelledAt,
        resolution: report.proxyResolutions.at(-1),
        supplierRequests: 0,
      }
    })
    await test('PAC-ECONNREFUSED-candidate-failover-beforeHTTP-POST-once', async () => {
      const before = counts()
      const metadata = await fetchJson(target('refused', '/refused-submit'), {
        method: 'POST',
        body: '{"task":"refused-once"}',
      })
      const connections = report.socketConnections.slice(before.sockets)
      assert.deepEqual(
        connections.slice(0, 2).map((entry) => [entry.host, entry.port]),
        [
          ['127.0.0.1', refused],
          ['127.0.0.1', good],
        ],
      )
      assert.equal(report.requests.length - before.requests, 1)
      assert.equal(report.requests.at(-1).body, '{"task":"refused-once"}')
      assert.equal(report.dnsLookups.length, before.dns)
      assert.deepEqual(
        report.tunnels.slice(before.tunnels).map((entry) => entry.proxy),
        ['good-http'],
      )
      return { metadata, connections, submissions: 1, actualDirective: report.proxyResolutions.at(-1).directive }
    })
    await test('actual-PAC-hanging-CONNECT-cancel-releases-socket-no-submit', async () => {
      const before = counts()
      const controller = new AbortController()
      const pending = policy.fetch(target('hang'), { signal: controller.signal })
      // Attach rejection handling before cancellation so the fixture does not
      // mistake an intentionally rejected request for an unhandled error.
      const result = rejectRequest(pending)
      await wait(() => report.tunnels.length > before.tunnels, 'hanging CONNECT admitted')
      const tunnel = report.tunnels.at(-1)
      const cancelledAt = Date.now()
      controller.abort()
      const error = await result
      await wait(() => tunnel.closed, 'cancelled CONNECT socket closed')
      assert.equal(error.messageKey, 'network_cancelled')
      assert.equal(report.requests.length, before.requests)
      assert.equal(report.dnsLookups.length, before.dns)
      return { error, cancellationLatencyMs: Date.now() - cancelledAt, tunnel }
    })
    await test('actual-PAC-hanging-CONNECT-timeout-bounded-no-submit', async () => {
      const before = counts()
      const boundedPolicy = makePolicy({ connectTimeoutMs: 80, requestTimeoutMs: 750 })
      const started = Date.now()
      const error = await rejectRequest(boundedPolicy.fetch(target('hang')))
      const tunnel = report.tunnels.at(-1)
      await wait(() => tunnel.closed, 'timed-out CONNECT socket closed')
      const elapsedMs = Date.now() - started
      assert.equal(error.messageKey, 'network_timeout')
      assert.ok(elapsedMs < 2_000, 'Connection timeout exceeded the fixture budget')
      assert.equal(report.requests.length, before.requests)
      assert.equal(report.dnsLookups.length, before.dns)
      return { error, elapsedMs, connectBudgetMs: 80, tunnel }
    })
    await test('PAC-HTTPS-proxy-and-supplier-verified-TLS-no-local-target-DNS', async () => {
      const before = counts()
      const metadata = await fetchJson(target('secure'))
      assert.equal(report.dnsLookups.length, before.dns)
      assert.equal(report.osDnsLookups.length, before.osDns)
      assert.deepEqual(
        report.tunnels.slice(before.tunnels).map((entry) => [entry.proxy, entry.kind, entry.status]),
        [['verified-https', 'https', 200]],
      )
      assert.equal(metadata.actualRoute, 'proxy')
      return { metadata, tunnels: report.tunnels.slice(before.tunnels) }
    })
    await test('PAC-all-proxies-failed-no-implicit-DIRECT', async () => {
      const before = counts()
      const error = await rejectRequest(policy.fetch(target('all-bad')))
      assert.equal(error.messageKey, 'network_proxy_unreachable')
      assert.equal(report.requests.length, before.requests)
      assert.equal(report.dnsLookups.length, before.dns)
      return { error, tunnels: report.tunnels.slice(before.tunnels) }
    })
    await test('PAC-407-stops-before-DIRECT-candidate', async () => {
      const before = counts()
      const error = await rejectRequest(policy.fetch(target('auth')))
      assert.equal(error.messageKey, 'network_proxy_authentication')
      assert.equal(report.requests.length, before.requests)
      assert.equal(report.dnsLookups.length, before.dns)
      assert.equal(report.tunnels.length - before.tunnels, 1)
      return { error, actualDirective: report.proxyResolutions.at(-1).directive }
    })
    await test('PAC-unsupported-SOCKS-explicit-error-no-silent-direct', async () => {
      const before = counts()
      const error = await rejectRequest(policy.fetch(target('unsupported')))
      assert.equal(error.messageKey, 'network_unsupported_proxy')
      assert.equal(report.requests.length, before.requests)
      assert.equal(report.tunnels.length, before.tunnels)
      assert.equal(report.dnsLookups.length, before.dns)
      return { error, actualDirective: report.proxyResolutions.at(-1).directive }
    })
    await test('PAC-DIRECT-FakeIP-rejected-before-socket', async () => {
      const before = counts()
      const error = await rejectRequest(policy.fetch(target('fake')))
      assert.equal(error.messageKey, 'network_fake_ip')
      assert.equal(report.requests.length, before.requests)
      assert.equal(report.socketConnections.length, before.sockets)
      return { error, lookup: report.dnsLookups.at(-1) }
    })
    await test('after-complete-HTTP-POST-loss-never-switches-PAC-candidate', async () => {
      const before = counts()
      const error = await rejectRequest(
        policy.fetch(target('after-http', '/drop-after-submit'), {
          method: 'POST',
          body: '{"task":"do-not-resubmit"}',
        }),
      )
      await new Promise((resolve) => setTimeout(resolve, 100))
      const requests = report.requests.slice(before.requests)
      assert.equal(requests.length, 1)
      assert.equal(requests[0].body, '{"task":"do-not-resubmit"}')
      assert.deepEqual(
        report.tunnels.slice(before.tunnels).map((entry) => entry.proxy),
        ['good-http'],
      )
      assert.equal(report.dnsLookups.length, before.dns)
      return { error, requests, tunnels: report.tunnels.slice(before.tunnels) }
    })
    await test('partial-SSE-loss-never-switches-PAC-or-repeats-submit', async () => {
      const before = counts()
      const response = await policy.fetch(target('sse', '/sse-drop'), { method: 'POST', body: '{"stream":true}' })
      const reader = response.body.getReader()
      const first = new TextDecoder().decode((await reader.read()).value)
      assert.ok(first.includes('"delta":"first"'))
      heldResponses.get('/sse-drop').destroy()
      const error = await rejectRequest(reader.read())
      await new Promise((resolve) => setTimeout(resolve, 100))
      assert.equal(report.requests.length - before.requests, 1)
      assert.deepEqual(
        report.tunnels.slice(before.tunnels).map((entry) => entry.proxy),
        ['good-http'],
      )
      assert.equal(report.dnsLookups.length, before.dns)
      return { firstChunk: first, error, metadata: production.networkResponseMetadata(response), submissions: 1 }
    })
    await test('actual-PAC-active-SSE-user-cancel-closes-socket-without-resubmit', async () => {
      const before = counts()
      const controller = new AbortController()
      const response = await policy.fetch(target('cancel-stream', '/cancel-stream'), {
        method: 'POST',
        body: '{"task":"cancel-fixture","stream":true}',
        signal: controller.signal,
      })
      const reader = response.body.getReader()
      const first = new TextDecoder().decode((await reader.read()).value)
      assert.ok(first.includes('"delta":"first"'))
      const request = report.requests.at(-1)
      const pending = rejectRequest(reader.read())
      const cancelledAt = Date.now()
      controller.abort()
      const error = await pending
      await wait(() => request.closed, 'cancelled supplier SSE socket released')
      assert.equal(error.messageKey, 'network_cancelled')
      assert.equal(report.requests.length - before.requests, 1)
      assert.equal(report.dnsLookups.length, before.dns)
      assert.deepEqual(
        report.tunnels.slice(before.tunnels).map((entry) => entry.proxy),
        ['good-http'],
      )
      return { firstChunk: first, error, cancellationLatencyMs: Date.now() - cancelledAt, submissions: 1, request }
    })
    await test('untrusted-TLS-not-disabled-no-next-PAC-candidate', async () => {
      const before = counts()
      const untrusted = makePolicy({ tlsCa: undefined })
      const error = await rejectRequest(
        untrusted.fetch(target('bad-tls'), { method: 'POST', body: 'no-write-on-untrusted-TLS' }),
      )
      assert.equal(error.messageKey, 'network_tls')
      assert.equal(report.requests.length, before.requests)
      assert.deepEqual(
        report.tunnels.slice(before.tunnels).map((entry) => entry.proxy),
        ['good-http'],
      )
      return { error, supplierRequests: 0, tunnels: report.tunnels.slice(before.tunnels) }
    })
    await test('PAC-SDK-agent-same-route-and-unchanged-request', async () => {
      const before = counts()
      const lease = policy.createNodeHttpsAgent(target('sdk', '/node-agent'))
      try {
        const body = await new Promise((resolve, reject) => {
          const request = https.request(
            target('sdk', '/node-agent'),
            {
              method: 'PUT',
              agent: lease.agent,
              headers: { 'x-fixture-signature': 'fixture-only' },
            },
            (response) => {
              const parts = []
              response.on('data', (part) => parts.push(part))
              response.once('end', () => resolve(Buffer.concat(parts).toString()))
              response.once('error', reject)
            },
          )
          request.once('error', reject)
          request.end('unchanged-fixture-body')
        })
        assert.ok(JSON.parse(body).data)
        assert.equal(report.requests.length - before.requests, 1)
        assert.equal(report.requests.at(-1).method, 'PUT')
        assert.equal(report.requests.at(-1).body, 'unchanged-fixture-body')
        assert.equal(report.dnsLookups.length, before.dns)
        assert.deepEqual(
          report.tunnels.slice(before.tunnels).map((entry) => entry.proxy),
          ['good-http'],
        )
        return { request: report.requests.at(-1), tunnels: report.tunnels.slice(before.tunnels) }
      } finally {
        lease.dispose()
      }
    })
    await test('real-save-revision-keeps-active-SSE-new-request-uses-new-route', async () => {
      const before = counts()
      const response = await policy.fetch(target('stream', '/stream-save'), {
        method: 'POST',
        body: '{"task":"isolated-task","stream":true}',
      })
      const reader = response.body.getReader()
      const first = new TextDecoder().decode((await reader.read()).value)
      assert.ok(first.includes('isolated-task'))
      const originalMetadata = production.networkResponseMetadata(response)
      assert.equal(originalMetadata.networkRevision, 0)
      const saved = await service.save({
        mode: 'manual',
        expectedRevision: 0,
        manualProxy: { protocol: 'https', host: '127.0.0.1', port: secure, authEnabled: false },
      })
      assert.equal(saved.revision, 1)
      assert.equal(heldResponses.get('/stream-save').destroyed, false)
      const nextMetadata = await fetchJson(target('stream', '/after-save'))
      assert.equal(nextMetadata.networkRevision, 1)
      assert.equal(report.tunnels.at(-1).proxy, 'verified-https')
      assert.equal(heldResponses.get('/stream-save').destroyed, false)
      heldResponses.get('/stream-save').end('data: {"task_id":"isolated-task","delta":"last"}\n\ndata: [DONE]\n\n')
      let remaining = ''
      while (true) {
        const next = await reader.read()
        if (next.done) break
        remaining += new TextDecoder().decode(next.value)
      }
      assert.ok(remaining.includes('[DONE]') && remaining.includes('isolated-task'))
      assert.deepEqual(production.networkResponseMetadata(response), originalMetadata)
      const streamRequests = report.requests.slice(before.requests).filter((entry) => entry.path === '/stream-save')
      assert.equal(streamRequests.length, 1)
      assert.equal(JSON.parse(streamRequests[0].body).task, 'isolated-task')
      assert.equal(JSON.parse(fs.readFileSync(stateFile, 'utf8')).unrelated, 'preserved-fixture-sentinel')
      // A fresh service reads the isolated published configuration, not a mock variable.
      const restarted = new production.NetworkConfigurationService({
        dataStore: {
          read: async () => JSON.parse(fs.readFileSync(stateFile, 'utf8')),
          transact: () => assert.fail('Read-only restart'),
        },
      })
      assert.equal((await restarted.read()).revision, 1)
      const system = await service.save({ mode: 'system', expectedRevision: 1 })
      assert.equal(system.revision, 2)
      const newPacMetadata = await fetchJson(target('alternate', '/after-system-save'))
      assert.equal(newPacMetadata.networkRevision, 2)
      assert.equal(report.tunnels.at(-1).proxy, 'alternate-http')
      return {
        firstChunk: first,
        remaining,
        originalMetadata,
        saved,
        nextMetadata,
        newPacMetadata,
        streamSubmissions: 1,
      }
    })
    await test('controlled-network-only-no-secret-or-profile-access', async () => {
      assert.ok(report.socketConnections.length > 0)
      assert.ok(
        report.socketConnections.every(
          (entry) => !entry.blocked && loopbacks.has(entry.host) && allowedPorts.has(entry.port),
        ),
      )
      assert.equal(report.osDnsLookups.length, 0)
      assert.ok(report.requests.every((entry) => !entry.proxyCredentialAtSupplier))
      assert.ok(report.tunnels.every((entry) => hosts.some((host) => entry.authority === `${host}:${providerPort}`)))
      assert.equal(report.session.storagePath, null)
      return {
        socketCount: report.socketConnections.length,
        osDnsCalls: 0,
        actualPacResolutionCount: report.proxyResolutions.length,
        fixtureDataStore: stateFile,
        credentialStore: 'not-created',
        defaultSessionProxyMutation: 'not-performed',
        systemProxyMutation: 'not-performed',
      }
    })
    report.status = report.checks.some((entry) => entry.status === 'Failed') ? 'Failed' : 'Passed'
  } catch (error) {
    report.status = 'Blocked'
    report.error = String(error?.stack || error)
  } finally {
    currentCase = 'cleanup'
    try {
      for (const response of heldResponses.values()) if (!response.destroyed) response.destroy()
      await Promise.all(policies.map((policy) => policy.dispose()))
      if (outbound) await outbound.closeAllConnections()
      for (const socket of sockets) socket.destroy()
      await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))))
      await wait(() => sockets.size === 0, 'all fixture sockets released')
      report.cleanup = 'Passed'
      report.liveSocketsAtEnd = sockets.size
    } catch (error) {
      report.cleanup = 'Failed'
      report.cleanupError = String(error?.stack || error)
      report.status = 'Failed'
    }
    if (oldConnect) net.Socket.prototype.connect = oldConnect
    if (oldLookup) dns.lookup = oldLookup
    report.finishedAt = new Date().toISOString()
    persist()
    console.log(`${report.status}: ${config.reportPath}`)
    app.exit(report.status === 'Passed' ? 0 : 1)
  }
}

module.exports = { run }
