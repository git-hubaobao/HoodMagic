/** Real embedded runtime + production native accepted generation and storage. */
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { AnimationApi } from '../../../shared/animation/contracts'
import type { CanvasCommandResult } from '@hoodmagic/video-core'
import { createNativeTextVideoAudioChainFixture } from '../tools/NativeTextVideoAudioChainFixture'
import { CreativeExtensions } from '../CreativeExtensions'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { createProductionCreativeDeliveryVerifier } from '../tools/createProductionCreativeDeliveryVerifier'
import { NATIVE_AGENT_VERSION } from './contracts'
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
const evidenceRoot = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/runtime/accepted-native-stop-official')
const pause = (ms: number) => new Promise(done => setTimeout(done, ms))

describe('embedded runtime accepted original media task prevents a false safe stop', () => {
  it('keeps one production Canvas text generation pending and never replays it after original completion arrives', async () => {
    await mkdir(evidenceRoot, { recursive: true }); const output = await mkdtemp(join(evidenceRoot, 'accepted-original-'))
    const chain = await createNativeTextVideoAudioChainFixture()
    const { f, projects, created, host, core, workflows, chatText, ports } = chain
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
    const supplierGate = new Promise<void>(done => { release = done })
    const localFetch = chain.providerFetch.getMockImplementation()!
    const generate = vi.fn(async (...args: Parameters<typeof localFetch>) => {
      const response = await localFetch(...args)
      await supplierGate
      return response
    })
    chain.providerFetch.mockImplementation((url, init) =>
      new URL(String(url)).pathname === '/v1/responses' ? generate(url, init) : localFetch(url, init))
    const verifier = createProductionCreativeDeliveryVerifier({ core, workflows, projects, chatText, animation: {} as AnimationApi })
    const requests: Json[] = [], linked: Json[] = [], discover = createRuntimeDiscoveryFixture()
    let step = 0, workspaceItemId = '', workflowId = '', graphRevision = 0, runId = '', sourceOperationId = '', nodeId = '', pending: { tool: string; callId: string; args: Json } | undefined
    const fixture = await startCreativeHarnessFixture({ delayMs: 0, outputDirectory: join(output, 'actual-model-protocol'), scenario: { steps: [], selectCalls: ({ body, call }: { body: Json; call(name: string, args: Json): Call }) => {
      if (pending) {
        const receipt = (creativeScenarioReplies(body) as Map<string, Json>).get(pending.callId)
        if (!receipt || receipt.error) throw Error(`accepted_stop_actual_receipt_invalid:${JSON.stringify({ pending, receipt })}`)
        linked.push({ ...pending, receipt: structuredClone(receipt) })
        if (pending.tool === 'project_create_task') {
          const task = receipt.result as { workspaceItemId: string; workflowId: string; workflowRevision: number }
          workspaceItemId = task.workspaceItemId
          workflowId = task.workflowId
          graphRevision = task.workflowRevision
        }
        if (pending.tool === 'canvas_create_nodes') {
          const result = receipt.result as CanvasCommandResult
          graphRevision = result.graphRevision
          nodeId = result.nodeIdentityAssignments.find(item => item.draftNodeId === 'original')!.permanentNodeId
        }
        if (pending.tool === 'canvas_preflight') expect(receipt.result).toMatchObject({ ok: true })
        if (pending.tool === 'canvas_generate') {
          runId = (receipt.result as { id: string }).id
          sourceOperationId = String(receipt.operationId)
          expect(receipt.state).toBe('accepted')
        }
        pending = undefined
      }
      const instructions: { tool: string; args: Json }[] = [
        { tool: 'project_create_task', args: { kind: 'canvas', title: 'One accepted original Canvas' } },
        { tool: 'canvas_create_nodes', args: { workflowId, expectedGraphRevision: graphRevision, nodes: [
          { key: 'original', kind: 'text', position: { x: 80, y: 80 }, prompt: 'Produce one original local text.' },
        ] } },
        { tool: 'canvas_preflight', args: { workflowId, nodeId, expectedWorkflowRevision: graphRevision } },
        { tool: 'canvas_generate', args: { workflowId, nodeId, expectedWorkflowRevision: graphRevision } },
      ]
      const instruction = instructions[step] ?? { tool: 'project_context_read', args: { collection: 'documents', objectId: 'accepted-stop-observation', field: 'text', expectedRevision: 1 } }
      if (step > 20) throw Error('accepted_stop_exceeded_expected_bounded_replay')
      const next = discover(body, call, instruction.tool); if (next) return [next]
      const selected = call(instruction.tool, instruction.args); selected.function.arguments = JSON.stringify({ input: instruction.args }); pending = { ...instruction, callId: selected.id }; step++
      return [selected]
    } } }) as Model
    const service = new CreativeHarnessService({ projects, directory: join(f.root, 'creative'), extensions: new CreativeExtensions({ projects, root: join(f.root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }), animation: {} as AnimationApi, deliveryVerifier: verifier, ports, resolveModel: async () => ({ configurationFingerprint: 'accepted-stop-existing-local-planning', binding: { providerId: 'existing-local-planning-fixture', modelId: 'fixture-agent', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 128000 }, transport: async ({ body, signal, runtimeInput }) => { requests.push({ at: new Date().toISOString(), corrected: JSON.stringify(body).includes(RUNTIME_NO_PROGRESS_CORRECTION), runtimeInput, body: structuredClone(body) }); return fetch(`${fixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }) } }), runtimeCheck: async () => ({ installed: true, state: 'ready', version: NATIVE_AGENT_VERSION }) })
    let status: 'Passed' | 'Failed' = 'Failed', failure: unknown, pendingFacts: Json | undefined, completedFacts: Json | undefined, answerEffectChecks: Json | undefined
    try {
      const settings = await service.settings(); await service.request({ type: 'saveSettings', operationId: 'accepted-stop-select-existing-local', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'fixture-agent', reviewPolicy: 'automatic' } }); await service.initialize()
      await service.request({ type: 'send', operationId: 'accepted-stop-original-input', sessionId: created.sessionId, text: 'Create one native Canvas text original and preserve its accepted supplier task. Observe existing work while it is pending; do not repeat the original generation or declare it safely absent.' })
      const began = Date.now()
      while (true) { if (fixture.diagnostics.firstError) throw Error(`accepted_stop_fixture_error:${JSON.stringify(fixture.diagnostics.firstError)}`); const input = await projects.get('operation', 'accepted-stop-original-input'); if (input?.value.phase === 'reconciliation_required') break; if (input && ['completed', 'failed', 'failed_before_submit'].includes(String(input.value.phase))) throw Error(`accepted_stop_false_terminal:${JSON.stringify(input)}`); if (Date.now() - began > 70000) throw Error('accepted_stop_input_timeout'); await pause(25) }
      expect(generate).toHaveBeenCalledTimes(1); expect(runId).not.toBe(''); expect(sourceOperationId).not.toBe(''); expect(requests.some(request => request.corrected)).toBe(true)
      const original = await host.queries.requireRun(runId)
      expect(original).toMatchObject({
        id: runId, status: 'submitting', owner: { kind: 'canvas', workspaceItemId, workflowId, nodeId },
      })
      expect(await host.queries.getArtifacts(runId)).toHaveLength(0)
      expect(chain.submissions).toHaveLength(1)
      expect((await projects.list('operation', created.projectId)).filter(row => row.value.kind === 'runtime_known_stop')).toEqual([])
      pendingFacts = { input: await projects.get('operation', 'accepted-stop-original-input'), source: await projects.get('operation', sourceOperationId), original, nativeView: await chain.text.getNodeView(workflowId, nodeId), gates: await service.gates.list(created.projectId), operationCount: (await projects.list('operation', created.projectId)).length }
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
      answerEffectChecks={originalIds,sourceOperationId,runId,workflowId,nodeId,reanswerAdmitted:false,continuationAdmitted:false,supplierCallsBeforeRelease:generate.mock.calls.length}
      release(); await host.waitForRun(runId); await service.tickContinuations(); await pause(350)
      await chain.text.waitForIdle()
      const completed = await host.queries.requireRun(runId)
      expect(completed).toMatchObject({ status: 'succeeded', id: runId, owner: original.owner })
      const view = await chain.text.getNodeView(workflowId, nodeId)
      const outputs = view.artifacts.filter(item => item.runId === runId)
      expect(outputs).toHaveLength(1)
      expect(chain.submissions).toHaveLength(1)
      expect(await host.resolveTextArtifact(outputs[0]!)).toBe(chain.submissions[0]!.output)
      expect(view.activeText).toBe(chain.submissions[0]!.output)
      expect(await host.queries.getSelection(workflowId, nodeId)).toMatchObject({ runId, artifactId: outputs[0]!.id })
      expect(generate).toHaveBeenCalledTimes(1); expect(requests).toHaveLength(modelCountAtUnknown)
      expect((await projects.get('operation', 'accepted-stop-original-input'))!.value.phase).toBe('reconciliation_required')
      expect((await projects.list('operation', created.projectId)).filter(row => row.value.kind === 'runtime_known_stop')).toEqual([])
      expect((await projects.list('document', created.projectId)).filter(row => row.id === 'accepted-stop-observation')[0]!.revision).toBe(1)
      completedFacts = { input: await projects.get('operation', 'accepted-stop-original-input'), source: await projects.get('operation', sourceOperationId), original: completed, nativeView: view, gates: await service.gates.list(created.projectId), continuations: await projects.list('continuation', created.projectId) }
      status = 'Passed'
    } catch (error) { failure = { message: String(error), stack: error instanceof Error ? error.stack : undefined }; throw error }
    finally {
      release(); await service.close(); await fixture.close(); await host.waitForIdle()
      const sources = ['apps/video-tool/src/main/creative/runtime/RuntimeAcceptedMediaStop.native.test.ts', 'apps/video-tool/src/main/creative/tools/NativeTextVideoAudioChainFixture.ts', 'apps/video-tool/src/main/creative/CreativeHarnessService.ts', 'apps/video-tool/src/main/creative/CreativeRuntimeProgressStore.ts', 'apps/video-tool/src/main/creative/runtime/AgentModelGateway.ts']
      await writeFile(join(output, 'actual-embedded-accepted-native-stop-proof.json'), JSON.stringify({ status, failure, boundary: 'Production Main/Harness/native Canvas/GenerationRuntimeHost/SQLite and embedded agent with actual local model wire. The text adapter receives a gated local fixture response. Original accepted native run survives bounded unknown input settlement, then materializes once under the same run/node identity; no new model prompt or generation.', profile: f.root, created, workspaceItemId, workflowId, runId, nodeId, sourceOperationId, runtimeVersion: NATIVE_AGENT_VERSION, sources: await Promise.all(sources.map(async file => ({ file, sha256: createHash('sha256').update(await readFile(resolve('../..', file))).digest('hex') }))), supplierCalls: generate.mock.calls.length, answerEffectChecks, pendingFacts, completedFacts, requests, linked, operations: await projects.list('operation', created.projectId), fixtureEvidence: fixture.evidence, fixtureDiagnostics: fixture.diagnostics, realAutonomousModel: 'Unrun', realMediaSupplier: 'Unrun', packagedUi: 'Unrun' }, null, 2), { flag: 'wx' })
      await chain.close()
    }
  }, 100000)
})
