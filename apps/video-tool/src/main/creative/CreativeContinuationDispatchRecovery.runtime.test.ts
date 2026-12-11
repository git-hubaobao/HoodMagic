/** E03/E04: lose the acknowledgement AFTER the actual production Harness
 * continuation admission transaction, then reconstruct Main against disk.
 * Only model/provider HTTP and the one transport acknowledgement fault are
 * controlled. dispatch, queued input, claim and recovery are production code. */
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
import { OPENCODE_WINDOWS_EXE_SHA256 } from './runtime/contracts'
import { createNativeTextVideoAudioChainFixture } from './tools/NativeTextVideoAudioChainFixture'
import { createProductionBusinessPorts } from './tools/createProductionBusinessPorts'
import { createProductionCreativeDeliveryVerifier } from './tools/createProductionCreativeDeliveryVerifier'
// @ts-expect-error Reusable official runtime local deterministic model fixture.
import { startCreativeHarnessFixture } from '../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Parses actual linked tool results returned by OpenCode.
import { creativeScenarioReplies } from '../../../../../scripts/creative-harness-e2e-scenario.mjs'

type Json = Record<string, unknown>
type Call = { id: string; function: { name: string; arguments: string } }
type Step = { tool: string; args: Json | (() => Json); inspect?(receipt: Json): void | Promise<void> }
type Program = { next: number; steps: Step[]; pending?: { step: Step; args: Json; call: Call } }
type Linked = { inputId: string; turnId: string; workItemId?: string; tool: string; callId: string; args: Json; receipt: Json }
const object = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {}
const clone = <T>(value: T): T => structuredClone(value)
const output = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/fault-recovery/continuation-dispatch-admission')

function envelope(body: Json): NativeContextEnvelopeV2 {
  const messages = (Array.isArray(body.messages) ? body.messages : Array.isArray(body.input) ? body.input : []) as Json[]
  for (const message of [...messages].reverse()) {
    if (message.role !== 'user') continue
    const text = typeof message.content === 'string' ? message.content : Array.isArray(message.content) ? message.content.map(part => String(object(part).text ?? '')).join('\n') : ''
    const line = text.split('\n').find(value => value.startsWith('{"fullManifest":'))
    if (line) return (JSON.parse(line) as { context: NativeContextEnvelopeV2 }).context
  }
  throw new Error('continuation_dispatch_actual_envelope_missing')
}

async function poll(read: () => Promise<boolean>, label: string, timeout = 90000) {
  const deadline = Date.now() + timeout
  while (!await read()) {
    if (Date.now() > deadline) throw new Error(`continuation_dispatch_timeout:${label}`)
    await new Promise(done => setTimeout(done, 30))
  }
}

