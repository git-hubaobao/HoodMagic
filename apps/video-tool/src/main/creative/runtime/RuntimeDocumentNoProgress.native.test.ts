/** Actual production Main document receipts/SQLite + official pinned runtime.
 * Only model choices use the existing deterministic loopback protocol fixture. */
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
import { OPENCODE_WINDOWS_EXE_SHA256, type AgentProtocol, type RuntimeProgressState } from './contracts'
import { RUNTIME_NO_PROGRESS_CORRECTION } from './RuntimeToolLoopGuard'
// @ts-expect-error Existing local model protocol fixture; it executes no domain operation.
import { startCreativeHarnessFixture } from '../../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Reads only actual official-runtime linked tool outputs.
import { creativeScenarioReplies } from '../../../../../../scripts/creative-harness-e2e-scenario.mjs'

type Json = Record<string, unknown>
type Call = { id: string; function: { name: string; arguments: string } }
type ModelFixture = { origin: string; evidence: unknown[]; diagnostics: { firstError: unknown }; close(): Promise<void> }
const executable = process.env.HOODMAGIC_OPENCODE_EXE
const title = 'Native no-op evidence', before = 'Actual unchanged document body', after = 'One actual native document content change'

describe.skipIf(!executable)('official runtime with production Main semantic document progress', () => {
  it.each((['chat_completions', 'responses'] as const).flatMap(protocol => (['correct', 'stop'] as const).map(mode => ({ protocol, mode }))))('$protocol / $mode preserves correction across known schema selections and counts actual no-op receipts', async ({ protocol, mode }) => {
    const temporary = resolve('../../tmp/autonomy-r2-runtime-document'); await mkdir(temporary, { recursive: true })
    const profile = await mkdtemp(join(temporary, 'profile-'))
    const evidenceRoot = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/runtime/document-noop')
    await mkdir(evidenceRoot, { recursive: true }); const output = await mkdtemp(join(evidenceRoot, `${protocol}-${mode}-`))
    const repository = new SqliteGenerationRepository(join(profile, 'generation.sqlite'))
    const data = new VideoToolDataStore(join(profile, 'data.json')); await data.read()
    const projects = new CreativeProjectService(repository, data)
    const created = await projects.createProject({ operationId: 'document-noop-project', title: 'Isolated native document no-progress replay', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    const turnId = 'document-noop-original-user-turn', requests: { index: number; corrected: boolean; body: Json; progress?: RuntimeProgressState }[] = [], linked: { step: number; tool: string; args: Json; callId: string; receipt: Json }[] = []
    let step = 0, documentId = '', revision = 0, pending: { step: number; tool: string; args: Json; callId: string } | undefined
    const fixture = await startCreativeHarnessFixture({ delayMs: 0, outputDirectory: join(output, 'model-protocol'), scenario: { steps: [], selectCalls: ({ body, call }: { body: Json; call(name: string, args: Json): Call }) => {
      if (pending) {
        const receipt = (creativeScenarioReplies(body) as Map<string, Json>).get(pending.callId)
        if (!receipt || receipt.error) throw Error(`actual_document_receipt_missing_or_rejected:${JSON.stringify({ pending, receipt })}`)
        linked.push({ ...pending, receipt: structuredClone(receipt) })
        if (pending.tool === 'project_document') {
          const result = receipt.result as { documentId: string; revision: number }
          documentId = result.documentId; revision = result.revision
        }
        pending = undefined
      }
      const index = step++, corrected = JSON.stringify(body).includes(RUNTIME_NO_PROGRESS_CORRECTION)
      const emit = (tool: string, args: Json) => { const selected = call(tool, args); selected.function.arguments = JSON.stringify({ input: args }); pending = { step: index, tool, args, callId: selected.id }; return [selected] }
      if (index === 0) return emit('native_load_modules', { modules: [], toolNames: ['project_document', 'project_context_read'] })
      if (index === 1) return emit('project_document', { expectedRevision: 0, title, text: before })
      if (index >= 2 && index <= 4) return emit('project_document', { documentId, expectedRevision: revision, title, text: before })
      if (index === 5) { if (!corrected) throw Error('three_actual_native_noops_did_not_trigger_correction'); return emit('native_load_modules', { modules: [], toolNames: ['project_document'] }) }
      if (index === 6) { if (!corrected) throw Error('known_schema_subset_cleared_correction'); return emit('native_load_modules', { modules: [], toolNames: ['project_context_read', 'project_document'] }) }
      if (index === 7) { if (!corrected) throw Error('known_schema_reordering_cleared_correction'); return emit('project_document', { documentId, expectedRevision: revision, title, text: mode === 'correct' ? after : before }) }
      if (index === 8) {
        if (mode === 'stop') return emit('project_document', { documentId, expectedRevision: revision, title, text: before })
        if (corrected) throw Error('actual_content_change_did_not_reset_correction')
        return emit('project_context_read', { collection: 'documents', objectId: documentId, field: 'text', expectedRevision: revision })
      }
      if (index === 9 && mode === 'correct') { if (!JSON.stringify(body).includes(after)) throw Error('actual_saved_text_not_read_back'); return [] }
      throw Error(`native_document_replay_exceeded_expected_count:${index}`)
    } } }) as ModelFixture
    const service = new CreativeHarnessService({ projects, directory: join(profile, 'creative'), ports: {}, animation: {} as AnimationApi,
      extensions: new CreativeExtensions({ projects, root: join(profile, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
      runtimeExecutable: async () => executable!, runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }),
      resolveModel: async () => ({ configurationFingerprint: `actual-native-document-${protocol}`, binding: { providerId: 'authorized-local-fixture', modelId: 'fixture-agent', protocol: protocol as AgentProtocol, toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 128000 }, transport: async ({ body, signal }) => {
        const progress = (await projects.list('operation', created.projectId)).find(row => row.value.kind === 'runtime_progress')?.value.state as RuntimeProgressState | undefined
        requests.push({ index: requests.length, corrected: JSON.stringify(body).includes(RUNTIME_NO_PROGRESS_CORRECTION), body: structuredClone(body), ...(progress ? { progress: structuredClone(progress) } : {}) })
        return fetch(`${fixture.origin}/v1/${protocol === 'responses' ? 'responses' : 'chat/completions'}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
      } }),
    })
    let status: 'Passed' | 'Failed' = 'Failed', failure: unknown
    try {
      expect(createHash('sha256').update(await readFile(executable!)).digest('hex')).toBe(OPENCODE_WINDOWS_EXE_SHA256)
      const settings = await service.settings(); await service.request({ type: 'saveSettings', operationId: 'document-noop-explicit-local-policy', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'fixture-agent', reviewPolicy: 'automatic' } }); await service.initialize()
      await service.request({ type: 'send', operationId: turnId, sessionId: created.sessionId, text: 'Improve the isolated editable project document and read back the saved work. Deterministic bounded no-progress replay.' })
      const began = Date.now()
      while (true) {
        if (fixture.diagnostics.firstError) throw Error(`native_document_fixture_failed:${JSON.stringify(fixture.diagnostics.firstError)}`)
        const input = await projects.get('operation', turnId)
        if (input && ['completed', 'failed', 'failed_before_submit', 'reconciliation_required'].includes(String(input.value.phase))) break
        if (Date.now() - began > 70000) throw Error('native_document_main_input_timeout')
        await new Promise(done => setTimeout(done, 25))
      }
      const input = (await projects.get('operation', turnId))!, document = (await projects.get('document', documentId))!
      expect(document.value).toMatchObject({ title, text: mode === 'correct' ? after : before })
      expect(linked.filter(row => row.tool === 'project_document').slice(1, 4).map(row => (row.receipt.result as Json).revision)).toEqual([2, 3, 4])
      expect(requests[5]!.progress?.correction).toMatchObject({ atObservation: expect.any(Number) })
      expect(requests[6]!.progress?.correction).toMatchObject({ requestFingerprint: expect.any(String), protocol, transportedAt: expect.any(String) })
      expect(requests[7]!.progress?.correction?.requestFingerprint).toBe(requests[6]!.progress?.correction?.requestFingerprint)
      expect(requests[7]!.progress?.loadedSchemas).toEqual(requests[5]!.progress?.loadedSchemas)
      const proofs = (await projects.list('operation', created.projectId)).filter(row => row.value.kind === 'runtime_known_stop')
      if (mode === 'correct') {
        expect(input.value.phase).toBe('completed'); expect(proofs).toEqual([])
        expect(requests[8]!.corrected).toBe(false); expect(requests[8]!.progress?.correction).toBeUndefined()
        expect(linked.at(-1)?.tool).toBe('project_context_read')
      } else {
        expect(input.value.phase).toBe('failed'); expect(proofs).toHaveLength(1)
        expect(proofs[0]!.value.proof).toMatchObject({ inputId: input.value.inputId, sessionId: input.value.runtimeSessionId, afterCorrectionCycles: 2, knownOutcomesOnly: true })
        expect(input.value.internalStopOperationId).toBe(proofs[0]!.id)
        expect(requests).toHaveLength(9)
      }
      expect(await service.gates.list(created.projectId)).toEqual([])
      expect((await projects.session(created.sessionId)).value.paused).not.toBe(true)
      status = 'Passed'
    } catch (error) { failure = { message: error instanceof Error ? error.message : String(error), stack: error instanceof Error ? error.stack : undefined }; throw error }
    finally {
      await service.close(); await fixture.close()
      await writeFile(join(output, 'actual-main-document-noop-proof.json'), JSON.stringify({ status, failure, boundary: 'Production Main CreativeHarnessService/document CAS/journal/SQLite/progress store + official pinned OpenCode runtime and actual local model protocol transport. Scripted model choices only; no autonomous model, media provider or package UI.', protocol, mode, executable, executableSha256: createHash('sha256').update(await readFile(executable!)).digest('hex'), profile, created, turnId, documentId, step, linked, requests, operations: await projects.list('operation', created.projectId), documents: await projects.list('document', created.projectId), fixtureDiagnostics: fixture.diagnostics, fixtureEvidence: fixture.evidence }, null, 2), { flag: 'wx' })
      repository.close()
    }
  }, 90000)
})
