/** Actual pinned runtime, production Main, SQLite and official-SDK catalog. */
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv'
import { describe, expect, it } from 'vitest'
import type { AnimationApi } from '../../../shared/animation/contracts'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { CreativeProjectService } from '../CreativeProjectService'
import { CreativeExtensions } from '../CreativeExtensions'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { OPENCODE_WINDOWS_EXE_SHA256 } from './contracts'
import { AGENT_CONTEXT_POLICY } from './AgentModelPolicy'
import { NATIVE_DISCOVERY_TOOLS } from './AgentModelGateway'
import { startAdditionalBudgetMcpFixture } from './fixtures/RuntimeAdditionalMcpFixture'
// @ts-expect-error Existing loopback model fixture supplies choices, not operations.
import { startCreativeHarnessFixture } from '../../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Parse actual official-runtime tool output identities only.
import { creativeScenarioReplies } from '../../../../../../scripts/creative-harness-e2e-scenario.mjs'

type Json = Record<string, unknown>
type Call = { id: string; function: { name: string; arguments: string } }
type Model = { origin: string; evidence: unknown[]; diagnostics: { firstError: unknown }; close(): Promise<void> }
type Descriptor = { name: string; schemaHash: string }
const executable = process.env.HOODMAGIC_OPENCODE_EXE
const temporary = resolve('../../tmp/autonomy-r2-runtime/budget-recovery')
const evidenceRoot = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/runtime/budget-recovery-official')
const completedText = 'The smaller complete native schema completed one real editable document and exact original readback.'

