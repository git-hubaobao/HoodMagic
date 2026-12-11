/** Actual official-runtime stop races; production Main/SQLite owns facts. */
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
import { OPENCODE_WINDOWS_EXE_SHA256, type RuntimeProgressState } from './contracts'
import { RUNTIME_NO_PROGRESS_CORRECTION } from './RuntimeToolLoopGuard'
// @ts-expect-error Existing local model protocol, no domain operation simulation.
import { startCreativeHarnessFixture } from '../../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Existing official SDK local MCP fixture.
import { startCreativeMcpFixture } from '../../../../../../scripts/creative-harness-mcp-fixture.mjs'
// @ts-expect-error Parse only actual linked official-runtime tool outputs.
import { creativeScenarioReplies } from '../../../../../../scripts/creative-harness-e2e-scenario.mjs'
// @ts-expect-error Model choices discover actual Main directory/schema receipts.
import { createRuntimeDiscoveryFixture } from '../../../../../../scripts/creative-runtime-discovery-fixture.mjs'

type Json = Record<string, unknown>
type Call = { id: string; function: { name: string; arguments: string } }
type Model = { origin: string; evidence: unknown[]; diagnostics: { firstError: unknown }; close(): Promise<void> }
type Mcp = { url: string; state: { calls: { name: string; at: string }[]; writes: unknown[] }; close(): Promise<void> }
const executable = process.env.HOODMAGIC_OPENCODE_EXE
const temporary = resolve('../../tmp/autonomy-r2-runtime/stop-races')
const evidenceRoot = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/runtime/stop-races-official')
const pause = (ms: number) => new Promise(done => setTimeout(done, ms))

