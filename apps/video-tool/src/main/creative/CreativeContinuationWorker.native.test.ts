import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { CanvasCommandResult, WorkflowDocument } from '@hoodmagic/video-core'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../shared/nativeTools/contracts'
import { createNativeTextVideoAudioChainFixture } from './tools/NativeTextVideoAudioChainFixture'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeCanvasHistoryService } from './tools/CreativeCanvasHistoryService'
import { NATIVE_AGENT_VERSION, type AgentModelBinding } from './runtime/contracts'
import { createProductionCreativeDeliveryVerifier } from './tools/createProductionCreativeDeliveryVerifier'
// @ts-expect-error The reusable local model fixture is outside the app TS project.
import { startCreativeHarnessFixture } from '../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Test-only model discovery choices follow actual Main receipts.
import { createRuntimeDiscoveryFixture } from '../../../../../scripts/creative-runtime-discovery-fixture.mjs'
// @ts-expect-error Parse the actual official runtime tool outputs with the shared acceptance parser.
import { creativeScenarioReplies } from '../../../../../scripts/creative-harness-e2e-scenario.mjs'

type ModelCall = { id: string; function: { name: string; arguments: string } }
type ModelInput = { body: unknown; requestIndex: number; userText: string; messages: { role: string; tool_call_id?: string }[]; call(name: string, input: Record<string, unknown>): ModelCall }
type Receipt = { state?: string; operationId?: string; tool?: string; error?: unknown; result?: Record<string, unknown> }
const fixtureAgentModelConfigId = 'local-continuation-agent-config'
const fixtureAgentBinding: AgentModelBinding = { providerId: 'local-continuation-fixture', modelId: 'fixture-agent', protocol: 'chat_completions', toolCallingVerified: true, supportsImages: false, maxOutputTokens: 4096, contextTokens: 32000 }
const fixtureAgentConfigurationFingerprint = createHash('sha256').update(JSON.stringify({ modelConfigId: fixtureAgentModelConfigId, binding: fixtureAgentBinding })).digest('hex')
const pause = () => new Promise(resolve => setTimeout(resolve, 40))
async function poll(check: () => Promise<boolean>, label: string) {
  const started = Date.now()
  while (!await check()) { if (Date.now() - started > 90000) throw new Error(`native_continuation_timeout:${label}`); await pause() }
}

