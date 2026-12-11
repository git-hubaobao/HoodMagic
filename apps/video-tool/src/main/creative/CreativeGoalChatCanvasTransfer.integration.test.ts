import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { GenerationRun } from '@hoodmagic/generation-core'
import { completeWorkflowTransferRecipeFields } from '@hoodmagic/video-core'
import type { ChatResultCanvasReceipt } from '../../shared/ipc/chatResultCanvasTransfer'
import type { ChatAudioAccepted, ChatAudioDraftRecord } from '../../shared/workbench/chatAudio'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { chatResultTransferOperationId } from '../workbench/canvasTransfer/ChatResultCanvasTransferService'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import type { GoalNativeReader, GoalProposal } from './CreativeGoalTypes'
import { createProductionCreativeDeliveryVerifier } from './tools/createProductionCreativeDeliveryVerifier'
import { createNativeTextVideoAudioChainFixture } from './tools/NativeTextVideoAudioChainFixture'

const out = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/goal-chat-canvas-transfer')
const digest = (value: Uint8Array) => createHash('sha256').update(value).digest('hex')
const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
const boundary = { deterministicNativeMain: 'Passed', autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun',
  details: 'Actual production business and goal/delivery readers, protected Main goal proposal and human confirmation, native Chat sources, non-Portable native transfer outbox, managed originals, permanent graph CREATE, transferred V1/claim/events/selection and manual history pin. Only provider HTTP and download transports return deterministic local media. Main commits install the admitted original input and its completed tool membership, isolating this test from autonomous runtime planning.' } as const
async function evidence(name: string, value: unknown) { await mkdir(out, { recursive: true }); await writeFile(join(out, name), JSON.stringify(value, null, 2)) }

