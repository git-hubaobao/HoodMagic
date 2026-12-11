/** Official runtime + production Main/SQLite. Only planning choices and MCP
 * supplier data use existing isolated local protocol fixtures. */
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
import { creativeFingerprint } from '../CreativeStore'
import { OPENCODE_WINDOWS_EXE_SHA256, type RuntimeProgressState } from './contracts'
import { RUNTIME_NO_PROGRESS_CORRECTION } from './RuntimeToolLoopGuard'
// @ts-expect-error Existing authorized loopback model fixture; no domain execution.
import { startCreativeHarnessFixture } from '../../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Existing official-SDK local MCP fixture; no third-party service.
import { startCreativeMcpFixture } from '../../../../../../scripts/creative-harness-mcp-fixture.mjs'
// @ts-expect-error Reads only real official-runtime tool outputs.
import { creativeScenarioReplies } from '../../../../../../scripts/creative-harness-e2e-scenario.mjs'
// @ts-expect-error Model-side discovery uses real Main directory/load receipts.
import { createRuntimeDiscoveryFixture } from '../../../../../../scripts/creative-runtime-discovery-fixture.mjs'

type Json = Record<string, unknown>
type Call = { id: string; function: { name: string; arguments: string } }
type Model = { origin: string; evidence: unknown[]; diagnostics: { firstError: unknown }; close(): Promise<void> }
type Mcp = { url: string; state: { calls: { name: string; at: string }[]; writes: unknown[] }; close(): Promise<void> }
const executable = process.env.HOODMAGIC_OPENCODE_EXE
const temporary = resolve('../../tmp/autonomy-r2-runtime/additional')
const outputRoot = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/runtime/additional-official')
const skillMarker = 'LOCAL_MANAGED_SKILL_ACTUAL_VERSION_1'
const historyMarker = 'EARLIER_GENUINE_USER_CONTEXT_7d34483f'
const pause = (ms: number) => new Promise(done => setTimeout(done, ms))

