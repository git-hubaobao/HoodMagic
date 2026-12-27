import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { CallToolRequestSchema, ErrorCode, GetPromptRequestSchema, ListPromptsRequestSchema, ListResourcesRequestSchema, ListResourceTemplatesRequestSchema, ListToolsRequestSchema, McpError, ReadResourceRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import type { CreativeRecord } from '../../shared/creative/contracts'
import type { CreativeToolDescriptor } from '../../shared/creative/tools'
import type { NativeMcpClient, NativeMcpClientBinding, NativeMcpClientCreated, NativeMcpRequest, NativeMcpStatus } from '../../shared/nativeTools/mcp'
import { NATIVE_TOOL_CONTRACT_VERSION, nativeDiagnosticSchema } from '../../shared/nativeTools/contracts'
import type { CredentialStore } from '../credentials/credentialStore'
import type { CreativeProjectService } from '../creative/CreativeProjectService'
import { KnownToolRejectionError } from '../creative/CreativeToolRejection'
import { nativeReceiptSchema } from '../creative/tools/NativeToolProjection'
import { NATIVE_MCP_MODULES, nativeModuleGuide } from './NativeMcpGuides'

export type NativeMcpBusinessPort = Readonly<{
  catalog: (binding: NativeMcpClientBinding) => readonly CreativeToolDescriptor[] | Promise<readonly CreativeToolDescriptor[]>
  execute: (binding: NativeMcpClientBinding, input: Readonly<{ operationId: string; name: string; args: unknown }>) => Promise<unknown>
  inspect: (binding: NativeMcpClientBinding, operationId: string) => Promise<unknown>
  context: (binding: NativeMcpClientBinding) => Promise<unknown>
}>
type ClientValue = Record<string, unknown> & { kind: 'native_mcp_client'; name: string; projectId: string; sessionId: string; credentialId: string; revoked: boolean }
type Connection = { binding: NativeMcpClientBinding; server: Server; transport: StreamableHTTPServerTransport }
const SETTINGS_ID = 'native-mcp-settings'
const CLIENT_PREFIX = 'native-mcp-client-'
const clientPattern = /^native-mcp-client-[0-9a-f]{32}$/
function clientRecord(record: CreativeRecord | undefined): record is CreativeRecord<ClientValue> {
  return !!record && typeof record.value.name === 'string' && record.kind === 'operation' && clientPattern.test(record.id) && record.value.kind === 'native_mcp_client'
    && !!record.projectId && record.projectId === record.value.projectId && record.value.credentialId === record.id + ':credential'
    && typeof record.value.sessionId === 'string' && !!record.value.sessionId && typeof record.value.revoked === 'boolean'
}
function sameBinding(a: NativeMcpClientBinding, b: NativeMcpClientBinding) {
  return a.clientId === b.clientId && a.projectId === b.projectId && a.sessionId === b.sessionId && a.revision === b.revision
}
const PROTOCOL = '2025-11-25' as const
// Fetch blocks these ports even on loopback. Windows can return one for port 0;
// never advertise an endpoint that the official SDK's fetch cannot access.
const fetchBlockedPorts = new Set([1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080])
const tokenPattern = /^[A-Za-z0-9_-]{16,128}$/
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const validOperationToken = (value: unknown): value is string => typeof value === 'string' && tokenPattern.test(value)
const nativeOperationId = (clientId: string, token: string) => `native-mcp:${digest(JSON.stringify([clientId, token]))}`
const equalSecret = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest())
const responseError = (res: ServerResponse, status: number) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify({ error: status === 401 ? 'unauthorized' : status === 403 ? 'forbidden' : status === 404 ? 'not_found' : 'invalid_request' })) }
const originalOperationSchema = {
  type: 'object', properties: {
    operationId: { type: 'string', minLength: 1 }, state: { enum: ['not_recorded', 'executing', 'completed', 'rejected', 'reconciliation_required', 'outcome_unknown'] },
    receipt: { anyOf: [nativeReceiptSchema, { type: 'null' }] }, rejectionCode: { anyOf: [{ type: 'string' }, { type: 'null' }] }, diagnostics: { type: 'array', items: nativeDiagnosticSchema },
  }, required: ['operationId', 'state'], additionalProperties: false,
} as const

