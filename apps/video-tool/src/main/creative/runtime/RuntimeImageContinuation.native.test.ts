/** Actual local PNG/ImageTaskCoordinator job, durable root continuation and
 * embedded runtime. No remote media provider or real autonomous model. */
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { CanvasCommandResult, WorkflowImageGenerationNode } from '@hoodmagic/video-core'
import type { AnimationApi } from '../../../shared/animation/contracts'
import type { GoalProposal } from '../../../shared/creative/goals'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { CreativeExtensions } from '../CreativeExtensions'
import { NATIVE_AGENT_VERSION } from './contracts'
import { runtimeImageContinuationFixture } from './fixtures/RuntimeImageContinuationFixture'
// @ts-expect-error Existing authorized deterministic local protocol fixture.
import { startCreativeHarnessFixture } from '../../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Reads actual linked embedded runtime receipts.
import { creativeScenarioReplies } from '../../../../../../scripts/creative-harness-e2e-scenario.mjs'
// @ts-expect-error Only model selection; real Main discovers/loads schemas.
import { createRuntimeDiscoveryFixture } from '../../../../../../scripts/creative-runtime-discovery-fixture.mjs'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
type Json = Record<string, unknown>
type Call = { id: string; function: { name: string; arguments: string } }
type Model = { origin: string; evidence: unknown[]; diagnostics: { firstError: unknown }; close(): Promise<void> }
const outputRoot = resolve('../../output/creative-assistant-result-delivery/phase-b')
const originalRequest = '请在画板上做一张方形黑毛柴犬头像。'
const textOnlyRequest = '换成三条可以直接用的文案提示词，先不出图，也不改刚才的画板。'
const textOnlyReply = '1. 黑柴正面头像，暖灰背景，留足圆形裁切边距。\n\n2. 黑柴侧脸头像，浅米背景，采用简洁水彩笔触。\n\n3. 黑柴近景头像，柔和边缘光，深蓝纯色背景。'
const imagePrompt = '黑色柴犬头像，正面头肩像，主体居中，四周预留方形头像裁切空间，简洁暖灰背景。'
const initialTools = ['native_goal_propose', 'project_create_task', 'canvas_create_nodes', 'canvas_preflight', 'canvas_generate']
const continuationTools = ['delivery_collect', 'native_goal_read']
const pause = (ms: number) => new Promise(done => setTimeout(done, ms))
const object = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {}

