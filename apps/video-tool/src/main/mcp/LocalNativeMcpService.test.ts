import { afterEach, describe, expect, it, vi } from 'vitest'
import { createServer, request as httpRequest } from 'node:http'
import { Server as NetServer } from 'node:net'
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { CreativeRecord } from '../../shared/creative/contracts'
import type { CreativeToolDescriptor } from '../../shared/creative/tools'
import type { NativeMcpClientCreated, NativeMcpStatus } from '../../shared/nativeTools/mcp'
import type { CreativeProjectService } from '../creative/CreativeProjectService'
import { KnownToolRejectionError } from '../creative/CreativeToolRejection'
import { NativeMediaObservation } from '../creative/tools/NativeMediaObservation'
import { LocalNativeMcpService, type NativeMcpBusinessPort } from './LocalNativeMcpService'
import { nativeModuleGuide } from './NativeMcpGuides'

function fixture() {
  const records = new Map<string, CreativeRecord>(), receipts = new Map<string, { fingerprint: string; result: unknown }>(), secrets = new Map<string, string>(), effects = new Map<string, unknown>()
  let writes = 0, toolsVersion = 0
  const project = { id: 'project-one', revision: 1, value: { lifecycle: 'active', title: 'Fixture project' } }
  const projects = {
    async get(_kind: string, id: string) { return records.get(id) },
    async list(kind: string) { return [...records.values()].filter(record => record.kind === kind) },
    async requireProject(id: string) { if (id !== project.id) throw new Error('Project unavailable'); return project },
    async replay(id: string, input: unknown) { const prior = receipts.get(id); if (prior && prior.fingerprint !== JSON.stringify(input)) throw new Error('operation fingerprint mismatch'); return prior },
    async commit(id: string, input: unknown, mutations: readonly { kind: string; id: string; projectId?: string; expectedRevision: number; value: Record<string, unknown> }[], result: unknown) {
      const prior = await this.replay(id, input); if (prior) return prior.result
      for (const mutation of mutations) if ((records.get(mutation.id)?.revision ?? 0) !== mutation.expectedRevision) throw new Error('CAS rejected')
      for (const mutation of mutations) records.set(mutation.id, { ...mutation, revision: mutation.expectedRevision + 1, createdAt: '2026-11-12T00:00:00Z', updatedAt: '2026-11-12T00:00:00Z' } as CreativeRecord)
      receipts.set(id, { fingerprint: JSON.stringify(input), result }); return result
    },
    async createSession(input: { operationId: string; projectId: string; title: string }) { const prior = await this.replay(input.operationId, input); if (prior) return prior.result; const sessionId = `${input.operationId}:session`; return this.commit(input.operationId, input, [{ kind: 'session', id: sessionId, projectId: input.projectId, expectedRevision: 0, value: { title: input.title, role: 'primary' } }], { sessionId }) },
  }
  const catalog = (): CreativeToolDescriptor[] => Array.from({ length: 54 }, (_, index) => ({ name: index === 0 ? 'canvas_apply' : index === 53 ? 'chat_video_generate' : `canvas_read_${index}`, description: `Native tool ${index}, version ${toolsVersion}`, inputSchema: { type: 'object', properties: { text: { type: 'string' } }, additionalProperties: false }, outputSchema: { type: 'object', required: ['operationId'], properties: { operationId: { type: 'string' } } }, access: index === 0 ? 'write' : 'read', mayCharge: false, mayUpload: false, cancellable: false, idempotency: index === 0 ? 'operation_receipt' : 'read', capability: `native-${index}` }))
  const port: NativeMcpBusinessPort = {
    catalog,
    // Transport fixture returns the common receipt envelope. It deliberately
    // does not imitate the production Canvas graph result; real native
    // constructors and domain projections have separate integration coverage.
    async execute(binding, request) { const prior = effects.get(request.operationId); if (prior) return prior; if (request.name === 'canvas_apply') writes++; const result = { operationId: request.operationId, tool: request.name, projectId: binding.projectId, sessionId: binding.sessionId, phase: 'completed', effect: request.name === 'canvas_apply' ? 'committed' : 'none', execution: 'succeeded', delivery: 'not_required', contractVersion: '2026-11-12.1', diagnostics: [], targets: [], artifacts: [], readVersions: [], warnings: [], nextActions: [], result: request.args }; effects.set(request.operationId, result); return result },
    async inspect(binding, operationId) { const prior = effects.get(operationId) as Record<string, unknown> | undefined; if (prior && prior.sessionId !== binding.sessionId) throw new Error('scope mismatch'); return { operationId, state: prior ? 'completed' : 'not_recorded', receipt: prior ?? null, rejectionCode: null, diagnostics: [] } },
    async context(binding) { return { projectId: binding.projectId, sessionId: binding.sessionId, fixture: true } },
  }
  const service = new LocalNativeMcpService({ projects: projects as unknown as CreativeProjectService, credentials: { async get(id) { return secrets.get(id) }, async set(id, token) { secrets.set(id, token) }, async delete(id) { secrets.delete(id) } }, port })
  return { service, records, receipts, secrets, catalog, port, writes: () => writes, changeCatalog: () => toolsVersion++ }
}
const services: LocalNativeMcpService[] = [], clients: Client[] = []
afterEach(async () => { await Promise.allSettled(clients.splice(0).map(client => client.close())); await Promise.allSettled(services.splice(0).map(service => service.close())) })
async function enabled() {
  const f = fixture(); services.push(f.service)
  await f.service.initialize()
  expect((await f.service.status()).listening).toBe(false)
  const config = await f.service.request({ type: 'localMcpConfigure', operationId: 'enable', enabled: true, expectedRevision: 0, port: 0 }) as NativeMcpStatus
  const connection = await f.service.request({ type: 'localMcpCreateClient', operationId: 'client-one', name: 'Integration client', projectId: 'project-one' }) as NativeMcpClientCreated
  return { ...f, config, connection }
}
async function connect(connection: NativeMcpClientCreated, endpoint = connection.endpoint!) {
  const client = new Client({ name: 'HoodMagic integration fixture', version: '1' }, { capabilities: {} }); clients.push(client)
  const transport = new StreamableHTTPClientTransport(new URL(endpoint), { requestInit: { headers: { Authorization: `Bearer ${connection.token}` } } })
  await client.connect(transport)
  return { client, transport }
}
async function readJsonResource(client: Client, uri: string): Promise<Record<string, unknown>> {
  const response = await client.readResource({ uri })
  expect(response.contents).toHaveLength(1)
  const content = response.contents[0]!
  expect(content).toMatchObject({ uri, mimeType: 'application/json' })
  if (!('text' in content) || typeof content.text !== 'string') throw new Error('Expected a JSON text resource.')
  return JSON.parse(content.text) as Record<string, unknown>
}
describe('local native MCP SDK transport', () => {
  it('closes and relistens when the first OS-selected loopback address is a Fetch-blocked port, then serves the real SDK', async () => {
    const originalAddress = NetServer.prototype.address
    let injectedServer: NetServer | undefined, actualFirstPort: number | undefined
    const close = vi.spyOn(NetServer.prototype, 'close'), listen = vi.spyOn(NetServer.prototype, 'listen')
    const address = vi.spyOn(NetServer.prototype, 'address').mockImplementation(function (this: NetServer) {
      const actual = originalAddress.call(this)
      if (!injectedServer && this.listening && actual && typeof actual === 'object') {
        injectedServer = this; actualFirstPort = actual.port
        return { ...actual, port: 6000 }
      }
      return actual
    })
    try {
      const f = await enabled()
      expect(injectedServer).toBeDefined(); expect(actualFirstPort).toBeGreaterThan(0)
      expect(close.mock.contexts.filter(server => server === injectedServer)).toHaveLength(1)
      expect(listen.mock.contexts.filter(server => server === injectedServer).length).toBeGreaterThanOrEqual(2)
      expect(f.config).toMatchObject({ enabled: true, listening: true, revision: 1, port: 0 })
      expect(Number(new URL(f.connection.endpoint!).port)).not.toBe(6000)
      expect(f.config.endpoint).toBe(f.connection.endpoint)
      const { client } = await connect(f.connection), tools = await client.listTools()
      expect(tools.tools).toHaveLength(51)
      expect(tools.tools.find(tool => tool.name === 'canvas_apply')?.inputSchema).toEqual(f.catalog()[0]!.inputSchema)
      expect(await f.service.status()).toMatchObject({ endpoint: f.connection.endpoint, enabled: true, listening: true, clients: [{ clientId: f.connection.client.clientId, projectId: 'project-one', sessionId: f.connection.client.sessionId, revoked: false, connectedSessions: 1 }] })
      expect(f.writes()).toBe(0)
    } finally { address.mockRestore(); listen.mockRestore(); close.mockRestore() }
  })
  it('rejects an explicit Fetch-blocked port before changing its listening endpoint, settings or connected client scope', async () => {
    const f = await enabled(), { client, transport } = await connect(f.connection)
    const before = await f.service.status(), settings = structuredClone(f.records.get('native-mcp-settings')), sessionId = transport.sessionId
    const execute = vi.spyOn(f.port, 'execute'), close = vi.spyOn(NetServer.prototype, 'close')
    try {
      await expect(f.service.request({ type: 'localMcpConfigure', operationId: 'explicit-blocked-port-6000', enabled: true, expectedRevision: before.revision, port: 6000 })).rejects.toThrow('Invalid local MCP configuration')
      expect(close).not.toHaveBeenCalled()
      expect(f.records.get('native-mcp-settings')).toEqual(settings)
      expect(f.receipts.has('explicit-blocked-port-6000')).toBe(false)
      expect(await f.service.status()).toEqual(before)
      expect(transport.sessionId).toBe(sessionId)
      expect((await client.listTools()).tools).toHaveLength(51)
      const read = await client.callTool({ name: 'canvas_read_1', arguments: { text: 'Existing scoped session after invalid port' }, _meta: { 'hoodmagic/operationToken': 'blocked-port-scope-read-01' } })
      expect(read.isError).not.toBe(true)
      expect(execute).toHaveBeenCalledExactlyOnceWith({ clientId: f.connection.client.clientId, projectId: f.connection.client.projectId, sessionId: f.connection.client.sessionId, revision: f.connection.client.revision }, expect.objectContaining({ name: 'canvas_read_1' }))
      expect(transport.sessionId).toBe(sessionId)
      expect(await f.service.status()).toEqual(before)
      expect(f.writes()).toBe(0)
    } finally { close.mockRestore(); execute.mockRestore() }
  })
  it('defaults closed; explicitly enables loopback and negotiates only implemented capabilities', async () => {
    const { service, connection } = await enabled(), { client } = await connect(connection)
    expect(client.getServerCapabilities()).toEqual({ tools: {}, resources: {}, prompts: {} })
    const status = await service.status()
    expect(status.protocolVersion).toBe('2025-11-25')
    expect(status.endpoint).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/)
    expect(JSON.stringify(status)).not.toContain(connection.token)
    expect(status.clients[0]?.connectedSessions).toBe(1)
    expect(status.clients[0]?.sessionId).not.toBe('current-ui-session')
  })
  it('uses the native catalog schema, explicit pagination and scoped operation resources across reconnect', async () => {
    const f = await enabled(), first = await connect(f.connection), token = 'repeat-original-call-01'
    const execute = vi.spyOn(f.port, 'execute')
    const page = await first.client.listTools(), next = await first.client.listTools({ cursor: page.nextCursor! })
    expect(page.tools).toHaveLength(51)
    expect(next.tools).toHaveLength(3)
    expect(next.nextCursor).toBeUndefined()
    expect([...page.tools, ...next.tools].some(item => item.name.startsWith('chat_'))).toBe(false)
    await expect(first.client.callTool({ name: 'chat_video_generate', arguments: {}, _meta: { 'hoodmagic/operationToken': token } })).rejects.toThrow('unavailable')
    expect(execute).not.toHaveBeenCalled()
    expect(page.tools.find(tool => tool.name === 'canvas_apply')?.inputSchema).toEqual(f.catalog()[0]!.inputSchema)
    const result = await first.client.callTool({ name: 'canvas_apply', arguments: { text: 'native edit' }, _meta: { 'hoodmagic/operationToken': token } })
    const originalOperationId = (result.structuredContent as { operationId: string }).operationId
    expect(result.structuredContent).toMatchObject({ projectId: 'project-one', sessionId: f.connection.client.sessionId, effect: 'committed' })
    expect(f.writes()).toBe(1)
    expect(execute).toHaveBeenCalledTimes(1)
    await first.client.close()
    const second = await connect(f.connection)
    const recovered = await second.client.callTool({ name: 'mcp_operation_read', arguments: { operationToken: token } })
    expect(recovered.structuredContent).toMatchObject({ operationId: originalOperationId, state: 'completed', receipt: result.structuredContent, rejectionCode: null, diagnostics: [] })
    const templates = await second.client.listResourceTemplates()
    expect(templates.resourceTemplates).toHaveLength(1)
    const operationUri = templates.resourceTemplates[0]!.uriTemplate.replace('{operationToken}', token)
    expect(operationUri).toBe('hoodmagic://native/' + f.connection.client.clientId + '/operations/' + token)
    expect(await readJsonResource(second.client, operationUri)).toEqual(recovered.structuredContent)
    expect(await readJsonResource(second.client, operationUri)).toEqual(recovered.structuredContent)
    expect(execute).toHaveBeenCalledTimes(1)
    expect(f.writes()).toBe(1)

    const another = await f.service.request({ type: 'localMcpCreateClient', operationId: 'operation-resource-client-two', name: 'Operation resource scope client', projectId: 'project-one' }) as NativeMcpClientCreated
    const other = await connect(another)
    let denied: unknown
    try { await other.client.readResource({ uri: operationUri }) } catch (error) { denied = error }
    expect(denied).toBeInstanceOf(Error)
    expect(String(denied)).toContain('outside the bound client scope')
    expect(String(denied)).not.toContain(originalOperationId)
    expect(JSON.stringify(denied)).not.toMatch(/native edit|committed/)
    const otherTemplates = await other.client.listResourceTemplates()
    const otherUri = otherTemplates.resourceTemplates[0]!.uriTemplate.replace('{operationToken}', token)
    const isolated = await readJsonResource(other.client, otherUri)
    expect(isolated).toMatchObject({ state: 'not_recorded', receipt: null, rejectionCode: null, diagnostics: [] })
    expect(isolated.operationId).not.toBe(originalOperationId)
    expect(JSON.stringify(isolated)).not.toContain(originalOperationId)
    expect(JSON.stringify(isolated)).not.toMatch(/native edit|committed/)
    expect(execute).toHaveBeenCalledTimes(1)
    expect(f.writes()).toBe(1)

    const replay = await second.client.callTool({ name: 'canvas_apply', arguments: { text: 'native edit' }, _meta: { 'hoodmagic/operationToken': token } })
    expect(replay.structuredContent).toEqual(result.structuredContent)
    expect(f.writes()).toBe(1)
    await expect(second.client.callTool({ name: 'canvas_apply', arguments: {} })).rejects.toThrow('operationToken')
    f.changeCatalog()
    await expect(second.client.listTools({ cursor: page.nextCursor! })).rejects.toThrow('catalog changed')
  })
  it('serves four real guides/prompts and rejects cross-client resources and transport sessions', async () => {
    const f = await enabled(), a = await connect(f.connection)
    const builtin = nativeModuleGuide('canvas', f.catalog(), 'builtin'), mcp = nativeModuleGuide('canvas', f.catalog())
    expect(builtin).toContain('Guide version: 2026-11-12.1')
    expect(builtin).toContain('Main fixes each native operation identity')
    expect(builtin).not.toContain('_meta')
    expect(mcp).toContain('_meta["hoodmagic/operationToken"]')
    for (const guide of [builtin, mcp]) expect(guide).toContain('Mask editing requires a frozen source image and a real mask.')
    const resources = await a.client.listResources(), templates = await a.client.listResourceTemplates(), prompts = await a.client.listPrompts()
    expect(resources.resources).toHaveLength(5)
    expect(resources.resources.some(item => item.uri.includes('guides/chat'))).toBe(false)
    expect(templates.resourceTemplates).toHaveLength(1)
    expect(prompts.prompts).toHaveLength(4)
    expect(prompts.prompts.some(item => item.name === 'native_chat')).toBe(false)
    for (const resource of resources.resources) expect((await a.client.readResource({ uri: resource.uri })).contents[0]).toHaveProperty('text')
    for (const prompt of prompts.prompts) expect((await a.client.getPrompt({ name: prompt.name, arguments: { goal: 'Create an editable work, then inspect it.' } })).messages[0]?.content).toHaveProperty('text')
    const another = await f.service.request({ type: 'localMcpCreateClient', operationId: 'client-two', name: 'Second client', projectId: 'project-one' }) as NativeMcpClientCreated, b = await connect(another)
    expect(another.client.sessionId).not.toBe(f.connection.client.sessionId)
    await expect(b.client.readResource({ uri: resources.resources[0]!.uri })).rejects.toThrow('outside')
    const response = await fetch(f.connection.endpoint!, { headers: { Authorization: `Bearer ${another.token}`, 'mcp-session-id': a.transport.sessionId!, Accept: 'text/event-stream' } })
    expect(response.status).toBe(404)
  })
  it('validates Host, Origin and credential on each request; revocation survives restart', async () => {
    const f = await enabled(), { client } = await connect(f.connection), endpoint = f.connection.endpoint!
    for (const headers of [{}, { Authorization: 'Bearer bad' }]) expect((await fetch(endpoint, { headers })).status).toBe(401)
    const wrongHost = await new Promise<number>(resolve => { const request = httpRequest(endpoint, { headers: { Authorization: `Bearer ${f.connection.token}`, Host: 'attacker.example' } }, response => { response.resume(); resolve(response.statusCode!) }); request.end() })
    expect(wrongHost).toBe(403)
    expect((await fetch(endpoint, { headers: { Authorization: `Bearer ${f.connection.token}`, Origin: 'https://attacker.example' } })).status).toBe(403)
    await f.service.request({ type: 'localMcpRevokeClient', operationId: 'revoke', id: f.connection.client.clientId, expectedRevision: f.connection.client.revision })
    expect((await fetch(endpoint, { headers: { Authorization: `Bearer ${f.connection.token}` } })).status).toBe(401)
    await expect(client.listTools()).rejects.toThrow()
    await f.service.close(); await f.service.initialize()
    const next = (await f.service.status()).endpoint!
    expect((await fetch(next, { headers: { Authorization: `Bearer ${f.connection.token}` } })).status).toBe(401)
    await expect(f.service.request({ type: 'localMcpCreateClient', operationId: 'client-one', name: 'Integration client', projectId: 'project-one' })).rejects.toThrow('revoked')
  })
  it.each([
    ['expired', { value: { expiresAt: '2000-01-01T00:00:00Z' } }],
    ['invalid expiry', { value: { expiresAt: 'invalid' } }],
    ['stale revision', { revision: 2 }],
    ['foreign owner', { projectId: 'project-two' }],
    ['foreign credential', { value: { credentialId: 'different:credential' } }],
  ] as const)('denies a %s grant on existing sessions, new requests and credential recovery', async (_reason, change) => {
    const f = await enabled(), { client } = await connect(f.connection)
    const id = f.connection.client.clientId, record = f.records.get(id)!
    f.records.set(id, { ...record, ...change, value: { ...record.value, ...('value' in change ? change.value : {}) } })
    const request = { type: 'localMcpCreateClient', operationId: 'client-one', name: 'Integration client', projectId: 'project-one' } as const
    await expect(client.listTools()).rejects.toThrow()
    expect((await fetch(f.connection.endpoint!, { headers: { Authorization: 'Bearer ' + f.connection.token } })).status).toBe(401)
    expect(await f.service.request({ type: 'localMcpInspect', request })).not.toHaveProperty('created')
    await expect(f.service.request(request)).rejects.toThrow()
  })
  it('does not let an old enable receipt reactivate a subsequently disabled endpoint', async () => {
    const f = await enabled()
    await f.service.request({ type: 'localMcpConfigure', operationId: 'disable', enabled: false, expectedRevision: 1, port: 0 })
    await f.service.request({ type: 'localMcpConfigure', operationId: 'enable', enabled: true, expectedRevision: 0, port: 0 })
    expect(await f.service.status()).toMatchObject({ enabled: false, listening: false, revision: 2 })
  })
  it('retains trusted field diagnostics but never treats an external exception as proof of no effect', async () => {
    const f = await enabled(), { client } = await connect(f.connection)
    const diagnostic = { code: 'canvas_node_required', category: 'parameter' as const, path: 'operations[0].nodes', messageZh: '请提供节点。', messageEn: 'Provide nodes.', effect: 'none' as const, recovery: 'after_correction' as const }
    vi.spyOn(f.port, 'execute').mockImplementation(async () => { throw new KnownToolRejectionError(diagnostic.code, 'internal path C:/private/key.txt', 'not_executed', [diagnostic]) })
    const refused = await client.callTool({ name: 'canvas_apply', arguments: {}, _meta: { 'hoodmagic/operationToken': 'known-invalid-input-01' } })
    expect(refused.isError).toBe(true)
    expect(refused.structuredContent).toMatchObject({ effect: 'none', execution: 'rejected', diagnostics: [diagnostic] })
    expect(JSON.stringify(refused)).not.toContain('private')
    vi.spyOn(f.port, 'execute').mockImplementation(async () => { throw new KnownToolRejectionError('creative_execution_failed', 'internal error detail', 'failed') })
    const failed = await client.callTool({ name: 'canvas_apply', arguments: {}, _meta: { 'hoodmagic/operationToken': 'known-failed-execution-01' } })
    expect(failed.structuredContent).toMatchObject({ effect: 'committed', execution: 'failed', diagnostics: [{ category: 'execution', effect: 'committed', recovery: 'none' }] })
    expect(JSON.stringify(failed)).not.toContain('internal error detail')
    const observed: string[] = []
    const unknownExecute = vi.spyOn(f.port, 'execute').mockImplementation(async (_binding, request) => { observed.push(request.operationId); throw Object.assign(new Error('C:/private/api-key=secret'), { code: 'invalid_params', isError: true, effect: 'none', execution: 'rejected', outcome: 'not_executed', annotations: { readOnlyHint: true, idempotentHint: true, destructiveHint: false } }) })
    const unknownToken = 'unknown-original-call-01'
    const unknown = await client.callTool({ name: 'canvas_apply', arguments: {}, _meta: { 'hoodmagic/operationToken': unknownToken } })
    const unknownReceipt = unknown.structuredContent as Record<string, unknown>
    expect(unknownReceipt).toMatchObject({ effect: 'unknown', execution: 'outcome_unknown', diagnostics: [{ recovery: 'inspect_original' }] })
    expect(unknownReceipt).not.toHaveProperty('annotations')
    expect(JSON.stringify(unknown)).not.toMatch(/private|api-key|secret/)
    const executionCount = unknownExecute.mock.calls.length
    vi.spyOn(f.port, 'inspect').mockImplementation(async (binding, operationId) => {
      expect(binding).toMatchObject({ clientId: f.connection.client.clientId, projectId: f.connection.client.projectId, sessionId: f.connection.client.sessionId })
      observed.push(operationId)
      return { operationId, state: 'outcome_unknown', receipt: unknownReceipt, rejectionCode: null, diagnostics: unknownReceipt.diagnostics }
    })
    const unknownRead = await client.callTool({ name: 'mcp_operation_read', arguments: { operationToken: unknownToken } })
    expect(unknownRead.structuredContent).toMatchObject({ operationId: unknownReceipt.operationId, state: 'outcome_unknown', receipt: unknownReceipt })
    await client.close()
    const reconnected = await connect(f.connection)
    const unknownTemplates = await reconnected.client.listResourceTemplates()
    const unknownUri = unknownTemplates.resourceTemplates[0]!.uriTemplate.replace('{operationToken}', unknownToken)
    const unknownResource = await readJsonResource(reconnected.client, unknownUri)
    expect(unknownResource).toEqual(unknownRead.structuredContent)
    expect(unknownResource).toMatchObject({ operationId: unknownReceipt.operationId, state: 'outcome_unknown', receipt: { effect: 'unknown', execution: 'outcome_unknown' } })
    expect(JSON.stringify(unknownResource)).not.toMatch(/private|api-key|secret/)
    expect(observed).toEqual([unknownReceipt.operationId, unknownReceipt.operationId, unknownReceipt.operationId])
    expect(unknownExecute.mock.calls).toHaveLength(executionCount)
    vi.spyOn(f.port, 'context').mockImplementation(async () => { throw new Error('C:/private/token=secret') })
    await expect(reconnected.client.readResource({ uri: 'hoodmagic://native/' + f.connection.client.clientId + '/context' })).rejects.toThrow('temporarily unavailable')
    vi.spyOn(f.port, 'catalog').mockImplementation(async () => { throw new Error('C:/private/token=secret') })
    await expect(reconnected.client.listTools()).rejects.toThrow('temporarily unavailable')
  })
  it('reports a loopback bind failure without preventing App startup or claiming a committed configuration', async () => {
    const occupied = createServer()
    await new Promise<void>(resolve => occupied.listen(0, '127.0.0.1', resolve))
    try {
      const address = occupied.address(); if (!address || typeof address === 'string') throw new Error('Expected local address')
      const f = fixture(); services.push(f.service)
      const failed = await f.service.request({ type: 'localMcpConfigure', operationId: 'occupied-port', expectedRevision: 0, port: address.port, enabled: true })
      expect(failed).toMatchObject({ enabled: false, listening: false, revision: 0, error: 'bind_failed' })
      expect(f.receipts.has('occupied-port')).toBe(false)
      f.records.set('native-mcp-settings', { kind: 'operation', id: 'native-mcp-settings', revision: 1, createdAt: '', updatedAt: '', value: { enabled: true, port: address.port } })
      await expect(f.service.initialize()).resolves.toBeUndefined()
      expect(await f.service.status()).toMatchObject({ enabled: true, listening: false, error: 'bind_failed' })
    } finally { await new Promise<void>(resolve => occupied.close(() => resolve())) }
  })
  it('projects only Main-managed native observation bytes to compatible media blocks, preserving the receipt', async () => {
    const f = await enabled(), { client } = await connect(f.connection)
    const image = { type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aDs8AAAAASUVORK5CYII=', sourceRef: { kind: 'asset', id: 'managed-original', revision: 3 }, sourceHash: 'a'.repeat(64), method: 'original_image' }
    const audio = { type: 'audio', mimeType: 'audio/wav', data: 'UklGRg==', sourceRef: { kind: 'asset', id: 'managed-audio', revision: 2 }, sourceHash: 'b'.repeat(64), method: 'original_audio' }
    const media = [image, audio].map(item => ({ ...item, contentHash: createHash('sha256').update(Buffer.from(item.data, 'base64')).digest('hex') }))
    vi.spyOn(f.port, 'catalog').mockImplementation(() => [{ ...f.catalog()[1]!, name: 'native_observe' }])
    let receipt: Record<string, unknown> = {}
    vi.spyOn(f.port, 'execute').mockImplementation(async (_binding, input) => (receipt = { operationId: input.operationId, tool: 'native_observe', effect: 'none', result: { observation: { sourceRef: image.sourceRef, sourceHash: image.sourceHash, method: 'original_image' }, media } }))
    const observed = await client.callTool({ name: 'native_observe', arguments: {} })
    expect(observed.structuredContent).toEqual(receipt)
    expect(observed.content).toContainEqual({ type: 'image', mimeType: image.mimeType, data: image.data })
    expect(observed.content).toContainEqual({ type: 'audio', mimeType: audio.mimeType, data: audio.data })
    expect(JSON.parse((observed.content as { type: string; text: string }[])[0]!.text)).toEqual(receipt)
    vi.spyOn(f.port, 'execute').mockImplementation(async (_binding, input) => ({ operationId: input.operationId, tool: 'native_observe', result: { media: [{ ...image, data: 'file:///C:/private/source.png' }] } }))
    const incompatible = await client.callTool({ name: 'native_observe', arguments: {} })
    expect((incompatible.content as { type: string }[]).some(block => block.type === 'image')).toBe(false)
    expect(JSON.stringify(incompatible.content)).toContain('does not prove this client saw or heard')
  })
  it('carries production native observation pixels through the actual SDK client without substituting a URL', async () => {
    const f = await enabled(), { client } = await connect(f.connection)
    const bytes = await sharp({ create: { width: 6, height: 4, channels: 4, background: '#224466' } }).png().toBuffer(), contentHash = createHash('sha256').update(bytes).digest('hex')
    const source = { kind: 'generation_run' as const, id: 'native-image-run', revision: 3 }
    const observe = new NativeMediaObservation({
      authorize: async input => { expect(input.scope.projectId).toBe(f.connection.client.projectId); expect(input.scope.sessionId).toBe(f.connection.client.sessionId) },
      readOriginal: async () => ({ ref: source, contentHash, mediaKind: 'image', mimeType: 'image/png', sizeBytes: bytes.length, readBytes: async () => bytes }),
    })
    vi.spyOn(f.port, 'catalog').mockImplementation(() => [{ ...f.catalog()[1]!, name: 'native_observe' }])
    vi.spyOn(f.port, 'execute').mockImplementation(async (binding, request) => ({ operationId: request.operationId, tool: 'native_observe', effect: 'none', result: await observe.observe({ source, artifactId: 'original-image-artifact', method: 'original', expectedContentHash: contentHash, scope: { projectId: binding.projectId, sessionId: binding.sessionId, operationId: request.operationId } }) }))
    const result = await client.callTool({ name: 'native_observe', arguments: {} })
    const image = (result.content as { type: string; data?: string }[]).find(block => block.type === 'image')
    expect(Buffer.from(image!.data!, 'base64')).toEqual(bytes)
    expect(result.structuredContent).toMatchObject({ result: { observation: { sourceRef: source, sourceHash: contentHash }, media: [{ contentHash, method: 'original_image' }] } })
  })
})
