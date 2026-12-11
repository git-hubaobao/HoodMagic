/** Actual fixed official runtime + production Main/SQLite/managed outbound MCP.
 * The model decisions and remote read payloads are isolated local fixtures. */
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { AnimationApi } from '../../../shared/animation/contracts'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { CreativeProjectService } from '../CreativeProjectService'
import { CreativeExtensions } from '../CreativeExtensions'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { OPENCODE_WINDOWS_EXE_SHA256 } from './contracts'
// @ts-expect-error Existing authorized loopback deterministic model fixture.
import { startCreativeHarnessFixture } from '../../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Existing official SDK loopback MCP fixture.
import { startCreativeMcpFixture } from '../../../../../../scripts/creative-harness-mcp-fixture.mjs'
// @ts-expect-error Parse only actual linked official runtime receipts.
import { creativeScenarioReplies } from '../../../../../../scripts/creative-harness-e2e-scenario.mjs'
// @ts-expect-error Model choices discover real Main descriptors and complete schemas.
import { createRuntimeDiscoveryFixture } from '../../../../../../scripts/creative-runtime-discovery-fixture.mjs'

type Json = Record<string, unknown>
type Call = { id: string; function: { name: string; arguments: string } }
type Model = { origin: string; evidence: unknown[]; diagnostics: { firstError: unknown }; close(): Promise<void> }
type Mcp = { url: string; state: { calls: { name: string }[]; writes: unknown[]; discoveries: number }; close(): Promise<void> }
const executable = process.env.HOODMAGIC_OPENCODE_EXE
const outputRoot = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/runtime/catalog-generation-official')
const pause = (ms: number) => new Promise(done => setTimeout(done, ms))
const object = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {}
function identity(body: Json) {
  for (const message of [...body.messages as Json[]].reverse()) {
    if (message.role !== 'user') continue
    const content = typeof message.content === 'string' ? message.content : (message.content as Json[]).map(part => part.text ?? '').join('\n')
    const line = content.split('\n').find(part => part.startsWith('{"fullManifest":'))
    if (line) return object(object(JSON.parse(line).context).identity) as { turnId: string; inputId: string }
  }
  throw Error('catalog_generation_original_identity_missing')
}