describe('embedded runtime actual original PNG durable goal wait', () => {
  it.each([
    { recipe: 'baseline', restart: false },
    { recipe: 'focused', restart: false },
    { recipe: 'focused', restart: true },
  ])('waits for the same Canvas original: $recipe (Harness/runtime restart=$restart)', async ({ recipe, restart }) => {
    await mkdir(outputRoot, { recursive: true }); const output = await mkdtemp(join(outputRoot, `${recipe}-${restart ? 'restart' : 'same-run'}-`))
    const f = await runtimeImageContinuationFixture(), { projects, created } = f
    const grouped = recipe === 'focused'
    const goal: GoalProposal = { purpose: 'goal_proposal', intent: 'native', slots: [{ id: 'finished-original-image', kind: 'generation_run', source: 'created' }], requirements: [{ id: 'finished-task', kind: 'task_terminal', sourceSlot: 'finished-original-image' }, { id: 'finished-original', kind: 'originals', sourceSlot: 'finished-original-image', count: 1 }] }
    const linked: Json[] = [], wires: Json[] = [], discovery = createRuntimeDiscoveryFixture()
    let step = 0, resumedStep = 0, workspaceItemId = '', workflowId = '', nodeId = '', graphRevision = 0, draft: WorkflowImageGenerationNode | undefined, runId = '', taskId = '', sourceOperationId = '', pending: { callId: string; tool: string; args: Json; resumed: boolean } | undefined
    const fixture = await startCreativeHarnessFixture({ delayMs: 0, outputDirectory: join(output, 'actual-model-protocol'), scenario: { steps: [], selectCalls: ({ body, call, userText }: { body: Json; userText: string; call(name: string, args: Json): Call }) => {
      if (userText.includes(textOnlyRequest)) {
        expect(userText).toContain('Text or prompts only')
        return []
      }
      if (pending) {
        const receipt = (creativeScenarioReplies(body) as Map<string, Json>).get(pending.callId); if (!receipt || receipt.error || receipt.effect === 'none' && receipt.recovery) throw Error(`image_continuation_receipt_invalid:${JSON.stringify({ pending, receipt })}`)
        linked.push({ ...pending, receipt: structuredClone(receipt) })
        const result = object(receipt.result)
        if (pending.tool === 'project_create_task') {
          workspaceItemId = String(result.workspaceItemId)
          workflowId = String(result.workflowId)
          graphRevision = Number(result.workflowRevision)
        }
        if (pending.tool === 'canvas_create_nodes') {
          const createdNodes = receipt.result as CanvasCommandResult
          nodeId = createdNodes.nodeIdentityAssignments.find(item => item.draftNodeId === 'avatar')!.permanentNodeId
          graphRevision = createdNodes.graphRevision
        }
        if (pending.tool === 'canvas_read') {
          expect(result).toMatchObject({ id: workflowId, revision: graphRevision })
          draft = (result.nodes as WorkflowImageGenerationNode[]).find(node => node.id === nodeId)
          expect(draft).toMatchObject({ type: 'image_generation', data: { prompt: '黑柴头像', modelConfigId: f.modelConfigId, size: f.size } })
        }
        if (pending.tool === 'canvas_apply') graphRevision = Number(result.graphRevision)
        if (pending.tool === 'canvas_preflight') expect(result).toMatchObject({ ok: true })
        if (pending.tool === 'canvas_generate') {
          expect(receipt.state).toBe('accepted')
          runId = String(result.id)
          sourceOperationId = String(receipt.operationId)
        }
        if (pending.tool === 'generation_read') expect(result).toMatchObject({ id: runId, status: 'succeeded' })
        if (pending.tool === 'delivery_collect') { expect(receipt).toMatchObject({ state: 'completed', result: { sourceOperationId, proofs: [{ state: 'completed', originals: [{ sha256: f.submissions[0]!.hashes[0] }] }] } }) }
        pending = undefined
      }
      const resumed = userText.includes('"source":{"kind":"continuation","inputOperationId"')
      const root = [
        { tool: 'native_goal_propose', args: goal as unknown as Json },
        { tool: 'project_create_task', args: { kind: 'canvas', title: '黑柴头像' } },
        { tool: 'canvas_create_nodes', args: { workflowId, expectedGraphRevision: graphRevision, nodes: [
          { key: 'avatar', kind: 'image', position: { x: 0, y: 0 }, imageIntent: 'text_to_image', prompt: grouped ? imagePrompt : '黑柴头像' },
        ] } },
        ...(!grouped ? [
          { tool: 'canvas_read', args: { workflowId } },
          { tool: 'canvas_apply', args: { workflowId, expectedGraphRevision: graphRevision, operations: [
            { type: 'replace_nodes', nodes: [{ ...draft, data: { ...draft?.data, prompt: imagePrompt } }] },
          ] } },
        ] : []),
        { tool: 'canvas_preflight', args: { workflowId, nodeId, expectedWorkflowRevision: graphRevision } },
        { tool: 'canvas_generate', args: { workflowId, nodeId, expectedWorkflowRevision: graphRevision } },
      ]
      const continuation = [{ tool: 'delivery_collect', args: { sourceOperationId } }, ...(!grouped ? [{ tool: 'generation_read', args: { runId } }] : []), { tool: 'native_goal_read', args: {} }]
      const instruction = resumed ? continuation[resumedStep] : root[step]; if (!instruction) return []
      const emit = (name: string, args: Json) => {
        const selected = call(name, args)
        selected.function.arguments = JSON.stringify({ input: args })
        pending = { callId: selected.id, tool: name, args, resumed }
        return [selected]
      }
      if (grouped) {
        const wanted = resumed ? continuationTools : initialTools
        const names = (body.tools as { function: { name: string } }[]).map(tool => tool.function.name)
        if (!wanted.every(name => names.includes(name))) {
          const page = linked.find(row => row.tool === 'native_modules' && row.resumed === resumed)
          if (!page) return emit('native_modules', { limit: 50, ...(resumed ? { query: 'delivery' } : { query: 'canvas' }) })
          const directory = object(object(page.receipt).result)
          const available = new Set([...(directory.selectableHostTools as string[]), ...(directory.items as { name: string }[]).map(entry => entry.name)])
          expect(wanted.filter(name => !available.has(name))).toEqual([])
          return emit('native_load_modules', { modules: resumed ? [] : ['canvas'], toolNames: wanted })
        }
      } else {
        const discover = discovery(body, call, instruction.tool)
        if (discover) return [discover]
      }
      if (resumed) resumedStep++; else step++
      return emit(instruction.tool, instruction.args as Json)
    }, finalText: ({ context }: { context: string }) => context.includes(textOnlyRequest) ? textOnlyReply : context.includes('Verified native continuation:') || context.includes('Main verified the original native task') || context.includes('Continue the already requested next step:') ? 'The exact original image task is complete and its PNG original has been verified. The native Canvas and image node remain editable.' : 'The one original image task is accepted but its original is pending. Preserve its exact identity and finish the complete goal after verified delivery.' } }) as Model
    const make = () => new CreativeHarnessService({ projects, directory: join(f.f.root, 'creative'), ports: f.ports, deliveryVerifier: f.verifier, animation: {} as AnimationApi, extensions: new CreativeExtensions({ projects, root: join(f.f.root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }), runtimeCheck: async () => ({ installed: true, state: 'ready', version: NATIVE_AGENT_VERSION }), resolveModel: async () => ({ configurationFingerprint: 'actual-existing-local-image-continuation-model', binding: { providerId: 'existing-local-model-fixture', modelId: 'fixture-agent', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 128000 }, transport: async ({ body, signal, runtimeInput }) => { wires.push({ at: new Date().toISOString(), runtimeInput, body: structuredClone(body) }); return fetch(`${fixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }) } }) })
    let service = make(), status: 'Passed' | 'Failed' = 'Failed', failure: unknown, waitingFacts: Json | undefined, restartFacts: Json | undefined, completedFacts: Json | undefined
    const poll = async (read: () => Promise<boolean>, label: string) => { const began = Date.now(); while (!await read()) { if (fixture.diagnostics.firstError) throw Error(JSON.stringify(fixture.diagnostics.firstError)); if (Date.now() - began > 80000) throw Error(`actual_png_continuation_timeout:${label}`); await pause(30) } }
    try {
      const settings = await service.settings(); await service.request({ type: 'saveSettings', operationId: 'image-wait-select-authorized-local-model', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'fixture-agent', reviewPolicy: 'automatic' } }); await service.initialize()
      await service.request({ type: 'send', operationId: 'image-wait-original-user', sessionId: created.sessionId, text: originalRequest })
      await poll(async () => (await projects.get('operation', 'image-wait-original-user'))?.value.phase === 'completed' && (await projects.list('continuation', created.projectId)).length === 1 && f.submissions.length === 1, 'durable-wait')
      const root = (await projects.get('operation', 'image-wait-original-user'))!, waiting = (await projects.list('continuation', created.projectId))[0]!, savedGoal = (await service.goals.read(created.projectId, root.id))!, waitingTask = (await f.coordinator.list()).find(task => task.request.origin.kind === 'workflow' && task.request.origin.runId === runId)!
      taskId = waitingTask.id
      const waitingRun = await f.host.queries.requireRun(runId)
      expect(waitingRun).toMatchObject({ commandId: sourceOperationId, owner: { kind: 'canvas', workspaceItemId, workflowId, nodeId } })
      expect(await f.host.queries.getArtifacts(runId)).toEqual([])
      expect(root.value.goalAssessment).toMatchObject({ complete: false, conditions: ['finished-task', 'finished-original'].map(id => ({ id, status: 'Blocked', code: 'native_not_terminal', refs: [{ kind: 'generation_run', id: runId }] })) }); expect(root.value.deliveryAssessment).toMatchObject({ verified: false, delivery: 'pending' }); expect(waiting.value).toMatchObject({ state: 'waiting_native', sourceOperationId, goalScope: { hash: savedGoal.hash, rootTurnId: root.id } }); expect(waitingTask.status).toBe('running'); expect(f.originals).toEqual([])
      expect(savedGoal.bindings['finished-original-image']).toMatchObject({ sourceOperationId, ref: { kind: 'generation_run', id: runId } }); expect(await projects.get('operation', String(waiting.value.runtimeInputOperationId))).toBeUndefined()
      waitingFacts = { root, waiting, savedGoal, waitingRun, waitingTask, submissions: structuredClone(f.submissions), originals: f.originals.length }
      if (restart) {
        const requestCount = wires.length; await service.close()
        const reopened = new SqliteGenerationRepository(f.f.databasePath)
        try { const persisted = await reopened.workbench({ type: 'creativeGet', input: { kind: 'continuation', id: waiting.id } }); expect(persisted).toMatchObject({ id: waiting.id, value: { sourceOperationId, state: 'waiting_native', runtimeInputOperationId: waiting.value.runtimeInputOperationId } }); restartFacts = { exactDatabaseReopen: persisted } } finally { reopened.close() }
        service = make(); await service.initialize(); await service.tickContinuations(); await pause(150)
        expect(wires).toHaveLength(requestCount); expect(f.submissions).toHaveLength(1); expect((await f.coordinator.list()).find(task => task.id === taskId)).toEqual(waitingTask)
        expect((await projects.get('continuation', waiting.id))!.value).toMatchObject({ sourceOperationId, state: 'waiting_native', runtimeInputOperationId: waiting.value.runtimeInputOperationId })
        expect(await f.host.queries.requireRun(runId)).toEqual(waitingRun)
        restartFacts = { ...restartFacts, closedAndRecreated: 'Actual production Harness and embedded runtime on same SQLite; production ImageTaskCoordinator and gated local provider survive. This is not whole-process or Electron recovery.', requestsBefore: requestCount, requestsAfter: wires.length, submissions: f.submissions.length }
      }
      f.release()
      await poll(async () => { await service.tickContinuations(); return (await projects.get('continuation', waiting.id))?.value.state === 'completed' }, 'same-original-finished')
      const completed = (await projects.get('continuation', waiting.id))!, input = (await projects.get('operation', String(completed.value.runtimeInputOperationId)))!, finalTask = (await f.coordinator.list()).find(task => task.id === taskId)!, data = await f.f.data.readStrict(), artifact = data.imageArtifacts.find(item => item.taskId === taskId)!
      const original = await readFile(artifact.filePath), sha256 = createHash('sha256').update(original).digest('hex')
      expect(finalTask.status).toBe('succeeded'); expect(finalTask.request).toMatchObject({ modelConfigId: f.modelConfigId, origin: { kind: 'workflow', workflowId, nodeId, runId }, prompt: imagePrompt, count: 1, size: f.size }); expect(f.submissions[0]!.body).toMatchObject({ model: 'gpt-image-2', prompt: imagePrompt, size: f.size, n: 1 }); expect(sha256).toBe(f.submissions[0]!.hashes[0]); expect(artifact.contentHash).toBe(sha256); expect(f.submissions).toHaveLength(1); expect(f.originals).toHaveLength(1)
      const finalRun = await f.host.queries.requireRun(runId)
      expect(finalRun).toMatchObject({ commandId: sourceOperationId, owner: waitingRun.owner, status: 'succeeded' })
      expect(await f.host.queries.getArtifacts(runId)).toMatchObject([{ availability: 'available', metadata: { contentHash: sha256 } }])
      const graph = await f.getWorkflow(workflowId)
      expect(graph.nodes).toMatchObject([{ id: nodeId, type: 'image_generation', data: { modelConfigId: f.modelConfigId, prompt: imagePrompt, size: f.size, count: 1 } }])
      expect(completed.value).toMatchObject({ sourceOperationId, runtimeInputOperationId: waiting.value.runtimeInputOperationId, frozenInput: waiting.value.frozenInput, goalScope: waiting.value.goalScope }); expect(input.value).toMatchObject({ phase: 'completed', continuationId: waiting.id, goalAssessment: { complete: true, status: 'Passed' } }); expect(await service.goals.read(created.projectId, root.id)).toEqual(savedGoal)
      expect(await service.goals.evaluateRoot(created.projectId, root.id, true)).toMatchObject({ complete: true, status: 'Passed' }); expect(resumedStep).toBe(grouped ? 2 : 3); expect(linked.filter(row => row.tool === 'canvas_generate')).toHaveLength(1); expect(linked.filter(row => row.tool === 'delivery_collect')).toHaveLength(1); expect(await service.gates.list(created.projectId)).toEqual([])
      const replies = (await projects.session(created.sessionId)).value.messages.filter(message => message.role === 'assistant' && message.refs?.some(ref => ref.kind === 'generation_run' && ref.id === runId))
      // Canvas records the accepted run on the root and its verified delivery on the continuation.
      expect(replies.map(message => message.turnId)).toEqual([root.id, input.id])
      for (const reply of replies) expect(reply.refs?.filter(ref => ref.kind === 'generation_run')).toMatchObject([{ id: runId }])
      for (let index = 0; index < 3; index++) await service.tickContinuations()
      expect(f.submissions).toHaveLength(1); expect(f.f.notCalled).not.toHaveBeenCalled(); await writeFile(join(output, 'verified-same-original.png'), original)
      const toolCalls = new Map<string, string>()
      for (const wire of wires) for (const message of (object(wire.body).messages as { tool_calls?: Call[] }[] ?? [])) {
        for (const call of message.tool_calls ?? []) toolCalls.set(call.id, call.function.name)
      }
      const count = (name: string) => [...toolCalls.values()].filter(tool => tool === name).length
      const metrics = { requests: wires.length, discovery: count('native_modules'), loads: count('native_load_modules'), draftReads: count('canvas_read'), taskReads: count('generation_read'), goalReads: count('native_goal_read'), draftWrites: count('canvas_apply'), createdNodes: count('canvas_create_nodes'), preflights: count('canvas_preflight'), createdBoards: count('project_create_task'), decisions: count('request_decision'), generated: count('canvas_generate'), collected: count('delivery_collect'), providerSubmissions: f.submissions.length }
      expect(metrics).toMatchObject({ discovery: grouped ? 2 : 10, loads: grouped ? 2 : 10, draftReads: grouped ? 0 : 1, taskReads: grouped ? 0 : 1, goalReads: 1, draftWrites: grouped ? 0 : 1, createdNodes: 1, preflights: 1, createdBoards: 1, decisions: 0, generated: 1, collected: 1, providerSubmissions: 1 })
      let textOnly: Json | undefined
      if (grouped && !restart) {
        const requestCount = wires.length, operationId = 'image-wait-text-only-followup'
        const before = await f.f.data.readStrict()
        const missingHistoricalAttachment = 'prior-image-no-longer-present'
        await projects.appendMessage(created.sessionId, { id: 'historical-attachment', role: 'user', text: '这是之前参考过的原图。', inputReferences: [{ kind: 'library_entry', id: missingHistoricalAttachment, contentKind: 'image', inputSupport: 'tool_reference' }] }, 'fixture-history-with-missing-original')
        await service.request({ type: 'send', operationId, sessionId: created.sessionId, text: textOnlyRequest })
        await poll(async () => (await projects.get('operation', operationId))?.value.phase === 'completed', 'text-only-followup')
        const record = (await projects.get('operation', operationId))!
        const reply = (await projects.session(created.sessionId)).value.messages.find(message => message.role === 'assistant' && message.turnId === operationId)
        expect(reply?.text.trim()).toBe(textOnlyReply)
        expect(reply?.text.match(/^\d\./gm)).toHaveLength(3)
        expect(record.value.toolOperationIds ?? []).toEqual([])
        expect(await service.goals.read(created.projectId, operationId)).toBeUndefined()
        const after = await f.f.data.readStrict()
        expect(after.workspaceItems).toEqual(before.workspaceItems)
        expect(after.imageTasks).toEqual(before.imageTasks)
        expect(await f.getWorkflow(workflowId)).toEqual(graph)
        expect(await f.host.queries.requireRun(runId)).toEqual(finalRun)
        expect(f.submissions).toHaveLength(1)
        textOnly = { operationId, request: textOnlyRequest, reply: reply?.text, missingHistoricalAttachment, nativeOperations: record.value.toolOperationIds ?? [], generationSubmissions: f.submissions.length - 1, requests: wires.length - requestCount }
      }
      completedFacts = { completed, input, finalRun, finalTask, artifact, sha256, originalSize: original.length, metrics, textOnly, goal: await service.goals.read(created.projectId, root.id), evaluation: await service.goals.evaluateRoot(created.projectId, root.id, true) }; status = 'Passed'
    } catch (error) { failure = { message: String(error), stack: error instanceof Error ? error.stack : undefined }; throw error }
    finally {
      f.release(); await service.close(); await fixture.close()
      const sources = ['apps/video-tool/src/main/creative/runtime/RuntimeImageContinuation.native.test.ts', 'apps/video-tool/src/main/creative/runtime/fixtures/RuntimeImageContinuationFixture.ts', 'apps/video-tool/src/main/creative/CreativeNativeToolGuidance.ts', 'apps/video-tool/src/main/creative/CreativeHarnessService.ts', 'apps/video-tool/src/main/creative/CreativeGoalRepair.ts', 'apps/video-tool/src/main/creative/CreativeContinuations.ts', 'apps/video-tool/src/main/creative/createProductionCreativeGoalReader.ts']
      await writeFile(join(output, 'actual-embedded-image-continuation-proof.json'), JSON.stringify({ status, recipe, restart, originalRequest, failure, boundary: 'embedded agent actual requests + production Main V5 model/default/credential discovery, real OpenAI image adapter serialization, actual ImageTaskCoordinator, native Canvas run and PNG artifact store (baseline also edits the draft), production goal reader/original byte verifier, continuation CAS/SQLite. Sole media transport is existing authorized local in-memory PNG fixture with wait gate. Restart covers actual Harness/embedded runtime recreation and independent database read while original native image coordinator survives; not whole process or Electron. Tool selection is scripted in both recipes; counts show the native path the guidance encourages, not measured autonomous model behavior. No remote model/media supplier, OAuth/upload or packaged UI.', profile: f.f.root, databasePath: f.f.databasePath, created, runtimeVersion: NATIVE_AGENT_VERSION, taskId, runId, workflowId, nodeId, sourceOperationId, workspaceItemId, waitingFacts, restartFacts, completedFacts, linked, wires, submissions: f.submissions, sources: await Promise.all(sources.map(async file => ({ file, sha256: createHash('sha256').update(await readFile(resolve('../..', file))).digest('hex') }))), operations: await projects.list('operation', created.projectId), continuations: await projects.list('continuation', created.projectId), fixtureEvidence: fixture.evidence, fixtureDiagnostics: fixture.diagnostics, realAutonomousModel: 'Unrun', realMediaSupplier: 'Unrun', packagedUi: 'Unrun', wholeProcessRestart: 'Unrun' }, null, 2), { flag: 'wx' }); await f.close()
    }
  }, 150000)
})
