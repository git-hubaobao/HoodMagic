import { DatabaseSync } from 'node:sqlite'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { afterEach, expect, it, vi } from 'vitest'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { NativeMcpClientCreated } from '../../shared/nativeTools/mcp'
import { CreativeExtensions } from '../creative/CreativeExtensions'
import { CreativeHarnessService } from '../creative/CreativeHarnessService'
import { CreativeProjectService } from '../creative/CreativeProjectService'
import { CREATIVE_SCHEMA_SQL, SqliteCreativeStore } from '../creative/CreativeStore'
import { NATIVE_EXECUTION_V26_SQL } from '../creative/NativeExecutionSchema'
import type { WorkbenchStorePort } from '../workbench/WorkbenchStoreContracts'
import { LocalNativeMcpService } from './LocalNativeMcpService'

const cleanup: (() => void | Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })

// Model one userData per process without opening a profile or starting Electron.
async function profile(marker: string) {
  const db = new DatabaseSync(':memory:')
  cleanup.push(() => db.close())
  db.exec(CREATIVE_SCHEMA_SQL + NATIVE_EXECUTION_V26_SQL)
  const sqlite = new SqliteCreativeStore(db, () => new Date().toISOString())
  const store = { workbench: async ({ type, input }: { type: string; input: never }) => {
    switch (type) {
      case 'creativeEvents': return sqlite.events(input)
      case 'creativeGet': return sqlite.get(input)
      case 'creativeList': return sqlite.list(input)
      case 'creativeReceipt': return sqlite.receipt(input)
      case 'creativeCommit': return sqlite.commit(input)
      default: throw new Error(type)
    }
  } } as WorkbenchStorePort
  const offline = vi.fn(async (): Promise<never> => { throw new Error('Offline fixture') })
  const projects = new CreativeProjectService(store, { read: offline, transact: offline }, undefined, true)
  const { projectId } = await projects.createProject({ operationId: 'same-create', title: '同名工程', creationMode: 'canvas' }) as { projectId: string }
  const secrets = new Map<string, string>()
  const credentials = { get: async (id: string) => secrets.get(id), set: async (id: string, value: string) => { secrets.set(id, value) }, delete: async (id: string) => { secrets.delete(id) } }
  const harness = new CreativeHarnessService({ projects, directory: marker, ports: {}, animation: {} as AnimationApi,
    extensions: new CreativeExtensions({ projects, root: marker, credentials, fetchImpl: offline }),
    runtimeExecutable: offline, resolveModel: offline, runtimeCheck: offline })
  cleanup.push(() => harness.close())
  const service = new LocalNativeMcpService({ projects, credentials, port: {
    catalog: () => harness.nativeCatalog(), execute: (binding, input) => harness.executeExternalTool(binding, input),
    inspect: (binding, id) => harness.inspectExternalOperation(binding, id), context: binding => harness.externalContext(binding),
  } })
  cleanup.push(() => service.close())
  await service.request({ type: 'localMcpConfigure', operationId: 'enable', enabled: true, expectedRevision: 0, port: 0 })
  const request = { type: 'localMcpCreateClient', operationId: 'same-grant', name: '同名客户端', projectId } as const
  const grant = await service.request(request) as NativeMcpClientCreated
  const { clientId, sessionId } = grant.client
  const { decisionId } = await harness.decisions.request({ projectId, sessionId, operationId: 'same-decision' }, { question: marker, answerType: 'text', choices: [] })
  const client = new Client({ name: 'A1', version: '1' })
  cleanup.push(() => client.close())
  const endpoint = new URL(grant.endpoint!)
  expect(endpoint.hostname).toBe('127.0.0.1')
  const transport = new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { Authorization: `Bearer ${grant.token}` } } })
  await client.connect(transport)
  const probe = async (token: string, session: string) => (await fetch(endpoint, { method: 'DELETE', headers: { Authorization: `Bearer ${token}`, 'mcp-session-id': session } })).status
  const read = (id: string) => client.callTool({ name: 'read_decision', arguments: { decisionId: id } })
  const revoke = () => service.request({ type: 'localMcpRevokeClient', operationId: 'revoke', id: clientId, expectedRevision: grant.client.revision })
  return { projectId, projects, client, grant, request, service, decisionId, read, revoke, probe, transport, offline, uri: `hoodmagic://native/${clientId}/context` }
}

