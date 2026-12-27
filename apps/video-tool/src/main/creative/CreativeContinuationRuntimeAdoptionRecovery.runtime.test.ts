/** E03 D/E: actual official runtime admission and actual native document-to-Canvas
 * adoption remain fixed after a lost caller acknowledgement. No business rows
 * are seeded and no scheduler, native command or verifier is replaced. */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import type { GenerationRun } from '@hoodmagic/generation-core'
import type { CanvasCommandResult, WorkflowDocument, WorkflowTextGenerationNode } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type { NativeContextEnvelopeV2 } from '../../shared/nativeTools/context'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../shared/nativeTools/contracts'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import type { AnyWorkbenchStoreRequest, WorkbenchStorePort } from '../workbench/WorkbenchStoreContracts'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import { creativeFingerprint } from './CreativeStore'
import { NativeAgentRuntime } from './runtime/NativeAgentRuntime'
import type { AgentModelBinding, AgentModelTransport } from './runtime/contracts'
import { NATIVE_AGENT_VERSION } from './runtime/contracts'
import { createNativeTextVideoAudioChainFixture } from './tools/NativeTextVideoAudioChainFixture'
import { createProductionBusinessPorts } from './tools/createProductionBusinessPorts'
import { createProductionCreativeDeliveryVerifier } from './tools/createProductionCreativeDeliveryVerifier'
// @ts-expect-error Reusable official runtime local deterministic model fixture.
import { startCreativeHarnessFixture } from '../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Parses actual linked tool results returned by embedded agent.
import { creativeScenarioReplies } from '../../../../../scripts/creative-harness-e2e-scenario.mjs'

type Json = Record<string, unknown>
type Call = { id: string; function: { name: string; arguments: string } }
type Step = { tool: string; args: Json | (() => Json); inspect?(receipt: Json): void | Promise<void> }
type Program = { next: number; steps: Step[]; pending?: { step: Step; args: Json; call: Call } }
const object = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {}
const clone = <T>(value: T): T => structuredClone(value)
const output = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/fault-recovery/continuation-runtime-adoption')
const boundaries = ['D-runtime-return-ack', 'E-native-adoption-before-tool-journal'] as const

function envelope(body: Json): NativeContextEnvelopeV2 {
  const messages = (Array.isArray(body.messages) ? body.messages : Array.isArray(body.input) ? body.input : []) as Json[]
  for (const message of [...messages].reverse()) {
    if (message.role !== 'user') continue
    const text = typeof message.content === 'string' ? message.content : Array.isArray(message.content) ? message.content.map(part => String(object(part).text ?? '')).join('\n') : ''
    const line = text.split('\n').find(value => value.startsWith('{"fullManifest":'))
    if (line) return (JSON.parse(line) as { context: NativeContextEnvelopeV2 }).context
  }
  throw new Error('continuation_runtime_adoption_actual_context_missing')
}
async function poll(read: () => Promise<boolean>, label: string, timeout = 90000) {
  const deadline = Date.now() + timeout
  while (!await read()) { if (Date.now() > deadline) throw new Error(`continuation_runtime_adoption_timeout:${label}`); await new Promise(done => setTimeout(done, 30)) }
}