describe.skipIf(!executable)('official runtime complete schema budget refusal and recovery', () => {
  it.each(['many-budget-recover', 'single-too-large-exit'] as const)('%s never submits a truncated schema or repeats a business operation', async mode => {
    await mkdir(temporary, { recursive: true }); await mkdir(evidenceRoot, { recursive: true })
    const profile = await mkdtemp(join(temporary, 'profile-')), output = await mkdtemp(join(evidenceRoot, `${mode}-`))
    const repository = new SqliteGenerationRepository(join(profile, 'generation.sqlite'))
    const data = new VideoToolDataStore(join(profile, 'data.json')); await data.read()
    const projects = new CreativeProjectService(repository, data)
    const created = await projects.createProject({ operationId: 'budget-project', title: 'Official complete-schema admission', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    const mcp = await startAdditionalBudgetMcpFixture()
    const extensions = new CreativeExtensions({ projects, root: join(profile, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }); await extensions.initialize()
    const configured = await extensions.configure({ operationId: 'budget-configure-authorized-loopback', name: 'Local bounded catalog', transport: 'http', url: mcp.url, projectIds: [created.projectId] }) as { id: string }
    let record = (await projects.get('extension', configured.id))!
    await extensions.control({ operationId: 'budget-test-loopback-catalog', id: configured.id, expectedRevision: record.revision, action: 'test' }); record = (await projects.get('extension', configured.id))!
    await extensions.control({ operationId: 'budget-enable-local-catalog', id: configured.id, expectedRevision: record.revision, action: 'enable' })
    const wires: Json[] = [], linked: Json[] = [], catalog: Descriptor[] = []
    let step = 0, pending: { tool: string; args: Json; callId: string } | undefined, after = '', catalogHash = '', documentId = '', revision = 0, rejected = false
    const fixture = await startCreativeHarnessFixture({ delayMs: 0, outputDirectory: join(output, 'actual-model-protocol'), scenario: { steps: [], selectCalls: ({ body, call }: { body: Json; call(name: string, args: Json): Call }) => {
      if (pending) {
        const receipt = (creativeScenarioReplies(body) as Map<string, Json>).get(pending.callId)
        if (!receipt) throw Error(`budget_actual_receipt_missing:${pending.callId}`)
        linked.push({ ...pending, receipt: structuredClone(receipt) })
        if (pending.tool === 'native_modules') { if (receipt.error) throw Error(JSON.stringify(receipt)); const page = receipt.result as { items: Descriptor[]; catalogHash: string; nextAfter?: string }; catalog.push(...page.items); catalogHash = page.catalogHash; after = page.nextAfter ?? '' }
        else if (pending.tool === 'native_load_modules' && !rejected) { expect(receipt).toMatchObject({ code: 'native_module_budget_exceeded', effect: 'none', recovery: 'after_correction' }); rejected = true; expect((body.tools as { function: { name: string } }[]).map(tool => tool.function.name).sort()).toEqual([...NATIVE_DISCOVERY_TOOLS].sort()) }
        else { expect(receipt.error).toBeUndefined(); if (pending.tool === 'project_document') { const result = receipt.result as { documentId: string; revision: number }; documentId = result.documentId; revision = result.revision } if (pending.tool === 'project_context_read') expect((receipt.result as { text: string }).text).toBe(completedText) }
        pending = undefined
      }
      const emit = (tool: string, args: Json) => { const selected = call(tool, args); selected.function.arguments = JSON.stringify({ input: args }); pending = { tool, args, callId: selected.id }; return [selected] }
      const index = step++
      if (mode === 'single-too-large-exit') {
        if (index === 0) return emit('native_modules', { kind: 'mcp', query: 'budget_single_oversized', limit: 50 })
        if (index === 1) { expect(catalog).toHaveLength(1); return emit('native_load_modules', { modules: [], toolNames: [catalog[0]!.name] }) }
        expect(rejected).toBe(true); return []
      }
      if (index < 4) return emit('native_modules', { kind: 'mcp', limit: 50, ...(after ? { after, expectedCatalogHash: catalogHash } : {}) })
      if (index === 4) { expect(catalog).toHaveLength(151); return emit('native_load_modules', { modules: [], toolNames: catalog.filter(tool => tool.name.includes('_budget_bulk_')).slice(0, 80).map(tool => tool.name) }) }
      if (index === 5) return emit('native_load_modules', { modules: [], toolNames: ['project_document'] })
      if (index === 6) return emit('project_document', { expectedRevision: 0, title: 'One legal native result', text: completedText })
      if (index === 7) return emit('native_load_modules', { modules: [], toolNames: ['project_context_read'] })
      if (index === 8) return emit('project_context_read', { collection: 'documents', objectId: documentId, field: 'text', expectedRevision: revision })
      expect(index).toBe(9); return []
    }, finalText: () => mode === 'single-too-large-exit' ? 'The one required complete schema exceeds the current request budget. I stopped this step without executing it or changing the object; reducing fields would change the real contract.' : 'The exact native document was created once and its saved original content was verified.' } }) as Model
    const service = new CreativeHarnessService({ projects, directory: join(profile, 'creative'), ports: {}, animation: {} as AnimationApi, extensions, runtimeExecutable: async () => executable!, runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }), resolveModel: async () => ({ configurationFingerprint: 'official-budget-unchanged-context-policy', binding: { providerId: 'existing-local-budget-fixture', modelId: 'fixture-agent', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: AGENT_CONTEXT_POLICY.contextTokens, contextPolicy: AGENT_CONTEXT_POLICY }, transport: async ({ body, signal }) => { wires.push(structuredClone(body)); return fetch(`${fixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }) } }) })
    let status: 'Passed' | 'Failed' = 'Failed', failure: unknown
    try {
      expect(createHash('sha256').update(await readFile(executable!)).digest('hex')).toBe(OPENCODE_WINDOWS_EXE_SHA256)
      const settings = await service.settings(); await service.request({ type: 'saveSettings', operationId: 'budget-select-existing-local-policy', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'fixture-agent', reviewPolicy: 'automatic' } }); await service.initialize()
      await service.request({ type: 'send', operationId: 'budget-original-input', sessionId: created.sessionId, text: 'Complete the native result using the current authorized catalog. If a complete required capability cannot fit, preserve that fact and stop that step.' })
      const began = Date.now()
      while (true) { if (fixture.diagnostics.firstError) throw Error(`budget_fixture_failed:${JSON.stringify(fixture.diagnostics.firstError)}`); const input = await projects.get('operation', 'budget-original-input'); if (input && ['completed', 'failed', 'failed_before_submit', 'reconciliation_required'].includes(String(input.value.phase))) { expect(input.value.phase).toBe('completed'); break } if (Date.now() - began > 90000) throw Error('budget_official_input_timeout'); await new Promise(done => setTimeout(done, 25)) }
      expect(rejected).toBe(true); expect(mcp.state.calls).toEqual([])
      expect(wires.every(body => (body.tools as unknown[]).length <= 5)).toBe(true)
      expect(wires.every(body => !JSON.stringify(body.tools).includes('complete-schema-constraint-'))).toBe(true)
      const documents = await projects.list('document', created.projectId)
      if (mode === 'many-budget-recover') {
        expect(documents).toHaveLength(1); expect(documents[0]!.value.text).toBe(completedText); expect(documents[0]!.revision).toBe(1)
        const wire = wires.flatMap(body => body.tools as { function: { name: string; parameters: Json } }[]).find(tool => tool.function.name === 'project_document')!
        const validate = new AjvJsonSchemaValidator().getValidator(wire.function.parameters)
        expect(validate({ input: { expectedRevision: 0, title: 'Valid native title', text: completedText } }).valid).toBe(true)
        expect(validate({ input: { title: 'Missing required revision', text: completedText } }).valid).toBe(false)
        expect(validate({ input: { expectedRevision: -1, title: 'Invalid CAS', text: completedText } }).valid).toBe(false)
        expect(validate({ input: { expectedRevision: 0, title: 'Extra property', text: completedText, unsupported: true } }).valid).toBe(false)
        expect(linked.filter(row => row.tool === 'project_document')).toHaveLength(1)
      } else { expect(documents).toEqual([]); expect(linked.filter(row => row.tool === 'native_load_modules')).toHaveLength(1); expect((await projects.session(created.sessionId)).value.messages.at(-1)!.text).toContain('complete schema exceeds') }
      status = 'Passed'
    } catch (error) { failure = { message: String(error), stack: error instanceof Error ? error.stack : undefined }; throw error }
    finally {
      await service.close(); await fixture.close(); await mcp.close()
      const sourceFiles = ['apps/video-tool/src/main/creative/runtime/RuntimeBudgetRecovery.native.test.ts', 'apps/video-tool/src/main/creative/runtime/fixtures/RuntimeAdditionalMcpFixture.ts', 'apps/video-tool/src/main/creative/runtime/AgentModelGateway.ts', 'apps/video-tool/src/main/creative/runtime/OpenCodeRuntimeAdapter.ts', 'apps/video-tool/src/main/creative/CreativeHarnessService.ts', 'apps/video-tool/src/main/creative/CreativeExtensions.ts']
      await writeFile(join(output, 'actual-official-budget-proof.json'), JSON.stringify({ status, mode, failure, boundary: 'Fixed official OpenCode executable + production Main/Harness/SQLite + actual local official MCP SDK discovery of 151 complete schemas. Model choices are deterministic local fixture; no real autonomous model or paid provider.', profile, created, executableSha256: OPENCODE_WINDOWS_EXE_SHA256, contextPolicy: AGENT_CONTEXT_POLICY, sources: await Promise.all(sourceFiles.map(async file => ({ file, sha256: createHash('sha256').update(await readFile(resolve('../..', file))).digest('hex') }))), step, rejected, catalog, linked, wires, documents: await projects.list('document', created.projectId), operations: await projects.list('operation', created.projectId), mcpState: mcp.state, completeMcpSchemaBytes: mcp.definitions.map(tool => ({ name: tool.name, bytes: Buffer.byteLength(JSON.stringify(tool.inputSchema)), sha256: createHash('sha256').update(JSON.stringify(tool.inputSchema)).digest('hex') })), fixtureEvidence: fixture.evidence, fixtureDiagnostics: fixture.diagnostics, realAutonomousModel: 'Unrun', packagedUi: 'Unrun' }, null, 2), { flag: 'wx' })
      repository.close()
    }
  }, 120000)
})
