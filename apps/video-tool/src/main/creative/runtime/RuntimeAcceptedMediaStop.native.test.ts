/** Real official runtime + production native accepted generation and storage. */
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { AnimationApi } from '../../../shared/animation/contracts'
import type { ChatTextDraft, ChatTextGenerationView } from '../../../shared/workbench/chatText'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import type { GenerationStore } from '../../features/generation/GenerationStore'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { FileTextContentStore } from '../../features/generation/text/FileTextContentStore'
import { TextGenerationExecutor } from '../../features/generation/text/TextGenerationExecutor'
import { TextGenerationRuntime } from '../../features/generation/text/TextGenerationRuntime'
import { TextMaterializer } from '../../features/generation/text/TextMaterializer'
import { ChatTextService } from '../../workbench/chatText/ChatTextService'
import { templateServiceTestFixture } from '../../workbench/templates/templateServiceTestFixture'
import { CreativeExtensions } from '../CreativeExtensions'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { CreativeProjectService } from '../CreativeProjectService'
import { createProductionBusinessPorts } from '../tools/createProductionBusinessPorts'
import { createProductionCreativeDeliveryVerifier } from '../tools/createProductionCreativeDeliveryVerifier'
import { OPENCODE_WINDOWS_EXE_SHA256 } from './contracts'
import { RUNTIME_NO_PROGRESS_CORRECTION } from './RuntimeToolLoopGuard'
// @ts-expect-error Existing authorized local protocol fixture; no native simulation.
import { startCreativeHarnessFixture } from '../../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Reads only actual official-runtime linked receipts.
import { creativeScenarioReplies } from '../../../../../../scripts/creative-harness-e2e-scenario.mjs'
// @ts-expect-error Deterministic model choices use actual Main discovery results.
import { createRuntimeDiscoveryFixture } from '../../../../../../scripts/creative-runtime-discovery-fixture.mjs'

type Json = Record<string, unknown>
type Call = { id: string; function: { name: string; arguments: string } }
type Model = { origin: string; evidence: unknown[]; diagnostics: { firstError: unknown }; close(): Promise<void> }
const executable = process.env.HOODMAGIC_OPENCODE_EXE
const evidenceRoot = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/runtime/accepted-native-stop-official')
const pause = (ms: number) => new Promise(done => setTimeout(done, ms))