describe('E03 actual Harness runtime-return/adoption-journal acknowledgement loss', () => {
  it.each(boundaries)('%s: observes exact original input/gate after restart without replaying source or native follow-up', async boundary => {
    const f = await createNativeTextVideoAudioChainFixture(), directory = join(output, `${boundary}-${basename(f.f.root)}`)
    await mkdir(directory, { recursive: true })
    const requests: Json[] = [], linked: Json[] = [], contexts: NativeContextEnvelopeV2[] = [], runtimeReturns: Json[] = [], inspections: Json[] = []
    const programs = new Map<string, Program>()
    let sourceOperationId = '', sourceRunId = '', continuationId = '', workId = '', nodeId = '', graphRevision = 0, followupOperationId = '', fixedRuntimeInputId = ''
    let readGraph: WorkflowDocument | undefined, followupGraph: WorkflowDocument | undefined, savedDocument: { documentId: string; revision: number } | undefined, actualText = '', adoptedText = ''
    let stage = 'before_restart', faultArmed = false, fault: Json | undefined, failure: unknown, beforeRestart: Json | undefined, afterRestart: Json | undefined
    let service: CreativeHarnessService | undefined, reopened: SqliteGenerationRepository | undefined
    let model: { origin: string; evidence: unknown[]; diagnostics: unknown; close(): Promise<void> } | undefined
    const faultMessage = `fixture_${boundary}_actual_acknowledgement_lost`, rootOperationId = `${boundary}-root`, modelId = `${boundary}-local-model`
    const store = { workbench: async (request: AnyWorkbenchStoreRequest) => {
      if (request.type === 'creativeCommit' && faultArmed && boundary === 'E-native-adoption-before-tool-journal') {
        const mutation = request.input.mutations.find(item => item.kind === 'operation' && item.value.tool === 'canvas_apply' && item.value.phase === 'completed')
        if (mutation) {
          // The original Main native command and its history have returned. Only
          // the assistant's final journal receipt has not committed yet.
          faultArmed = false; followupOperationId = mutation.id
          const nativeHistory = await f.projects.get('operation', `canvas-history-${creativeFingerprint(mutation.id)}`), graph = await f.getWorkflow(f.canvas.workflowId)
          const pendingJournal = await f.projects.get('operation', mutation.id)
          if (nativeHistory?.value.phase !== 'canvas_applied' || pendingJournal?.value.phase !== 'executing' || !savedDocument || adoptedText !== actualText || !graph.nodes.some(item => item.type === 'prompt' && item.data.text === actualText)) throw new Error('continuation_adoption_real_boundary_not_reached')
          fault = { timing: 'native_command_and_history_committed_before_assistant_receipt', attemptedOperationId: request.input.operationId, attemptedMutation: clone(mutation), pendingJournal: clone(pendingJournal), nativeHistory: clone(nativeHistory), graph: clone(graph), savedDocument, document: await f.projects.get('document', savedDocument.documentId) }
          throw new Error(faultMessage)
        }
      }
      return f.f.store.workbench(request as never)
    } } as WorkbenchStorePort
    const projects = new CreativeProjectService(store, f.f.data)
    const binding: AgentModelBinding = { providerId: 'local-protocol-fixture', modelId, protocol: 'chat_completions', toolCallingVerified: true, contextTokens: 64000, maxOutputTokens: 4096 }
    const createService = (owner: CreativeProjectService) => {
      const verifier = createProductionCreativeDeliveryVerifier({ core: f.core, workflows: f.workflows, projects: owner, chatText: f.chatText, animation: {} as never })
      const ports = createProductionBusinessPorts({ core: f.core, workflows: f.workflows, projects: owner, chatText: f.chatText, deliveryVerifier: verifier, canvas: { application: f.application, assetAdoption: {} as never } })
      const transport: AgentModelTransport = async request => { requests.push({ stage, body: clone(request.body), runtimeInput: clone(request.runtimeInput) }); if (!model) throw new Error('continuation_runtime_adoption_local_model_missing'); return fetch(`${model.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request.body), signal: request.signal }) }
      return new CreativeHarnessService({ projects: owner, ports, animation: {} as never, deliveryVerifier: verifier, directory: join(f.f.root, 'runtime-adoption-creative'), extensions: new CreativeExtensions({ projects: owner, root: join(f.f.root, 'runtime-adoption-extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }), resolveModel: async () => ({ binding, configurationFingerprint: creativeFingerprint(binding), transport }), runtimeCheck: async () => ({ installed: true, state: 'ready', version: NATIVE_AGENT_VERSION }) })
    }
    const originalSend = NativeAgentRuntime.prototype.send
    const send = vi.spyOn(NativeAgentRuntime.prototype, 'send').mockImplementation(async function (this: NativeAgentRuntime, ...args: Parameters<typeof originalSend>) {
      // Execute the real embedded model gateway/model/tool path first.
      const messages = await originalSend.apply(this, args)
      if (args[2] === fixedRuntimeInputId && fixedRuntimeInputId) {
        runtimeReturns.push({ stage, sessionId: args[0], inputId: args[2], messages: clone(messages) })
        if (faultArmed && boundary === 'D-runtime-return-ack') {
          faultArmed = false
          const continuation = (await projects.get('continuation', continuationId))!, input = await projects.get('operation', String(continuation.value.runtimeInputOperationId))
          const documents = await projects.list('document', f.created.projectId), operations = await projects.list('operation', f.created.projectId)
          if (!messages.some(item => item.id === fixedRuntimeInputId) || !messages.some(item => item.role === 'assistant' && item.completed && !item.error) || input?.value.phase !== 'running' || documents.filter(item => item.value.title === 'Runtime admitted original follow-up').length !== 1) throw new Error('continuation_runtime_actual_admission_missing')
          fault = { timing: 'actual_official_send_finished_before_scheduler_received_return', input: clone(input), continuation: clone(continuation), runtimeSessionId: args[0], runtimeInputId: args[2], actualMessages: clone(messages), documents: clone(documents), documentOperations: clone(operations.filter(item => item.value.tool === 'project_document')) }
          throw new Error(faultMessage)
        }
      }
      return messages
    })
    try {
      model = await startCreativeHarnessFixture({ outputDirectory: join(directory, 'model-protocol-fixture'), delayMs: 15, scenario: { steps: [], finalText: 'The original native operation requires inspection after uncertain acknowledgement. No replacement generation or adoption is authorized.', selectCalls: async ({ body, call }: { body: Json; call(name: string, args: Json): Call }) => {
        const context = envelope(body), inputId = context.identity.inputId; contexts.push(clone(context))
        let program = programs.get(inputId)
        if (!program) {
          const steps: Step[] = context.admission.source.kind === 'continuation' ? [
            { tool: 'native_load_modules', args: { modules: ['canvas'], toolNames: ['canvas_read', 'project_document', ...(boundary === 'E-native-adoption-before-tool-journal' ? ['project_context_read', 'canvas_apply'] : [])] }, inspect: receipt => expect(receipt.state).toBe('read') },
            { tool: 'canvas_read', args: { workflowId: f.canvas.workflowId }, inspect: receipt => { expect(receipt.state ?? receipt.phase).toBe('completed'); followupGraph = receipt.result as WorkflowDocument; actualText = (followupGraph.nodes.find(item => item.id === nodeId) as WorkflowTextGenerationNode).data.documentText ?? ''; expect(actualText).toBe(f.submissions[0]!.output) } },
            ...(boundary === 'D-runtime-return-ack' ? [
              { tool: 'project_document', args: () => ({ expectedRevision: 0, title: 'Runtime admitted original follow-up', text: `Actual source read from native Canvas ${nodeId}:\n${actualText}\nKeep its original and native source selection unchanged.` }), inspect: (receipt: Json) => { expect(receipt.state).toBe('completed'); followupOperationId = String(receipt.operationId) } },
            ] : [
              { tool: 'project_document', args: () => ({ expectedRevision: 0, title: 'Exact native follow-up original', text: actualText }), inspect: (receipt: Json) => {
                expect(receipt.state).toBe('completed')
                savedDocument = receipt.result as { documentId: string; revision: number }
                expect(savedDocument).toMatchObject({ documentId: expect.any(String), revision: 1 })
              } },
              { tool: 'project_context_read', args: () => ({ collection: 'documents', objectId: savedDocument!.documentId, field: 'text', expectedRevision: savedDocument!.revision }), inspect: (receipt: Json) => {
                expect(receipt.result).toMatchObject({ objectId: savedDocument!.documentId, revision: savedDocument!.revision, text: actualText })
                adoptedText = String(object(receipt.result).text)
              } },
              { tool: 'canvas_apply', args: () => ({
                workflowId: f.canvas.workflowId, expectedGraphRevision: followupGraph!.revision,
                operations: [{ type: 'add_nodes', nodes: [{ id: 'adopt-document-text', type: 'prompt', position: { x: 540, y: 160 }, data: { label: 'Adopted original', text: adoptedText } }] }],
              }) },
            ]),
          ] : context.admission.source.kind === 'worker' ? [
            { tool: 'native_load_modules', args: { modules: ['canvas'], toolNames: ['canvas_read', 'canvas_create_nodes', 'canvas_preflight', 'canvas_generate', 'native_continue_after'] }, inspect: receipt => expect(receipt.state).toBe('read') },
            { tool: 'canvas_read', args: { workflowId: f.canvas.workflowId }, inspect: receipt => { expect(receipt.state ?? receipt.phase).toBe('completed'); readGraph = receipt.result as WorkflowDocument } },
            { tool: 'canvas_create_nodes', args: () => ({ workflowId: f.canvas.workflowId, expectedGraphRevision: readGraph!.revision, nodes: [{ key: 'runtime-adoption-source', kind: 'text', position: { x: 120, y: 160 }, prompt: `Generate one original native text for ${boundary}.` }] }), inspect: receipt => { expect(receipt.state ?? receipt.phase).toBe('completed'); const result = receipt.result as CanvasCommandResult; nodeId = result.nodeIdentityAssignments.find(item => item.draftNodeId === 'runtime-adoption-source')!.permanentNodeId; graphRevision = result.graphRevision } },
            { tool: 'canvas_preflight', args: () => ({ workflowId: f.canvas.workflowId, nodeId, expectedWorkflowRevision: graphRevision }), inspect: receipt => expect(receipt.result).toMatchObject({ ok: true }) },
            { tool: 'canvas_generate', args: () => ({ workflowId: f.canvas.workflowId, nodeId, expectedWorkflowRevision: graphRevision }), inspect: receipt => { expect(receipt.code).toBeUndefined(); sourceOperationId = String(receipt.operationId); sourceRunId = (receipt.result as GenerationRun).id; expect(sourceRunId).toBeTruthy() } },
            { tool: 'native_continue_after', args: () => ({ sourceOperationId, stepId: 'native-runtime-adoption-followup', objective: boundary === 'E-native-adoption-before-tool-journal' ? 'Read this exact generated Canvas original, save that actual text in a project document, read its exact saved revision and adopt it once as an editable prompt in the existing Canvas. Preserve the source node and source selection. Never regenerate or repeat an uncertain adoption.' : 'Read this exact generated Canvas original and save one substantive project document from that actual content, preserving source node, original and native selection. Never regenerate or repeat an uncertain write.' }), inspect: receipt => { expect(receipt.state).toBe('accepted'); continuationId = String(object(receipt.result).id); expect(continuationId).toBeTruthy() } },
          ] : [
            { tool: 'native_load_modules', args: { modules: [], toolNames: ['harness_delegate'] }, inspect: receipt => expect(receipt.state).toBe('read') },
            { tool: 'harness_delegate', args: { role: 'runtime-adoption-worker', objective: 'Generate one native Canvas original and register its already requested native follow-up. Follow-up reads the original and writes or adopts it once; preserve original identities after any ambiguity.', targetRefs: [f.canvas.workspaceItemId], dependsOn: [] }, inspect: receipt => { expect(receipt.code).toBeUndefined(); workId = String(receipt.workItemId); expect(workId).toBeTruthy() } },
          ]
          program = { next: 0, steps }; programs.set(inputId, program)
        }
        if (program.pending) { const pending = program.pending, receipt = (creativeScenarioReplies(body) as Map<string, Json>).get(pending.call.id); if (!receipt) throw new Error(`continuation_runtime_adoption_linked_receipt_missing:${pending.step.tool}`); linked.push({ inputId, turnId: context.identity.turnId, workItemId: context.identity.workItemId, tool: pending.step.tool, callId: pending.call.id, args: clone(pending.args), receipt: clone(receipt) }); await pending.step.inspect?.(receipt); delete program.pending }
        const step = program.steps[program.next++]; if (!step) return []
        const args = typeof step.args === 'function' ? step.args() : step.args, selected = call(step.tool, args); selected.function.arguments = JSON.stringify({ input: args }); program.pending = { step, args: clone(args), call: selected }; return [selected]
      } } }) as typeof model
      service = createService(projects); await service.initialize(); const settings = await service.settings()
      await service.request({ type: 'saveSettings', operationId: `${boundary}-settings`, expectedRevision: settings.revision, settings: { ...settings.settings, modelId, reviewPolicy: 'automatic' } })
      await service.request({ type: 'send', operationId: rootOperationId, sessionId: f.created.sessionId, text: `Delegate one native Canvas text generation and register its requested follow-up. ${boundary === 'E-native-adoption-before-tool-journal' ? 'After reading the actual original, save that text in a project document and adopt its exact saved version once as a prompt in the existing Canvas.' : 'After reading the actual original, save one formal project document.'} Preserve source generation and original selection; inspect original identities after unknown acknowledgement without resubmitting.` })
      const assertModel = () => { if (model?.diagnostics && object(model.diagnostics).firstError) throw new Error(`continuation_runtime_adoption_fixture_error:${JSON.stringify(model.diagnostics)}`) }
      await poll(async () => { assertModel(); return !!continuationId && (await projects.get('work', workId))?.value.state === 'waiting_generation' && (await projects.get('operation', rootOperationId))?.value.phase === 'completed' && (await projects.get('operation', `delegate-turn:${workId}`))?.value.phase === 'completed' }, 'original worker and continuation registered')
      await f.host.waitForRun(sourceRunId); await f.text.waitForIdle(); expect(f.submissions).toHaveLength(1)
      const source = (await projects.get('operation', sourceOperationId))!, run = await f.host.queries.requireRun(sourceRunId), artifacts = await f.host.queries.getArtifacts(sourceRunId), selection = await f.host.queries.getSelection(f.canvas.workflowId, nodeId), sourceGraph = await f.getWorkflow(f.canvas.workflowId)
      expect(run.status).toBe('succeeded'); expect(artifacts).toHaveLength(1); expect(selection?.artifactId).toBe(artifacts[0]!.id)
      const original = await f.host.resolveTextArtifact(artifacts[0]!), registered = (await projects.get('continuation', continuationId))!, inputOperationId = String(registered.value.runtimeInputOperationId)
      fixedRuntimeInputId = `msg_${creativeFingerprint(inputOperationId).slice(0, 32)}`; faultArmed = true
      await poll(async () => { assertModel(); await service!.tickContinuations(); return !!fault && runtimeReturns.length === 1 && (await projects.get('work', workId))?.value.state === 'reconciliation_required' && (await projects.get('operation', inputOperationId))?.value.phase === 'reconciliation_required' }, 'actual runtime/adoption acknowledgement loss and exact input unknown')
      const unknown = (await projects.get('continuation', continuationId))!, input = (await projects.get('operation', inputOperationId))!, graph = await f.getWorkflow(f.canvas.workflowId)
      expect(input.value).toMatchObject({ phase: 'reconciliation_required', continuationId, dispatchClaimId: unknown.value.dispatchClaimId, inputId: fixedRuntimeInputId, workItemId: workId })
      const followup = (await projects.get('operation', followupOperationId))!
      if (boundary === 'D-runtime-return-ack') { expect(followup.value).toMatchObject({ tool: 'project_document', phase: 'completed' }); expect(graph).toEqual(sourceGraph) }
      else {
        // Unknown writes retire the gateway input. Inspect the embedded agent
        // tool part by call ID without requiring another model request.
        const call = programs.get(fixedRuntimeInputId)?.pending?.call
        expect(call?.function.name).toBe('canvas_apply')
        const messages = runtimeReturns[0]?.messages as readonly import('./runtime/contracts').RuntimeMessage[]
        const attempts = messages.filter(message => message.parentId === fixedRuntimeInputId)
          .flatMap(message => message.parts.map(object)).filter(part => part.type === 'tool' && part.tool === 'canvas_apply')
        expect(attempts).toHaveLength(1)
        expect(attempts[0]?.callID).toBe(call?.id)
        const state = object(attempts[0]?.state)
        expect(state.status).toBe('error')
        expect(JSON.parse(String(state.error))).toMatchObject({
          code: 'tool_outcome_unknown', effect: 'unknown', recovery: 'inspect_original',
          error: 'The Main operation did not return a confirmed result. Inspect the original operation identity.',
        })
        expect(String(state.error)).not.toContain(faultMessage)
        expect(followup.value).toMatchObject({ tool: 'canvas_apply', phase: 'reconciliation_required' }); expect(followup.value.receipt).toBeUndefined()
        expect(graph.nodes.filter(item => item.type === 'prompt' && item.data.text === actualText)).toHaveLength(1)
        expect(graph.nodes.find(item => item.id === nodeId)).toEqual(sourceGraph.nodes.find(item => item.id === nodeId))
        expect((await service.gates.list(f.created.projectId)).some(gate => gate.value.unknownEffects.some(effect => effect.operationId === followupOperationId))).toBe(true)
      }
      const nativeHistory = boundary === 'E-native-adoption-before-tool-journal' ? await projects.get('operation', `canvas-history-${creativeFingerprint(followupOperationId)}`) : undefined
      const document = savedDocument ? await projects.get('document', savedDocument.documentId) : undefined
      if (boundary === 'E-native-adoption-before-tool-journal') {
        expect(document).toMatchObject({ revision: 1, value: { text: actualText, sourceWorkItemId: workId } })
        expect(nativeHistory?.value.phase).toBe('canvas_applied')
        expect(graph.revision).toBe(followupGraph!.revision + 1)
      }
      beforeRestart = { source, run, artifacts, selection, original, sourceGraph, graph, continuation: unknown, input, followup, nativeHistory, savedDocument, document, documents: await projects.list('document', f.created.projectId), gates: await service.gates.list(f.created.projectId), runtimeReturns: clone(runtimeReturns), modelRequestCount: requests.length }
      const requestsAtRestart = requests.length
      await service.close(); service = undefined; send.mockRestore()
      reopened = new SqliteGenerationRepository(f.f.databasePath)
      const recoveredProjects = new CreativeProjectService(reopened, new VideoToolDataStore(join(f.f.dataDirectory, 'data.json')))
      stage = 'after_restart'; service = createService(recoveredProjects); await service.initialize()
      expect((await service.gates.list(f.created.projectId)).some(gate => gate.value.unknownEffects.some(effect => effect.operationId === inputOperationId))).toBe(true)
      for (let attempt = 0; attempt < 3; attempt++) {
        await service.tickContinuations(); const current = (await recoveredProjects.get('continuation', continuationId))!
        const identity = { projectId: f.created.projectId, sessionId: f.created.sessionId, continuationId, expectedRevision: current.revision, runtimeInputOperationId: inputOperationId, dispatchClaimId: String(unknown.value.dispatchClaimId) }
        const result = await service.request({ type: 'reconcileNativeContinuation', ...identity })
        inspections.push({ identity, result: clone(result), continuation: await recoveredProjects.get('continuation', continuationId) })
      }
      const finalContinuation = (await recoveredProjects.get('continuation', continuationId))!
      expect(finalContinuation.value).toMatchObject({ state: 'reconciliation_required', error: 'continuation_input_unknown', observedInputPhase: 'reconciliation_required', runtimeInputOperationId: inputOperationId, dispatchClaimId: unknown.value.dispatchClaimId })
      expect(finalContinuation.value.notAdmittedProof).toBeUndefined(); expect(requests).toHaveLength(requestsAtRestart)
      expect(await recoveredProjects.get('operation', inputOperationId)).toEqual(input); expect(await recoveredProjects.get('operation', followupOperationId)).toEqual(followup)
      expect(await recoveredProjects.get('operation', sourceOperationId)).toEqual(source); expect(await f.host.queries.requireRun(sourceRunId)).toEqual(run); expect(await f.host.queries.getArtifacts(sourceRunId)).toEqual(artifacts); expect(await f.host.queries.getSelection(f.canvas.workflowId, nodeId)).toEqual(selection); expect(await f.host.resolveTextArtifact(artifacts[0]!)).toBe(original)
      expect(await f.getWorkflow(f.canvas.workflowId)).toEqual(graph); expect(await recoveredProjects.list('document', f.created.projectId)).toEqual(beforeRestart.documents)
      if (nativeHistory) expect(await recoveredProjects.get('operation', nativeHistory.id)).toEqual(nativeHistory)
      if (savedDocument) {
        expect(await recoveredProjects.get('document', savedDocument.documentId)).toEqual(document)
      }
      expect(linked.filter(item => item.tool === 'project_document')).toHaveLength(1)
      expect((await recoveredProjects.list('continuation', f.created.projectId)).map(item => item.id)).toEqual([continuationId]); expect((await recoveredProjects.list('operation', f.created.projectId)).filter(item => item.value.continuationId === continuationId).map(item => item.id)).toEqual([inputOperationId])
      expect((await recoveredProjects.list('operation', f.created.projectId)).filter(item => item.value.tool === (boundary === 'D-runtime-return-ack' ? 'project_document' : 'canvas_apply'))).toHaveLength(1)
      expect(f.submissions).toHaveLength(1); expect(f.audioSubmissions).toHaveLength(0); expect(f.videoRequests.filter(item => item.method === 'POST')).toHaveLength(0); expect(f.f.notCalled).not.toHaveBeenCalled(); expect((await reopened.readAtomicProjection(f.canvas.workflowId)).runs.filter(item => item.nodeId === nodeId)).toHaveLength(1)
      afterRestart = { continuation: finalContinuation, input: await recoveredProjects.get('operation', inputOperationId), followup: await recoveredProjects.get('operation', followupOperationId), nativeHistory: nativeHistory ? await recoveredProjects.get('operation', nativeHistory.id) : undefined, graph: await f.getWorkflow(f.canvas.workflowId), gates: await service.gates.list(f.created.projectId), projection: await reopened.readAtomicProjection(f.canvas.workflowId) }
      const sourceBytes = await readFile(new URL('./CreativeContinuationRuntimeAdoptionRecovery.runtime.test.ts', import.meta.url))
      await writeFile(join(directory, 'E03-actual-runtime-adoption-proof.json'), JSON.stringify({ status: 'Passed', boundary, contractVersion: NATIVE_TOOL_CONTRACT_VERSION, runtime: { version: NATIVE_AGENT_VERSION, source: 'embedded', }, sourceSha256: createHash('sha256').update(sourceBytes).digest('hex'),
        coverage: boundary === 'D-runtime-return-ack' ? 'The real embedded agent send, SDK, gateway and linked native tools finish before the adapter return acknowledgement is deliberately lost to the actual Harness scheduler. This is an in-process acknowledgement-loss boundary, not an HTTP socket interruption or whole process crash.' : 'Actual current Canvas original -> saved project document revision -> native canvas_apply semantic command/history/graph commits before the assistant journal final receipt is deliberately interrupted. Original source generation/artifact/selection and adopted native target remain fixed after restart; the uncertain assistant operation is never replayed. This covers editable text adoption, not all media adoption services.',
        recovery: 'Fresh Harness plus separate actual disk SQLite repository; actual startup records original input/tool unknown gates. Three explicit original-identity continuation inspections observe the existing unknown input without absence proof, new model input, source resubmission, target write or replacement identity. No seeded business row or replaced native/scheduler algorithm.',
        profileDirectory: f.f.root, database: f.f.databasePath, ...f.created, ...f.canvas, savedDocument, sourceOperationId, sourceRunId, continuationId, workId, nodeId, followupOperationId, fixedRuntimeInputId, fault, beforeRestart, afterRestart, inspections, linked, modelRequests: requests, contexts, runtimeReturns, fixtureEvidence: model?.evidence, fixtureDiagnostics: model?.diagnostics, providerSubmissions: f.submissions, autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun', wholeProcessCrash: 'Unrun',
      }, null, 2))
    } catch (error) { failure = error; throw error }
    finally {
      await writeFile(join(directory, `raw-attempt-${Date.now()}.json`), JSON.stringify({ status: failure ? 'Failed' : 'Passed', boundary, error: failure instanceof Error ? { message: failure.message, stack: failure.stack } : failure, profileDirectory: f.f.root, fault, beforeRestart, afterRestart, inspections, linked, modelRequests: requests, contexts, runtimeReturns, fixtureEvidence: model?.evidence, fixtureDiagnostics: model?.diagnostics, providerSubmissions: f.submissions, operations: await f.projects.list('operation', f.created.projectId), continuations: await f.projects.list('continuation', f.created.projectId), work: await f.projects.list('work', f.created.projectId) }, null, 2))
      send.mockRestore(); await service?.close(); await model?.close(); await reopened?.close(); await f.close()
    }
  }, 180000)
})
