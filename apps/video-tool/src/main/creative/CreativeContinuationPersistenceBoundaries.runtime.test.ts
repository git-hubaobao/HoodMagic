/** E03: exercise production Harness persistence boundaries without seeded
 * continuation/input/claim rows or replaced dispatch/verification algorithms.
 * Only model/provider transport and one exact acknowledgement fault are local. */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import type { GenerationRun } from '@hoodmagic/generation-core'
import type { CanvasCommandResult, WorkflowDocument, WorkflowTextGenerationNode } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import type { NativeContextEnvelopeV2 } from '../../shared/nativeTools/context'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../shared/nativeTools/contracts'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import type { AnyWorkbenchStoreRequest, WorkbenchStorePort } from '../workbench/WorkbenchStoreContracts'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import { creativeFingerprint } from './CreativeStore'
import type { AgentModelBinding, AgentModelTransport } from './runtime/contracts'
import { OPENCODE_VERSION, OPENCODE_WINDOWS_EXE_SHA256 } from './runtime/contracts'
import { createNativeTextVideoAudioChainFixture } from './tools/NativeTextVideoAudioChainFixture'
import { createProductionBusinessPorts } from './tools/createProductionBusinessPorts'
import { createProductionCreativeDeliveryVerifier } from './tools/createProductionCreativeDeliveryVerifier'
// @ts-expect-error Reusable official runtime local deterministic model fixture.
import { startCreativeHarnessFixture } from '../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Parses actual linked tool results returned by OpenCode.
import { creativeScenarioReplies } from '../../../../../scripts/creative-harness-e2e-scenario.mjs'
// @ts-expect-error Test-only model discovery choices follow actual Main receipts.
import { createRuntimeDiscoveryFixture } from '../../../../../scripts/creative-runtime-discovery-fixture.mjs'

type Json = Record<string, unknown>
type Call = { id: string; function: { name: string; arguments: string } }
type Step = { tool: string; args: Json | (() => Json); inspect?(receipt: Json): void | Promise<void> }
type Program = { next: number; steps: Step[]; pending?: { step: Step; args: Json; call: Call } }
type Linked = { inputId: string; turnId: string; workItemId?: string; tool: string; callId: string; args: Json; receipt: Json }
const object = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {}
const clone = <T>(value: T): T => structuredClone(value)
const output = process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT ? resolve(process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT, 'continuation-persistence-boundaries') : resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/fault-recovery/continuation-persistence-boundaries')
const cases = [
  ['A-registration-commit-ack', 'Registration committed before native_continue_after returned and before waitForNative.'],
  ['B-ready-commit-ack', 'Verified native receipt and terminalFingerprint committed as ready, before dispatch claim.'],
  ['C-claim-commit-ack', 'Original dispatch claim committed before durable queued input or runtime admission.'],
  ['F-completed-input-before-continuation', 'Actual follow-up input and native document completed before continuation completed mutation.'],
] as const
type Boundary = typeof cases[number][0]

function envelope(body: Json): NativeContextEnvelopeV2 {
  const messages = (Array.isArray(body.messages) ? body.messages : Array.isArray(body.input) ? body.input : []) as Json[]
  for (const message of [...messages].reverse()) {
    if (message.role !== 'user') continue
    const text = typeof message.content === 'string' ? message.content : Array.isArray(message.content) ? message.content.map(part => String(object(part).text ?? '')).join('\n') : ''
    const line = text.split('\n').find(value => value.startsWith('{"fullManifest":'))
    if (line) return (JSON.parse(line) as { context: NativeContextEnvelopeV2 }).context
  }
  throw new Error('continuation_persistence_actual_envelope_missing')
}

async function poll(read: () => Promise<boolean>, label: string, timeout = 90000) {
  const deadline = Date.now() + timeout
  while (!await read()) {
    if (Date.now() > deadline) throw new Error(`continuation_persistence_timeout:${label}`)
    await new Promise(done => setTimeout(done, 30))
  }
}

