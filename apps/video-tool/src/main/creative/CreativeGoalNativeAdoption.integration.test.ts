import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { GenerationRun } from '@hoodmagic/generation-core'
import type { CanvasCommandResult, WorkflowTextGenerationNode } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { inspectVideoInputFile } from '../assets/VideoInputMediaFacts'
import { buildIntentDraft } from '../workflows/CanvasIntentDraft'
import { CanvasTextDocumentSaveService } from '../workflows/CanvasTextDocumentSaveService'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import type { GoalNativeReader, GoalProposal } from './CreativeGoalTypes'
import { createProductionCreativeGoalReader } from './createProductionCreativeGoalReader'
import { createProductionCreativeDeliveryVerifier } from './tools/createProductionCreativeDeliveryVerifier'
import { createNativeTextVideoAudioChainFixture } from './tools/NativeTextVideoAudioChainFixture'

const out = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/goal-native-adoption')
const digest = (value: Uint8Array | string) => createHash('sha256').update(value).digest('hex')
const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
const boundary = {
  deterministicNativeMain: 'Passed',
  details: 'Actual production business ports, protected Main goal proposal and human confirmation, same-root source journals, production goal/delivery readers, configured native adapters, generation host/scheduler/SQLite, immutable local originals and native manual edits. Only provider HTTP and video download transports return deterministic local content. The admitted original input and its actual completed tool membership are installed through Main commits to isolate this integration from embedded agent planning.',
  autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun',
} as const
async function evidence(name: string, value: unknown) { await mkdir(out, { recursive: true }); await writeFile(join(out, name), JSON.stringify(value, null, 2)) }

