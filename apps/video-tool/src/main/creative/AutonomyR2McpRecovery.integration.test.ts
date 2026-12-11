import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { NativeMcpClientCreated, NativeMcpStatus } from '../../shared/nativeTools/mcp'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { LocalNativeMcpService } from '../mcp/LocalNativeMcpService'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import type { RuntimeToolInvocation, RuntimeToolReceipt } from './runtime/contracts'
// @ts-expect-error The official SDK loopback fixture intentionally lives outside application TS root.
import { startCreativeMcpFixture } from '../../../../../scripts/creative-harness-mcp-fixture.mjs'

const cleanup: (() => Promise<unknown>)[] = [], proofs: Record<string, unknown>[] = []
const output = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/validation/mcp-recovery')
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
afterAll(async () => {
  await mkdir(output, { recursive: true })
  await writeFile(join(output, `report-${Date.now()}.json`), JSON.stringify({ status: proofs.length === 3 ? 'Passed' : 'Failed', expectedProofs: 3, actualProofs: proofs.length,
    boundary: 'Production Main Harness, extension service, effect gate, operation journal, real SQLite, actual official SDK loopback server/client. Model/runtime/provider callbacks are forbidden. No Electron UI, real autonomous model, media supplier, paid API, third-party OAuth, cloud upload or user profile was used. The test does not establish any external verified business query contract.', proofs }, null, 2) + '\n', { flag: 'wx' })
})