describe.skipIf(!executable)('official runtime additional discovery and progress boundaries', () => {
  it.each(['native-skill-mcp-native', 'long-read-only-pages'] as const)('%s uses actual authorized receipts without hand attachments', async mode => {
    await mkdir(temporary, { recursive: true }); await mkdir(outputRoot, { recursive: true })
    const profile = await mkdtemp(join(temporary, 'profile-')), output = await mkdtemp(join(outputRoot, `${mode}-`))
    const repository = new SqliteGenerationRepository(join(profile, 'generation.sqlite'))
    const data = new VideoToolDataStore(join(profile, 'data.json')); await data.read()
    const projects = new CreativeProjectService(repository, data)
    const created = await projects.createProject({ operationId: 'additional-project', title: 'Additional official local acceptance', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    const credentials = new Map<string, string>()
    const extensions = new CreativeExtensions({ projects, root: join(profile, 'extensions'), credentials: { get: async id => credentials.get(id), set: async (id, value) => { credentials.set(id, value) }, delete: async id => { credentials.delete(id) } } })
    await extensions.initialize()
    const skillSource = join(profile, 'skill-source'); await mkdir(skillSource)
    await writeFile(join(skillSource, 'SKILL.md'), `---\nname: runtime-local-reentry\ndescription: Isolated already authorized evidence skill\n---\n${skillMarker}\nRead the actual original receipt and preserve the same native document identity.\n`)
    const installed = await extensions.installSkill('additional-install-local-skill', skillSource, 'local-acceptance', '1') as { id: string }
    const skillRecord = (await projects.get('extension', installed.id))!
    await extensions.control({ operationId: 'additional-authorize-local-skill', id: installed.id, expectedRevision: skillRecord.revision, action: 'enable', projectIds: [created.projectId] })
    const mcp = await startCreativeMcpFixture({ token: 'local-evidence-only-key', stateFile: join(output, 'actual-mcp-state.json'), loseResponse: false }) as Mcp
    const configured = await extensions.configure({ operationId: 'additional-configure-mcp', name: 'Existing loopback evidence MCP', transport: 'http', url: mcp.url, token: 'local-evidence-only-key', projectIds: [created.projectId] }) as { id: string }
    let record = (await projects.get('extension', configured.id))!
    await extensions.control({ operationId: 'additional-test-mcp', id: configured.id, expectedRevision: record.revision, action: 'test' }); record = (await projects.get('extension', configured.id))!
    await extensions.control({ operationId: 'additional-enable-mcp', id: configured.id, expectedRevision: record.revision, action: 'enable' })
    const definitions = await extensions.definitions(created.projectId)
    const skill = definitions.find(tool => tool.capability?.installationId === installed.id)!.name
    const echo = definitions.find(tool => tool.name.endsWith('_fixture_echo'))!.name
    const wait = definitions.find(tool => tool.name.endsWith('_fixture_wait'))!.name
    const seededText = Array.from({ length: 8 }, (_, index) => `ORIGINAL_PAGE_${index}_${String(index).repeat(112)}\n`).join('')
    await projects.commit('additional-seed-original-document', { seededText }, [{ kind: 'document', id: 'additional-readonly-original', projectId: created.projectId, expectedRevision: 0, value: { title: 'Original read-only document', text: seededText } }], null)
    const originalDocuments = await projects.list('document', created.projectId)
    const requests: Json[] = [], linked: Json[] = [], discover = createRuntimeDiscoveryFixture()
    let pending: { tool: string; args: Json; callId: string } | undefined, step = 0, documentId = '', revision = 0, startedAt = 0
    const instructions: { tool: string; args(): Json; inspect?(receipt: Json): void }[] = mode === 'native-skill-mcp-native' ? [
      { tool: 'project_document', args: () => ({ expectedRevision: 0, title: 'One editable reentry result', text: 'Native original before extensions' }), inspect: receipt => { const result = receipt.result as { documentId: string; revision: number }; documentId = result.documentId; revision = result.revision } },
      { tool: skill, args: () => ({}), inspect: receipt => { expect(JSON.stringify(receipt)).toContain(skillMarker) } },
      { tool: echo, args: () => ({ value: skillMarker }), inspect: receipt => { expect(JSON.stringify(receipt)).toContain(skillMarker) } },
      { tool: 'project_document', args: () => ({ documentId, expectedRevision: revision, title: 'One editable reentry result', text: `${historyMarker}\n${skillMarker}\nActual native edit after both authorized extension reads.` }), inspect: receipt => { revision = (receipt.result as { revision: number }).revision } },
      { tool: 'project_context_read', args: () => ({ collection: 'documents', objectId: documentId, field: 'text', expectedRevision: revision }), inspect: receipt => { expect(JSON.stringify(receipt)).toContain(historyMarker); expect(JSON.stringify(receipt)).toContain(skillMarker) } },
    ] : [
      { tool: wait, args: () => ({ delayMs: 6200 }) },
      ...Array.from({ length: 8 }, (_, index) => ({ tool: 'project_context_read', args: () => ({ collection: 'documents', objectId: 'additional-readonly-original', field: 'text', expectedRevision: 1, offset: index * 128, limit: 128 }), inspect: (receipt: Json) => { expect((receipt.result as { text: string }).text).toBe(seededText.slice(index * 128, index * 128 + 128)) } })),
    ]
    const fixture = await startCreativeHarnessFixture({ delayMs: 0, outputDirectory: join(output, 'actual-model-protocol'), scenario: { steps: [], selectCalls: ({ body, userText, call }: { body: Json; userText: string; call(name: string, args: Json): Call }) => {
      if (!userText.includes('ADDITIONAL_TARGET')) return []
      if (pending) {
        const receipt = (creativeScenarioReplies(body) as Map<string, Json>).get(pending.callId)
        if (!receipt || receipt.error) throw Error(`additional_actual_receipt_failed:${JSON.stringify({ pending, receipt })}`)
        linked.push({ ...pending, receipt: structuredClone(receipt) }); instructions[step - 1]!.inspect?.(receipt); pending = undefined
      }
      const instruction = instructions[step]
      if (!instruction) return []
      const discovery = discover(body, call, instruction.tool); if (discovery) return [discovery]
      const args = instruction.args(), selected = call(instruction.tool, args)
      selected.function.arguments = JSON.stringify({ input: args }); pending = { tool: instruction.tool, args, callId: selected.id }; step++
      return [selected]
    } } }) as Model
    const service = new CreativeHarnessService({ projects, directory: join(profile, 'creative'), extensions, ports: {}, animation: {} as AnimationApi, runtimeExecutable: async () => executable!, runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }), resolveModel: async () => ({ configurationFingerprint: 'additional-official-local-existing-binding', binding: { providerId: 'authorized-local-protocol-fixture', modelId: 'fixture-agent', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 128000 }, transport: async ({ body, signal }) => {
      const states = (await projects.list('operation', created.projectId)).filter(row => row.value.kind === 'runtime_progress').map(row => row.value.state as RuntimeProgressState)
      requests.push({ index: requests.length, at: new Date().toISOString(), corrected: JSON.stringify(body).includes(RUNTIME_NO_PROGRESS_CORRECTION), body: structuredClone(body), states })
      return fetch(`${fixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
    } }) })
    let status: 'Passed' | 'Failed' = 'Failed', failure: unknown
    const finish = async (id: string) => { const began = Date.now(); while (true) { if (fixture.diagnostics.firstError) throw Error(`additional_model_failed:${JSON.stringify(fixture.diagnostics.firstError)}`); const input = await projects.get('operation', id); if (input && ['completed', 'failed', 'failed_before_submit', 'reconciliation_required'].includes(String(input.value.phase))) return input; if (Date.now() - began > 80000) throw Error(`additional_timeout:${id}`); await pause(25) } }
    try {
      expect(createHash('sha256').update(await readFile(executable!)).digest('hex')).toBe(OPENCODE_WINDOWS_EXE_SHA256)
      const settings = await service.settings(); await service.request({ type: 'saveSettings', operationId: 'additional-explicit-local-settings', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'fixture-agent', reviewPolicy: 'automatic' } }); await service.initialize()
      await service.request({ type: 'send', operationId: 'additional-earlier-user-turn', sessionId: created.sessionId, text: `Please retain this necessary earlier user fact: ${historyMarker}` }); expect((await finish('additional-earlier-user-turn')).value.phase).toBe('completed')
      startedAt = Date.now()
      await service.request({ type: 'send', operationId: 'additional-original-target', sessionId: created.sessionId, text: mode === 'native-skill-mcp-native' ? 'ADDITIONAL_TARGET: Use the already authorized local instructions and context to complete the same editable native result, then verify the saved content.' : 'ADDITIONAL_TARGET: Read and summarize the existing original only. Wait for the authorized long read, inspect every distinct page, and do not create or change anything.' })
      const input = await finish('additional-original-target')
      expect(input.value.phase).toBe('completed'); expect(step).toBe(instructions.length); expect(linked).toHaveLength(instructions.length)
      expect(input.value.context).toEqual([])
      expect((await projects.session(created.sessionId)).value.messages.find(message => message.turnId === input.id && message.role === 'user')!.inputReferences).toEqual([])
      expect(requests.some(request => JSON.stringify(request.body).includes(historyMarker))).toBe(true)
      expect(requests.some(request => request.corrected)).toBe(false)
      expect((await projects.list('operation', created.projectId)).filter(row => row.value.kind === 'runtime_known_stop')).toEqual([])
      expect(await service.gates.list(created.projectId)).toEqual([]); expect(mcp.state.writes).toEqual([])
      if (mode === 'native-skill-mcp-native') { expect((await projects.get('document', documentId))!.value.text).toContain(skillMarker); expect(revision).toBe(2); expect(mcp.state.calls.map(call => call.name)).toEqual(['fixture_echo']) }
      else { expect(Date.now() - startedAt).toBeGreaterThan(6200); expect(await projects.list('document', created.projectId)).toEqual(originalDocuments); expect(mcp.state.calls.map(call => call.name)).toEqual(['fixture_wait']); expect(linked.filter(row => row.tool === 'project_context_read')).toHaveLength(8) }
      status = 'Passed'
    } catch (error) { failure = { message: String(error), stack: error instanceof Error ? error.stack : undefined }; throw error }
    finally {
      await service.close(); await fixture.close(); await mcp.close()
      const sourceFiles = ['apps/video-tool/src/main/creative/runtime/RuntimeAutonomyAdditional.native.test.ts', 'apps/video-tool/src/main/creative/CreativeHarnessService.ts', 'apps/video-tool/src/main/creative/CreativeExtensions.ts', 'apps/video-tool/src/main/creative/runtime/RuntimeToolLoopGuard.ts', 'apps/video-tool/src/main/creative/runtime/AgentModelGateway.ts']
      await writeFile(join(output, 'actual-official-additional-proof.json'), JSON.stringify({ status, mode, failure, boundary: 'Production Main/Harness/document CAS/SQLite + fixed official runtime + actual managed Skill read and/or official SDK loopback MCP. Local deterministic model choices; no real autonomous model, paid media supplier or packaged UI.', profile, created, executableSha256: OPENCODE_WINDOWS_EXE_SHA256, elapsedMilliseconds: Date.now() - startedAt, noHandAttachments: true, sources: await Promise.all(sourceFiles.map(async file => ({ file, sha256: createHash('sha256').update(await readFile(resolve('../..', file))).digest('hex') }))), linked, requests, documentsBefore: originalDocuments, documentsAfter: await projects.list('document', created.projectId), operations: await projects.list('operation', created.projectId), mcpState: mcp.state, fixtureEvidence: fixture.evidence, fixtureDiagnostics: fixture.diagnostics, autonomousRealModel: 'Unrun', packagedUi: 'Unrun', physicalIme: 'Unrun', evidenceFingerprint: creativeFingerprint({ mode, linked }) }, null, 2), { flag: 'wx' })
      repository.close()
    }
  }, 110000)
})