async function fixture(kind: 'text' | 'video') {
  const f = await createNativeTextVideoAudioChainFixture(); cleanup.push(f.close)
  const verifier = createProductionCreativeDeliveryVerifier({ core: f.core, workflows: f.workflows, projects: f.projects, chatText: f.chatText, animation: {} as never })
  const harness = new CreativeHarnessService({ projects: f.projects, ports: f.ports, deliveryVerifier: verifier, animation: {} as never, directory: join(f.f.root, 'goal-native-adoption'),
    extensions: new CreativeExtensions({ projects: f.projects, root: join(f.f.root, 'goal-native-extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }), resolveModel: f.f.notCalled, runtimeExecutable: f.f.notCalled, runtimeCheck: f.f.notCalled,
  }); cleanup.push(() => harness.close())
  const rootTurnId = `goal-${kind}-original-input`, text = `生成一条可人工续改的${kind === 'video' ? '视频' : '文字'}候选，原任务必须成功，原件必须可读取，并在指定的原生画板节点采用该精确候选。`
  const session = await f.projects.session(f.created.sessionId)
  await f.projects.commit(`admit-${rootTurnId}`, {}, [
    { kind: 'operation', id: rootTurnId, projectId: f.created.projectId, expectedRevision: 0, value: { phase: 'running', sessionId: f.created.sessionId, inputId: `${rootTurnId}-input`, text, frozenInput: { nativeGoalTurnId: rootTurnId, nativeGoalText: text, nativeGoalMessageId: `${rootTurnId}-message`, settings: { reviewPolicy: 'automatic' } }, context: [], toolOperationIds: [] } },
    { kind: 'session', id: session.id, projectId: f.created.projectId, expectedRevision: session.revision, value: { ...session.value, messages: [{ id: `${rootTurnId}-message`, turnId: rootTurnId, role: 'user', text, createdAt: '2026-11-13T00:00:00Z' }] } },
  ], null)
  const scope = (operationId: string) => ({ ...f.created, operationId })
  const execute = async (tool: string, input: unknown, operationId: string) => {
    const receipt = await harness.business.execute(tool, input, scope(operationId)), root = (await f.projects.get('operation', rootTurnId))!
    await f.projects.commit(`${operationId}:actual-input-membership`, {}, [{ kind: 'operation', id: root.id, projectId: f.created.projectId, expectedRevision: root.revision, value: { ...root.value, toolOperationIds: [...root.value.toolOperationIds as string[], operationId] } }], null)
    return receipt
  }
  const proposal: GoalProposal = { purpose: 'goal_proposal', intent: 'native', slots: [{ id: 'target', kind: 'canvas_node', source: 'created' }, { id: 'source', kind: 'generation_run', source: 'created' }], requirements: [
    { id: 'terminal', kind: 'task_terminal', sourceSlot: 'source' }, { id: 'original', kind: 'originals', sourceSlot: 'source', count: 1 }, { id: 'selected', kind: 'adopted', sourceSlot: 'source', candidateIndex: 0, targetSlot: 'target' },
  ] }
  const decision = await harness.goals.propose(scope(`propose-${kind}-goal`), rootTurnId, proposal)
  await harness.goals.answerHuman({ operationId: `human-confirms-${kind}-goal`, projectId: f.created.projectId, decisionId: decision.decisionId, expectedRevision: decision.revision, answer: 'confirm_complete_checklist' })
  const goal = (await harness.goals.read(f.created.projectId, rootTurnId))!, ref = { rootTurnId, hash: goal.hash, generation: goal.generation }, context = { ...f.created, rootTurnId, hash: goal.hash }
  const reader = (harness as unknown as { goalReader: GoalNativeReader }).goalReader
  const graph = await f.getWorkflow(f.canvas.workflowId), createId = `goal-${kind}-create-target`
  // Use the same reference-mode draft as the board intent service. Keep the
  // actual graph write in the goal turn so bindCreated can verify its receipt.
  const draft = kind === 'video' ? buildIntentDraft({
    type: 'canvasIntent', action: 'prepare', ...f.created, boardId: f.canvas.workspaceItemId, operationId: createId,
    expectedWorkflowRevision: graph.revision, kind, prompt: '红色纸船平稳驶向港口。', videoMode: 'reference', sourceNodeIds: [],
  }, graph, await f.configuration.listRendererGenerationRuntimeCatalog(), [], createId).command : undefined
  const command = (draft
    ? await execute('canvas_apply', { workflowId: draft.workflowId, expectedGraphRevision: draft.expectedGraphRevision, operations: draft.operations }, createId)
    : await execute('canvas_create_nodes', { workflowId: graph.id, expectedGraphRevision: graph.revision, nodes: [{ key: 'goal-text', kind, position: { x: 80, y: 160 }, prompt: '写一句关于黄昏纸船的中文故事。' }] }, createId)
  ).result as CanvasCommandResult
  expect(command.nodeIdentityAssignments).toHaveLength(1)
  const { draftNodeId, permanentNodeId: nodeId } = command.nodeIdentityAssignments[0]!
  expect(draftNodeId).toBe(draft ? `draft-${createId}` : 'goal-text')
  await harness.goals.bindCreated(scope(`bind-${kind}-target`), ref, 'target', createId, 0)
  const native = await f.getWorkflow(graph.id), generateId = `goal-${kind}-generate-original`, generateInput = { workflowId: graph.id, nodeId, expectedWorkflowRevision: native.revision }
  if (kind === 'video') {
    const video = native.nodes.find(node => node.id === nodeId)
    expect(video).toMatchObject({ type: 'video_generation', data: { generationMode: 'reference', modelConfigId: f.videoModel.id } })
    expect(video!.data).not.toHaveProperty('frameInputs')
  }
  const preflight = (await execute('canvas_preflight', generateInput, `goal-${kind}-preflight`)).result
  expect(preflight, JSON.stringify(preflight)).toMatchObject({ ok: true })
  const accepted = await execute('canvas_generate', generateInput, generateId), run = accepted.result as GenerationRun
  await f.host.waitForRun(run.id); if (kind === 'text') await f.text.waitForIdle()
  const completed = await f.host.queries.requireRun(run.id), artifact = (await f.host.queries.getArtifacts(run.id))[0]!
  expect(completed.status).toBe('succeeded')
  await harness.goals.bindCreated(scope(`bind-${kind}-original`), ref, 'source', generateId, 0)
  const evaluate = () => harness.goals.evaluateRoot(f.created.projectId, rootTurnId, true)
  return { f, harness, verifier, execute, scope, ref, context, reader, nodeId, generateId, generateInput, accepted, completed, artifact, evaluate }
}
type Fixture = Awaited<ReturnType<typeof fixture>>
async function run(kind: 'text' | 'video', check: (f: Fixture) => Promise<void>) {
  const a = await fixture(kind)
  try { await check(a) }
  catch (error) { await evidence(`${kind}-failure-${Date.now()}.json`, { status: 'Failed', boundary, error: String(error), stack: error instanceof Error ? error.stack : undefined, profileDirectory: a.f.f.root, workflow: await a.f.getWorkflow(a.f.canvas.workflowId), projection: await a.f.f.database.readAtomicProjection(a.f.canvas.workflowId), operations: await a.f.projects.list('operation', a.f.created.projectId) }); throw error }
}

describe('E08 production goal adoption from actual native selection and original bytes', () => {
  it('requires terminal AND readable MP4 original AND the exact current candidate; native history pin restores adoption and missing bytes revoke completion', async () => run('video', async a => {
    const target = { kind: 'canvas_node' as const, id: a.nodeId, parentId: a.f.canvas.workflowId }
    const original = (await a.f.video.resolveArtifact(a.artifact.id, a.artifact.contentIdentity))!, bytes = await readFile(original.filePath)
    expect(digest(bytes)).toBe(a.artifact.contentIdentity.replace(/^sha256:/u, ''))
    expect(await inspectVideoInputFile(original.filePath, 'Video')).toMatchObject({ mimeType: 'video/mp4', width: 1280, height: 720 })
    const initial = await a.evaluate()
    expect(initial).toMatchObject({ status: 'Passed', complete: true, conditions: [{ id: 'terminal', status: 'Passed' }, { id: 'original', status: 'Passed' }, { id: 'selected', status: 'Passed' }] })
    const initialAdoption = await a.reader.adoption(a.context, target)
    expect(initialAdoption.selections).toEqual([{ sourceOperationId: a.generateId, original: { id: a.artifact.id, sha256: digest(bytes), sizeBytes: bytes.length }, nativeAdoptionOperationId: a.generateId }])
    expect(await a.harness.business.execute('canvas_generate', a.generateInput, a.scope(a.generateId))).toEqual(a.accepted)
    expect(a.f.videoRequests.filter(item => item.method === 'POST')).toHaveLength(1)
    const native = await a.f.getWorkflow(a.f.canvas.workflowId)
    const second = (await a.execute('canvas_generate', { workflowId: native.id, nodeId: a.nodeId, expectedWorkflowRevision: native.revision }, 'goal-video-second-candidate')).result as GenerationRun
    await a.f.host.waitForRun(second.id)
    const current = await a.evaluate()
    expect(current).toMatchObject({ status: 'Failed', complete: false, conditions: [{ id: 'terminal', status: 'Passed' }, { id: 'original', status: 'Passed' }, { id: 'selected', status: 'Failed' }] })
    const selection = (await a.f.host.queries.getSelection(native.id, a.nodeId))!
    expect(selection.runId).toBe(second.id)
    const resumed = await a.f.host.resumeAutoSelection({ type: 'resume_auto_generation_selection', commandId: 'goal-video-human-resumes-auto', workflowId: native.id, nodeId: a.nodeId, expectedSelectionRevision: selection.revision })
    const resumedAdoption = await a.reader.adoption(a.context, target)
    expect(resumedAdoption.selections).toMatchObject([{ sourceOperationId: 'goal-video-second-candidate', nativeAdoptionOperationId: 'goal-video-human-resumes-auto' }])
    expect(await a.evaluate()).toMatchObject({ status: 'Failed', complete: false })
    const pinned = await a.f.host.pinArtifact({ type: 'pin_generation_artifact', commandId: 'goal-video-human-pins-first', workflowId: native.id, nodeId: a.nodeId, runId: a.completed.id, artifactId: a.artifact.id, expectedSelectionRevision: resumed.revision })
    expect(await a.evaluate()).toMatchObject({ status: 'Passed', complete: true })
    const pinnedAdoption = await a.reader.adoption(a.context, target)
    expect(pinnedAdoption.selections).toEqual([{ sourceOperationId: a.generateId, original: { id: a.artifact.id, sha256: digest(bytes), sizeBytes: bytes.length }, nativeAdoptionOperationId: 'goal-video-human-pins-first' }])
    const missingPath = `${original.filePath}.goal-original-unavailable`
    let missing
    await rename(original.filePath, missingPath)
    try {
      missing = await a.evaluate()
      expect(missing).toMatchObject({ status: 'Failed', complete: false })
      expect(missing.conditions.find(item => item.id === 'terminal')?.status).toBe('Passed')
      expect(missing.conditions.find(item => item.id === 'original')?.status).toBe('Failed')
    } finally { await rename(missingPath, original.filePath) }
    const restored = await a.evaluate()
    expect(restored).toMatchObject({ status: 'Passed', complete: true })
    const portsWithoutSelectionProof = { ...a.f.ports }
    delete portsWithoutSelectionProof.getCanvasGenerationSelectionProof
    const noSelectionProofPort = createProductionCreativeGoalReader({ projects: a.f.projects, ports: portsWithoutSelectionProof, animation: {} as never, verifier: a.verifier, authorizeRead: async () => {}, saveBarrier: async () => {} })
    await expect(noSelectionProofPort.adoption(a.context, target)).rejects.toThrow('native_goal_port_unavailable:getCanvasGenerationSelectionProof')
    // This isolated fixture owns the entire database. Remove only the exact
    // test pin's real claim to prove current selection alone is insufficient;
    // keep generation receipts, the selected original and all events intact.
    const database = new DatabaseSync(a.f.f.databasePath)
    try { expect(database.prepare('DELETE FROM command_claims WHERE command_id = ?').run('goal-video-human-pins-first').changes).toBe(1) } finally { database.close() }
    await expect(a.reader.adoption(a.context, target)).rejects.toMatchObject({ code: 'generation_selection_proof_invalid' })
    const missingPinClaim = await a.evaluate()
    expect(missingPinClaim).toMatchObject({ status: 'Blocked', complete: false })
    expect(missingPinClaim.conditions.find(item => item.id === 'selected')?.status).toBe('Blocked')
    expect(a.f.videoRequests.filter(item => item.method === 'POST')).toHaveLength(2)
    expect(a.f.f.notCalled).not.toHaveBeenCalled()
    await evidence('video-native-goal-proof.json', { status: 'Passed', boundary, profileDirectory: a.f.f.root, ...a.f.created, ...a.f.canvas, nodeId: a.nodeId, source: a.completed, artifact: a.artifact, actualOriginal: { ...original, sha256: digest(bytes), sizeBytes: bytes.length }, initial, initialAdoption, second, current, resumed, resumedAdoption, pinned, pinnedAdoption, missing, restored, missingPinClaim, providerRequests: a.f.videoRequests, downloads: a.f.videoDownloads })
  }), 60000)

  it('requires the actual editable text body and document provenance as well as SQLite selection; human continuation and a selection/body mismatch cannot credit the old candidate', async () => run('text', async a => {
    const target = { kind: 'canvas_node' as const, id: a.nodeId, parentId: a.f.canvas.workflowId }, originalText = (await a.f.host.resolveTextArtifact(a.artifact))!
    const initial = await a.evaluate(), selected = (await a.f.host.queries.getSelection(a.f.canvas.workflowId, a.nodeId))!
    expect(initial).toMatchObject({ status: 'Passed', complete: true })
    if (!selected.runId || !selected.artifactId) throw new Error('The actual native text selection is incomplete.')
    const graph = await a.f.getWorkflow(a.f.canvas.workflowId), generated = graph.nodes.find(item => item.id === a.nodeId) as WorkflowTextGenerationNode
    expect(generated.data.documentGuard?.appliedGeneration).toEqual({ runId: a.completed.id, artifactId: a.artifact.id })
    expect(generated.data.documentText).toBe(originalText)
    const human = new CanvasTextDocumentSaveService({ workflows: a.f.f.repository, generationHost: a.f.host }), manualText = '人工续改：纸船名为归航，正文由我继续完善。'
    const edited = await human.apply({ commandId: 'goal-text-human-continues', workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'edit_text_document', nodeId: a.nodeId, documentText: manualText, selection: { revision: selected.revision, runId: selected.runId, artifactId: selected.artifactId } }] })
    const afterHuman = await a.evaluate(), cleared = (await a.f.host.queries.getSelection(graph.id, a.nodeId))!
    expect(cleared.availability).toBe('none')
    expect(afterHuman).toMatchObject({ status: 'Failed', complete: false, conditions: [{ id: 'terminal', status: 'Passed' }, { id: 'original', status: 'Passed' }, { id: 'selected', status: 'Failed' }] })
    expect((await a.reader.adoption(a.context, target)).selections).toEqual([])
    // A real host selection command alone cannot replace the separate native
    // document commit. Reproduce that interrupted cross-service state without
    // changing any original or manufacturing a tool/generation receipt.
    const selectionOnly = await a.f.host.pinArtifact({ type: 'pin_generation_artifact', commandId: 'goal-text-selection-without-document', workflowId: graph.id, nodeId: a.nodeId, runId: a.completed.id, artifactId: a.artifact.id, expectedSelectionRevision: cleared.revision })
    expect(selectionOnly).toMatchObject({ availability: 'available', artifactId: a.artifact.id })
    const mismatched = await a.evaluate()
    expect(mismatched).toMatchObject({ status: 'Failed', complete: false })
    expect((await a.reader.adoption(a.context, target)).selections).toEqual([])
    const current = await a.f.getWorkflow(graph.id), currentNode = current.nodes.find(item => item.id === a.nodeId) as WorkflowTextGenerationNode
    expect(currentNode.data.documentText).toBe(manualText); expect(currentNode.data.documentGuard?.appliedGeneration).toBeUndefined()
    expect(await a.f.host.resolveTextArtifact(a.artifact)).toBe(originalText)
    expect(a.f.submissions).toHaveLength(1); expect(a.f.f.notCalled).not.toHaveBeenCalled()
    await evidence('text-native-goal-proof.json', { status: 'Passed', boundary, profileDirectory: a.f.f.root, ...a.f.created, ...a.f.canvas, nodeId: a.nodeId, source: a.completed, artifact: a.artifact, original: { text: originalText, sha256: digest(originalText), sizeBytes: Buffer.byteLength(originalText) }, initial, selected, manualText, humanGraphRevision: edited.graphRevision, afterHuman, cleared, selectionOnly, mismatched, currentNode, submissions: a.f.submissions })
  }), 60000)
})