it('keeps same-name profiles separate even with identical grant requests and operation tokens', async () => {
  const a = await profile('ONLY_A'), b = await profile('ONLY_B')
  expect(a.projectId).not.toBe(b.projectId)
  expect(await b.probe(a.grant.token, b.transport.sessionId!)).toBe(401)
  expect(await b.probe(b.grant.token, a.transport.sessionId!)).toBe(404)
  await expect(b.service.request({ ...b.request, operationId: 'switch', projectId: a.projectId })).rejects.toThrow()
  const switched = await b.client.callTool({ name: 'read_decision', arguments: { decisionId: b.decisionId, projectId: a.projectId, sessionId: a.grant.client.sessionId } })
  expect(switched).toMatchObject({ isError: true, structuredContent: { effect: 'none' } })
  const context = await b.client.readResource({ uri: b.uri })
  expect(JSON.stringify(context)).toContain('ONLY_B')
  expect(JSON.stringify(context)).not.toContain('ONLY_A')
  expect(await b.read(b.decisionId)).toMatchObject({ structuredContent: { projectId: b.projectId, result: { question: 'ONLY_B' } } })
  const denied = await b.read(a.decisionId)
  expect(denied).toMatchObject({ isError: true, structuredContent: { effect: 'none' } })
  expect(JSON.stringify(denied)).not.toContain('ONLY_A')
  const token = 'identical-native-token'
  const original = await a.client.callTool({ name: 'read_decision', arguments: { decisionId: a.decisionId }, _meta: { 'hoodmagic/operationToken': token } })
  const lookup = await b.client.callTool({ name: 'mcp_operation_read', arguments: { operationToken: token } })
  expect(lookup.structuredContent).toMatchObject({ state: 'not_recorded' })
  expect(original.structuredContent).toMatchObject({ operationId: expect.any(String), result: { question: 'ONLY_A' } })
  expect(lookup.structuredContent).not.toMatchObject({ operationId: (original.structuredContent as { operationId: string }).operationId })
  await expect(b.client.readResource({ uri: a.uri })).rejects.toThrow('outside')
  await expect(b.client.readResource({ uri: a.uri.replace('/context', `/operations/${token}`) })).rejects.toThrow('outside')
  await expect(b.service.request({ type: 'localMcpRevokeClient', operationId: 'foreign-revoke', id: a.grant.client.clientId, expectedRevision: 1 })).rejects.toThrow()
  expect(await a.service.request(a.request)).toMatchObject({ token: a.grant.token })
  expect(await a.service.request({ type: 'localMcpInspect', request: a.request })).toMatchObject({ created: { token: a.grant.token } })
  await a.revoke()
  expect(await a.probe(a.grant.token, a.transport.sessionId!)).toBe(401)
  expect(await b.read(b.decisionId)).toMatchObject({ structuredContent: { result: { question: 'ONLY_B' } } })
  expect(a.offline).not.toHaveBeenCalled(); expect(b.offline).not.toHaveBeenCalled()
})

it('does not recover a token after its independent conversation is archived', async () => {
  const f = await profile('ARCHIVED')
  await f.projects.updateSession({ type: 'updateSession', operationId: 'archive', sessionId: f.grant.client.sessionId, expectedRevision: 1, lifecycle: 'archived' })
  expect(await f.probe(f.grant.token, f.transport.sessionId!)).toBe(401)
  expect('created' in (await f.service.request({ type: 'localMcpInspect', request: f.request }) as object)).toBe(false)
  await expect(f.service.request(f.request)).rejects.toThrow()
})

it('withholds a foreign receipt even if the local journal key and owning session match', async () => {
  const f = await profile('LOCAL')
  const token = 'original-native-token'
  const lookup = () => f.client.callTool({ name: 'mcp_operation_read', arguments: { operationToken: token } })
  const { operationId } = (await lookup()).structuredContent as { operationId: string }
  const scope = { projectId: f.projectId, sessionId: f.grant.client.sessionId, operationId }
  const receipt = { ...scope, projectId: 'foreign', result: 'PRIVATE_MARKER' }
  await f.projects.commit('mixed-receipt', scope, [{ kind: 'operation', id: operationId, projectId: f.projectId,
    expectedRevision: 0, value: { scope, phase: 'completed', receipt } }], null)
  const tool = await lookup()
  const resource = await f.client.readResource({ uri: f.uri.replace('/context', `/operations/${token}`) })
  expect(tool.structuredContent).toMatchObject({ state: 'outcome_unknown' })
  expect(JSON.stringify(resource)).toContain('outcome_unknown')
  expect(JSON.stringify([tool, resource])).not.toContain('PRIVATE_MARKER')
})