describe.skipIf(!process.env.HOODMAGIC_OPENCODE_EXE)('E03 actual Harness persistence boundary recovery', () => {
  it.each(cases)('%s: preserves source/original/native selection and a single follow-up across a fresh Harness', async (boundary: Boundary, description) => {
    const f = await createNativeTextVideoAudioChainFixture()
    const directory = join(output, `${boundary}-${basename(f.f.root)}`); await mkdir(directory, { recursive: true })
    const requests: Json[] = [], linked: Linked[] = [], commits: Json[] = [], contexts: NativeContextEnvelopeV2[] = [], inspections: Json[] = []
    const programs = new Map<string, Program>()
    const discover = createRuntimeDiscoveryFixture()
    let failure: unknown, stage = 'before_restart', faultArmed = boundary === 'A-registration-commit-ack', fault: Json | undefined
    let sourceOperationId = '', sourceRunId = '', continuationId = '', workId = '', nodeId = '', graphRevision = 0, documentId = '', observedSourceText = ''
    let readGraph: WorkflowDocument | undefined, beforeRestart: Json | undefined, afterRestart: Json | undefined
    let service: CreativeHarnessService | undefined, reopened: SqliteGenerationRepository | undefined
    let model: { origin: string; evidence: unknown[]; diagnostics: unknown; close(): Promise<void> } | undefined
    const rootOperationId = `persistence-${boundary}-root`, modelId = `persistence-${boundary}-local-model`, faultMessage = `fixture_${boundary}_exact_persistence_boundary`
    const store = { workbench: async (request: AnyWorkbenchStoreRequest) => {
      if (request.type !== 'creativeCommit') return f.f.store.workbench(request as never)
      const continuation = request.input.mutations.find(item => item.kind === 'continuation')
      const matches = continuation && (
        boundary === 'A-registration-commit-ack' && continuation.expectedRevision === 0 && continuation.value.state === 'waiting_native' ||
        boundary === 'B-ready-commit-ack' && continuation.value.state === 'ready' && typeof continuation.value.terminalFingerprint === 'string' ||
        boundary === 'C-claim-commit-ack' && continuation.value.state === 'dispatching' && typeof continuation.value.dispatchClaimId === 'string' ||
        boundary === 'F-completed-input-before-continuation' && continuation.value.state === 'completed'
      )
      if (faultArmed && matches && continuation && boundary === 'F-completed-input-before-continuation') {
        faultArmed = false
        const persisted = await f.projects.get('continuation', continuation.id), input = await f.projects.get('operation', String(continuation.value.runtimeInputOperationId))
        const documents = await f.projects.list('document', f.created.projectId), operations = await f.projects.list('operation', f.created.projectId)
        if (input?.value.phase !== 'completed' || documents.filter(row => row.id === documentId).length !== 1 || !operations.some(row => row.value.tool === 'project_document' && row.value.phase === 'completed')) throw new Error('continuation_persistence_F_boundary_not_reached')
        fault = { timing: 'before_continuation_commit', description, attemptedOperationId: request.input.operationId, mutation: clone(continuation), persisted: clone(persisted), input: clone(input), documents: clone(documents), documentOperations: clone(operations.filter(row => row.value.tool === 'project_document')) }
        throw new Error(faultMessage)
      }
      // Every A/B/C fault happens only after the real SQLite transaction returns.
      const result = await f.f.store.workbench(request as never)
      if (continuation || request.input.mutations.some(item => item.kind === 'document' || item.kind === 'operation' && typeof item.value.continuationId === 'string')) commits.push({ stage, operationId: request.input.operationId, fingerprint: request.input.fingerprint, mutations: clone(request.input.mutations), readChecks: clone(request.input.readChecks), result: clone(result) })
      if (faultArmed && matches && continuation) {
        faultArmed = false
        continuationId = continuation.id
        const persisted = await f.projects.get('continuation', continuation.id), receipt = await f.f.store.workbench({ type: 'creativeReceipt', input: { operationId: request.input.operationId } })
        if (!persisted || !receipt) throw new Error('continuation_persistence_fault_before_actual_commit')
        fault = { timing: 'after_sqlite_commit_before_ack', description, operationId: request.input.operationId, mutation: clone(continuation), persisted: clone(persisted), receipt: clone(receipt), originalInput: clone(await f.projects.get('operation', String(continuation.value.runtimeInputOperationId))) }
        throw new Error(faultMessage)
      }
      return result
    } } as WorkbenchStorePort
    const projects = new CreativeProjectService(store, f.f.data)
    const binding: AgentModelBinding = { providerId: 'local-protocol-fixture', modelId, protocol: 'chat_completions', toolCallingVerified: true, contextTokens: 64000, maxOutputTokens: 4096 }
    const createService = (owner: CreativeProjectService) => {
      const verifier = createProductionCreativeDeliveryVerifier({ core: f.core, workflows: f.workflows, projects: owner, chatText: f.chatText, animation: {} as never })
      const ports = createProductionBusinessPorts({ core: f.core, workflows: f.workflows, projects: owner, chatText: f.chatText, deliveryVerifier: verifier, canvas: { application: f.application, assetAdoption: {} as never } })
      const transport: AgentModelTransport = async request => {
        requests.push({ stage, body: clone(request.body), runtimeInput: clone(request.runtimeInput) })
        if (!model) throw new Error('continuation_persistence_local_model_missing')
        return fetch(`${model.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request.body), signal: request.signal })
      }
      return new CreativeHarnessService({ projects: owner, ports, animation: {} as never, deliveryVerifier: verifier,
        directory: join(f.f.root, 'persistence-boundary-creative'),
        extensions: new CreativeExtensions({ projects: owner, root: join(f.f.root, 'persistence-boundary-extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
        resolveModel: async () => ({ binding, configurationFingerprint: creativeFingerprint(binding), transport }),
        runtimeExecutable: async () => process.env.HOODMAGIC_OPENCODE_EXE!, runtimeCheck: async () => ({ installed: true, state: 'ready', version: OPENCODE_VERSION }),
      })
    }
    try {
      expect(createHash('sha256').update(await readFile(process.env.HOODMAGIC_OPENCODE_EXE!)).digest('hex')).toBe(OPENCODE_WINDOWS_EXE_SHA256)
      model = await startCreativeHarnessFixture({ outputDirectory: join(directory, 'model-protocol-fixture'), delayMs: 15, scenario: {
        steps: [], finalText: 'The exact original native result and requested follow-up are saved. No replacement generation is authorized.',
        selectCalls: async ({ body, call }: { body: Json; call(name: string, args: Json): Call }) => {
          const context = envelope(body), inputId = context.identity.inputId
          contexts.push(clone(context))
          let program = programs.get(inputId)
          if (!program) {
            const followup = context.admission.source.kind === 'continuation'
            const steps: Step[] = followup ? [
              { tool: 'native_load_modules', args: { modules: ['canvas'] }, inspect: receipt => expect(receipt.state).toBe('read') },
              { tool: 'canvas_read', args: { workflowId: f.canvas.workflowId }, inspect: receipt => {
                expect(receipt.state ?? receipt.phase).toBe('completed')
                const graph = receipt.result as WorkflowDocument, node = graph.nodes.find(item => item.id === nodeId) as WorkflowTextGenerationNode
                observedSourceText = node.data.documentText ?? ''
                expect(observedSourceText).toBe(f.submissions[0]!.output)
                expect(context.admission.source.continuationId).toBe(continuationId)
              } },
              { tool: 'project_document', args: () => ({ expectedRevision: 0, title: `Verified ${boundary} native follow-up`, text: `Read from the actual original Canvas node ${nodeId}:\n${observedSourceText}\nThe source generation, editable Canvas body and original native selection remain unchanged.` }), inspect: receipt => {
                expect(receipt.state).toBe('completed'); documentId = String(object(receipt.result).documentId); expect(documentId).toBeTruthy()
              } },
            ] : context.admission.source.kind === 'worker' ? [
              { tool: 'native_load_modules', args: { modules: ['canvas'] }, inspect: receipt => expect(receipt.state).toBe('read') },
              { tool: 'canvas_read', args: { workflowId: f.canvas.workflowId }, inspect: receipt => { expect(receipt.state ?? receipt.phase).toBe('completed'); readGraph = receipt.result as WorkflowDocument } },
              { tool: 'canvas_create_nodes', args: () => {
                if (!readGraph) throw new Error('continuation_persistence_actual_graph_read_missing')
                return { workflowId: f.canvas.workflowId, expectedGraphRevision: readGraph.revision, nodes: [{ key: 'persistence-source-text', kind: 'text', position: { x: 120, y: 160 }, prompt: `Generate one original native text for the ${boundary} durable follow-up recovery check.` }] }
              }, inspect: receipt => {
                expect(receipt.state ?? receipt.phase).toBe('completed')
                const created = receipt.result as CanvasCommandResult
                nodeId = created.nodeIdentityAssignments.find(item => item.draftNodeId === 'persistence-source-text')!.permanentNodeId; graphRevision = created.graphRevision
              } },
              { tool: 'canvas_preflight', args: () => ({ workflowId: f.canvas.workflowId, nodeId, expectedWorkflowRevision: graphRevision }), inspect: receipt => expect(receipt.result).toMatchObject({ ok: true }) },
              { tool: 'canvas_generate', args: () => ({ workflowId: f.canvas.workflowId, nodeId, expectedWorkflowRevision: graphRevision }), inspect: receipt => { expect(receipt.code).toBeUndefined(); sourceOperationId = String(receipt.operationId); sourceRunId = (receipt.result as GenerationRun).id; expect(sourceRunId).toBeTruthy() } },
              { tool: 'native_continue_after', args: () => ({ sourceOperationId, stepId: 'preserve-original-and-save-followup', objective: 'Read this exact generated original from the current Canvas and save one substantive project document containing that actual text. Preserve the source node, original, native selection and all versions. Never repeat the source generation.' }), inspect: receipt => {
                if (boundary === 'A-registration-commit-ack') {
                  expect(fault).toBeDefined()
                  expect(receipt).toMatchObject({ code: 'tool_outcome_unknown', effect: 'unknown', recovery: 'inspect_original', error: 'The Main operation did not return a confirmed result. Inspect the original operation identity.' })
                  expect(JSON.stringify(receipt)).not.toContain(faultMessage)
                }
                else { expect(receipt.state).toBe('accepted'); continuationId = String(object(receipt.result).id); expect(continuationId).toBeTruthy() }
              } },
            ] : [
              { tool: 'harness_delegate', args: { role: 'native-persistence-worker', objective: 'Generate one native Canvas original in this granted Canvas, persist its requested follow-up, and wait for the source. Follow-up must read the original and save one project document without regenerating or changing source adoption.', targetRefs: [f.canvas.workspaceItemId], dependsOn: [] }, inspect: receipt => { expect(receipt.code).toBeUndefined(); workId = String(receipt.workItemId); expect(workId).toBeTruthy() } },
            ]
            program = { next: 0, steps }; programs.set(inputId, program)
          }
          if (program.pending) {
            const pending = program.pending, receipt = (creativeScenarioReplies(body) as Map<string, Json>).get(pending.call.id)
            if (!receipt) throw new Error(`continuation_persistence_actual_linked_receipt_missing:${pending.step.tool}`)
            linked.push({ inputId, turnId: context.identity.turnId, ...(context.identity.workItemId ? { workItemId: context.identity.workItemId } : {}), tool: pending.step.tool, callId: pending.call.id, args: clone(pending.args), receipt: clone(receipt) })
            await pending.step.inspect?.(receipt); delete program.pending
          }
          const step = program.steps[program.next]
          if (!step) return []
          const discovery = discover(body, call, step.tool)
          if (discovery) return [discovery]
          const args = typeof step.args === 'function' ? step.args() : step.args, selected = call(step.tool, args)
          program.next++
          selected.function.arguments = JSON.stringify({ input: args }); program.pending = { step, args: clone(args), call: selected }; return [selected]
        },
      } }) as typeof model
      service = createService(projects); await service.initialize()
      const settings = await service.settings()
      await service.request({ type: 'saveSettings', operationId: `persistence-${boundary}-settings`, expectedRevision: settings.revision, settings: { ...settings.settings, modelId, reviewPolicy: 'automatic' } })
      await service.request({ type: 'send', operationId: rootOperationId, sessionId: f.created.sessionId, text: 'Delegate one native Canvas text generation in the existing Canvas. Save its original-identity continuation to read the resulting text and create one formal project document. Keep the source generation and native adoption unchanged after any persistence failure.' })
      const assertModel = () => { if (model?.diagnostics && object(model.diagnostics).firstError) throw new Error(`continuation_persistence_fixture_error:${JSON.stringify(model.diagnostics)}`) }
      await poll(async () => {
        assertModel()
        const work = workId ? await projects.get('work', workId) : undefined
        return !!continuationId && work?.value.state === 'waiting_generation' && (await projects.get('operation', rootOperationId))?.value.phase === 'completed' && (await projects.get('operation', `delegate-turn:${workId}`))?.value.phase === 'completed'
      }, 'real worker registration and native wait')
      await f.host.waitForRun(sourceRunId); await f.text.waitForIdle()
      expect(f.submissions).toHaveLength(1)
      const source = (await projects.get('operation', sourceOperationId))!, run = await f.host.queries.requireRun(sourceRunId), graph = await f.getWorkflow(f.canvas.workflowId)
      const artifacts = await f.host.queries.getArtifacts(sourceRunId), selection = await f.host.queries.getSelection(f.canvas.workflowId, nodeId)
      expect(source.value).toMatchObject({ phase: 'completed', tool: 'canvas_generate' }); expect(run.status).toBe('succeeded'); expect(artifacts).toHaveLength(1); expect(selection?.artifactId).toBe(artifacts[0]!.id)
      expect((graph.nodes.find(item => item.id === nodeId) as WorkflowTextGenerationNode).data.documentText).toBe(f.submissions[0]!.output)
      const original = await f.host.resolveTextArtifact(artifacts[0]!)
      // The 1s timer belongs to CreativeMainComposition, not HarnessService.
      // This test instantiates the real Harness directly and is the sole caller
      // of tickContinuations, so arming cannot race an ambient composition tick.
      // Assert the actual durable permission state before enabling the fault.
      const beforeFirstTick = (await projects.get('continuation', continuationId))!
      expect(beforeFirstTick.value).toMatchObject({ state: 'waiting_native', sourceOperationId })
      expect(beforeFirstTick.value.dispatchClaimId).toBeUndefined()
      expect(await projects.get('operation', String(beforeFirstTick.value.runtimeInputOperationId))).toBeUndefined()
      expect(contexts.some(context => context.admission.source.kind === 'continuation')).toBe(false)
      if (boundary !== 'A-registration-commit-ack') faultArmed = true
      await poll(async () => { assertModel(); if (!fault) await service!.tickContinuations(); return !!fault }, 'exact actual persistence fault')
      const registered = (await projects.get('continuation', continuationId))!, inputOperationId = String(registered.value.runtimeInputOperationId)
      if (boundary === 'A-registration-commit-ack') expect(registered.value).toMatchObject({ state: 'waiting_native', sourceOperationId, workItemId: workId })
      if (boundary === 'B-ready-commit-ack') { expect(registered.value).toMatchObject({ state: 'ready', terminalFingerprint: expect.any(String) }); expect(registered.value.dispatchClaimId).toBeUndefined() }
      if (boundary === 'C-claim-commit-ack') { expect(registered.value).toMatchObject({ state: 'dispatching', dispatchClaimId: expect.any(String), dispatchBoundaryVersion: 1 }); expect(await projects.get('operation', inputOperationId)).toBeUndefined() }
      if (boundary === 'F-completed-input-before-continuation') { expect(registered.value.state).toBe('dispatching'); expect((await projects.get('operation', inputOperationId))?.value.phase).toBe('completed'); expect(documentId).toBeTruthy() }
      beforeRestart = { source, run, graph, artifacts, selection, original, continuation: registered, input: await projects.get('operation', inputOperationId), work: await projects.get('work', workId), documents: await projects.list('document', f.created.projectId), modelRequestCount: requests.length }
      const requestsAtRestart = requests.length
      await service.close(); service = undefined
      // The native supplier host has already finished and intentionally survives;
      // recovery uses a fresh Harness and a separate actual SQLite connection.
      reopened = new SqliteGenerationRepository(f.f.databasePath)
      const recoveredProjects = new CreativeProjectService(reopened, new VideoToolDataStore(join(f.f.dataDirectory, 'data.json')))
      stage = 'after_restart'; service = createService(recoveredProjects); await service.initialize()
      if (boundary === 'C-claim-commit-ack') {
        for (let attempt = 0; attempt < 3; attempt++) {
          await service.tickContinuations()
          const current = (await recoveredProjects.get('continuation', continuationId))!
          expect(current.value).toMatchObject({ state: 'reconciliation_required', error: 'continuation_dispatch_receipt_missing', dispatchClaimId: registered.value.dispatchClaimId, runtimeInputOperationId: inputOperationId })
          expect(await recoveredProjects.get('operation', inputOperationId)).toBeUndefined(); expect(current.value.notAdmittedProof).toBeUndefined(); expect(requests).toHaveLength(requestsAtRestart)
          inspections.push({ kind: 'automatic_original_inspection', continuation: clone(current), input: await recoveredProjects.get('operation', inputOperationId) })
        }
        const current = (await recoveredProjects.get('continuation', continuationId))!
        const identity = { projectId: f.created.projectId, sessionId: f.created.sessionId, continuationId, expectedRevision: current.revision, runtimeInputOperationId: inputOperationId, dispatchClaimId: String(registered.value.dispatchClaimId) }
        const result = await service.request({ type: 'reconcileNativeContinuation', ...identity })
        const reconciled = (await recoveredProjects.get('continuation', continuationId))!
        expect(reconciled.value).toMatchObject({ state: 'ready', dispatchClaimId: registered.value.dispatchClaimId, notAdmittedProof: { kind: 'main_durable_admission_absent', continuationId, runtimeInputOperationId: inputOperationId, dispatchClaimId: registered.value.dispatchClaimId } })
        inspections.push({ kind: 'explicit_human_original_identity_reconcile', identity, result: clone(result), continuation: clone(reconciled) })
      }
      await poll(async () => { assertModel(); await service!.tickContinuations(); return (await recoveredProjects.get('continuation', continuationId))?.value.state === 'completed' }, 'original continuation completes once after restart')
      const completed = (await recoveredProjects.get('continuation', continuationId))!, input = (await recoveredProjects.get('operation', inputOperationId))!
      const documents = (await recoveredProjects.list('document', f.created.projectId)).filter(row => row.value.kind !== 'decision'), documentOperations = (await recoveredProjects.list('operation', f.created.projectId)).filter(row => row.value.tool === 'project_document')
      expect(completed.value).toMatchObject({ state: 'completed', sourceOperationId, runtimeInputOperationId: inputOperationId, observedInputPhase: 'completed' })
      expect(input.value).toMatchObject({ phase: 'completed', continuationId, workItemId: workId, dispatchClaimId: completed.value.dispatchClaimId, inputId: `msg_${creativeFingerprint(inputOperationId).slice(0, 32)}` })
      if (registered.value.dispatchClaimId) expect(completed.value.dispatchClaimId).toBe(registered.value.dispatchClaimId)
      expect(documents).toHaveLength(1); expect(documents[0]!.id).toBe(documentId); expect(documents[0]!.revision).toBe(1)
      expect(documents[0]!.value.text).toContain(f.submissions[0]!.output); expect(observedSourceText).toBe(f.submissions[0]!.output)
      expect(documentOperations).toHaveLength(1); expect(documentOperations[0]!.value).toMatchObject({ phase: 'completed', receipt: { result: { documentId, revision: 1 } } })
      expect(input.value.toolOperationIds).toContain(documentOperations[0]!.id)
      if (boundary === 'F-completed-input-before-continuation') { expect(requests).toHaveLength(requestsAtRestart); expect(documents).toEqual(beforeRestart.documents); expect(input).toEqual(beforeRestart.input) }
      for (let iteration = 0; iteration < 3; iteration++) await service.tickContinuations()
      expect(await recoveredProjects.get('continuation', continuationId)).toEqual(completed); expect(await recoveredProjects.get('operation', inputOperationId)).toEqual(input)
      expect(await recoveredProjects.get('operation', sourceOperationId)).toEqual(source); expect(await f.host.queries.requireRun(sourceRunId)).toEqual(run)
      expect(await f.getWorkflow(f.canvas.workflowId)).toEqual(graph); expect(await f.host.queries.getArtifacts(sourceRunId)).toEqual(artifacts); expect(await f.host.queries.getSelection(f.canvas.workflowId, nodeId)).toEqual(selection); expect(await f.host.resolveTextArtifact(artifacts[0]!)).toBe(original)
      expect((await recoveredProjects.list('continuation', f.created.projectId)).map(row => row.id)).toEqual([continuationId])
      expect((await recoveredProjects.list('operation', f.created.projectId)).filter(row => row.value.continuationId === continuationId).map(row => row.id)).toEqual([inputOperationId])
      expect(contexts.filter(context => context.admission.source.kind === 'continuation').map(context => context.identity.inputId).every(id => id === input.value.inputId)).toBe(true)
      expect(linked.filter(item => item.tool === 'canvas_generate')).toHaveLength(1); expect(linked.filter(item => item.tool === 'native_continue_after')).toHaveLength(1); expect(linked.filter(item => item.tool === 'project_document')).toHaveLength(1)
      expect(f.submissions).toHaveLength(1); expect(f.audioSubmissions).toHaveLength(0); expect(f.videoRequests.filter(item => item.method === 'POST')).toHaveLength(0); expect(f.f.notCalled).not.toHaveBeenCalled()
      expect((await reopened.readAtomicProjection(f.canvas.workflowId)).runs.filter(item => item.nodeId === nodeId)).toHaveLength(1)
      afterRestart = { continuation: completed, input, work: await recoveredProjects.get('work', workId), documents, documentOperations, gates: await service.gates.list(f.created.projectId), projection: await reopened.readAtomicProjection(f.canvas.workflowId), inputAdmissionReceipt: await recoveredProjects.store.workbench({ type: 'creativeReceipt', input: { operationId: inputOperationId } }) }
      const sourceBytes = await readFile(new URL('./CreativeContinuationPersistenceBoundaries.runtime.test.ts', import.meta.url))
      await writeFile(join(directory, 'E03-actual-harness-persistence-proof.json'), JSON.stringify({ status: 'Passed', boundary, description, contractVersion: NATIVE_TOOL_CONTRACT_VERSION,
        coverage: 'Actual production Harness and official OpenCode, actual V5 native Canvas text adapter through deterministic provider HTTP, native graph/body/original/selection, real continuation/source/worker/claim/input and project_document CAS, one exact fault, fresh Harness with separate SQLite repository and production verification. No seeded business record, forged claim, mocked dispatch, replaced verifier or automatic source replay. C first remains unknown without dispatch; explicit original-identity reconciliation uses actual Main absence proof before reusing the same claim. Source selection preservation is verified; this does not claim all adoption services or a whole Electron process crash.',
        runtime: { version: OPENCODE_VERSION, sha256: OPENCODE_WINDOWS_EXE_SHA256 }, sourceSha256: createHash('sha256').update(sourceBytes).digest('hex'), profileDirectory: f.f.root, database: f.f.databasePath,
        ...f.created, ...f.canvas, sourceOperationId, sourceRunId, continuationId, workId, nodeId, documentId, fault, commits, beforeRestart, afterRestart, inspections, linked, modelRequests: requests, contexts, fixtureEvidence: model?.evidence, fixtureDiagnostics: model?.diagnostics, providerSubmissions: f.submissions,
        autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun', otherE03Boundaries: { DRuntimeSendUnknown: 'Unrun', EAdoptionJournalLinkWholeHarness: 'Unrun', wholeProcessCrash: 'Unrun' },
      }, null, 2))
    } catch (error) { failure = error; throw error }
    finally {
      await writeFile(join(directory, `raw-attempt-${Date.now()}.json`), JSON.stringify({ status: failure ? 'Failed' : 'Passed', boundary, description, error: failure instanceof Error ? { message: failure.message, stack: failure.stack } : failure, profileDirectory: f.f.root, fault, commits, beforeRestart, afterRestart, inspections, linked, modelRequests: requests, contexts, fixtureEvidence: model?.evidence, fixtureDiagnostics: model?.diagnostics, providerSubmissions: f.submissions, operations: await f.projects.list('operation', f.created.projectId), continuations: await f.projects.list('continuation', f.created.projectId), work: await f.projects.list('work', f.created.projectId) }, null, 2))
      await service?.close(); await model?.close(); await reopened?.close(); await f.close()
    }
  }, 180000)
})