async function fixture() {
  const parent = resolve('../../tmp/autonomy-r2-validation/mcp-recovery'); await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'profile-')), database = join(directory, 'generation.sqlite')
  const repository = new SqliteGenerationRepository(database); cleanup.push(() => repository.close())
  const projects = new CreativeProjectService(repository, new VideoToolDataStore(join(directory, 'data.json')))
  const created = await projects.createProject({ operationId: 'r2-mcp-project', title: 'R2 original MCP authority', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const credentials = new Map<string, string>(), forbidden = vi.fn(async (): Promise<never> => { throw Error('No model, supplier, runtime or OAuth may be invoked by this fixture.') })
  const extensions = new CreativeExtensions({ projects, root: join(directory, 'extensions'), credentials: { get: async id => credentials.get(id), set: async (id, value) => { credentials.set(id, value) }, delete: async id => { credentials.delete(id) } }, openAuthorization: forbidden })
  const service = new CreativeHarnessService({ projects, directory, animation: {} as AnimationApi, extensions, ports: {}, resolveModel: forbidden, runtimeExecutable: forbidden, runtimeCheck: forbidden })
  cleanup.push(() => service.close())
  await extensions.initialize()
  const settings = await service.settings()
  await service.request({ type: 'saveSettings', operationId: 'r2-mcp-automatic-original-policy', expectedRevision: settings.revision, settings: { ...settings.settings, reviewPolicy: 'automatic' } })
  return { directory, database, projects, created, service, extensions, forbidden, credentials }
}

describe('Autonomy R2 distinct inbound and outbound MCP recovery authority', () => {
  it('advertises only implemented inbound capabilities and preserves every complete Main input/output schema without enabling external authority', async () => {
    const f = await fixture(), secrets = new Map<string, string>()
    const originalProjectSettings = await f.projects.list('settings', f.created.projectId), originalExtensions = await f.projects.list('extension')
    const endpoint = new LocalNativeMcpService({ projects: f.projects, credentials: { get: async id => secrets.get(id), set: async (id, value) => { secrets.set(id, value) }, delete: async id => { secrets.delete(id) } }, port: { catalog: () => f.service.nativeCatalog(), execute: (binding, input) => f.service.executeExternalTool(binding, input), inspect: (binding, id) => f.service.inspectExternalOperation(binding, id), context: binding => f.service.externalContext(binding) } })
    cleanup.push(() => endpoint.close()); await endpoint.initialize()
    expect(await endpoint.status()).toMatchObject({ enabled: false, listening: false, clients: [] })
    const enabled = await endpoint.request({ type: 'localMcpConfigure', operationId: 'r2-explicit-inbound-enable', enabled: true, expectedRevision: 0, port: 0 }) as NativeMcpStatus
    const grant = await endpoint.request({ type: 'localMcpCreateClient', operationId: 'r2-explicit-bound-client', name: 'Only this local test', projectId: f.created.projectId }) as NativeMcpClientCreated
    const client = new Client({ name: 'R2 schema parity', version: '1' }, { capabilities: {} }); cleanup.push(() => client.close())
    await client.connect(new StreamableHTTPClientTransport(new URL(enabled.endpoint!), { requestInit: { headers: { Authorization: `Bearer ${grant.token}` } } }))
    expect(client.getServerCapabilities()).toEqual({ tools: {}, resources: {}, prompts: {} })
    const advertised = [], native = f.service.nativeCatalog(); let cursor: string | undefined
    do { const page = await client.listTools(cursor ? { cursor } : {}); advertised.push(...page.tools); cursor = page.nextCursor } while (cursor)
    expect(advertised).toHaveLength(native.length + 1)
    for (const descriptor of native) {
      const actual = advertised.find(tool => tool.name === descriptor.name)!
      expect(actual.inputSchema, descriptor.name).toEqual(descriptor.inputSchema)
      expect(actual.outputSchema, descriptor.name).toEqual(descriptor.outputSchema)
      expect(actual.annotations).toEqual({ readOnlyHint: descriptor.access === 'read', destructiveHint: descriptor.access === 'write', idempotentHint: descriptor.idempotency === 'operation_receipt', openWorldHint: descriptor.mayCharge || descriptor.mayUpload })
    }
    const operationRead = advertised.find(tool => tool.name === 'mcp_operation_read')!
    expect(operationRead.annotations).toEqual({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false })
    expect((await f.projects.list('extension')).every(row => row.value.kind !== 'mcp')).toBe(true)
    expect(await f.projects.list('extension')).toEqual(originalExtensions)
    expect(await f.projects.list('settings', f.created.projectId)).toEqual(originalProjectSettings)
    expect((await f.projects.list('settings', f.created.projectId)).some(row => row.value.kind === 'directory_grant')).toBe(false)
    expect((await f.projects.list('extension')).some(row => row.value.authMode === 'oauth')).toBe(false)
    expect(await f.projects.get('settings', `cloud-upload-${f.created.projectId}`)).toBeUndefined()
    expect(f.credentials.size).toBe(0); expect(f.forbidden).not.toHaveBeenCalled()
    proofs.push({ id: 'production-inbound-default-off-exact-advertised-capabilities-full-schema-and-no-new-outbound-authority', database: f.database, protocol: enabled.protocolVersion, nativeCount: native.length, schemas: advertised, boundClientId: grant.client.clientId, boundSessionId: grant.client.sessionId, authority: { projectSettingsUnchanged: true, extensionInstallationsUnchanged: true, directoryGrants: 0, cloudUploadGrant: false, outboundCredentialWrites: 0, oauthInstallations: 0, modelSupplierRuntimeOAuthCalls: 0 } })
  })

  it('keeps an outbound lost result under the original Main call and active gate through reconnect, preventing both original replay and new-call bypass', async () => {
    const f = await fixture()
    const remote = await startCreativeMcpFixture({ token: 'r2-local-only-token', stateFile: join(f.directory, 'remote-state.json') }) as { url: string; state: { calls: { name: string }[]; writes: { value: string }[]; connections: number }; close(): Promise<void> }
    cleanup.push(() => remote.close())
    const installed = await f.extensions.configure({ operationId: 'r2-explicit-outbound-configuration', name: 'No business query contract', transport: 'http', url: remote.url, token: 'r2-local-only-token', projectIds: [f.created.projectId] }) as { id: string }
    const control = async (action: 'test' | 'enable') => f.extensions.control({ operationId: `r2-outbound-${action}`, id: installed.id, expectedRevision: (await f.projects.get('extension', installed.id))!.revision, action })
    await control('test'); await control('enable')
    const definitions = await f.extensions.definitions(f.created.projectId), tool = definitions.find(item => item.name.endsWith('_fixture_write_lost'))!
    const runtimeSessionId = 'r2-original-outbound-runtime', owner = await f.projects.session(f.created.sessionId)
    await f.projects.commit('r2-bind-original-runtime', {}, [{ kind: 'session', id: owner.id, projectId: f.created.projectId, expectedRevision: owner.revision, value: { ...owner.value, runtimeSessionId } }], null)
    const context = { projectId: f.created.projectId, ownerSessionId: f.created.sessionId, runtimeKey: 'r2-original-epoch', storeId: 'unstarted-r2', extensionFingerprint: '', extensionDefinitions: definitions, runtime: {}, scheduler: { snapshot: () => ({ works: [] }) } }
    const internal = f.service as unknown as { execute(projectId: string, context: unknown, invocation: RuntimeToolInvocation, signal: AbortSignal): Promise<RuntimeToolReceipt> }
    const invocation: RuntimeToolInvocation = { sessionId: runtimeSessionId, messageId: 'r2-model-message', callId: 'r2-original-call', toolName: tool.name, args: { value: 'accepted-once-response-lost' } }
    const invoke = (call = invocation) => internal.execute(f.created.projectId, context, call, new AbortController().signal)
    await expect(invoke()).rejects.toThrow('mcp_outcome_unknown')
    expect(remote.state.writes).toHaveLength(1)
    const original = (await f.projects.list('operation', f.created.projectId)).find(row => row.value.tool === tool.name && row.value.phase === 'reconciliation_required')!
    expect(original).toBeDefined()
    const gates = await f.service.gates.list(f.created.projectId)
    expect(gates).toHaveLength(1); expect(gates[0]!.value).toMatchObject({ active: true, unknownEffects: [{ operationId: original.id, tool: tool.name }] })
    await f.extensions.close()
    // Rebuild only the outbound catalog/connection; there is no verified task
    // query protocol to invoke and reconnect cannot supply one implicitly.
    expect(await f.extensions.restoreDefinitions(f.created.projectId, definitions)).toEqual(definitions)
    expect(await f.extensions.definitions(f.created.projectId)).toEqual(definitions)
    // Exact same-call replay may return its original rejected promise/error;
    // this must preserve the original unknown outcome and never call remotely.
    await expect(invoke()).rejects.toThrow(/mcp_outcome_unknown|original operation identity/)
    await expect(invoke({ ...invocation, callId: 'r2-must-not-bypass-with-new-id' })).rejects.toMatchObject({ code: 'creative_effect_reconciliation_required' })
    expect(await f.projects.get('operation', original.id)).toEqual(original)
    expect(await f.service.gates.list(f.created.projectId)).toEqual(gates)
    expect(remote.state.calls).toEqual([expect.objectContaining({ name: 'fixture_write_lost' })]); expect(remote.state.writes).toHaveLength(1)
    expect(f.forbidden).not.toHaveBeenCalled()
    proofs.push({ id: 'production-outbound-no-query-contract-original-journal-unknown-gate-no-original-or-new-id-replay-after-reconnect', database: f.database, original, gates, remote: remote.state })
  }, 20000)

  it('refuses an expanded project scope after discovery without a model, supplier or external call', async () => {
    const f = await fixture(), remote = await startCreativeMcpFixture({ token: 'r2-original-scope-token' }) as { url: string; state: { calls: unknown[]; writes: unknown[] }; close(): Promise<void> }
    cleanup.push(() => remote.close())
    const installed = await f.extensions.configure({ operationId: 'r2-fixed-scope-extension', name: 'Original project only', transport: 'http', url: remote.url, token: 'r2-original-scope-token', projectIds: [f.created.projectId] }) as { id: string }
    await f.extensions.control({ operationId: 'r2-test-fixed-scope', id: installed.id, expectedRevision: (await f.projects.get('extension', installed.id))!.revision, action: 'test' })
    await f.extensions.control({ operationId: 'r2-enable-fixed-scope', id: installed.id, expectedRevision: (await f.projects.get('extension', installed.id))!.revision, action: 'enable' })
    const definition = (await f.extensions.definitions(f.created.projectId)).find(tool => tool.name.endsWith('_fixture_write'))!
    const sibling = await f.projects.createProject({ operationId: 'r2-sibling-project', title: 'No grant to this project', creationMode: 'mixed' }) as { projectId: string }
    expect(await f.extensions.definitions(sibling.projectId)).not.toContainEqual(expect.objectContaining({ name: definition.name }))
    await expect(f.extensions.call(sibling.projectId, definition.name, { value: 'must-not-cross-project' })).rejects.toMatchObject({ code: 'extension_permission_revoked', outcome: 'not_executed' })
    expect(remote.state.calls).toHaveLength(0); expect(remote.state.writes).toHaveLength(0)
    expect((await f.projects.get('extension', installed.id))!.value.projectIds).toEqual([f.created.projectId]); expect(f.forbidden).not.toHaveBeenCalled()
    proofs.push({ id: 'production-discovery-does-not-grant-another-project', database: f.database, installedId: installed.id, originalProjectId: f.created.projectId, deniedProjectId: sibling.projectId, remote: remote.state })
  })
})