describe.skipIf(!executable)('official runtime outbound complete catalog generations', () => {
  it.each(['catalog-reparse', 'late-retired-handshake'] as const)('%s keeps original calls and current schema generations distinct', async mode => {
    await mkdir(resolve('../../tmp/autonomy-r2-runtime/catalog-generation'), { recursive: true }); await mkdir(outputRoot, { recursive: true })
    const profile = await mkdtemp(join(resolve('../../tmp/autonomy-r2-runtime/catalog-generation'), 'profile-')), output = await mkdtemp(join(outputRoot, `${mode}-`))
    const repository = new SqliteGenerationRepository(join(profile, 'generation.sqlite')), data = new VideoToolDataStore(join(profile, 'data.json')); await data.read()
    const projects = new CreativeProjectService(repository, data), created = await projects.createProject({ operationId: 'catalog-generation-project', title: 'Actual outbound schema generations', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    const second = await projects.createSession({ operationId: 'catalog-generation-second-session', projectId: created.projectId, title: 'Independent current generation' }) as { sessionId: string }
    const mcp = await startCreativeMcpFixture({ token: 'isolated-local-catalog-token', loseResponse: false, stateFile: join(output, 'actual-mcp-state.json') }) as Mcp
    let catalogVersion = 1, holdInitialize = false, handshakeEntered!: () => void, releaseHandshake!: () => void, held = false
    const entered = new Promise<void>(done => { handshakeEntered = done }), hold = new Promise<void>(done => { releaseHandshake = done })
    const fetchImpl: typeof fetch = async (input, init) => {
      const response = await fetch(input, init), method = typeof init?.body === 'string' ? object(JSON.parse(init.body)).method : ''
      if (method === 'initialize' && holdInitialize) { holdInitialize = false; held = true; handshakeEntered(); await hold }
      if (method !== 'tools/list') return response
      const value = await response.json() as { result: { tools: Json[] } }
      for (const tool of value.result.tools) {
        tool.title = `Actual complete fixture schema ${catalogVersion}`
        tool.outputSchema = { type: 'object', properties: { catalogVersion: { const: catalogVersion }, nested: { type: 'object', properties: { exact: { type: 'string', minLength: catalogVersion } }, required: ['exact'], additionalProperties: false } }, required: ['catalogVersion'], additionalProperties: false }
        tool._meta = { 'hoodmagic.test/catalogVersion': catalogVersion }
      }
      return new Response(JSON.stringify(value), { status: response.status, headers: response.headers })
    }
    const credentials = new Map<string, string>(), extensions = new CreativeExtensions({ projects, root: join(profile, 'extensions'), fetchImpl, credentials: { get: async id => credentials.get(id), set: async (id, value) => { credentials.set(id, value) }, delete: async id => { credentials.delete(id) } } }); await extensions.initialize()
    const installed = await extensions.configure({ operationId: 'catalog-generation-configure', name: 'Existing local complete catalog', transport: 'http', url: mcp.url, token: 'isolated-local-catalog-token', projectIds: [created.projectId] }) as { id: string }
    const control = async (action: 'test' | 'enable') => extensions.control({ operationId: `${action}-${catalogVersion}-${Date.now()}`, id: installed.id, expectedRevision: (await projects.get('extension', installed.id))!.revision, action })
    await control('test'); await control('enable')
    const old = (await extensions.definitions(created.projectId)).find(tool => tool.name.endsWith('_fixture_echo'))!, generations: unknown[] = [{ version: 1, definition: old }]
    let current = old
    const pending = new Map<string, { turnId: string; tool: string; callId: string; schema?: boolean }>()
    const state = new Map<string, number>(), discovers = new Map<string, ReturnType<typeof createRuntimeDiscoveryFixture>>(), linked: Json[] = [], wires: Json[] = []
    const fixture = await startCreativeHarnessFixture({ delayMs: 0, outputDirectory: join(output, 'actual-model-protocol'), scenario: { steps: [], selectCalls: ({ body, call }: { body: Json; call(name: string, args: Json): Call }) => {
      const { turnId } = identity(body)
      const previous = pending.get(turnId)
      if (previous) {
        const receipt = (creativeScenarioReplies(body) as Map<string, Json>).get(previous.callId)
        if (!receipt) throw Error(`catalog_generation_receipt_missing:${previous.callId}`)
        linked.push({ ...previous, receipt: structuredClone(receipt) })
        pending.delete(turnId)
        if (previous.schema) { expect(JSON.stringify(receipt)).toContain('catalogVersion'); expect(JSON.stringify(receipt)).toContain('minLength'); state.set(turnId, 1) }
        else {
        if (turnId === 'catalog-original-old' && mode === 'catalog-reparse') expect(receipt).toMatchObject({ effect: 'none', recovery: 'after_correction', code: 'mcp_catalog_changed' })
        else if (turnId === 'catalog-original-old' && mode === 'late-retired-handshake') expect(receipt).toMatchObject({ effect: 'none', recovery: 'after_correction', code: 'mcp_connection_rejected_before_tool' })
        else expect(receipt.error).toBeUndefined()
          state.set(turnId, 2); return []
        }
      }
      if (state.get(turnId) === 2) return []
      const selectedTool = turnId === 'catalog-original-old' ? old.name : current.name
      let discover = discovers.get(turnId); if (!discover) { discover = createRuntimeDiscoveryFixture(); discovers.set(turnId, discover) }
      const discovery = discover(body, call, selectedTool); if (discovery) return [discovery]
      if (mode === 'catalog-reparse' && turnId === 'catalog-current-new' && !state.get(turnId)) {
        const args = { toolName: current.name, schemaType: 'output', expectedSchemaHash: current.schemaHash, offset: 0, limit: 8000 }, selected = call('native_schema_read', args); selected.function.arguments = JSON.stringify({ input: args }); pending.set(turnId, { turnId, tool: 'native_schema_read', callId: selected.id, schema: true }); return [selected]
      }
      const selected = call(selectedTool, { value: turnId }); selected.function.arguments = JSON.stringify({ input: { value: turnId } }); state.set(turnId, 1); pending.set(turnId, { turnId, tool: selectedTool, callId: selected.id }); return [selected]
    } } }) as Model
    let catalogChanged = false
    const service = new CreativeHarnessService({ projects, directory: join(profile, 'creative'), extensions, ports: {}, animation: {} as AnimationApi, runtimeExecutable: async () => executable!, runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }), resolveModel: async () => ({ configurationFingerprint: 'official-outbound-generation-local-binding', binding: { providerId: 'existing-local-protocol', modelId: 'fixture-agent', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 128000 }, transport: async ({ body, signal }) => {
      const id = identity(body); wires.push({ ...id, body: structuredClone(body) })
      if (mode === 'catalog-reparse' && id.turnId === 'catalog-original-old' && !catalogChanged && (body.tools as { function: { name: string } }[]).some(tool => tool.function.name === old.name)) {
        catalogVersion = 2; await control('test'); current = (await extensions.definitions(created.projectId)).find(tool => tool.name.endsWith('_fixture_echo'))!; generations.push({ version: 2, definition: current }); catalogChanged = true
      }
      return fetch(`${fixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
    } }) })
    const finish = async (id: string) => { const began = Date.now(); while (true) { if (fixture.diagnostics.firstError) throw Error(JSON.stringify(fixture.diagnostics.firstError)); const row = await projects.get('operation', id); if (row && ['completed', 'failed', 'failed_before_submit', 'reconciliation_required'].includes(String(row.value.phase))) { expect(row.value.phase).toBe('completed'); return row } if (Date.now() - began > 80000) throw Error(`catalog_generation_timeout:${id}`); await pause(25) } }
    let status: 'Passed' | 'Failed' = 'Failed', failure: unknown
    try {
      expect(createHash('sha256').update(await readFile(executable!)).digest('hex')).toBe(OPENCODE_WINDOWS_EXE_SHA256)
      const settings = await service.settings(); await service.request({ type: 'saveSettings', operationId: 'catalog-generation-explicit-settings', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'fixture-agent', reviewPolicy: 'automatic', inferenceConcurrency: 2 } }); await service.initialize()
      if (mode === 'late-retired-handshake') holdInitialize = true
      await service.request({ type: 'send', operationId: 'catalog-original-old', sessionId: created.sessionId, text: 'Read using the current authorized local MCP and preserve the exact original receipt.' })
      if (mode === 'late-retired-handshake') { await Promise.race([entered, pause(65000).then(() => { throw Error('actual_official_handshake_not_entered') })]); await extensions.close() }
      else await finish('catalog-original-old')
      await service.request({ type: 'send', operationId: 'catalog-current-new', sessionId: second.sessionId, text: 'Discover the current complete authorized catalog again and read once.' })
      await finish('catalog-current-new')
      releaseHandshake(); await finish('catalog-original-old')
      expect(mcp.state.calls.map(call => call.name)).toEqual(['fixture_echo']); expect(mcp.state.writes).toEqual([])
      expect(linked).toHaveLength(mode === 'catalog-reparse' ? 3 : 2); expect(await service.gates.list(created.projectId)).toEqual([])
      if (mode === 'catalog-reparse') {
        expect(current.name).not.toBe(old.name); expect(current.schemaHash).not.toBe(old.schemaHash)
        expect(current.outputSchema).toMatchObject({ properties: { catalogVersion: { const: 2 }, nested: { properties: { exact: { minLength: 2 } } } } })
        const currentWire = wires.filter(row => row.turnId === 'catalog-current-new').map(row => JSON.stringify(row.body)).join('\n')
        expect(currentWire).toContain(current.name); expect(currentWire).toContain('catalogVersion'); expect(currentWire).toContain('minLength')
        expect((await extensions.definitions(created.projectId)).find(tool => tool.name.endsWith('_fixture_echo'))!.schemaHash).toBe(current.schemaHash)
      } else { expect(held).toBe(true); expect((await extensions.list() as { id: string; value: Json }[]).find(row => row.id === installed.id)!.value.connectionState).toBe('connected') }
      status = 'Passed'
    } catch (error) { failure = { message: String(error), stack: error instanceof Error ? error.stack : undefined }; throw error }
    finally {
      releaseHandshake(); await service.close(); await fixture.close(); await mcp.close()
      const sources = ['apps/video-tool/src/main/creative/runtime/RuntimeCatalogGeneration.native.test.ts', 'apps/video-tool/src/main/creative/CreativeExtensions.ts', 'apps/video-tool/src/main/creative/CreativeHarnessService.ts', 'apps/video-tool/src/main/creative/runtime/AgentModelGateway.ts', 'apps/video-tool/src/main/creative/runtime/OpenCodeRuntimeAdapter.ts']
      await writeFile(join(output, 'actual-official-catalog-generation-proof.json'), JSON.stringify({ status, mode, failure, boundary: 'Production Main/Harness/SQLite/managed outbound MCP + fixed official OpenCode + actual official SDK local MCP transport. Complete catalog list response metadata is deterministically versioned by test-owned fetch wrapper; actual business echo is real local SDK server. No real model autonomy, third-party MCP, OAuth, provider media or packaged UI.', profile, created, second, runtimeSha256: OPENCODE_WINDOWS_EXE_SHA256, sources: await Promise.all(sources.map(async file => ({ file, sha256: createHash('sha256').update(await readFile(resolve('../..', file))).digest('hex') }))), generations, linked, wires, mcpState: mcp.state, extension: await projects.get('extension', installed.id), operations: await projects.list('operation', created.projectId), fixtureEvidence: fixture.evidence, fixtureDiagnostics: fixture.diagnostics, realAutonomousModel: 'Unrun', packagedUi: 'Unrun' }, null, 2), { flag: 'wx' }); repository.close()
    }
  }, 180000)
})
