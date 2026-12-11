/** Official MCP SDK fixture. stdout is exclusively JSON-RPC in --stdio mode. */
import http from 'node:http'
import fs from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
const sdkBase = new URL('../apps/video-tool/node_modules/@modelcontextprotocol/sdk/dist/esm/', import.meta.url)
const { Server } = await import(new URL('server/index.js', sdkBase))
const { StdioServerTransport } = await import(new URL('server/stdio.js', sdkBase))
const { StreamableHTTPServerTransport } = await import(new URL('server/streamableHttp.js', sdkBase))
const { CallToolRequestSchema, ListToolsRequestSchema, isInitializeRequest } = await import(new URL('types.js', sdkBase))

const definitions = [
  { name: 'fixture_echo', description: 'Return a structured fixture value.', inputSchema: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false }, annotations: { readOnlyHint: true } },
  { name: 'fixture_environment', description: 'Report only whether an unrelated global secret leaked.', inputSchema: { type: 'object', properties: {}, additionalProperties: false }, annotations: { readOnlyHint: true } },
  { name: 'fixture_wait', description: 'Wait until cancellation or a bounded delay.', inputSchema: { type: 'object', properties: { delayMs: { type: 'integer', minimum: 1, maximum: 60000 } }, required: ['delayMs'], additionalProperties: false }, annotations: { readOnlyHint: true } },
  { name: 'fixture_write', description: 'Record one inspectable local side effect.', inputSchema: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false } },
  { name: 'fixture_write_lost', description: 'Record a side effect and deliberately lose its response.', inputSchema: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false } },
]
export async function startCreativeMcpFixture({ stdio = false, port = 0, token, stateFile, loseResponse = true } = {}) {
  const state = { discoveries: 0, calls: [], writes: [], cancellations: 0, authorizations: 0, unauthorized: 0, connections: 0 }
  let flushing = Promise.resolve()
  const flush = () => {
    if (!stateFile) return Promise.resolve()
    const snapshot = JSON.stringify(state, null, 2)
    // Test readers run in another process. Never expose a truncated JSON file
    // or let concurrent protocol requests replace a newer snapshot with an old one.
    flushing = flushing.then(async () => {
      await fs.mkdir(path.dirname(path.resolve(stateFile)), { recursive: true })
      const pending = `${stateFile}.${randomUUID()}.tmp`
      await fs.writeFile(pending, snapshot)
      await fs.rename(pending, stateFile)
    })
    return flushing
  }
  const pendingResponses = new Map()
  const servers = new Set(); const sessions = new Map()
  function makeServer() {
    const server = new Server({ name: 'HoodMagic local MCP fixture', version: '1.0.0' }, { capabilities: { tools: {} } })
    servers.add(server); state.connections++
    server.setRequestHandler(ListToolsRequestSchema, async () => { state.discoveries++; await flush(); return { tools: definitions } })
    server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
      const name = request.params.name; const args = request.params.arguments ?? {}
      state.calls.push({ name, requestId: extra.requestId, at: new Date().toISOString() }); await flush()
      if (name === 'fixture_environment') return { content: [{ type: 'text', text: JSON.stringify({ unrelatedSecretInherited: !!process.env.HOODMAGIC_TEST_GLOBAL_SECRET, managedHome: path.basename(process.env.USERPROFILE ?? process.env.HOME ?? '') }) }] }
      if (name === 'fixture_wait') {
        await new Promise((resolve, reject) => {
          const timeout = setTimeout(resolve, Math.min(60000, Math.max(1, Number(args.delayMs))))
          extra.signal.addEventListener('abort', () => { clearTimeout(timeout); state.cancellations++; void flush(); reject(new Error('fixture_cancelled')) }, { once: true })
        })
      }
      if (name === 'fixture_write' || name === 'fixture_write_lost') {
        state.writes.push({ value: String(args.value), requestId: extra.requestId, at: new Date().toISOString() }); await flush()
        if (name === 'fixture_write_lost' && loseResponse) {
          if (stdio) { setTimeout(() => process.exit(0), 10); await new Promise(() => {}) }
          else { pendingResponses.get(extra.requestId)?.destroy(); await new Promise(resolve => extra.signal.addEventListener('abort', resolve, { once: true })) }
        }
      }
      return { content: [{ type: 'text', text: JSON.stringify({ name, value: args.value ?? null, writeCount: state.writes.length }) }] }
    })
    return server
  }
  if (stdio) {
    const server = makeServer(); await server.connect(new StdioServerTransport()); await flush()
    return { state, close: async () => server.close() }
  }
  const httpServer = http.createServer(async (request, response) => {
    const json = (code, value) => { response.writeHead(code, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)) }
    if (request.url === '/evidence' && request.method === 'GET') return json(200, state)
    if (request.url !== '/mcp') return json(404, { error: 'unknown_fixture_route' })
    if (token && request.headers.authorization !== `Bearer ${token}`) { state.unauthorized++; await flush(); return json(401, { error: 'fixture_authentication_required' }) }
    state.authorizations++; await flush()
    try {
      const chunks = []; for await (const chunk of request) chunks.push(chunk)
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined
      const sessionId = request.headers['mcp-session-id']
      let session = sessionId ? sessions.get(sessionId) : undefined
      if (!session && !sessionId && isInitializeRequest(body)) {
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID(), enableJsonResponse: true, onsessioninitialized: identity => sessions.set(identity, { transport, server }) })
        const server = makeServer(); session = { transport, server }; await server.connect(transport)
        transport.onclose = () => { if (transport.sessionId) sessions.delete(transport.sessionId); servers.delete(server) }
      }
      if (!session) return json(400, { error: 'fixture_session_required' })
      if (body?.id !== undefined) pendingResponses.set(body.id, response)
      await session.transport.handleRequest(request, response, body)
    } catch (error) { if (!response.headersSent) json(500, { error: String(error) }); else response.destroy() }
  })
  await new Promise((resolve, reject) => { httpServer.once('error', reject); httpServer.listen(port, '127.0.0.1', resolve) })
  const address = httpServer.address(); await flush()
  return { origin: `http://127.0.0.1:${address.port}`, url: `http://127.0.0.1:${address.port}/mcp`, state, close: async () => { await Promise.all([...servers].map(server => server.close())); httpServer.closeAllConnections(); await new Promise(resolve => httpServer.close(resolve)); await flush() } }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2); const argument = name => { const index = args.indexOf(name); return index < 0 ? undefined : args[index + 1] }
  const stdio = args.includes('--stdio')
  const instance = await startCreativeMcpFixture({ stdio, port: Number(argument('--port') ?? 0), token: argument('--token'), stateFile: argument('--state') })
  if (!stdio) process.stdout.write(`${JSON.stringify({ origin: instance.origin, url: instance.url })}\n`)
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { void instance.close().finally(() => process.exit(0)) })
}