describe('official runtime worker continuation through production Main and native Canvas', () => {
  it.each([{restart:false,register:true,document:false},{restart:true,register:true,document:false},{restart:false,register:false,document:false},{restart:false,register:true,document:true}])('keeps native task completion separate from runtime completion and verifies the requested follow-up (%j)', async ({restart,register,document}) => {
    const chain = await createNativeTextVideoAudioChainFixture()
    const { f, projects, created, host, core, workflows, chatText, ports } = chain
    const out = path.resolve(process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT ? path.join(process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT, 'worker-continuation-restore-audit') : '../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/fault-recovery/worker-continuation-restore-audit', document ? 'document-followup' : !register ? 'accepted-without-followup' : restart ? 'restart' : 'live')
    await mkdir(out, { recursive: true })
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const humanText = 'Human content must remain'
    const restoreGoal = 'Restore this saved human revision in the same Canvas text node as a new revision: '
    const localFetch = chain.providerFetch.getMockImplementation()!
    const generate = vi.fn(async (...args: Parameters<typeof localFetch>) => {
      const response = await localFetch(...args)
      await gate
      return response
    })
    chain.providerFetch.mockImplementation((url, init) =>
      new URL(String(url)).pathname === '/v1/responses' ? generate(url, init) : localFetch(url, init))
    const verifier = createProductionCreativeDeliveryVerifier({ core, workflows, projects, chatText, animation: {} as AnimationApi })
    const callNames = new Map<string, string>(), requests: { requestIndex: number; resumed: boolean; tool: string }[] = [], modelErrors: string[] = []
    const discover = createRuntimeDiscoveryFixture()
    let workspaceItemId = '', workflowId = '', sourceOperationId = '', runId = '', sourceId = '', nodeId = ''
    const readText = (graph: WorkflowDocument, id: string) => {
      const node = graph.nodes.find(item => item.id === id)
      if (node?.type !== 'text_generation') throw new Error('Missing original Canvas text node: ' + id)
      return { id, text: node.data.documentText, guard: node.data.documentGuard }
    }
    const readBody = async () => readText(await chain.getWorkflow(workflowId), nodeId)
    const edit = (documentText: string) => ({ type: 'edit_text_document' as const, nodeId, documentText })
    const fixture = await startCreativeHarnessFixture({ delayMs: 10, outputDirectory: path.join(out, 'fixture'), scenario: {
      selectCalls(input: ModelInput) {
        const { body, messages, userText, call, requestIndex } = input
        const resumed = userText.includes('Main verified the original native task') || userText.includes('Verified native continuation:')
        const replies = creativeScenarioReplies(body) as Map<string, Receipt>
        const lastUser = messages.reduce((last, message, index) => message.role === 'user' ? index : last, -1)
        const currentIds = new Set(messages.slice(lastUser + 1).filter(message => message.role === 'tool').map(message => message.tool_call_id))
        const current = [...replies].filter(([id]) => currentIds.has(id))
        const byName = (name: string) => [...current].reverse().find(([id]) => callNames.get(id) === name)?.[1]
        const emit = (name: string, args: Record<string, unknown>) => { const discovery = discover(body, call, name); if (discovery) return [discovery]; const next = call(name, args); next.function.arguments = JSON.stringify({ input: args }); callNames.set(next.id, name); requests.push({ requestIndex, resumed, tool: name }); return [next] }
        try {
          for (const [, reply] of current) if (reply.error) throw new Error(`native_tool_failed:${JSON.stringify(reply)}`)
          const restoring = userText.includes(restoreGoal)
          if (!restoring && !userText.includes('Role: continuation-worker')) {
            return byName('harness_delegate') ? [] : emit('harness_delegate', {
              role: 'continuation-worker', dependsOn: [], targetRefs: [],
              objective: 'Generate a Canvas text original. Persist the requested follow-up, then read both the original and the latest human body before saving the requested delivery.',
            })
          }
          if (restoring || resumed) {
            if (resumed && !byName('generation_read')) return emit('generation_read', { runId })
            if (!byName('canvas_read')) return emit('canvas_read', { workflowId })
            const graph = byName('canvas_read')!.result as unknown as WorkflowDocument
            const body = readText(graph, nodeId)
            if (restoring) {
              const selected = userText.match(/<saved-body>([^<]+)<\/saved-body>/u)?.[1]
              if (!selected) throw new Error('Missing selected historical body in the restore request.')
              return byName('canvas_apply') ? [] : emit('canvas_apply', { workflowId, expectedGraphRevision: graph.revision, operations: [edit(selected)] })
            }
            expect(byName('generation_read')!.result).toMatchObject({ id: runId, workflowId, nodeId: sourceId, status: 'succeeded' })
            const original = readText(graph, sourceId).text
            if (!original || !body.text) throw new Error('Expected the verified original and the latest editable body.')
            if (document) return byName('project_document') ? [] : emit('project_document', {
              expectedRevision: 0, title: 'Verified native follow-up document', text: 'Original supplier content: ' + original,
            })
            return byName('canvas_apply') ? [] : emit('canvas_apply', {
              workflowId, expectedGraphRevision: graph.revision, operations: [edit([body.text, original, 'Native continuation complete'].join('\n'))],
            })
          }
          if (!register && !byName('project_document')) return emit('project_document', { expectedRevision: 0, title: 'Valid earlier native draft', text: 'This saved substantive document cannot prove the later native generation has finished.' })
          if (!byName('project_create_task')) return emit('project_create_task', { kind: 'canvas', title: 'Worker owned native text' })
          const task = byName('project_create_task')!.result!
          workspaceItemId = String(task.workspaceItemId)
          workflowId = String(task.workflowId)
          // generation_read exposes run identity, not text bytes. Keep the original
          // and the editable manuscript independently readable through canvas_read.
          if (!byName('canvas_create_nodes')) return emit('canvas_create_nodes', {
            workflowId, expectedGraphRevision: task.workflowRevision, nodes: [
              { key: 'original', kind: 'text', position: { x: 80, y: 80 }, prompt: 'Generate an original.' },
              { key: 'body', kind: 'text', position: { x: 600, y: 80 }, prompt: 'Preserve the human manuscript.' },
            ],
          })
          const nodes = byName('canvas_create_nodes')!.result as unknown as CanvasCommandResult
          sourceId = nodes.nodeIdentityAssignments.find(item => item.draftNodeId === 'original')!.permanentNodeId
          nodeId = nodes.nodeIdentityAssignments.find(item => item.draftNodeId === 'body')!.permanentNodeId
          const target = { workflowId, nodeId: sourceId, expectedWorkflowRevision: nodes.graphRevision }
          if (!byName('canvas_preflight')) return emit('canvas_preflight', target)
          expect(byName('canvas_preflight')!.result).toMatchObject({ ok: true })
          if (!byName('canvas_generate')) return emit('canvas_generate', target)
          const receipt = byName('canvas_generate')!
          expect(receipt.state).toBe('accepted')
          sourceOperationId = receipt.operationId!
          runId = String(receipt.result!.id)
          if (!register || byName('native_continue_after')) return []
          return emit('native_continue_after', {
            sourceOperationId, stepId: 'finish-native-canvas',
            objective: document ? 'Write the verified Canvas original into a new project document, preserving the human manuscript.' : 'Merge this verified Canvas original with the latest human manuscript in the same editable body node without generating again.',
          })
        } catch (error) { modelErrors.push(String(error)); throw error }
      },
      finalText: ({ context }: { context: string }) => context.includes(restoreGoal) ? 'The selected historical human revision is restored as a new saved version.' : context.includes('Main verified the original native task') ? 'The new native write receipt is saved.' : 'The native source is pending; the persisted next step will run after its original is verified.',
    } }) as { origin: string; evidence: unknown[]; close(): Promise<void> }
    const values = new Map<string, string>()
    const createService = () => new CreativeHarnessService({ projects, directory: path.join(f.root, 'creative'), extensions: new CreativeExtensions({ projects, root: path.join(f.root, 'extensions'), credentials: { get: async id => values.get(id), set: async (id, value) => { values.set(id, value) }, delete: async id => { values.delete(id) } } }), animation: {} as AnimationApi, deliveryVerifier: verifier, ports, resolveModel: async settings => {
      requireFixtureAgentModel(settings.modelId)
      return { binding: fixtureAgentBinding, configurationFingerprint: fixtureAgentConfigurationFingerprint, transport: ({ body, signal }) => fetch(`${fixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }) }
    }, runtimeCheck: async () => ({ installed: true, state: 'ready', version: NATIVE_AGENT_VERSION }) })
    let service = createService(), restartSnapshots: Record<string, unknown> | undefined
    let failure: unknown
    try {
      await service.initialize(); await selectFixtureAgentModel(service)
      const selectedAgentSettings = await service.settings()
      await service.request({ type: 'send', operationId: 'worker-continuation-parent', sessionId: created.sessionId, text: document ? 'Delegate a native Canvas text generation to a continuation-worker, then save the verified original text as a new formal project document while preserving the Canvas manuscript. Persist that follow-up until the original is available.' : 'Delegate a native Canvas text generation and its durable remaining edit to a continuation-worker. Its original must finish before the next native edit.' })
      await poll(async () => { if (modelErrors.length) throw new Error(modelErrors.join('\n')); return (await projects.list('work', created.projectId)).some(work => work.value.state === 'waiting_generation') && (await projects.list('continuation', created.projectId)).length === (register ? 1 : 0) && generate.mock.calls.length === 1 }, 'worker_waiting_for_original')
      const waitingWork = (await projects.list('work', created.projectId))[0]!, waiting = (await projects.list('continuation', created.projectId))[0]!
      const admittedParent = (await projects.get('operation', 'worker-continuation-parent'))!, delegateOwner = (await projects.get('operation', `delegate-turn:${waitingWork.id}`))!
      expectFixtureModelProvenance(admittedParent, { kind: 'primary', inputOperationId: admittedParent.id, sourceSessionId: created.sessionId, sourceTurnId: admittedParent.id })
      expect(delegateOwner.value.inheritedContext).toMatchObject({ frozenInput: admittedParent.value.frozenInput })
      expectFixtureModelProvenance(delegateOwner, { kind: 'worker', inputOperationId: delegateOwner.id, sourceSessionId: created.sessionId, sourceTurnId: admittedParent.id, sourceWorkItemId: waitingWork.id })
      if (!register) {
        await poll(async () => (await projects.get('operation', 'worker-continuation-parent'))?.value.phase === 'completed', 'parent_reply_completed')
        const parent = (await projects.get('operation', 'worker-continuation-parent'))!
        expect(parent.value.deliveryAssessment).toMatchObject({verified:false,delivery:'pending'})
        expect(waitingWork.value.error).toBe('native_result_pending')
        expect(waitingWork.value.deliveries).toEqual(expect.arrayContaining([
          expect.objectContaining({tool:'project_document',state:'completed'}),
          expect.objectContaining({operationId:sourceOperationId,tool:'canvas_generate',state:'accepted'}),
        ]))
        expect(parent.value.toolOperationIds).toEqual([waitingWork.id])
        release();await host.waitForRun(runId);await service.tickContinuations()
        expect((await projects.get('work',waitingWork.id))!.value.state).toBe('waiting_generation')
        expect(generate).toHaveBeenCalledTimes(1)
        expect(await projects.list('continuation',created.projectId)).toEqual([])
        await writeFile(path.join(out,'native-worker-pending-proof.json'),JSON.stringify({status:'Passed',boundary:'embedded agent, production Harness/scheduler/Canvas/GenerationRuntimeHost and disk SQLite; deterministic local planning and gated text supplier. No paid API, autonomous model or packaged UI.',contractVersion:NATIVE_TOOL_CONTRACT_VERSION,runtimeVersion:NATIVE_AGENT_VERSION,fixtureAgentModelConfigId,fixtureAgentConfigurationFingerprint,selectedAgentSettings,admittedParent,delegateOwner,sourceOperationId,runId,parent,waitingWork,afterOriginalCompleted:await projects.get('work',waitingWork.id),supplierCalls:generate.mock.calls.length,modelRequests:fixture.evidence},null,2))
        return
      }
      expect(waitingWork.value.state).toBe('waiting_generation'); expect(waiting.value.state).toBe('waiting_native')
      expect(waiting.value.turnId).toBe(admittedParent.id)
      expect(waiting.value.frozenInput).toEqual(admittedParent.value.frozenInput)
      expect(await projects.get('operation', String(waiting.value.runtimeInputOperationId))).toBeUndefined()
      const placeholder = await chain.getWorkflow(workflowId)
      expect(readText(placeholder, nodeId).text).toBe('')
      const edited = await f.repository.applyCanvasCommand({
        commandId: 'human-edit-during-original-generation', workflowId, expectedGraphRevision: placeholder.revision, operations: [edit(humanText)],
      })
      const human = readText(edited.workflow, nodeId)
      expect(human).toMatchObject({ text: humanText, guard: { bodyRevision: 1 } })
      if (restart) {
        // This boundary closes an observed completed planning turn while its
        // accepted native supplier is still running. A work waiting state is
        // established by native_continue_after before the final model reply,
        // so it cannot itself prove the original planning input is settled.
        await poll(async () => (await projects.get('operation', admittedParent.id))?.value.phase === 'completed' && (await projects.get('operation', delegateOwner.id))?.value.phase === 'completed', 'original_planning_inputs_settled_before_restart')
        const sourceBeforeClose = await projects.get('operation', sourceOperationId)
        // Only Harness and the official planning runtime are closed here. The
        // original native host/supplier intentionally survive, as a remote
        // supplier can continue while the assistant process is unavailable.
        await service.close()
        const closedWork = await projects.get('work', waitingWork.id), closedContinuation = await projects.get('continuation', waiting.id)
        expect(closedWork?.value.state).toBe('waiting_generation')
        expect(closedContinuation?.value).toMatchObject({ state: 'waiting_native', sourceOperationId, runtimeInputOperationId: waiting.value.runtimeInputOperationId })
        expect(await projects.get('operation', String(waiting.value.runtimeInputOperationId))).toBeUndefined()
        expect(generate).toHaveBeenCalledTimes(1)
        service = createService()
        expect(await service.settings()).toEqual(selectedAgentSettings)
        await service.initialize()
        expect(await service.settings()).toEqual(selectedAgentSettings)
        expect((await projects.get('operation', admittedParent.id))!.value.frozenInput).toEqual(admittedParent.value.frozenInput)
        await service.tickContinuations()
        const reopenedWork = await projects.get('work', waitingWork.id), reopenedContinuation = await projects.get('continuation', waiting.id)
        expect(reopenedWork?.value.state).toBe('waiting_generation')
        expect(reopenedContinuation?.value).toMatchObject({ state: 'waiting_native', sourceOperationId, runtimeInputOperationId: waiting.value.runtimeInputOperationId })
        expect(await projects.get('operation', String(waiting.value.runtimeInputOperationId))).toBeUndefined()
        expect(await readBody()).toEqual(human)
        expect(generate).toHaveBeenCalledTimes(1)
        restartSnapshots = { selectedAgentSettings, settingsAfterRestart: await service.settings(), sourceBeforeClose, closedWork, closedContinuation, reopenedWork, reopenedContinuation, sourceAfterReopen: await projects.get('operation', sourceOperationId), humanAfterReopen: await readBody() }
      }
      release(); await host.waitForRun(runId)
      await chain.text.waitForIdle()
      const generated = await host.queries.requireRun(runId)
      expect(generated).toMatchObject({ status: 'succeeded', owner: { kind: 'canvas', workspaceItemId, workflowId, nodeId: sourceId } })
      const artifacts = await host.queries.getArtifacts(runId)
      expect(artifacts).toHaveLength(1)
      const supplierText = chain.submissions[0]!.output
      expect(await host.resolveTextArtifact(artifacts[0]!)).toBe(supplierText)
      expect(readText(await chain.getWorkflow(workflowId), sourceId).text).toBe(supplierText)
      expect(await readBody()).toEqual(human)
      await poll(async () => {
        if (modelErrors.length) throw new Error(modelErrors.join('\n'))
        await service.tickContinuations()
        const status = (await projects.list('continuation', created.projectId))[0]?.value
        if (status && ['waiting_user', 'failed', 'reconciliation_required'].includes(String(status.state))) throw new Error('Continuation stopped: ' + status.error)
        return status?.state === 'completed'
      }, 'verified_followup_completed')
      const completedWork = (await projects.list('work', created.projectId))[0]!, continuations = await projects.list('continuation', created.projectId), completed = continuations[0]!
      const resumedInput = (await projects.get('operation', String(completed.value.runtimeInputOperationId)))!
      expectFixtureModelProvenance(resumedInput, { kind: 'continuation', inputOperationId: resumedInput.id, sourceSessionId: created.sessionId, sourceTurnId: admittedParent.id, sourceWorkItemId: waitingWork.id, continuationId: completed.id, sourceOperationId })
      expect(completed.value.frozenInput).toEqual(admittedParent.value.frozenInput)
      if (document) {
        const documents=await projects.list('document',created.projectId)
        expect(documents).toHaveLength(1)
        expect(documents[0]!.value).toMatchObject({sourceSessionId:created.sessionId,sourceWorkItemId:completedWork.id,text:expect.stringContaining(supplierText)})
        expect(completedWork.value.state).toBe('succeeded')
        expect((await readBody())!.text).toBe(humanText)
        const followup=(await projects.get('operation',String(completed.value.runtimeInputOperationId)))!
        expect(followup.value.deliveryAssessment).toBeUndefined()
        const documentOperations=(await projects.list('operation',created.projectId)).filter(operation=>operation.value.tool==='project_document')
        expect(documentOperations).toHaveLength(1)
        expect((documentOperations[0]!.value.receipt as Receipt).result).toMatchObject({documentId:documents[0]!.id,revision:1})
        expect(followup.value.toolOperationIds).toContain(documentOperations[0]!.id)
        for(let index=0;index<3;index++)await service.tickContinuations()
        expect(generate).toHaveBeenCalledTimes(1)
        await writeFile(path.join(out,'native-document-followup-proof.json'),JSON.stringify({status:'Passed',boundary:'embedded agent, production Harness/scheduler/document commit/original verifier and disk SQLite; deterministic local planner and text supplier. No autonomous real model or packaged UI.',contractVersion:NATIVE_TOOL_CONTRACT_VERSION,runtimeVersion:NATIVE_AGENT_VERSION,fixtureAgentModelConfigId,fixtureAgentConfigurationFingerprint,selectedAgentSettings,admittedParent,delegateOwner,sourceOperationId,runId,completedWork,completed,followup,documents,documentOperations,supplierCalls:generate.mock.calls.length,modelRequests:fixture.evidence},null,2))
        return
      }
      const final = await readBody()
      expect(completedWork.id).toBe(waitingWork.id); expect(completedWork.value.state).toBe('succeeded')
      expect(continuations).toHaveLength(1); expect(completed.value.sourceOperationId).toBe(sourceOperationId)
      expect(completed.value.runtimeInputOperationId).toBe(waiting.value.runtimeInputOperationId)
      expect(final).toEqual({ id: nodeId, text: [humanText, supplierText, 'Native continuation complete'].join('\n'), guard: { instanceId: human.guard!.instanceId, bodyRevision: human.guard!.bodyRevision + 1 } })
      const followup = (await projects.get('operation', String(completed.value.runtimeInputOperationId)))!
      expect(followup.value.phase).toBe('completed'); expect(followup.value.workItemId).toBe(waitingWork.id)
      expect(followup.value.toolOperationIds).toEqual(expect.arrayContaining([expect.any(String)]))
      for (let index = 0; index < 3; index++) await service.tickContinuations()
      expect(generate).toHaveBeenCalledTimes(1); expect(requests.filter(request => request.tool === 'canvas_generate')).toHaveLength(1)
      expect(requests.filter(request => request.resumed && request.tool === 'canvas_apply')).toHaveLength(1)
      expect(await readBody()).toEqual(final)
      const history = async () => (await projects.list('operation', created.projectId))
        .filter(row => row.value.kind === 'canvas_semantic_history' && row.value.phase === 'canvas_applied' &&
          (row.value.result as CanvasCommandResult).workflow.id === workflowId && row.value.action === 'apply')
      const merge = (await history()).find(row => (followup.value.toolOperationIds as string[]).includes((row.value.result as CanvasCommandResult).commandId))!
      const before = readText(merge.value.before as WorkflowDocument, nodeId)
      const merged = merge.value.result as CanvasCommandResult
      expect(before).toEqual(human)
      expect(readText(merged.workflow, nodeId)).toEqual(final)
      expect(followup.value.toolOperationIds).toContain(merged.commandId)
      expect(readText(merged.workflow, sourceId).guard?.appliedGeneration).toMatchObject({ runId, artifactId: artifacts[0]!.id })
      const mergeReceipt = (await projects.get('operation', merged.commandId))!.value.receipt as { artifacts: unknown[] }
      expect(mergeReceipt.artifacts).toEqual([
        { kind: 'workflow', id: workflowId, revision: merged.graphRevision },
        { kind: 'canvas_node', parentId: workflowId, id: nodeId, revision: merged.graphRevision },
      ])
      // Canvas undo is work-scoped. A new parent turn restores a user-selected
      // historical body via a fresh guarded edit, preserving the worker journal.
      await service.request({ type: 'send', operationId: 'worker-continuation-restore-user', sessionId: created.sessionId, text: restoreGoal + '<saved-body>' + before.text + '</saved-body>' })
      await poll(async () => { if (modelErrors.length) throw new Error(modelErrors.join('\n')); return (await projects.get('operation', 'worker-continuation-restore-user'))?.value.phase === 'completed' }, 'historical_human_revision_restored')
      const restored = await readBody()
      const restoreInput = (await projects.get('operation', 'worker-continuation-restore-user'))!
      const restoreOperations = (await projects.list('operation', created.projectId)).filter(row =>
        row.value.tool === 'canvas_apply' && (restoreInput.value.toolOperationIds as string[]).includes(row.id))
      expect(restored).toEqual({ ...human, guard: { instanceId: human.guard!.instanceId, bodyRevision: final.guard!.bodyRevision + 1 } })
      expect(restoreOperations).toHaveLength(1)
      expect(restoreOperations[0]!.value).toMatchObject({ phase: 'completed', tool: 'canvas_apply', receipt: { result: { graphRevision: merged.graphRevision + 1 } } })
      expect(requests.filter(request => !request.resumed && request.tool === 'canvas_apply')).toHaveLength(1)
      const versionsAfterRestore = await history()
      expect(versionsAfterRestore).toContainEqual(merge)
      const restore = versionsAfterRestore.find(row => (row.value.result as CanvasCommandResult).commandId === restoreOperations[0]!.id)!
      expect(readText(restore.value.before as WorkflowDocument, nodeId)).toEqual(final)
      expect(readText((restore.value.result as CanvasCommandResult).workflow, nodeId)).toEqual(restored)
      const commandId = 'stale-restore-must-preserve-latest'
      const historyService = new CreativeCanvasHistoryService({ projects, repository: f.repository })
      await expect(historyService.reverse({ commandId, workflowId, sourceOperationId: merged.commandId, expectedGraphRevision: merged.graphRevision,
        scope: { ...created, operationId: commandId, workItemId: waitingWork.id } }, 'undo')).rejects.toMatchObject({ code: 'canvas_history_revision_conflict' })
      const afterStaleRestore = await readBody()
      expect(afterStaleRestore).toEqual(restored)
      expect(await history()).toEqual(versionsAfterRestore)
      expect(await host.resolveTextArtifact(artifacts[0]!)).toBe(supplierText)
      expect(generate).toHaveBeenCalledTimes(1)
      await writeFile(path.join(out, 'native-worker-continuation-proof.json'), JSON.stringify({ status: 'Passed', boundary: 'embedded agent + production Harness/scheduler/native Canvas/GenerationRuntimeHost/disk SQLite and production original verifier. Deterministic local planning model and gated local text supplier only; no autonomous real model, paid media supplier or packaged UI.', restartBoundary: restart ? 'Harness and official planning runtime closed, then recreated on the same disk SQLite while the original native supplier host survived. This is not a whole-process restart.' : 'No restart; live Harness control.', harnessRuntimeRestart: restart, harnessInstancesCreated: restart ? 2 : 1, restartSnapshots, runtimeVersion: NATIVE_AGENT_VERSION, contractVersion: NATIVE_TOOL_CONTRACT_VERSION, profileDirectory: f.root, fixtureAgentModelConfigId, fixtureAgentConfigurationFingerprint, selectedAgentSettings, admittedParent, delegateOwner, ...created, workspaceItemId, sourceOperationId, runId, workflowId, sourceId, nodeId, supplierCalls: generate.mock.calls.length, waitingWork, waiting, human, generated, final, merge, completedWork, completed, followup, restored, versionsAfterRestore, restoreInput, restoreOperations, staleRestore: { status: 'Passed', code: 'canvas_history_revision_conflict', expectedRevision: merged.graphRevision, actualRevision: merged.graphRevision + 1, afterStaleRestore }, requests, modelRequests: fixture.evidence, autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun', packagedUi: 'Unrun', wholeProcessRestart: 'Unrun' }, null, 2))
    } catch (error) { failure = error; throw error }
    finally {
      release()
      if (failure) await writeFile(path.join(out, `failure-${Date.now()}.json`), JSON.stringify({ status: 'Failed', profileDirectory: f.root, error: String(failure), stack: failure instanceof Error ? failure.stack : undefined, modelErrors, requests, modelRequests: fixture.evidence, works: await projects.list('work', created.projectId), continuations: await projects.list('continuation', created.projectId), operations: await projects.list('operation', created.projectId) }, null, 2))
      await service.close(); await fixture.close(); await host.waitForIdle(); await chain.close()
    }
  }, 180000)
})

function requireFixtureAgentModel(modelConfigId: string): void {
  if (modelConfigId !== 'local-continuation-agent-config') throw new Error('Select the explicit local fixture Agent model configuration.')
}

async function selectFixtureAgentModel(service: CreativeHarnessService): Promise<void> {
  const current = await service.settings()
  if (current.settings.modelId === 'local-continuation-agent-config') return
  if (current.settings.modelId) throw new Error('Unexpected persisted fixture Agent model configuration.')
  await service.request({
    type: 'saveSettings', operationId: 'fixture-agent-model-selection', expectedRevision: current.revision,
    settings: { ...current.settings, modelId: 'local-continuation-agent-config' },
  })
  const selected = await service.settings()
  expect(selected.settings).toMatchObject({ modelId: 'local-continuation-agent-config', reviewPolicy: current.settings.reviewPolicy })
  expect(selected.revision).toBe(current.revision + 1)
}

function expectFixtureModelProvenance(record: { value: Record<string, unknown> }, source: Record<string, unknown>): void {
  expect(record.value.frozenInput).toMatchObject({ modelConfigId: fixtureAgentModelConfigId, configurationFingerprint: fixtureAgentConfigurationFingerprint, nativeModelBinding: fixtureAgentBinding, settings: { modelId: fixtureAgentModelConfigId } })
  expect(fixtureAgentModelConfigId).not.toBe(fixtureAgentBinding.modelId)
  // The persisted safe envelope projects raw admission.model.binding into direct NativeContextModel fields.
  expect(record.value.contextEnvelope).toMatchObject({ authority: 'Main', admission: { source, model: { modelConfigId: fixtureAgentModelConfigId, configurationFingerprint: fixtureAgentConfigurationFingerprint, modelId: fixtureAgentBinding.modelId, providerId: fixtureAgentBinding.providerId } } })
}