describe.skipIf(!executable)('official runtime active receipts and stop-proof CAS boundaries', () => {
  it.each(['gate-after-inspection', 'active-subwork', 'late-native-write-receipt'] as const)('%s never signs a safe stop from a memory zero count', async mode => {
    await mkdir(temporary, { recursive: true }); await mkdir(evidenceRoot, { recursive: true })
    const profile = await mkdtemp(join(temporary, 'profile-')), output = await mkdtemp(join(evidenceRoot, `${mode}-`))
    const repository = new SqliteGenerationRepository(join(profile, 'generation.sqlite'))
    const data = new VideoToolDataStore(join(profile, 'data.json')); await data.read()
    const projects = new CreativeProjectService(repository, data)
    const created = await projects.createProject({ operationId: 'stop-race-project', title: 'Owned official stop races', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    await projects.commit('stop-race-existing-originals', {}, ['observed-original', 'late-write-target'].map(id => ({ kind: 'document' as const, id, projectId: created.projectId, expectedRevision: 0, value: { title: id, text: `Saved original ${id}` } })), null)
    const credentials = new Map<string, string>()
    const extensions = new CreativeExtensions({ projects, root: join(profile, 'extensions'), credentials: { get: async id => credentials.get(id), set: async (id, value) => { credentials.set(id, value) }, delete: async id => { credentials.delete(id) } } }); await extensions.initialize()
    const mcp = await startCreativeMcpFixture({ token: 'local-stop-race-fixture', stateFile: join(output, 'actual-mcp-state.json'), loseResponse: false }) as Mcp
    const configured = await extensions.configure({ operationId: 'stop-race-configure-local-mcp', name: 'Already authorized local bounded wait', transport: 'http', url: mcp.url, token: 'local-stop-race-fixture', projectIds: [created.projectId] }) as { id: string }
    let installation = (await projects.get('extension', configured.id))!
    await extensions.control({ operationId: 'stop-race-test-local-mcp', id: configured.id, expectedRevision: installation.revision, action: 'test' }); installation = (await projects.get('extension', configured.id))!
    await extensions.control({ operationId: 'stop-race-enable-local-mcp', id: configured.id, expectedRevision: installation.revision, action: 'enable' })
    const waitTool = (await extensions.definitions(created.projectId)).find(tool => tool.name.endsWith('_fixture_wait'))!.name
    const requests: Json[] = [], linked: Json[] = [], discovery = createRuntimeDiscoveryFixture(), boundaryFacts: Json[] = []
    let parentStep = 0, workerCalled = false, workerFinished = false, service!: CreativeHarnessService
    let releaseWrite!: () => void
    const writeHeld = new Promise<void>(done => { releaseWrite = done })
    let lateWriteCommitted = false, lateWriteAcknowledged = false, lateGateInserted = false
    const fixture = await startCreativeHarnessFixture({ delayMs: 0, outputDirectory: join(output, 'actual-model-protocol'), scenario: { steps: [], selectCalls: ({ body, userText, call }: { body: Json; userText: string; call(name: string, args: Json): Call }) => {
      const replies = creativeScenarioReplies(body) as Map<string, Json>
      for (const [callId, receipt] of replies) if (!linked.some(item => item.callId === callId)) linked.push({ callId, receipt: structuredClone(receipt) })
      const emit = (tool: string, args: Json) => { const selected = call(tool, args); selected.function.arguments = JSON.stringify({ input: args }); return selected }
      if (userText.includes('Role: race-worker')) {
        if (!workerCalled) { const next = discovery(body, call, waitTool); if (next) return [next]; workerCalled = true; return [emit(waitTool, { delayMs: 14000 })] }
        workerFinished = true; return []
      }
      const index = parentStep++
      if (index === 0) return [emit('native_load_modules', { modules: [], toolNames: ['project_context_read', 'project_document', 'harness_delegate'] })]
      if (mode === 'active-subwork' && index === 1) return [emit('harness_delegate', { role: 'race-worker', objective: 'Wait for the authorized original local read, then report its exact receipt. Do not create or generate another result.', dependsOn: [], targetRefs: [] })]
      const corrected = JSON.stringify(body).includes(RUNTIME_NO_PROGRESS_CORRECTION)
      const read = () => emit('project_context_read', { collection: 'documents', objectId: 'observed-original', field: 'text', expectedRevision: 1 })
      if (corrected && mode === 'late-native-write-receipt') {
        expect(lateWriteCommitted).toBe(false)
        return [emit('project_document', { documentId: 'late-write-target', expectedRevision: 1, title: 'late-write-target', text: 'One actual native write persisted before its delayed original receipt.' }), read(), read()]
      }
      if (index > 15) throw Error('official_stop_race_exceeded_bounded_replay')
      return [read()]
    } } }) as Model
    service = new CreativeHarnessService({ projects, directory: join(profile, 'creative'), ports: {}, animation: {} as AnimationApi, extensions, runtimeExecutable: async () => executable!, runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }), resolveModel: async () => ({ configurationFingerprint: 'stop-race-existing-local-fixture', binding: { providerId: 'authorized-local-model-fixture', modelId: 'fixture-agent', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 128000 }, transport: async ({ body, signal, runtimeInput }) => {
      const worker = JSON.stringify(body).includes('Role: race-worker'), corrected = JSON.stringify(body).includes(RUNTIME_NO_PROGRESS_CORRECTION)
      if (mode === 'active-subwork' && !worker && parentStep >= 2 && !mcp.state.calls.some(call => call.name === 'fixture_wait')) {
        const began = Date.now(); while (!mcp.state.calls.some(call => call.name === 'fixture_wait')) { if (Date.now() - began > 20000) throw Error('official_stop_race_worker_did_not_enter_real_mcp_wait'); if (signal.aborted) throw Error('official_stop_race_parent_aborted'); await pause(10) }
      }
      requests.push({ at: new Date().toISOString(), worker, corrected, runtimeInput, body: structuredClone(body) })
      return fetch(`${fixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
    } }) })
    const commit = projects.commit.bind(projects)
    projects.commit = async (...args) => {
      if (mode === 'gate-after-inspection' && !lateGateInserted && args[2].some(mutation => mutation.value.kind === 'runtime_known_stop')) {
        lateGateInserted = true
        boundaryFacts.push({ boundary: 'after-production-stop-inspection-before-production-CAS', proofMutation: args[2].find(mutation => mutation.value.kind === 'runtime_known_stop'), readChecks: args[5], gatesBefore: await service.gates.list(created.projectId) })
        // Deterministic concurrent-fact injection uses the actual durable Main
        // gate service. It does not synthesize runtime progress or a stop proof.
        await service.gates.recordUnknown({ scope: { ...created, operationId: 'concurrent-original-unknown-effect' }, tool: 'project_document', reason: 'response_lost' })
        boundaryFacts.push({ gatesAfterConcurrentFact: await service.gates.list(created.projectId) })
      }
      if (mode === 'late-native-write-receipt' && !lateWriteCommitted && args[2].some(mutation => mutation.kind === 'document' && mutation.id === 'late-write-target')) {
        const result = await commit(...args); lateWriteCommitted = true
        boundaryFacts.push({ boundary: 'after-actual-native-document-commit-before-original-tool-ack', operationId: args[0], native: await projects.get('document', 'late-write-target'), at: new Date().toISOString() })
        await writeHeld; lateWriteAcknowledged = true
        boundaryFacts.push({ boundary: 'late-original-ack-released', at: new Date().toISOString() }); return result
      }
      return commit(...args)
    }
    let status: 'Passed' | 'Failed' = 'Failed', failure: unknown, beforeLateAck: Json | undefined
    try {
      expect(createHash('sha256').update(await readFile(executable!)).digest('hex')).toBe(OPENCODE_WINDOWS_EXE_SHA256)
      const settings = await service.settings(); await service.request({ type: 'saveSettings', operationId: 'stop-race-explicit-local-settings', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'fixture-agent', reviewPolicy: 'automatic' } }); await service.initialize()
      await service.request({ type: 'send', operationId: 'stop-race-original-input', sessionId: created.sessionId, text: 'Observe the existing original native document. This isolated deterministic replay must preserve every outstanding original operation, child and uncertain effect while boundedly stopping repeated observations.' })
      const began = Date.now()
      while (true) {
        if (fixture.diagnostics.firstError) throw Error(`stop_race_model_error:${JSON.stringify(fixture.diagnostics.firstError)}`)
        const input = await projects.get('operation', 'stop-race-original-input')
        if (input?.value.phase === 'reconciliation_required') break
        if (input && ['completed', 'failed', 'failed_before_submit'].includes(String(input.value.phase))) throw Error(`stop_race_false_known_terminal:${JSON.stringify(input)}`)
        if (Date.now() - began > 65000) throw Error('official_stop_race_did_not_settle_unknown')
        await pause(25)
      }
      const operations = await projects.list('operation', created.projectId), input = (await projects.get('operation', 'stop-race-original-input'))!
      expect(operations.filter(row => row.value.kind === 'runtime_known_stop')).toEqual([])
      expect(input.value.internalStopOperationId).toBeUndefined()
      expect(requests.some(request => !request.worker && request.corrected)).toBe(true)
      expect((await projects.get('document', 'observed-original'))!.revision).toBe(1)
      if (mode === 'gate-after-inspection') { expect(lateGateInserted).toBe(true); expect((await service.gates.list(created.projectId)).some(gate => gate.value.unknownEffects.some(effect => effect.operationId === 'concurrent-original-unknown-effect'))).toBe(true) }
      if (mode === 'active-subwork') { expect(workerCalled).toBe(true); expect(workerFinished).toBe(false); expect((await projects.list('work', created.projectId)).some(work => !['succeeded', 'failed', 'cancelled'].includes(String(work.value.state)))).toBe(true); expect(mcp.state.calls.filter(call => call.name === 'fixture_wait')).toHaveLength(1) }
      if (mode === 'late-native-write-receipt') {
        expect(lateWriteCommitted).toBe(true); expect(lateWriteAcknowledged).toBe(false)
        beforeLateAck = { input, operations, gates: await service.gates.list(created.projectId), native: await projects.get('document', 'late-write-target') }
        expect((beforeLateAck.native as { revision: number }).revision).toBe(2)
        releaseWrite(); await pause(500)
        expect(lateWriteAcknowledged).toBe(true); expect((await projects.get('operation', input.id))!.value.phase).toBe('reconciliation_required')
        expect((await projects.get('document', 'late-write-target'))!.revision).toBe(2)
        expect((await projects.list('operation', created.projectId)).filter(row => row.value.kind === 'runtime_known_stop')).toEqual([])
      }
      status = 'Passed'
    } catch (error) { failure = { message: String(error), stack: error instanceof Error ? error.stack : undefined }; throw error }
    finally {
      releaseWrite(); await service.close(); await fixture.close(); await mcp.close()
      const sourceFiles = ['apps/video-tool/src/main/creative/runtime/RuntimeStopRaces.native.test.ts', 'apps/video-tool/src/main/creative/runtime/AgentModelGateway.ts', 'apps/video-tool/src/main/creative/runtime/RuntimeToolLoopGuard.ts', 'apps/video-tool/src/main/creative/CreativeRuntimeProgressStore.ts', 'apps/video-tool/src/main/creative/CreativeHarnessService.ts']
      await writeFile(join(output, 'actual-official-stop-race-proof.json'), JSON.stringify({ status, mode, failure, boundary: 'Official fixed runtime and real deterministic wire + production Main/Harness/SQLite/document services. gate-after-inspection deterministically inserts a concurrent fact with the production Main gate service; it does not claim an external supplier caused that injected fact. active-subwork runs an actual official child and real MCP wait. late-native-write-receipt holds after a real native commit and releases its original acknowledgment after unknown settlement.', profile, created, executableSha256: OPENCODE_WINDOWS_EXE_SHA256, sources: await Promise.all(sourceFiles.map(async file => ({ file, sha256: createHash('sha256').update(await readFile(resolve('../..', file))).digest('hex') }))), parentStep, workerCalled, workerFinished, lateWriteCommitted, lateWriteAcknowledged, lateGateInserted, beforeLateAck, boundaryFacts, requests, linked, operations: await projects.list('operation', created.projectId), works: await projects.list('work', created.projectId), gates: await service.gates.list(created.projectId), documents: await projects.list('document', created.projectId), progress: (await projects.list('operation', created.projectId)).filter(row => row.value.kind === 'runtime_progress').map(row => row.value.state as RuntimeProgressState), mcpState: mcp.state, fixtureDiagnostics: fixture.diagnostics, fixtureEvidence: fixture.evidence, autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun', packagedUi: 'Unrun' }, null, 2), { flag: 'wx' })
      repository.close()
    }
  }, 100000)
})