describe.skipIf(!process.env.HOODMAGIC_OPENCODE_EXE)('E03/E04 actual Harness continuation queued-admission acknowledgement recovery', () => {
  it('keeps the exact committed worker input and claim after lost admission acknowledgement and restart, without sending or adopting a replacement', async () => {
    const f = await createNativeTextVideoAudioChainFixture()
    const directory = join(output, basename(f.f.root)); await mkdir(directory, { recursive: true })
    const commits: Json[] = [], linked: Linked[] = [], requests: Json[] = [], capturedContexts: NativeContextEnvelopeV2[] = []
    const programs = new Map<string, Program>(), reconciliation: unknown[] = []
    let failure: unknown, faultArmed = false, fault: Json | undefined, stage = 'before_restart'
    let workId = '', nodeId = '', sourceOperationId = '', sourceRunId = '', continuationId = ''
    let graphRead: WorkflowDocument | undefined, createdRevision = 0
    let model: { origin: string; evidence: unknown[]; diagnostics: unknown; close(): Promise<void> } | undefined
    let service: CreativeHarnessService | undefined, reopened: SqliteGenerationRepository | undefined
    let beforeRestart: Json | undefined, afterRestart: Json | undefined
    const settingsModelId = 'continuation-dispatch-local-model'
    const store = { workbench: async (request: AnyWorkbenchStoreRequest) => {
      // The write is always performed by the real SQLite repository first.
      const result = await f.f.store.workbench(request as never)
      if (request.type === 'creativeCommit') {
        const mutation = request.input.mutations.find(item => item.kind === 'operation' && item.value.phase === 'queued' && typeof item.value.continuationId === 'string' && typeof item.value.workItemId === 'string')
        if (mutation) {
          commits.push({ operationId: request.input.operationId, fingerprint: request.input.fingerprint, mutations: clone(request.input.mutations), readChecks: clone(request.input.readChecks), result: clone(result) })
          if (faultArmed) {
            faultArmed = false
            const persisted = await f.projects.get('operation', mutation.id)
            const receipt = await f.f.store.workbench({ type: 'creativeReceipt', input: { operationId: request.input.operationId } })
            fault = { boundary: 'real CreativeHarnessService.dispatchContinuation -> real CreativeProjectService.commit -> actual SQLite creativeCommit returned -> acknowledgement lost before scheduler.continueAfterNative', operationId: request.input.operationId, mutation: clone(mutation), persisted: clone(persisted), receipt: clone(receipt) }
            if (!persisted || !receipt) throw new Error('continuation_dispatch_fault_before_actual_commit')
            throw new Error('fixture_original_continuation_admission_ack_lost_after_sqlite_commit')
          }
        }
      }
      return result
    } } as WorkbenchStorePort
    const projects = new CreativeProjectService(store, f.f.data)
    const binding: AgentModelBinding = { providerId: 'local-protocol-fixture', modelId: settingsModelId, protocol: 'chat_completions', toolCallingVerified: true, contextTokens: 64000, maxOutputTokens: 4096 }
    const createService = (owner: CreativeProjectService) => {
      const verifier = createProductionCreativeDeliveryVerifier({ core: f.core, workflows: f.workflows, projects: owner, chatText: f.chatText, animation: {} as never })
      const ports = createProductionBusinessPorts({ core: f.core, workflows: f.workflows, projects: owner, chatText: f.chatText, deliveryVerifier: verifier,
        canvas: { application: f.application, assetAdoption: {} as never },
      })
      const transport: AgentModelTransport = async request => {
        requests.push({ stage, body: clone(request.body), runtimeInput: clone(request.runtimeInput) })
        if (!model) throw new Error('continuation_dispatch_local_model_missing')
        return fetch(`${model.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request.body), signal: request.signal })
      }
      return new CreativeHarnessService({ projects: owner, ports, animation: {} as never, deliveryVerifier: verifier,
        directory: join(f.f.root, 'dispatch-recovery-creative'),
        extensions: new CreativeExtensions({ projects: owner, root: join(f.f.root, 'dispatch-recovery-extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
        resolveModel: async () => ({ binding, configurationFingerprint: creativeFingerprint(binding), transport }),
        runtimeExecutable: async () => process.env.HOODMAGIC_OPENCODE_EXE!, runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }),
      })
    }
    try {
      expect(createHash('sha256').update(await readFile(process.env.HOODMAGIC_OPENCODE_EXE!)).digest('hex')).toBe(OPENCODE_WINDOWS_EXE_SHA256)
      model = await startCreativeHarnessFixture({ outputDirectory: join(directory, 'model-protocol-fixture'), delayMs: 15, scenario: {
        steps: [], finalText: 'The existing native generation and its exact durable follow-up are recorded; no replacement submission is authorized.',
        selectCalls: async ({ body, call }: { body: Json; call(name: string, args: Json): Call }) => {
          const context = envelope(body), inputId = context.identity.inputId
          capturedContexts.push(clone(context))
          // No legitimate continuation model input may be dispatched across the
          // lost admission acknowledgement. This assertion also catches replay.
          if (context.admission.source.kind === 'continuation') throw new Error('continuation_dispatch_unexpected_model_resubmission')
          let program = programs.get(inputId)
          if (!program) {
            const steps: Step[] = context.admission.source.kind === 'worker' ? [
              { tool: 'native_load_modules', args: { modules: ['canvas'], toolNames: ['canvas_read', 'canvas_create_nodes', 'canvas_preflight', 'canvas_generate', 'native_continue_after'] }, inspect: receipt => expect(receipt.state).toBe('read') },
              { tool: 'canvas_read', args: { workflowId: f.canvas.workflowId }, inspect: receipt => { expect(receipt.state ?? receipt.phase).toBe('completed'); graphRead = receipt.result as WorkflowDocument } },
              { tool: 'canvas_create_nodes', args: () => {
                if (!graphRead) throw new Error('continuation_dispatch_actual_graph_read_missing')
                return { workflowId: f.canvas.workflowId, expectedGraphRevision: graphRead.revision, nodes: [{ key: 'dispatch-source-text', kind: 'text', position: { x: 120, y: 160 }, prompt: 'Generate exactly one native source text for a durable original-identity continuation recovery check.' }] }
              }, inspect: receipt => {
                expect(receipt.state ?? receipt.phase).toBe('completed')
                const created = receipt.result as CanvasCommandResult
                nodeId = created.nodeIdentityAssignments.find(item => item.draftNodeId === 'dispatch-source-text')!.permanentNodeId
                createdRevision = created.graphRevision
              } },
              { tool: 'canvas_preflight', args: () => ({ workflowId: f.canvas.workflowId, nodeId, expectedWorkflowRevision: createdRevision }), inspect: receipt => expect(receipt.result).toMatchObject({ ok: true }) },
              { tool: 'canvas_generate', args: () => ({ workflowId: f.canvas.workflowId, nodeId, expectedWorkflowRevision: createdRevision }), inspect: receipt => {
                expect(receipt.code).toBeUndefined(); sourceOperationId = String(receipt.operationId); sourceRunId = (receipt.result as GenerationRun).id
                expect(sourceRunId).toBeTruthy()
              } },
              { tool: 'native_continue_after', args: () => ({ sourceOperationId, stepId: 'inspect-same-native-source', objective: 'Read this original source result and its current editable Canvas text, preserve all existing native versions, and make one requested follow-up edit in the same node. Never resubmit the source generation.' }), inspect: receipt => {
                expect(receipt.state).toBe('accepted'); continuationId = String(object(receipt.result).id); expect(continuationId).toBeTruthy()
              } },
            ] : [
              { tool: 'native_load_modules', args: { modules: [], toolNames: ['harness_delegate'] }, inspect: receipt => expect(receipt.state).toBe('read') },
              { tool: 'harness_delegate', args: { role: 'dispatch-recovery-worker', objective: 'Generate one native Canvas text in the exact granted existing Canvas, register its durable original-identity follow-up, then wait for the native result.', targetRefs: [f.canvas.workspaceItemId], dependsOn: [] }, inspect: receipt => { expect(receipt.code).toBeUndefined(); workId = String(receipt.workItemId); expect(workId).toBeTruthy() } },
            ]
            program = { next: 0, steps }; programs.set(inputId, program)
          }
          if (program.pending) {
            const pending = program.pending, receipt = (creativeScenarioReplies(body) as Map<string, Json>).get(pending.call.id)
            if (!receipt) throw new Error(`continuation_dispatch_actual_linked_receipt_missing:${pending.step.tool}`)
            linked.push({ inputId, turnId: context.identity.turnId, ...(context.identity.workItemId ? { workItemId: context.identity.workItemId } : {}), tool: pending.step.tool, callId: pending.call.id, args: clone(pending.args), receipt: clone(receipt) })
            await pending.step.inspect?.(receipt); delete program.pending
          }
          const step = program.steps[program.next++]
          if (!step) return []
          const args = typeof step.args === 'function' ? step.args() : step.args, selected = call(step.tool, args)
          selected.function.arguments = JSON.stringify({ input: args })
          program.pending = { step, args: clone(args), call: selected }; return [selected]
        },
      } }) as typeof model
      service = createService(projects)
      await service.initialize()
      const settings = await service.settings()
      await service.request({ type: 'saveSettings', operationId: 'dispatch-recovery-settings', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: settingsModelId, reviewPolicy: 'automatic' } })
      await service.request({ type: 'send', operationId: 'dispatch-recovery-root', sessionId: f.created.sessionId,
        text: 'Use the existing native Canvas to generate one text original. Delegate this work and persist its requested follow-up using the original operation identity; do not generate or adopt a replacement after any ambiguous acknowledgement.',
      })
      await poll(async () => {
        if (model?.diagnostics && object(model.diagnostics).firstError) throw new Error(`continuation_dispatch_fixture_error:${JSON.stringify(model.diagnostics)}`)
        const work = workId ? await projects.get('work', workId) : undefined
        return !!continuationId && work?.value.state === 'waiting_generation' && (await projects.get('operation', 'dispatch-recovery-root'))?.value.phase === 'completed' && (await projects.get('operation', `delegate-turn:${workId}`))?.value.phase === 'completed'
      }, 'real worker registers native continuation')
      await f.host.waitForRun(sourceRunId); await f.text.waitForIdle()
      expect(f.submissions).toHaveLength(1)
      const sourceBefore = await projects.get('operation', sourceOperationId), runBefore = await f.host.queries.requireRun(sourceRunId)
      expect(sourceBefore?.value).toMatchObject({ phase: 'completed', tool: 'canvas_generate' })
      expect(runBefore.status).toBe('succeeded')
      const graphBefore = await f.getWorkflow(f.canvas.workflowId), nodeBefore = graphBefore.nodes.find(item => item.id === nodeId) as WorkflowTextGenerationNode
      const artifactsBefore = await f.host.queries.getArtifacts(sourceRunId), selectionBefore = await f.host.queries.getSelection(f.canvas.workflowId, nodeId)
      expect(nodeBefore.data.documentText).toBe(f.submissions[0]!.output)
      expect(artifactsBefore).toHaveLength(1); expect(selectionBefore?.artifactId).toBe(artifactsBefore[0]!.id)
      const original = await f.host.resolveTextArtifact(artifactsBefore[0]!)
      faultArmed = true
      await poll(async () => { await service!.tickContinuations(); return !!fault }, 'actual queued input commits before lost acknowledgement')
      const continuation = (await projects.get('continuation', continuationId))!, inputOperationId = String(continuation.value.runtimeInputOperationId)
      const input = (await projects.get('operation', inputOperationId))!, work = (await projects.get('work', workId))!
      expect(continuation.value).toMatchObject({ state: 'reconciliation_required', error: 'continuation_dispatch_unknown', dispatchBoundaryVersion: 1, sourceOperationId, workItemId: workId })
      expect(input.value).toMatchObject({ phase: 'queued', continuationId, workItemId: workId, dispatchClaimId: continuation.value.dispatchClaimId, dispatchBoundaryVersion: 1, sessionId: f.created.sessionId })
      expect(input.value.inputId).toBe(`msg_${creativeFingerprint(inputOperationId).slice(0, 32)}`)
      expect(work.value.state).toBe('waiting_generation'); expect(work.value.inputId).not.toBe(input.value.inputId)
      expect(commits).toHaveLength(1)
      expect(capturedContexts.some(context => context.admission.source.kind === 'continuation')).toBe(false)
      beforeRestart = { source: sourceBefore, run: runBefore, graph: graphBefore, artifacts: artifactsBefore, selection: selectionBefore, original, continuation, input, work,
        inputAdmissionReceipt: await projects.store.workbench({ type: 'creativeReceipt', input: { operationId: inputOperationId } }), modelRequestCount: requests.length,
      }
      await service.close(); service = undefined
      // A separate SQLite repository and fresh Harness own the recovery reads;
      // the completed native generation host remains alive like a supplier.
      reopened = new SqliteGenerationRepository(f.f.databasePath)
      const recoveredProjects = new CreativeProjectService(reopened, new VideoToolDataStore(join(f.f.dataDirectory, 'data.json')))
      stage = 'after_restart'
      service = createService(recoveredProjects)
      await service.initialize()
      const recoveredInput = (await recoveredProjects.get('operation', inputOperationId))!
      expect(recoveredInput.value).toMatchObject({ phase: 'reconciliation_required', continuationId, workItemId: workId, dispatchClaimId: continuation.value.dispatchClaimId, inputId: input.value.inputId })
      expect((await service.gates.list(f.created.projectId)).some(gate => gate.value.unknownEffects.some(effect => effect.operationId === inputOperationId))).toBe(true)
      for (let inspection = 0; inspection < 3; inspection++) {
        const current = (await recoveredProjects.get('continuation', continuationId))!
        const identity = { projectId: f.created.projectId, sessionId: f.created.sessionId, continuationId, expectedRevision: current.revision,
          runtimeInputOperationId: inputOperationId, dispatchClaimId: String(continuation.value.dispatchClaimId),
        }
        reconciliation.push({ identity, result: await service.request({ type: 'reconcileNativeContinuation', ...identity }) })
        await service.tickContinuations()
      }
      const finalContinuation = (await recoveredProjects.get('continuation', continuationId))!, finalInput = (await recoveredProjects.get('operation', inputOperationId))!
      expect(finalContinuation.value).toMatchObject({ state: 'reconciliation_required', observedInputPhase: 'reconciliation_required', error: 'continuation_input_unknown', runtimeInputOperationId: inputOperationId, dispatchClaimId: continuation.value.dispatchClaimId })
      expect(finalContinuation.value.notAdmittedProof).toBeUndefined()
      expect(finalInput).toEqual(recoveredInput)
      expect(await recoveredProjects.get('operation', sourceOperationId)).toEqual(sourceBefore)
      expect(await f.host.queries.requireRun(sourceRunId)).toEqual(runBefore)
      expect(await f.getWorkflow(f.canvas.workflowId)).toEqual(graphBefore)
      expect(await f.host.queries.getArtifacts(sourceRunId)).toEqual(artifactsBefore)
      expect(await f.host.queries.getSelection(f.canvas.workflowId, nodeId)).toEqual(selectionBefore)
      expect(await f.host.resolveTextArtifact(artifactsBefore[0]!)).toBe(original)
      expect(f.submissions).toHaveLength(1)
      expect(f.audioSubmissions).toHaveLength(0); expect(f.videoRequests.filter(item => item.method === 'POST')).toHaveLength(0)
      expect(commits).toHaveLength(1)
      expect(requests.filter(request => request.stage === 'after_restart')).toHaveLength(0)
      expect((await recoveredProjects.list('operation', f.created.projectId)).filter(row => row.value.continuationId === continuationId).map(row => row.id)).toEqual([inputOperationId])
      expect((await recoveredProjects.list('operation', f.created.projectId)).filter(row => row.id.startsWith(`${continuationId}:admission-absent:`))).toEqual([])
      expect((await reopened.readAtomicProjection(f.canvas.workflowId)).runs.filter(run => run.nodeId === nodeId)).toHaveLength(1)
      expect(f.f.notCalled).not.toHaveBeenCalled()
      afterRestart = { continuation: finalContinuation, input: finalInput, work: await recoveredProjects.get('work', workId),
        gates: await service.gates.list(f.created.projectId), source: await recoveredProjects.get('operation', sourceOperationId),
        projection: await reopened.readAtomicProjection(f.canvas.workflowId), inputAdmissionReceipt: await recoveredProjects.store.workbench({ type: 'creativeReceipt', input: { operationId: inputOperationId } }),
      }
      expect(afterRestart.inputAdmissionReceipt).toEqual(beforeRestart.inputAdmissionReceipt)
      const source = await readFile(new URL('./CreativeContinuationDispatchRecovery.runtime.test.ts', import.meta.url), 'utf8')
      await writeFile(join(directory, 'E03-E04-actual-harness-admission-proof.json'), JSON.stringify({ status: 'Passed', contractVersion: NATIVE_TOOL_CONTRACT_VERSION,
        boundary: 'Actual production Harness input and worker scheduling, official OpenCode, real Main V5 text provider adapter via deterministic local HTTP, native Canvas generation/original/selection, actual continuation registration and dispatchContinuation admission transaction/readChecks/queued input receipt; single post-commit acknowledgement loss; fresh Harness and separate disk SQLite repository; production startup and original-identity human reconciliation. No seeded source, worker, continuation, input or Main absence proof. Source generation and native adoption are unchanged; no continuation model input is dispatched after the uncertain admission.',
        coverage: 'E04 actual worker queued-input-after-commit acknowledgement loss; E03 this specific boundary only. Other crash boundaries are not claimed by this proof.',
        realModelAutonomy: 'Unrun', realMediaSupplier: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun',
        sourceSha256: createHash('sha256').update(source).digest('hex'), profileDirectory: f.f.root, database: f.f.databasePath,
        ...f.created, ...f.canvas, workId, nodeId, sourceOperationId, sourceRunId, continuationId, fault, commits, beforeRestart, afterRestart, reconciliation,
        linked, modelRequests: requests, contexts: capturedContexts, fixtureEvidence: model?.evidence, fixtureDiagnostics: model?.diagnostics, providerSubmissions: f.submissions,
      }, null, 2))
    } catch (error) { failure = error; throw error }
    finally {
      await writeFile(join(directory, `raw-attempt-${Date.now()}.json`), JSON.stringify({ kind: 'raw-E03-E04-actual-admission-attempt',
        error: failure instanceof Error ? { message: failure.message, stack: failure.stack } : failure, profileDirectory: f.f.root,
        fault, commits, beforeRestart, afterRestart, reconciliation, linked, modelRequests: requests, contexts: capturedContexts,
        fixtureEvidence: model?.evidence, fixtureDiagnostics: model?.diagnostics, providerSubmissions: f.submissions,
        operations: await f.projects.list('operation', f.created.projectId), continuations: await f.projects.list('continuation', f.created.projectId), work: await f.projects.list('work', f.created.projectId),
      }, null, 2))
      await service?.close(); await model?.close(); await reopened?.close(); await f.close()
    }
  }, 180000)
})