/** Transport adapter only. All native admission, journals, permissions and effects belong to the injected Main port. */
export class LocalNativeMcpService {
  private http: HttpServer | undefined
  private boundPort: number | undefined
  private connections = new Map<string, Connection>()
  private pendingConnections = new Set<Connection>()
  private controls: Promise<unknown> = Promise.resolve()
  private bindError: 'bind_failed' | undefined
  constructor(private d: Readonly<{ projects: CreativeProjectService; credentials: Pick<CredentialStore, 'get' | 'set' | 'delete'>; port: NativeMcpBusinessPort }>) {}

  async initialize(): Promise<void> {
    const settings = await this.d.projects.get('operation', SETTINGS_ID)
    if (settings?.value.enabled === true) {
      try { await this.start(Number(settings.value.port)) }
      catch { this.bindError = 'bind_failed' }
    }
  }
  async request(input: NativeMcpRequest): Promise<unknown> {
    if (input.type === 'localMcpStatus') return this.status()
    if (input.type === 'localMcpInspect') {
      if (!['localMcpConfigure', 'localMcpCreateClient', 'localMcpRevokeClient'].includes(input.request?.type)) throw new Error('Invalid local MCP operation inspection.')
      const original = input.request, receipt = await this.d.projects.replay(original.operationId, original)
      if (!receipt) return { state: 'not_found', operationId: original.operationId }
      if (original.type !== 'localMcpCreateClient') return { state: 'committed', operationId: original.operationId, status: await this.status() }
      const status = await this.status()
      const created = await this.recoverClient(receipt.result, original.projectId)
      return { state: 'committed', operationId: original.operationId, status, ...(created ? { created } : {}) }
    }
    const action = this.controls.catch(() => undefined).then(async () => {
      if (input.type === 'localMcpConfigure') return this.configure(input)
      if (input.type === 'localMcpCreateClient') return this.createClient(input)
      return this.revokeClient(input)
    })
    this.controls = action
    return action
  }
  private endpoint() { return this.boundPort ? { endpoint: 'http://127.0.0.1:' + this.boundPort + '/mcp' } : {} }
  async status(): Promise<NativeMcpStatus> {
    const config = await this.d.projects.get('operation', SETTINGS_ID)
    const clients = (await this.d.projects.list('operation')).filter(clientRecord)
    return { enabled: config?.value.enabled === true, listening: !!this.http?.listening, revision: config?.revision ?? 0, port: Number(config?.value.port ?? 32177), ...this.endpoint(), ...(this.bindError ? { error: this.bindError } : {}), protocolVersion: PROTOCOL, authentication: 'hoodmagic-local-token', clients: clients.map(record => this.clientProjection(record.id, record.revision, record.value)) }
  }
  private clientProjection(id: string, revision: number, value: ClientValue): NativeMcpClient {
    return { clientId: id, revision, name: value.name, projectId: value.projectId, sessionId: value.sessionId, revoked: value.revoked, connectedSessions: [...this.connections.values()].filter(connection => connection.binding.clientId === id).length }
  }
  private async configure(input: Extract<NativeMcpRequest, { type: 'localMcpConfigure' }>): Promise<NativeMcpStatus> {
    if (typeof input.enabled !== 'boolean' || !Number.isSafeInteger(input.port) || input.port < 0 || input.port > 65535 || input.port > 0 && input.port < 1024 || fetchBlockedPorts.has(input.port) || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) throw new Error('Invalid local MCP configuration.')
    const previous = await this.d.projects.replay(input.operationId, input)
    if (!previous) {
      const config = await this.d.projects.get('operation', SETTINGS_ID)
      if ((config?.revision ?? 0) !== input.expectedRevision) throw new Error('The local MCP configuration changed. Read it again before saving.')
      // Bind first so address conflicts never persist a false listening state.
      await this.close()
      this.bindError = undefined
      if (input.enabled) {
        try { await this.start(input.port) }
        catch { this.bindError = 'bind_failed'; return this.status() }
      }
      try { await this.d.projects.commit(input.operationId, input, [{ kind: 'operation', id: SETTINGS_ID, expectedRevision: input.expectedRevision, value: { kind: 'native_mcp_settings', enabled: input.enabled, port: input.port } }], { configured: true }) }
      catch (error) { await this.close(); throw error }
    } else {
      const current = await this.d.projects.get('operation', SETTINGS_ID)
      if (current?.value.enabled === true && !this.http?.listening) {
        try { await this.start(Number(current.value.port)); this.bindError = undefined }
        catch { this.bindError = 'bind_failed' }
      }
    }
    return this.status()
  }
  private async createClient(input: Extract<NativeMcpRequest, { type: 'localMcpCreateClient' }>): Promise<NativeMcpClientCreated> {
    if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 200 || typeof input.operationId !== 'string' || !input.operationId) throw new Error('A client name and operation identity are required.')
    await this.d.projects.requireProject(input.projectId)
    const prior = await this.d.projects.replay(input.operationId, input)
    let result = prior?.result
    if (!prior) {
      const prepared = await this.d.projects.createSession({ operationId: `${input.operationId}:session`, projectId: input.projectId, title: `MCP · ${input.name.trim()}` }) as { result?: { sessionId: string }; sessionId?: string }
      const sessionId = prepared.result?.sessionId ?? prepared.sessionId
      if (!sessionId) throw new Error('The local MCP conversation could not be prepared.')
      // Operation IDs are local to a profile. The session is Main-issued and stable across retries.
      const clientId = CLIENT_PREFIX + digest(JSON.stringify([input.projectId, sessionId, input.operationId])).slice(0, 32)
      const credentialId = `${clientId}:credential`
      // Immutable staged credential: a lost commit acknowledgement does not overwrite a live binding.
      if (!await this.d.credentials.get(credentialId)) await this.d.credentials.set(credentialId, `${clientId}.${randomBytes(32).toString('base64url')}`)
      result = await this.d.projects.commit(input.operationId, input, [{ kind: 'operation', id: clientId, projectId: input.projectId, expectedRevision: 0, value: { kind: 'native_mcp_client', name: input.name.trim(), projectId: input.projectId, sessionId, credentialId, revoked: false } }], { clientId })
    }
    const created = await this.recoverClient(result, input.projectId)
    if (!created) throw new Error('This client is unavailable or revoked. Create a new client explicitly.')
    return created
  }
  private async recoverClient(result: unknown, projectId: string): Promise<NativeMcpClientCreated | undefined> {
    // Read the committed identity, including grants issued before project-scoped IDs.
    const clientId = (result as { clientId?: unknown } | null)?.clientId
    if (typeof clientId !== 'string' || !clientPattern.test(clientId)) return undefined
    const token = await this.d.credentials.get(clientId + ':credential')
    if (!token?.startsWith(clientId + '.')) return undefined
    const record = await this.liveGrant(clientId)
    if (!record || record.projectId !== projectId) return undefined
    return { client: this.clientProjection(clientId, record.revision, record.value), token, ...this.endpoint() }
  }
  private async revokeClient(input: Extract<NativeMcpRequest, { type: 'localMcpRevokeClient' }>): Promise<NativeMcpStatus> {
    const replay = await this.d.projects.replay(input.operationId, input)
    if (!replay) {
      const record = await this.d.projects.get<ClientValue>('operation', input.id)
      if (!clientRecord(record) || record.revision !== input.expectedRevision) throw new Error('The local MCP client changed. Read it before revoking.')
      await this.d.projects.commit(input.operationId, input, [{ kind: 'operation', id: record.id, projectId: record.projectId, expectedRevision: record.revision, value: { ...record.value, revoked: true } }], { clientId: record.id, revoked: true })
    }
    // Current and future requests recheck the persistent binding before every operation.
    const affected = [...this.connections.values(), ...this.pendingConnections].filter(connection => connection.binding.clientId === input.id)
    await Promise.allSettled(affected.map(async connection => {
      this.pendingConnections.delete(connection)
      if (connection.transport.sessionId) this.connections.delete(connection.transport.sessionId)
      await connection.server.close()
    }))
    return this.status()
  }
  private async start(port: number): Promise<void> {
    if (this.http?.listening) return
    if (fetchBlockedPorts.has(port)) throw new Error('The local MCP port is blocked by Fetch.')
    const server = createServer((req, res) => { void this.handleHttp(req, res).catch(() => { if (!res.headersSent) responseError(res, 400); else res.end() }) })
    server.requestTimeout = 30_000
    server.headersTimeout = 10_000
    for (let attempt = 0; attempt < 16; attempt++) {
      await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolve() }) })
      const address = server.address()
      const bound = address && typeof address === 'object' ? address.port : undefined
      if (bound && !fetchBlockedPorts.has(bound)) { this.http = server; this.boundPort = bound; return }
      await new Promise<void>(resolve => server.close(() => resolve()))
      if (port !== 0) break
    }
    throw new Error('A Fetch-compatible local MCP port could not be bound.')
  }
  async close(): Promise<void> {
    const server = this.http; this.http = undefined; this.boundPort = undefined
    const connections = [...new Set([...this.connections.values(), ...this.pendingConnections])]
    this.connections.clear(); this.pendingConnections.clear()
    await Promise.allSettled(connections.map(connection => connection.server.close()))
    if (server) await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() })
  }
  private async liveGrant(clientId: string): Promise<CreativeRecord<ClientValue> | undefined> {
    const record = await this.d.projects.get('operation', clientId)
    // Grants are immutable: the only supported mutation is revocation, never rebinding.
    if (!clientRecord(record) || record.id !== clientId || record.value.revoked || record.revision !== 1) return undefined
    const { projectId, sessionId, expiresAt } = record.value
    // Existing grants have no deadline. Fail closed for an invalid or elapsed persisted deadline.
    if (expiresAt !== undefined) {
      const deadline = typeof expiresAt === 'string' ? Date.parse(expiresAt) : expiresAt
      if (typeof deadline !== 'number' || !Number.isFinite(deadline) || deadline <= Date.now()) return undefined
    }
    const project = await this.d.projects.requireProject(projectId).catch(() => undefined)
    if (project?.id !== projectId) return undefined
    const session = await this.d.projects.get('session', sessionId)
    if (!session || session.id !== sessionId || session.projectId !== projectId || session.value.role !== 'primary'
      || session.value.lifecycle !== undefined && session.value.lifecycle !== 'active') return undefined
    return record
  }
  private async binding(clientId: string, expected?: NativeMcpClientBinding): Promise<NativeMcpClientBinding> {
    const record = await this.liveGrant(clientId).catch(() => undefined)
    if (record) {
      const binding = { clientId, projectId: record.value.projectId, sessionId: record.value.sessionId, revision: record.revision }
      if (!expected || sameBinding(expected, binding)) return binding
    }
    throw new McpError(ErrorCode.InvalidRequest, 'The local client grant or bound conversation is unavailable.')
  }
  private async authenticate(req: IncomingMessage): Promise<NativeMcpClientBinding | undefined> {
    const header = req.headers.authorization
    if (typeof header !== 'string' || !header.startsWith('Bearer ') || header.length > 1024) return undefined
    const token = header.slice(7), dot = token.indexOf('.'), clientId = token.slice(0, dot)
    if (dot < 0 || !clientPattern.test(clientId)) return undefined
    const secret = await this.d.credentials.get(clientId + ':credential')
    if (!secret || !equalSecret(secret, token)) return undefined
    try { return await this.binding(clientId) } catch { return undefined }
  }
  private async handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Literal IPv4 host/port and same-origin browser access only. Missing Origin is permitted for native clients.
    if (!this.boundPort || req.headers.host !== `127.0.0.1:${this.boundPort}` || req.headers.origin !== undefined && req.headers.origin !== `http://127.0.0.1:${this.boundPort}`) return responseError(res, 403)
    if (req.url !== '/mcp') return responseError(res, 404)
    if (!['POST', 'GET', 'DELETE'].includes(req.method ?? '')) return responseError(res, 400)
    const binding = await this.authenticate(req)
    if (!binding) return responseError(res, 401)
    const sessionId = req.headers['mcp-session-id']
    if (Array.isArray(sessionId)) return responseError(res, 400)
    if (sessionId) {
      const existing = this.connections.get(sessionId)
      if (!existing || !sameBinding(existing.binding, binding)) return responseError(res, 404)
      return existing.transport.handleRequest(req, res)
    }
    if (req.method !== 'POST') return responseError(res, 400)
    const connections = [...this.connections.values(), ...this.pendingConnections]
    if (connections.length >= 64 || connections.filter(connection => connection.binding.clientId === binding.clientId).length >= 8) return responseError(res, 400)
    const server = this.protocolServer(binding)
    let connection: Connection
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: randomUUID, enableJsonResponse: true, maxRequestBodySize: 1024 * 1024, onsessioninitialized: session => { if (this.pendingConnections.delete(connection)) this.connections.set(session, connection) }, onsessionclosed: session => { this.connections.delete(session) } })
    connection = { binding, server, transport }
    this.pendingConnections.add(connection)
    transport.onclose = () => { this.pendingConnections.delete(connection); if (transport.sessionId) this.connections.delete(transport.sessionId) }
    await server.connect(transport)
    try { await transport.handleRequest(req, res) }
    finally { if (!transport.sessionId) { this.pendingConnections.delete(connection); await server.close() } }
  }
  private protocolServer(expected: NativeMcpClientBinding): Server {
    const { clientId } = expected
    const server = new Server({ name: 'HoodMagic native tools', version: '1.0.1' }, { capabilities: { tools: {}, resources: {}, prompts: {} }, instructions: 'This connection has an App-authorized project and independent conversation. Write tools require _meta["hoodmagic/operationToken"]. Use mcp_operation_read to inspect the original identity after disconnect or timeout. Human decisions, approvals and unknown reconciliation are handled in the bound App conversation. No OAuth discovery, Tasks, elicitation, subscriptions or progress are advertised.' })
    server.setRequestHandler(ListToolsRequestSchema, async request => {
      const binding = await this.binding(clientId, expected), tools = await this.activeCatalog(binding)
      const version = digest(JSON.stringify(tools)), cursor = this.decodeCursor(request.params?.cursor, version), page = tools.slice(cursor, cursor + 50)
      const items = page.map(tool => ({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema as { type: 'object' }, outputSchema: tool.outputSchema as { type: 'object' }, annotations: { readOnlyHint: tool.access === 'read', destructiveHint: tool.access === 'write', idempotentHint: tool.idempotency === 'operation_receipt', openWorldHint: tool.mayUpload || tool.mayCharge } }))
      if (cursor === 0) items.unshift({ name: 'mcp_operation_read', description: 'Read the original Main operation for this client token. The wrapper preserves its state, original native receipt, rejection code and diagnostics. This does not resubmit, confirm success or clear an unknown-effect gate.', inputSchema: { type: 'object', properties: { operationToken: { type: 'string', pattern: tokenPattern.source } }, required: ['operationToken'], additionalProperties: false }, outputSchema: originalOperationSchema, annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } } as typeof items[number])
      return { tools: items, ...(cursor + 50 < tools.length ? { nextCursor: Buffer.from(JSON.stringify({ offset: cursor + 50, version })).toString('base64url') } : {}) }
    })
    server.setRequestHandler(CallToolRequestSchema, async request => {
      const binding = await this.binding(clientId, expected)
      if (request.params.name === 'mcp_operation_read') {
        const token = request.params.arguments?.operationToken
        if (!validOperationToken(token) || Object.keys(request.params.arguments ?? {}).some(key => key !== 'operationToken')) throw new McpError(ErrorCode.InvalidParams, 'Provide the original operationToken.')
        const operationId = nativeOperationId(clientId, token)
        try { return this.toolResult(await this.inspectOperation(binding, operationId)) }
        catch {
          const receipt = this.unknownOutcome(operationId, binding, 'mcp_operation_read')
          return this.toolResult({ operationId, state: 'outcome_unknown', receipt, rejectionCode: null, diagnostics: receipt.diagnostics })
        }
      }
      const catalog = await this.activeCatalog(binding), descriptor = catalog.find(tool => tool.name === request.params.name)
      if (!descriptor) throw new McpError(ErrorCode.InvalidParams, 'This native tool is unavailable.')
      const token = request.params._meta?.['hoodmagic/operationToken']
      if (descriptor.access === 'write' && !validOperationToken(token)) throw new McpError(ErrorCode.InvalidParams, 'Write calls require _meta["hoodmagic/operationToken"] with 16–128 letters, digits, dash or underscore. Preserve it when recovering the original operation.')
      const operationId = nativeOperationId(clientId, validOperationToken(token) ? token : randomUUID())
      // The business port rechecks current grants, leases, CAS, review policy and unknown gates.
      try { return this.toolResult(await this.d.port.execute(binding, { operationId, name: descriptor.name, args: request.params.arguments ?? {} })) }
      catch (error) {
        // Only trusted Main adapters can establish rejection/no effect. Remote MCP
        // isError flags, arbitrary error codes and exception text prove nothing.
        if (error instanceof KnownToolRejectionError) {
          const effect = error.outcome === 'not_executed' ? 'none' : 'committed'
          return this.toolResult({ ...this.receiptBase(operationId, binding, descriptor.name), phase: 'completed', execution: error.outcome === 'not_executed' ? 'rejected' : 'failed', delivery: 'blocked', effect, diagnostics: error.diagnostics.length ? error.diagnostics : [{ code: error.code, category: error.outcome === 'not_executed' ? 'parameter' : 'execution', messageZh: error.outcome === 'not_executed' ? '原生操作尚未执行，请核对输入和当前对象。' : '原生执行已失败，现有结果与历史已保留，请读取原始操作。', messageEn: error.outcome === 'not_executed' ? 'The native operation was not executed. Check its input and current object.' : 'The native execution failed; existing results and history were retained. Read the original operation.', effect, operationId, recovery: error.outcome === 'not_executed' ? 'after_correction' : 'none' }] })
        }
        return this.toolResult(this.unknownOutcome(operationId, binding, descriptor.name))
      }
    })
    server.setRequestHandler(ListResourcesRequestSchema, async () => {
      await this.binding(clientId, expected)
      return { resources: [{ uri: this.uri(clientId, 'context'), name: 'Bound project and conversation context', mimeType: 'application/json' }, ...NATIVE_MCP_MODULES.map(module => ({ uri: this.uri(clientId, `guides/${module}`), name: `${module} native workflow guide`, mimeType: 'text/plain' }))] }
    })
    server.setRequestHandler(ListResourceTemplatesRequestSchema, async () => { await this.binding(clientId, expected); return { resourceTemplates: [{ uriTemplate: this.uri(clientId, 'operations/{operationToken}'), name: 'Original native operation by client token', mimeType: 'application/json' }] } })
    server.setRequestHandler(ReadResourceRequestSchema, async request => {
      const binding = await this.binding(clientId, expected), uri = request.params.uri, path = this.resourcePath(clientId, uri)
      if (path === 'context') return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(await this.safeRead(() => this.d.port.context(binding))) }] }
      const module = NATIVE_MCP_MODULES.find(module => path === `guides/${module}`)
      if (module) return { contents: [{ uri, mimeType: 'text/plain', text: nativeModuleGuide(module, await this.activeCatalog(binding)) }] }
      const token = path.startsWith('operations/') ? path.slice(11) : undefined
      if (validOperationToken(token)) {
        const operationId = nativeOperationId(clientId, token)
        let value: unknown
        try { value = await this.inspectOperation(binding, operationId) } catch { value = this.unknownOutcome(operationId, binding, 'mcp_operation_read') }
        return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(value) }] }
      }
      throw new McpError(ErrorCode.InvalidParams, 'This scoped resource is unavailable.')
    })
    server.setRequestHandler(ListPromptsRequestSchema, async () => { await this.binding(clientId, expected); return { prompts: NATIVE_MCP_MODULES.map(module => ({ name: `native_${module}`, description: `Start, edit, inspect and deliver a native ${module} task.`, arguments: [{ name: 'goal', description: 'Your creative objective', required: true }] })) } })
    server.setRequestHandler(GetPromptRequestSchema, async request => {
      const binding = await this.binding(clientId, expected), module = NATIVE_MCP_MODULES.find(module => request.params.name === `native_${module}`), goal = request.params.arguments?.goal
      if (!module || typeof goal !== 'string' || !goal.trim() || goal.length > 20_000 || Object.keys(request.params.arguments ?? {}).some(key => key !== 'goal')) throw new McpError(ErrorCode.InvalidParams, 'Choose a native module and a bounded creative goal.')
      return { messages: [{ role: 'user' as const, content: { type: 'text' as const, text: `${nativeModuleGuide(module, await this.activeCatalog(binding))}\n\nUser goal:\n${goal}` } }] }
    })
    return server
  }
  private uri(clientId: string, path: string): string { return `hoodmagic://native/${clientId}/${path}` }
  private resourcePath(clientId: string, uri: string): string {
    const prefix = this.uri(clientId, '')
    if (!uri.startsWith(prefix) || uri.includes('?') || uri.includes('#') || uri.includes('%') || uri.includes('..')) throw new McpError(ErrorCode.InvalidParams, 'This resource is outside the bound client scope.')
    return uri.slice(prefix.length)
  }
  private decodeCursor(cursor: string | undefined, version: string): number {
    if (!cursor) return 0
    try { const decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')); if (decoded.version === version && Number.isSafeInteger(decoded.offset) && decoded.offset > 0 && decoded.offset % 50 === 0) return decoded.offset } catch { /* Return a safe, explicit stale-catalog error. */ }
    throw new McpError(ErrorCode.InvalidParams, 'The tool catalog changed or its cursor is invalid. Read from the first page.')
  }
  private async inspectOperation(binding: NativeMcpClientBinding, operationId: string) {
    const value = await this.d.port.inspect(binding, operationId)
    // A matching journal key alone cannot authorize a mismatched embedded receipt.
    const result = value as { operationId?: string; receipt?: { operationId: string; projectId: string; sessionId: string } | null }
    const receipt = result?.receipt
    if (result?.operationId !== operationId || (receipt != null && (receipt.operationId !== operationId
      || receipt.projectId !== binding.projectId || receipt.sessionId !== binding.sessionId))) {
      throw new Error('Operation scope mismatch.')
    }
    return value
  }
  private async activeCatalog(binding: NativeMcpClientBinding): Promise<readonly CreativeToolDescriptor[]> {
    const catalog = await this.safeRead(() => this.d.port.catalog(binding))
    return catalog.filter(tool => !tool.name.startsWith('chat_'))
  }
  private async safeRead<T>(read: () => T | Promise<T>): Promise<T> {
    try { return await read() }
    catch { throw new McpError(ErrorCode.InternalError, 'Native information is temporarily unavailable. Read it again without resubmitting a write.') }
  }
  private receiptBase(operationId: string, binding: NativeMcpClientBinding, tool: string) {
    return { operationId, tool, projectId: binding.projectId, sessionId: binding.sessionId, contractVersion: NATIVE_TOOL_CONTRACT_VERSION, targets: [], artifacts: [], readVersions: [], warnings: [], nextActions: [], result: null }
  }
  private unknownOutcome(operationId: string, binding: NativeMcpClientBinding, tool: string) {
    return { ...this.receiptBase(operationId, binding, tool), phase: 'outcome_unknown', execution: 'outcome_unknown', delivery: 'blocked', effect: 'unknown', diagnostics: [{ code: 'native_mcp_outcome_unknown', category: 'unknown', messageZh: '原始操作的结果尚未确认，请使用原 operationToken 核对，不要换身份重发。', messageEn: 'The original operation outcome is unconfirmed. Inspect with the original operationToken; do not resend under a new identity.', effect: 'unknown', operationId, recovery: 'inspect_original' }] }
  }
  private toolResult(value: unknown) {
    const structuredContent: Record<string, unknown> = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : { result: value }
    // JSON content is a compatibility projection of the same safe Main receipt, never a fabricated observation.
    const content: ({ type: 'text'; text: string } | { type: 'image' | 'audio'; mimeType: string; data: string })[] = [{ type: 'text', text: JSON.stringify(structuredContent) }]
    // Only native_observe resolves managed originals in Main. Never dereference a
    // URL/path or interpret arbitrary tool output as trusted media content here.
    const result = structuredContent.result && typeof structuredContent.result === 'object' && !Array.isArray(structuredContent.result) ? structuredContent.result as Record<string, unknown> : undefined
    if (structuredContent.tool === 'native_observe' && Array.isArray(result?.media)) {
      for (const raw of result.media.slice(0, 16)) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
        const media = raw as Record<string, unknown>, source = media.sourceRef as Record<string, unknown> | undefined
        const image = media.type === 'image' && ['image/png', 'image/jpeg', 'image/webp'].includes(String(media.mimeType)) && ['original_image', 'sampled_video_frame'].includes(String(media.method))
        const audio = media.type === 'audio' && ['audio/wav', 'audio/x-wav', 'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/flac'].includes(String(media.mimeType)) && media.method === 'original_audio'
        if (!(image || audio) || !source || typeof source.kind !== 'string' || typeof source.id !== 'string' || !source.id || typeof media.sourceHash !== 'string' || !/^[a-f0-9]{64}$/.test(media.sourceHash) || typeof media.data !== 'string' || media.data.length > 24 * 1024 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(media.data)) continue
        if (typeof media.contentHash !== 'string' || createHash('sha256').update(Buffer.from(media.data, 'base64')).digest('hex') !== media.contentHash) continue
        content.push({ type: image ? 'image' : 'audio', mimeType: String(media.mimeType), data: media.data })
      }
      if (result.media.length && content.length === 1) content.push({ type: 'text', text: 'No compatible media content block is available in this result. The structured receipt describes the observation boundary; it does not prove this client saw or heard the original.' })
    }
    return { content, structuredContent, ...(structuredContent.effect === 'unknown' || structuredContent.execution === 'rejected' || structuredContent.execution === 'failed' ? { isError: true } : {}) }
  }
}