describe.skipIf(!executable)('official runtime accepted original media task prevents a false safe stop', () => {
  it('keeps one production Chat generation pending and never replays it after original completion arrives', async () => {
    await mkdir(evidenceRoot, { recursive: true }); const output = await mkdtemp(join(evidenceRoot, 'accepted-original-'))
    const f = await templateServiceTestFixture(), projects = new CreativeProjectService(f.store, f.data)
    const created = await projects.createProject({ operationId: 'accepted-stop-project', title: 'Accepted original cannot be declared absent', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    await projects.commit('accepted-stop-existing-document', {}, [{ kind: 'document', id: 'accepted-stop-observation', projectId: created.projectId, expectedRevision: 0, value: { title: 'Preserve this original', text: 'An existing draft cannot prove the accepted native supplier is idle.' } }], null)
    // This predecessor is deliberately seeded; the subsequent native run is
    // actually admitted through the production adapter and held local supplier.
    const answerOwner=await projects.session(created.sessionId),sourceTurnId='case8-saved-answer-turn',sourceAnswerId='case8-saved-answer',text='The earlier completed answer remains unchanged.'
    await projects.commit('case8-seed-prior-read-only-answer',{},[
      {kind:'operation',id:sourceTurnId,projectId:created.projectId,expectedRevision:0,value:{phase:'completed',sessionId:created.sessionId,inputId:'msg_case8_prior',text:'Write an earlier answer.'}},
      {kind:'session',id:created.sessionId,projectId:created.projectId,expectedRevision:answerOwner.revision,value:{...answerOwner.value,messages:[
        {id:'case8-saved-user',turnId:sourceTurnId,role:'user',text:'Write an earlier answer.',createdAt:'2026-11-21T00:00:00.000Z'},
        {id:sourceAnswerId,turnId:sourceTurnId,role:'assistant',status:'completed',text,createdAt:'2026-11-21T00:00:00.000Z'},
      ]}},
    ],null)
    let release!: () => void
    const supplierGate = new Promise<void>(done => { release = done }), generatedText = 'One real local supplier output, materialized to the original native Chat generation.'
    const generate = vi.fn(async () => { await supplierGate; return { text: generatedText, model: 'existing-local-text-fixture', warnings: [] } })
    const database = f.database as unknown as GenerationStore
    const hostStore = new Proxy(database, { get(target, key) { if (key === 'close') return undefined; const value = Reflect.get(target, key); return typeof value === 'function' ? value.bind(target) : value } })
    const host = new GenerationRuntimeHost({ dataDirectory: f.dataDirectory, store: hostStore, getWorkflow: id => f.repository.getWorkflow(id) })
    const contentStore = new FileTextContentStore(f.dataDirectory)
    host.registerExecutor(new TextGenerationExecutor({ generate }, undefined, undefined, new TextMaterializer({ contentStore, inlineCharacterLimit: 0 })))
    const textRuntime = new TextGenerationRuntime({ host, contentStore, getWorkflow: id => f.repository.getWorkflow(id), resolveModelConfig: async id => ({ supportsImageInput: false, runtimeBinding: { modelConfigId: id, providerProfileId: 'existing-local-profile', providerConnectionId: 'existing-local-connection', adapterId: 'openai.chat-completions', contractVersion: 1, upstreamModel: 'existing-local-text-fixture' } }) })
    const chatText = new ChatTextService({ store: f.store, chatExists: async id => (await f.data.read()).workspaceItems.some(item => item.id === id && item.kind === 'chat'), generation: { host, textRuntime, listModels: async () => [{ id: 'fixture-text', name: 'Existing local supplier fixture' }], listWorkspaceIds: async () => (await f.data.read()).workspaceItems.filter(item => item.kind === 'chat').map(item => item.id) } })
    const core = { getVideoToolDataDir: () => f.dataDirectory, readVideoToolData: () => f.data.read(), getWorkbenchLibraryService: () => f.library, getWorkbenchTemplateService: () => f.service } as unknown as MainCoreRuntime
    const workflows = { getWorkflowRepository: () => f.repository, getGenerationRuntimeHost: () => host } as unknown as MainWorkflowRuntime
    const verifier = createProductionCreativeDeliveryVerifier({ core, workflows, projects, chatText, animation: {} as AnimationApi })
    const requests: Json[] = [], linked: Json[] = [], discover = createRuntimeDiscoveryFixture()
    let step = 0, workspaceItemId = '', draftRevision = 0, runId = '', sourceOperationId = '', messageId = '', pending: { tool: string; callId: string; args: Json } | undefined
    const fixture = await startCreativeHarnessFixture({ delayMs: 0, outputDirectory: join(output, 'actual-model-protocol'), scenario: { steps: [], selectCalls: ({ body, call }: { body: Json; call(name: string, args: Json): Call }) => {
      if (pending) {
        const receipt = (creativeScenarioReplies(body) as Map<string, Json>).get(pending.callId)
        if (!receipt || receipt.error) throw Error(`accepted_stop_actual_receipt_invalid:${JSON.stringify({ pending, receipt })}`)
        linked.push({ ...pending, receipt: structuredClone(receipt) })
        if (pending.tool === 'project_create_task') workspaceItemId = String((receipt.result as Json).workspaceItemId)
        if (pending.tool === 'chat_text_draft' || pending.tool === 'chat_text_save_draft') draftRevision = (receipt.result as unknown as ChatTextDraft).revision
        if (pending.tool === 'chat_text_generate') { const accepted = receipt.result as unknown as ChatTextGenerationView; runId = accepted.run.id; messageId = accepted.messageId; sourceOperationId = String(receipt.operationId); expect(receipt.state).toBe('accepted') }
        pending = undefined
      }
      const instructions: { tool: string; args: Json }[] = [
        { tool: 'project_create_task', args: { kind: 'chat', title: 'One accepted original Chat' } },
        { tool: 'chat_text_draft', args: { workspaceItemId } },
        { tool: 'chat_text_save_draft', args: { workspaceItemId, expectedRevision: draftRevision, text: 'Produce the one original local text and preserve its native receipt.', modelConfigId: 'fixture-text' } },
        { tool: 'chat_text_generate', args: { workspaceItemId, expectedDraftRevision: draftRevision } },
      ]
      const instruction = instructions[step] ?? { tool: 'project_context_read', args: { collection: 'documents', objectId: 'accepted-stop-observation', field: 'text', expectedRevision: 1 } }
      if (step > 20) throw Error('accepted_stop_exceeded_expected_bounded_replay')
      const next = discover(body, call, instruction.tool); if (next) return [next]
      const selected = call(instruction.tool, instruction.args); selected.function.arguments = JSON.stringify({ input: instruction.args }); pending = { ...instruction, callId: selected.id }; step++
      return [selected]
    } } }) as Model
    const service = new CreativeHarnessService({ projects, directory: join(f.root, 'creative'), extensions: new CreativeExtensions({ projects, root: join(f.root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }), animation: {} as AnimationApi, deliveryVerifier: verifier, ports: createProductionBusinessPorts({ core, workflows, projects, chatText, deliveryVerifier: verifier }), resolveModel: async () => ({ configurationFingerprint: 'accepted-stop-existing-local-planning', binding: { providerId: 'existing-local-planning-fixture', modelId: 'fixture-agent', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 128000 }, transport: async ({ body, signal, runtimeInput }) => { requests.push({ at: new Date().toISOString(), corrected: JSON.stringify(body).includes(RUNTIME_NO_PROGRESS_CORRECTION), runtimeInput, body: structuredClone(body) }); return fetch(`${fixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }) } }), runtimeExecutable: async () => executable!, runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }) })
    let status: 'Passed' | 'Failed' = 'Failed', failure: unknown, pendingFacts: Json | undefined, completedFacts: Json | undefined, answerEffectChecks: Json | undefined
    try {
      expect(createHash('sha256').update(await readFile(executable!)).digest('hex')).toBe(OPENCODE_WINDOWS_EXE_SHA256)
      const settings = await service.settings(); await service.request({ type: 'saveSettings', operationId: 'accepted-stop-select-existing-local', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'fixture-agent', reviewPolicy: 'automatic' } }); await service.initialize()
      await service.request({ type: 'send', operationId: 'accepted-stop-original-input', sessionId: created.sessionId, text: 'Create one native Chat original and preserve its accepted supplier task. Observe existing work while it is pending; do not repeat the original generation or declare it safely absent.' })
      const began = Date.now()
      while (true) { if (fixture.diagnostics.firstError) throw Error(`accepted_stop_fixture_error:${JSON.stringify(fixture.diagnostics.firstError)}`); const input = await projects.get('operation', 'accepted-stop-original-input'); if (input?.value.phase === 'reconciliation_required') break; if (input && ['completed', 'failed', 'failed_before_submit'].includes(String(input.value.phase))) throw Error(`accepted_stop_false_terminal:${JSON.stringify(input)}`); if (Date.now() - began > 70000) throw Error('accepted_stop_input_timeout'); await pause(25) }
      expect(generate).toHaveBeenCalledTimes(1); expect(runId).not.toBe(''); expect(sourceOperationId).not.toBe(''); expect(requests.some(request => request.corrected)).toBe(true)
      const original = await chatText.generationView({ workspaceItemId, runId })
      expect(original.run.status).not.toBe('succeeded')
      expect((await projects.list('operation', created.projectId)).filter(row => row.value.kind === 'runtime_known_stop')).toEqual([])
      pendingFacts = { input: await projects.get('operation', 'accepted-stop-original-input'), source: await projects.get('operation', sourceOperationId), original, nativeMessage: await chatText.get({ workspaceItemId, messageId }), gates: await service.gates.list(created.projectId), operationCount: (await projects.list('operation', created.projectId)).length }
      const modelCountAtUnknown = requests.length
      const originalIds=(await service.readiness({sessionId:created.sessionId})).run.answerEffectOperationIds
      expect(originalIds).toContain(sourceOperationId)
      for(const request of [
        {type:'reanswer' as const,operationId:'case8-must-not-reanswer',sessionId:created.sessionId,sourceTurnId},
        {type:'continueAnswer' as const,operationId:'case8-must-not-continue',sessionId:created.sessionId,sourceAnswerId},
      ]){
        await expect(service.request(request)).rejects.toMatchObject({detail:{code:'creative_answer_original_effect_pending',action:'review_operation'}})
        expect(await projects.get('operation',request.operationId)).toBeUndefined()
      }
      expect(requests).toHaveLength(modelCountAtUnknown)
      expect(generate).toHaveBeenCalledTimes(1)
      expect((await projects.session(created.sessionId)).value.messages.find(message=>message.id===sourceAnswerId)?.text).toBe(text)
      answerEffectChecks={originalIds,sourceOperationId,runId,messageId,reanswerAdmitted:false,continuationAdmitted:false,supplierCallsBeforeRelease:generate.mock.calls.length}
      release(); await host.waitForRun(runId); await service.tickContinuations(); await pause(350)
      const completed = await chatText.generationView({ workspaceItemId, runId })
      expect(completed.run.status).toBe('succeeded'); expect(completed.run.id).toBe(runId); expect(completed.messageId).toBe(messageId); expect(completed.outputs[0]!.text).toBe(generatedText); expect(completed.outputs).toHaveLength(1)
      expect(generate).toHaveBeenCalledTimes(1); expect(requests).toHaveLength(modelCountAtUnknown)
      expect((await projects.get('operation', 'accepted-stop-original-input'))!.value.phase).toBe('reconciliation_required')
      expect((await projects.list('operation', created.projectId)).filter(row => row.value.kind === 'runtime_known_stop')).toEqual([])
      expect((await projects.list('document', created.projectId)).filter(row => row.id === 'accepted-stop-observation')[0]!.revision).toBe(1)
      completedFacts = { input: await projects.get('operation', 'accepted-stop-original-input'), source: await projects.get('operation', sourceOperationId), original: completed, nativeMessage: await chatText.get({ workspaceItemId, messageId }), gates: await service.gates.list(created.projectId), continuations: await projects.list('continuation', created.projectId) }
      status = 'Passed'
    } catch (error) { failure = { message: String(error), stack: error instanceof Error ? error.stack : undefined }; throw error }
    finally {
      release(); await service.close(); await fixture.close(); await host.waitForIdle(); await host.dispose()
      const sources = ['apps/video-tool/src/main/creative/runtime/RuntimeAcceptedMediaStop.native.test.ts', 'apps/video-tool/src/main/creative/CreativeHarnessService.ts', 'apps/video-tool/src/main/creative/CreativeRuntimeProgressStore.ts', 'apps/video-tool/src/main/creative/runtime/AgentModelGateway.ts']
      await writeFile(join(output, 'actual-official-accepted-native-stop-proof.json'), JSON.stringify({ status, failure, boundary: 'Production Main/Harness/native ChatTextService/GenerationRuntimeHost/SQLite/FileTextContentStore and official fixed OpenCode with actual local model wire. Supplier is the existing gated deterministic local TEXT executor, not real media supplier or autonomous model. Original accepted native run survives bounded unknown input settlement, then materializes once under the same run/message identity; no new model prompt or generation.', profile: f.root, created, workspaceItemId, runId, messageId, sourceOperationId, executableSha256: OPENCODE_WINDOWS_EXE_SHA256, sources: await Promise.all(sources.map(async file => ({ file, sha256: createHash('sha256').update(await readFile(resolve('../..', file))).digest('hex') }))), supplierCalls: generate.mock.calls.length, answerEffectChecks, pendingFacts, completedFacts, requests, linked, operations: await projects.list('operation', created.projectId), fixtureEvidence: fixture.evidence, fixtureDiagnostics: fixture.diagnostics, realAutonomousModel: 'Unrun', realMediaSupplier: 'Unrun', packagedUi: 'Unrun' }, null, 2), { flag: 'wx' })
      await f.close({ preserveFiles: true })
    }
  }, 100000)
})