async function fixture(kind: 'video' | 'audio') {
  const f = await createNativeTextVideoAudioChainFixture(); cleanup.push(f.close)
  const verifier = createProductionCreativeDeliveryVerifier({ core: f.core, workflows: f.workflows, projects: f.projects, chatText: f.chatText, animation: {} as never })
  const harness = new CreativeHarnessService({ projects: f.projects, ports: f.ports, deliveryVerifier: verifier, animation: {} as never, directory: join(f.f.root, 'goal-chat-canvas-transfer'),
    extensions: new CreativeExtensions({ projects: f.projects, root: join(f.f.root, 'goal-transfer-extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }), resolveModel: f.f.notCalled, runtimeExecutable: f.f.notCalled, runtimeCheck: f.f.notCalled,
  }); cleanup.push(() => harness.close())
  const rootTurnId = `goal-chat-${kind}-transfer`, text = `在独立 Chat 生成${kind === 'video' ? '视频' : '音频'}，保留确切成功任务及可读原件，并把该结果加入可人工续改的原生画板节点。`
  const session = await f.projects.session(f.created.sessionId)
  await f.projects.commit(`${rootTurnId}:admit`, {}, [
    { kind: 'operation', id: rootTurnId, projectId: f.created.projectId, expectedRevision: 0, value: { phase: 'running', sessionId: f.created.sessionId, inputId: `${rootTurnId}-input`, text, frozenInput: { nativeGoalTurnId: rootTurnId, nativeGoalText: text, nativeGoalMessageId: `${rootTurnId}-message`, settings: { reviewPolicy: 'automatic' } }, context: [], toolOperationIds: [] } },
    { kind: 'session', id: session.id, projectId: f.created.projectId, expectedRevision: session.revision, value: { ...session.value, messages: [{ id: `${rootTurnId}-message`, turnId: rootTurnId, role: 'user', text, createdAt: '2026-11-13T00:00:00Z' }] } },
  ], null)
  const scope = (operationId: string) => ({ ...f.created, operationId })
  const execute = async (tool: string, input: unknown, operationId: string, includeMembership = true) => {
    const receipt = await harness.business.execute(tool, input, scope(operationId))
    if (includeMembership) {
      const root = (await f.projects.get('operation', rootTurnId))!
      await f.projects.commit(`${operationId}:admitted-tool-membership`, {}, [{ kind: 'operation', id: root.id, projectId: f.created.projectId, expectedRevision: root.revision, value: { ...root.value, toolOperationIds: [...root.value.toolOperationIds as string[], operationId] } }], null)
    }
    return receipt
  }
  const proposal: GoalProposal = { purpose: 'goal_proposal', intent: 'native', slots: [{ id: 'target', kind: 'canvas_node', source: 'created' }, { id: 'source', kind: kind === 'video' ? 'video_task' : 'generation_run', source: 'created' }], requirements: [
    { id: 'terminal', kind: 'task_terminal', sourceSlot: 'source' }, { id: 'original', kind: 'originals', sourceSlot: 'source', count: 1 }, { id: 'selected', kind: 'adopted', sourceSlot: 'source', candidateIndex: 0, targetSlot: 'target' },
  ] }
  const decision = await harness.goals.propose(scope(`${kind}-transfer-proposal`), rootTurnId, proposal)
  await harness.goals.answerHuman({ operationId: `${kind}-transfer-human-confirmation`, projectId: f.created.projectId, decisionId: decision.decisionId, expectedRevision: decision.revision, answer: 'confirm_complete_checklist' })
  const goal = (await harness.goals.read(f.created.projectId, rootTurnId))!, ref = { rootTurnId, hash: goal.hash, generation: goal.generation }, context = { ...f.created, rootTurnId, hash: goal.hash }
  const reader = (harness as unknown as { goalReader: GoalNativeReader }).goalReader
  const chat = (await execute('project_create_task', { kind: 'chat', title: `Actual Chat ${kind} transfer source` }, `${kind}-transfer-create-chat`)).result as { workspaceItemId: string }
  const sourceOperationId = `${kind}-transfer-original-producer`
  let source: { kind: 'video_task'; workspaceItemId: string; taskId: string } | { kind: 'generation_artifact'; workspaceItemId: string; messageId: string; runId: string; artifactId: string }
  if (kind === 'video') {
    const generated = (await execute('chat_video_generate', { workspaceItemId: chat.workspaceItemId, request: { prompt: '独立 Chat 红色纸船缓缓驶入港口。', modelConfigId: f.videoModel.id, mode: 'text_only', resolution: '720p', ratio: 'adaptive', duration: 5 } }, sourceOperationId)).result as { taskId: string }
    await f.videoCoordinator.refreshTask(generated.taskId)
    await vi.waitFor(async () => expect((await f.f.data.readStrict()).tasks.find(item => item.id === generated.taskId)).toMatchObject({ status: 'succeeded', localSaveStatus: 'saved' }), { timeout: 15000 })
    source = { kind: 'video_task', workspaceItemId: chat.workspaceItemId, taskId: generated.taskId }
  } else {
    const draft = await f.chatAudio.draft(chat.workspaceItemId), configuration = await f.chatAudio.configuration(), model = configuration.models.find(item => item.id === f.audioModel.id)!
    const parameterState = { schemaId: model.parameters.schemaId, values: Object.fromEntries(model.parameters.controls.map(control => [control.key, control.defaultValue])) }
    const saved = (await execute('chat_audio_save_draft', { workspaceItemId: chat.workspaceItemId, expectedRevision: draft.revision, draft: { ...draft.draft, mode: 'speech', speech: { ...draft.draft.speech, prompt: '独立 Chat 的原始语音，之后在画板继续创作。', modelConfigId: model.id, parameterState } } }, 'audio-transfer-save-draft')).result as ChatAudioDraftRecord
    const generated = (await execute('chat_audio_generate', { workspaceItemId: chat.workspaceItemId, expectedDraftRevision: saved.revision }, sourceOperationId)).result as ChatAudioAccepted
    await f.host.waitForRun(generated.run.id)
    const artifact = (await f.host.queries.getArtifacts(generated.run.id))[0]!
    source = { kind: 'generation_artifact', workspaceItemId: chat.workspaceItemId, messageId: generated.messageId, runId: generated.run.id, artifactId: artifact.id }
  }
  await harness.goals.bindCreated(scope(`${kind}-transfer-bind-source`), ref, 'source', sourceOperationId, 0)
  const workflow = await f.getWorkflow(f.canvas.workflowId), transferId = `${kind}-transfer-exact-original`, input = { source, target: { kind: 'existing', workspaceItemId: f.canvas.workspaceItemId, expectedGraphRevision: workflow.revision } }
  const accepted = await execute('chat_result_to_canvas', input, transferId), transferred = accepted.result as ChatResultCanvasReceipt
  const target = { kind: 'canvas_node' as const, id: transferred.nodeId, parentId: transferred.workflowId }
  const bindTarget = () => harness.goals.bindCreated(scope(`${kind}-transfer-bind-target`), ref, 'target', transferId, 0)
  const evaluate = () => harness.goals.evaluateRoot(f.created.projectId, rootTurnId, true)
  return { f, harness, verifier, execute, scope, reader, ref, context, rootTurnId, source, sourceOperationId, transferId, transferred, target, input, accepted, bindTarget, evaluate }
}
type Fixture = Awaited<ReturnType<typeof fixture>>
async function run(kind: 'video' | 'audio', name: string, check: (a: Fixture) => Promise<void>) {
  const a = await fixture(kind)
  try { await check(a) }
  catch (error) { await evidence(`${name}-failure-${Date.now()}.json`, { status: 'Failed', boundary, error: String(error), stack: error instanceof Error ? error.stack : undefined, profileDirectory: a.f.f.root, workflow: await a.f.getWorkflow(a.f.canvas.workflowId), projection: await a.f.f.database.readAtomicProjection(a.f.canvas.workflowId), operations: await a.f.projects.list('operation', a.f.created.projectId) }); throw error }
}

describe('production full-goal provenance across exact Chat to Canvas native transfer', () => {
  it('binds the real video transfer CREATE and exact source original, preserves manual pin identity, and blocks missing target bytes/outbox/claims without recovering or resubmitting', async () => run('video', 'video', async a => {
    const worker = 'foreign-worker-selector'
    await a.f.projects.commit('admit-foreign-worker-selector', {}, [{ kind: 'work', id: worker, projectId: a.f.created.projectId, expectedRevision: 0, value: { sessionId: a.f.created.sessionId, state: 'running', goalScope: { ...a.ref, requirementIds: ['selected'] } } }], null)
    await expect(a.harness.goals.bindCreated({ ...a.scope('foreign-worker-cannot-borrow-primary-create'), workItemId: worker }, a.ref, 'target', a.transferId, 0)).rejects.toMatchObject({ code: 'creative_goal_creation_unproven' })
    expect((await a.harness.goals.read(a.f.created.projectId, a.rootTurnId))!.bindings.target).toBeUndefined()
    await a.bindTarget()
    const initial = await a.evaluate(), adoption = await a.reader.adoption(a.context, a.target), nativeRun = await a.f.host.queries.requireRun(a.transferred.runId), targetArtifact = (await a.f.host.queries.getArtifacts(nativeRun.id))[0]!
    expect(initial).toMatchObject({ status: 'Passed', complete: true })
    expect(a.source.kind).toBe('video_task')
    if (a.source.kind !== 'video_task') throw new Error('Expected exact video Chat source.')
    expect(adoption.selections).toEqual([{ sourceOperationId: a.sourceOperationId, original: { id: a.source.taskId, sha256: targetArtifact.contentIdentity.replace(/^sha256:/u, ''), sizeBytes: targetArtifact.metadata.sizeBytes }, nativeAdoptionOperationId: nativeRun.commandId }])
    expect(targetArtifact.id).not.toBe(a.source.taskId)
    expect(nativeRun).toMatchObject({ purpose: 'result_transfer', status: 'succeeded', transferSource: { sourceIdentity: a.source } })
    expect(await a.harness.business.execute('chat_result_to_canvas', a.input, a.scope(a.transferId))).toEqual(a.accepted)
    const graph = await a.f.getWorkflow(a.target.parentId), node = graph.nodes.find(item => item.id === a.target.id)!
    if (node.type !== 'video_generation') throw new Error('Expected an editable native video generation node.')
    const historicalPreflight = await a.execute('canvas_preflight', { workflowId: graph.id, nodeId: node.id, expectedWorkflowRevision: graph.revision }, 'historical-transfer-recipe-preflight')
    expect(historicalPreflight.result).toMatchObject({ ok: false })
    expect(node.data.transferRecipe?.missingFields).toContain('enableWebSearch')
    // The actual historical Chat recipe deliberately marks this absent field.
    // Use the same explicit edit acknowledgement as the human Canvas controls;
    // mounting the node or reading a default must not silently fill history.
    const humanPatch = { prompt: '人工续改：原件不变，下一条视频调整节奏。', enableWebSearch: false }
    const completedRecipe = completeWorkflowTransferRecipeFields(node.data.transferRecipe, humanPatch)
    const editId = 'human-edits-transferred-node-without-creating'
    await a.execute('canvas_apply', { workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'replace_nodes', nodes: [{ ...node, data: { ...node.data, ...humanPatch, ...(completedRecipe ? { transferRecipe: completedRecipe } : {}) } }] }] }, editId)
    await expect(a.reader.created(a.context, editId)).rejects.toThrow('native_goal_native_node_assignment_missing')
    expect(await a.evaluate()).toMatchObject({ status: 'Passed', complete: true })
    const current = await a.f.getWorkflow(graph.id), next = (await a.execute('canvas_generate', { workflowId: current.id, nodeId: node.id, expectedWorkflowRevision: current.revision }, 'next-canvas-candidate-after-chat-transfer')).result as GenerationRun
    await a.f.host.waitForRun(next.id)
    expect(await a.evaluate()).toMatchObject({ status: 'Failed', complete: false })
    const selection = (await a.f.host.queries.getSelection(graph.id, node.id))!
    await a.f.host.pinArtifact({ type: 'pin_generation_artifact', commandId: 'human-pins-exact-chat-transfer', workflowId: graph.id, nodeId: node.id, runId: nativeRun.id, artifactId: targetArtifact.id, expectedSelectionRevision: selection.revision })
    const pinned = await a.reader.adoption(a.context, a.target)
    expect(pinned.selections).toEqual([{ ...adoption.selections[0]!, nativeAdoptionOperationId: 'human-pins-exact-chat-transfer' }])
    expect(await a.evaluate()).toMatchObject({ status: 'Passed', complete: true })
    const managed = await a.f.f.library.managed.resolve(String(targetArtifact.metadata.contentId)), held = `${managed.filePath}.goal-transfer-test-held`
    await rename(managed.filePath, held)
    let missingTarget
    try { missingTarget = await a.evaluate(); expect(missingTarget).toMatchObject({ status: 'Blocked', complete: false }); expect(missingTarget.conditions.find(item => item.id === 'original')?.status).toBe('Passed'); expect(missingTarget.conditions.find(item => item.id === 'selected')?.status).toBe('Blocked') }
    finally { await rename(held, managed.filePath) }
    expect(await a.evaluate()).toMatchObject({ status: 'Passed', complete: true })
    const nativeId = chatResultTransferOperationId(a.transferId), outbox = (await a.f.projects.store.workbench({ type: 'getOperation', input: { id: nativeId } }))!
    const pending = await a.f.projects.store.workbench({ type: 'updateOperation', input: { id: nativeId, expectedRevision: outbox.revision, state: 'version', privateData: outbox.privateData, publicResult: outbox.publicResult } })
    const beforeRead = await a.f.f.database.readAtomicProjection(graph.id), unknownOutbox = await a.evaluate()
    expect(unknownOutbox).toMatchObject({ status: 'Blocked', complete: false })
    expect(await a.f.projects.store.workbench({ type: 'getOperation', input: { id: nativeId } })).toEqual(pending)
    expect(await a.f.f.database.readAtomicProjection(graph.id)).toEqual(beforeRead)
    await a.f.projects.store.workbench({ type: 'updateOperation', input: { id: nativeId, expectedRevision: pending.revision, state: 'published', privateData: outbox.privateData, publicResult: outbox.publicResult } })
    expect(await a.evaluate()).toMatchObject({ status: 'Passed', complete: true })
    const database = new DatabaseSync(a.f.f.databasePath)
    try { expect(database.prepare('DELETE FROM command_claims WHERE command_id = ?').run(nativeRun.commandId).changes).toBe(1) } finally { database.close() }
    const missingTransferClaim = await a.evaluate()
    expect(missingTransferClaim).toMatchObject({ status: 'Blocked', complete: false })
    expect(a.f.videoRequests.filter(item => item.method === 'POST')).toHaveLength(2); expect(a.f.f.notCalled).not.toHaveBeenCalled()
    await evidence('video-exact-transfer-goal.json', { status: 'Passed', boundary, profileDirectory: a.f.f.root, initial, adoption, nativeRun, targetArtifact, historicalPreflight, explicitHumanPatch: humanPatch, humanModifyOperationId: editId, next, pinned, missingTarget, unknownOutbox, missingTransferClaim, requests: a.f.videoRequests })
  }), 60000)

  it('maps an actual Chat audio generation artifact through the non-Portable transfer while keeping source and target identities distinct', async () => run('audio', 'audio', async a => {
    await a.bindTarget()
    const initial = await a.evaluate(), adopted = await a.reader.adoption(a.context, a.target)
    expect(initial).toMatchObject({ status: 'Passed', complete: true })
    if (a.source.kind !== 'generation_artifact') throw new Error('Expected exact native Chat audio source.')
    const artifact = (await a.f.host.queries.getArtifacts(a.transferred.runId))[0]!, sourceOriginal = (await a.f.audioArtifacts.get(a.source.artifactId))!, sourceBytes = await readFile(sourceOriginal.filePath)
    expect(artifact.id).not.toBe(a.source.artifactId)
    expect(adopted.selections).toEqual([{ sourceOperationId: a.sourceOperationId, original: { id: a.source.artifactId, sha256: digest(sourceBytes), sizeBytes: sourceBytes.length }, nativeAdoptionOperationId: (await a.f.host.queries.requireRun(a.transferred.runId)).commandId }])
    expect(a.f.audioSubmissions).toHaveLength(1); expect(a.f.f.notCalled).not.toHaveBeenCalled()
    await evidence('audio-exact-transfer-goal.json', { status: 'Passed', boundary, profileDirectory: a.f.f.root, initial, adopted, source: a.source, transferred: a.transferred, artifact, original: { id: a.source.artifactId, sha256: digest(sourceBytes), sizeBytes: sourceBytes.length }, submissions: a.f.audioSubmissions })
  }), 60000)

  it('does not credit another actual source object even when the two native Chat originals contain identical bytes, or bind a transfer outside the admitted root', async () => run('video', 'same-hash-wrong-source', async a => {
    await a.bindTarget()
    expect(await a.evaluate()).toMatchObject({ status: 'Passed', complete: true })
    if (a.source.kind !== 'video_task') throw new Error('Expected exact video Chat source.')
    a.f.videoOriginals[1] = a.f.videoOriginals[0]!
    const secondId = 'other-real-video-producer-same-bytes', second = (await a.execute('chat_video_generate', { workspaceItemId: a.source.workspaceItemId, request: { prompt: '另一真实视频对象，测试运输返回相同的本地 MP4 字节。' } }, secondId)).result as { taskId: string }
    await a.f.videoCoordinator.refreshTask(second.taskId)
    await vi.waitFor(async () => expect((await a.f.f.data.readStrict()).tasks.find(item => item.id === second.taskId)).toMatchObject({ status: 'succeeded', localSaveStatus: 'saved' }), { timeout: 15000 })
    const firstOriginal = (await a.f.videoCoordinator.resolveMediaArtifact(a.source.taskId))!, secondOriginal = (await a.f.videoCoordinator.resolveMediaArtifact(second.taskId))!
    expect(digest(await readFile(firstOriginal.filePath))).toBe(digest(await readFile(secondOriginal.filePath)))
    expect(second.taskId).not.toBe(a.source.taskId)
    const graph = await a.f.getWorkflow(a.target.parentId), otherTransferId = 'other-real-transfer-same-bytes-outside-root'
    const transferred = (await a.execute('chat_result_to_canvas', { source: { kind: 'video_task', workspaceItemId: a.source.workspaceItemId, taskId: second.taskId }, target: { kind: 'existing', workspaceItemId: a.f.canvas.workspaceItemId, expectedGraphRevision: graph.revision } }, otherTransferId, false)).result as ChatResultCanvasReceipt
    const otherTarget = { kind: 'canvas_node' as const, id: transferred.nodeId, parentId: transferred.workflowId }, otherAdoption = await a.reader.adoption(a.context, otherTarget)
    expect(otherAdoption.selections).toMatchObject([{ sourceOperationId: secondId, original: { id: second.taskId } }])
    expect(otherAdoption.selections.some(selection => selection.sourceOperationId === a.sourceOperationId || selection.original.id === (a.source.kind === 'video_task' ? a.source.taskId : ''))).toBe(false)
    await expect(a.reader.created(a.context, otherTransferId)).rejects.toThrow('native_goal_same_root_create_required')
    const wrongSourceProposal: GoalProposal = { purpose: 'goal_proposal', intent: 'native', slots: [
      { id: 'source', kind: 'video_task', source: 'existing', ref: { kind: 'video_task', id: a.source.taskId, parentId: a.source.workspaceItemId } }, { id: 'target', kind: 'canvas_node', source: 'existing', ref: otherTarget },
    ], requirements: [{ id: 'wrong-source-adoption', kind: 'adopted', sourceSlot: 'source', candidateIndex: 0, targetSlot: 'target' }] }
    const previousGoal = (await a.harness.goals.read(a.f.created.projectId, a.rootTurnId))!, previousDecision = (await a.f.projects.get('document', previousGoal.decisionId))!
    await a.harness.goals.reviseHuman({ operationId: 'same-hash-human-revises-complete-checklist', projectId: a.f.created.projectId, decisionId: previousDecision.id, expectedRevision: previousDecision.revision, answer: 'revise_complete_checklist' })
    const nextDecision = await a.harness.goals.propose(a.scope('same-hash-explicit-wrong-source-goal'), a.rootTurnId, wrongSourceProposal)
    await a.harness.goals.answerHuman({ operationId: 'same-hash-human-confirmation', projectId: a.f.created.projectId, decisionId: nextDecision.decisionId, expectedRevision: nextDecision.revision, answer: 'confirm_complete_checklist' })
    const wrongSourceGoal = await a.evaluate()
    expect(wrongSourceGoal).toMatchObject({ status: 'Failed', complete: false, conditions: [{ id: 'wrong-source-adoption', status: 'Failed' }] })
    expect(a.f.videoRequests.filter(item => item.method === 'POST')).toHaveLength(2); expect(a.f.f.notCalled).not.toHaveBeenCalled()
    await evidence('same-hash-exact-source-isolation.json', { status: 'Passed', boundary, profileDirectory: a.f.f.root, originalSource: a.source, secondTaskId: second.taskId, sameOriginalHash: digest(await readFile(firstOriginal.filePath)), otherTransferId, transferred, otherAdoption, wrongSourceGoal, requests: a.f.videoRequests })
  }), 60000)
})
