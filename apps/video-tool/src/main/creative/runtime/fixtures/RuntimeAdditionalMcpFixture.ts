/** Test-only real official-SDK loopback server, with bounded large tool schemas.
 * It is explicitly configured by the isolated acceptance profile only. */
import { randomUUID } from 'node:crypto'
import { createServer, type ServerResponse } from 'node:http'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { CallToolRequestSchema, ListToolsRequestSchema, isInitializeRequest } from '@modelcontextprotocol/sdk/types.js'

export async function startAdditionalBudgetMcpFixture() {
  const parameters = (padding: number) => ({ type: 'object' as const, properties: { nested: { type: 'object', properties: { value: { type: 'string', minLength: 3, maxLength: 97, pattern: '^[a-z]+$', description: 'complete-schema-constraint-'.repeat(padding) } }, required: ['value'], additionalProperties: false } }, required: ['nested'], additionalProperties: false })
  const definitions = [...Array.from({ length: 150 }, (_, index) => ({ name: `budget_bulk_${String(index).padStart(3, '0')}`, description: 'Already authorized local catalog item', inputSchema: parameters(90), annotations: { readOnlyHint: true } })), { name: 'budget_single_oversized', description: 'One complete schema which alone exceeds the conservative request admission', inputSchema: parameters(10000), annotations: { readOnlyHint: true } }]
  const state = { discoveries: 0, calls: [] as { name: string; requestId: unknown }[] }
  const servers = new Set<Server>(), sessions = new Map<string, { server: Server; transport: StreamableHTTPServerTransport }>()
  const http = createServer(async (request, response: ServerResponse) => {
    try {
      if (request.url !== '/mcp') { response.writeHead(404); response.end(); return }
      const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk))
      const body: unknown = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined
      const sessionId = request.headers['mcp-session-id']
      let session = typeof sessionId === 'string' ? sessions.get(sessionId) : undefined
      if (!session && !sessionId && isInitializeRequest(body)) {
        const server = new Server({ name: 'HoodMagic isolated existing-local-fixture budget catalog', version: '1.0.0' }, { capabilities: { tools: {} } })
        servers.add(server)
        server.setRequestHandler(ListToolsRequestSchema, async () => { state.discoveries++; return { tools: definitions } })
        server.setRequestHandler(CallToolRequestSchema, async (call, extra) => { state.calls.push({ name: call.params.name, requestId: extra.requestId }); return { content: [{ type: 'text', text: 'Known local read only.' }] } })
        const transport: StreamableHTTPServerTransport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID(), enableJsonResponse: true, onsessioninitialized: (id): void => { sessions.set(id, { server, transport }) } })
        session = { server, transport }; await server.connect(transport)
        transport.onclose = () => { if (transport.sessionId) sessions.delete(transport.sessionId); servers.delete(server) }
      }
      if (!session) { response.writeHead(400); response.end('local_fixture_session_required'); return }
      await session.transport.handleRequest(request, response, body)
    } catch (error) { if (!response.headersSent) { response.writeHead(500); response.end(String(error)) } else response.destroy() }
  })
  await new Promise<void>((done, reject) => { http.once('error', reject); http.listen(0, '127.0.0.1', done) })
  const address = http.address(); if (!address || typeof address === 'string') throw Error('additional_budget_mcp_address_missing')
  return { url: `http://127.0.0.1:${address.port}/mcp`, definitions, state, async close() { await Promise.all([...servers].map(server => server.close())); http.closeAllConnections(); await new Promise<void>(done => http.close(() => done())) } }
}
