import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatAudioAccepted, ChatAudioDraftRecord } from '../../shared/workbench/chatAudio'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import type { GoalNativeReader, GoalNativeRef, GoalProposal } from './CreativeGoalTypes'
import { createProductionCreativeDeliveryVerifier } from './tools/createProductionCreativeDeliveryVerifier'
import { createNativeTextVideoAudioChainFixture } from './tools/NativeTextVideoAudioChainFixture'

const output = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/goal-chat-audio-adoption')
const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const boundary = {
  deterministicNativeMain: 'Passed', autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun',
  details: 'Real configured V5 audio adapter, scheduler, native Chat audio owner/message/partition, SQLite claims and selection events, local encoded MP3 originals, production Main proof port and complete goal reader/evaluator. Only provider HTTP transport returns deterministic locally encoded audio. Main admits the actual test input and confirms its complete checklist; no autonomous runtime, paid supplier, cloud or packaged GUI is exercised.',
} as const
async function evidence(name: string, value: unknown) { await mkdir(output, { recursive: true }); await writeFile(join(output, name), JSON.stringify(value, null, 2)) }

async function fixture() {
  const f = await createNativeTextVideoAudioChainFixture(); cleanup.push(f.close)
  const chat = (await f.execute('project_create_task', { kind: 'chat', title: 'Native Chat audio selected output' }, 'audio-goal-create-chat')).result as { workspaceItemId: string }
  const draft = await f.chatAudio.draft(chat.workspaceItemId), configuration = await f.chatAudio.configuration(), model = configuration.models.find(item => item.id === f.audioModel.id)!
  const parameterState = { schemaId: model.parameters.schemaId, values: Object.fromEntries(model.parameters.controls.map(control => [control.key, control.defaultValue])) }
  const saved = (await f.execute('chat_audio_save_draft', { workspaceItemId: chat.workspaceItemId, expectedRevision: draft.revision, draft: { ...draft.draft, mode: 'speech', speech: { ...draft.draft.speech, prompt: '原生独立聊天的语音原件，保留正式选中的同一条音频。', modelConfigId: model.id, parameterState } } }, 'audio-goal-save-native-draft')).result as ChatAudioDraftRecord
  const producerId = 'audio-goal-actual-producer', accepted = (await f.execute('chat_audio_generate', { workspaceItemId: chat.workspaceItemId, expectedDraftRevision: saved.revision }, producerId)).result as ChatAudioAccepted
  await f.host.waitForRun(accepted.run.id); await f.host.waitForIdle()
  const run = await f.host.queries.requireRun(accepted.run.id), artifacts = await f.host.queries.getArtifacts(run.id), artifact = artifacts[0]!, nativeOriginal = (await f.audioArtifacts.get(artifact.id))!, bytes = await readFile(nativeOriginal.filePath)
  expect(run.status).toBe('succeeded'); expect(artifacts).toHaveLength(1)
  expect(run.owner).toMatchObject({ kind: 'chat', workspaceItemId: chat.workspaceItemId, messageId: accepted.messageId })
  const verifier = createProductionCreativeDeliveryVerifier({ core: f.core, workflows: f.workflows, projects: f.projects, chatText: f.chatText, animation: {} as never })
  const harness = new CreativeHarnessService({ projects: f.projects, ports: f.ports, animation: {} as never, deliveryVerifier: verifier, directory: join(f.f.root, 'goal-chat-audio-adoption'), extensions: new CreativeExtensions({ projects: f.projects, root: join(f.f.root, 'audio-goal-extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }), resolveModel: f.f.notCalled, runtimeExecutable: f.f.notCalled, runtimeCheck: f.f.notCalled })
  cleanup.push(() => harness.close())
  const rootTurnId = 'audio-goal-existing-source-root', text = '保留已经生成的确切语音运行及可读原件，并正式采用到它所属的独立聊天音频消息；人工更换正式选中结果也必须按真实命令核对。', session = await f.projects.session(f.created.sessionId)
  await f.projects.commit(`${rootTurnId}:admit`, {}, [
    { kind: 'operation', id: rootTurnId, projectId: f.created.projectId, expectedRevision: 0, value: { phase: 'running', sessionId: f.created.sessionId, inputId: `${rootTurnId}-input`, text, frozenInput: { nativeGoalTurnId: rootTurnId, nativeGoalText: text, nativeGoalMessageId: `${rootTurnId}-message`, settings: { reviewPolicy: 'automatic' } }, context: [], toolOperationIds: [] } },
    { kind: 'session', id: session.id, projectId: f.created.projectId, expectedRevision: session.revision, value: { ...session.value, messages: [...session.value.messages, { id: `${rootTurnId}-message`, turnId: rootTurnId, role: 'user', text, createdAt: '2026-11-13T00:00:00Z' }] } },
  ], null)
  const source: GoalNativeRef = { kind: 'generation_run', id: run.id }, target: GoalNativeRef = { kind: 'chat_message', id: accepted.messageId, parentId: chat.workspaceItemId }
  const proposal: GoalProposal = { purpose: 'goal_proposal', intent: 'native', slots: [{ id: 'source', kind: 'generation_run', source: 'existing', ref: source }, { id: 'target', kind: 'chat_message', source: 'existing', ref: target }], requirements: [{ id: 'terminal', kind: 'task_terminal', sourceSlot: 'source' }, { id: 'original', kind: 'originals', sourceSlot: 'source', count: 1 }, { id: 'adopted', kind: 'adopted', sourceSlot: 'source', candidateIndex: 0, targetSlot: 'target' }] }
  const scope = (operationId: string) => ({ ...f.created, operationId }), decision = await harness.goals.propose(scope('audio-goal-complete-proposal'), rootTurnId, proposal)
  await harness.goals.answerHuman({ operationId: 'audio-goal-human-confirms-complete-checklist', projectId: f.created.projectId, decisionId: decision.decisionId, expectedRevision: decision.revision, answer: 'confirm_complete_checklist' })
  const goal = (await harness.goals.read(f.created.projectId, rootTurnId))!, context = { ...f.created, rootTurnId, hash: goal.hash }, reader = (harness as unknown as { goalReader: GoalNativeReader }).goalReader
  const selection = (await f.host.queries.getSelection(run.workflowId, run.nodeId))!, original = { id: artifact.id, sha256: digest(bytes), sizeBytes: bytes.length }
  const evaluate = () => harness.goals.evaluateRoot(f.created.projectId, rootTurnId, true)
  const state = () => f.f.database.readAtomicProjection(run.workflowId)
  return { f, harness, verifier, rootTurnId, chat, producerId, accepted, run, artifact, bytes, nativeOriginal, source, target, proposal, scope, goal, context, reader, selection, original, evaluate, state }
}
type Fixture = Awaited<ReturnType<typeof fixture>>
async function run(name: string, action: (f: Fixture) => Promise<void>) {
  const f = await fixture()
  try { await action(f) } catch (error) { await evidence(`${name}-failure-${Date.now()}.json`, { status: 'Failed', boundary, error: String(error), stack: error instanceof Error ? error.stack : undefined, profileDirectory: f.f.f.root, nativeState: await f.state(), operations: await f.f.projects.list('operation', f.f.created.projectId), providerSubmissions: f.f.audioSubmissions }); throw error }
}

describe('production full goal exact adoption in native Chat audio messages', () => {
  it('uses an existing real generation source, its actual native Chat partition and current selection, and attributes a later human pin to its exact claim instead of the producer', async () => run('exact-selection-and-human-pin', async a => {
    expect(a.goal.bindings.source).toMatchObject({ ref: { kind: 'generation_run', id: a.run.id }, sourceOperationId: a.producerId })
    const initial = await a.evaluate(), adopted = await a.reader.adoption(a.context, a.target)
    expect(initial).toMatchObject({ status: 'Passed', complete: true })
    expect(adopted.selections).toEqual([{ sourceOperationId: a.producerId, original: a.original, nativeAdoptionOperationId: a.producerId }])
    const message = (await a.f.chatAudio.message({ workspaceItemId: a.chat.workspaceItemId, messageId: a.accepted.messageId })).message
    expect(message.executionScopeId).toBe(a.run.workflowId); expect(message.id).toBe(a.run.nodeId); expect(message.workspaceItemId).toBe(a.chat.workspaceItemId)
    const humanPinId = 'human-selects-exact-chat-audio-original', pinned = await a.f.chatAudio.pin({ commandId: humanPinId, workspaceItemId: a.chat.workspaceItemId, messageId: a.accepted.messageId, runId: a.run.id, artifactId: a.artifact.id, expectedSelectionRevision: a.selection.revision })
    expect(pinned).toMatchObject({ workflowId: a.run.workflowId, nodeId: a.run.nodeId, policy: 'pinned', runId: a.run.id, artifactId: a.artifact.id })
    const afterPin = await a.reader.adoption(a.context, a.target), completed = await a.evaluate()
    expect(afterPin.selections).toEqual([{ sourceOperationId: a.producerId, original: a.original, nativeAdoptionOperationId: humanPinId }])
    expect(completed).toMatchObject({ status: 'Passed', complete: true })
    const proof = await a.f.ports.getChatAudioSelectionProof!({ workspaceItemId: a.chat.workspaceItemId, messageId: a.accepted.messageId, scope: a.scope('read-native-human-pin-proof') })
    expect(proof.proof?.adoption).toMatchObject({ kind: 'pin', operationId: humanPinId, runId: a.run.id, artifactId: a.artifact.id, eventId: expect.any(String) })
    const beforeStale = await a.state()
    await expect(a.f.chatAudio.pin({ commandId: 'human-stale-cas-refused', workspaceItemId: a.chat.workspaceItemId, messageId: a.accepted.messageId, runId: a.run.id, artifactId: a.artifact.id, expectedSelectionRevision: a.selection.revision })).rejects.toThrow()
    expect(await a.state()).toEqual(beforeStale)
    expect(a.f.audioSubmissions).toHaveLength(1); expect(a.f.submissions).toHaveLength(0); expect(a.f.videoRequests).toHaveLength(0); expect(a.f.f.notCalled).not.toHaveBeenCalled()
    await evidence('exact-selection-and-human-pin.json', { status: 'Passed', boundary, profileDirectory: a.f.f.root, initial, adopted, message, nativeRun: a.run, artifact: a.artifact, original: a.original, pinned, proof, afterPin, completed, providerSubmissions: a.f.audioSubmissions })
  }), 60000)

  it('refuses another actual Chat parent and a missing original human-pin claim without rewriting native state or repeating a provider request', async () => run('owner-and-claim-boundaries', async a => {
    const other = (await a.f.execute('project_create_task', { kind: 'chat', title: 'Other authorized Chat, different native partition' }, 'audio-goal-other-parent')).result as { workspaceItemId: string }, wrongParent = { ...a.target, parentId: other.workspaceItemId }
    const beforeWrongParent = await a.state()
    await expect(a.reader.resolveExisting(a.context, wrongParent)).rejects.toThrow()
    await expect(a.reader.adoption(a.context, wrongParent)).rejects.toThrow()
    expect(await a.state()).toEqual(beforeWrongParent)
    const humanPinId = 'human-pin-before-claim-loss'
    await a.f.chatAudio.pin({ commandId: humanPinId, workspaceItemId: a.chat.workspaceItemId, messageId: a.accepted.messageId, runId: a.run.id, artifactId: a.artifact.id, expectedSelectionRevision: a.selection.revision })
    expect(await a.evaluate()).toMatchObject({ status: 'Passed', complete: true })
    const db = new DatabaseSync(a.f.f.databasePath)
    let claim: unknown
    try { claim = db.prepare('SELECT * FROM command_claims WHERE command_id=?').get(humanPinId); expect(claim).toBeDefined(); expect(db.prepare('DELETE FROM command_claims WHERE command_id=?').run(humanPinId).changes).toBe(1) } finally { db.close() }
    const afterLoss = await a.state(), missingClaim = await a.evaluate()
    expect(missingClaim).toMatchObject({ status: 'Blocked', complete: false }); expect(missingClaim.conditions.find(condition => condition.id === 'adopted')?.status).toBe('Blocked')
    await expect(a.reader.adoption(a.context, a.target)).rejects.toMatchObject({ code: 'generation_selection_proof_invalid' })
    expect(await a.state()).toEqual(afterLoss)
    const stillPinned = await a.f.host.queries.getSelection(a.run.workflowId, a.run.nodeId); expect(stillPinned).toMatchObject({ policy: 'pinned', runId: a.run.id, artifactId: a.artifact.id })
    expect(a.f.audioSubmissions).toHaveLength(1); expect(a.f.submissions).toHaveLength(0); expect(a.f.videoRequests).toHaveLength(0); expect(a.f.f.notCalled).not.toHaveBeenCalled()
    await evidence('owner-and-claim-boundaries.json', { status: 'Passed', boundary, profileDirectory: a.f.f.root, wrongParent, wrongParentRefused: true, humanPinId, removedOriginalClaim: claim, missingClaim, stillPinned, graphAndNativeStateUnchangedByReads: true, providerSubmissions: a.f.audioSubmissions })
  }), 60000)

  it('requires the readable exact audio original and active native message, and returns to the same proven adoption after restoring that original and message', async () => run('original-and-trash-boundaries', async a => {
    expect(await a.evaluate()).toMatchObject({ status: 'Passed', complete: true })
    const held = `${a.nativeOriginal.filePath}.held-by-goal-test`, before = await a.state()
    await rename(a.nativeOriginal.filePath, held)
    let missingOriginal
    try { missingOriginal = await a.evaluate(); expect(missingOriginal.complete).toBe(false); expect(missingOriginal.conditions.find(condition => condition.id === 'original')?.status).not.toBe('Passed'); expect(missingOriginal.conditions.find(condition => condition.id === 'adopted')?.status).not.toBe('Passed') } finally { await rename(held, a.nativeOriginal.filePath) }
    expect(await a.state()).toEqual(before); expect(digest(await readFile(a.nativeOriginal.filePath))).toBe(a.original.sha256)
    const restoredOriginal = await a.evaluate(); expect(restoredOriginal).toMatchObject({ status: 'Passed', complete: true })
    const current = (await a.f.chatAudio.message({ workspaceItemId: a.chat.workspaceItemId, messageId: a.accepted.messageId })).message
    const trashed = await a.f.chatAudio.trash({ operationId: 'native-human-trashes-audio-message', workspaceItemId: a.chat.workspaceItemId, messageId: current.id, expectedRevision: current.revision })
    expect(trashed.deletedAt).toEqual(expect.any(String))
    const trashState = await a.state(), hidden = await a.evaluate()
    expect(hidden.complete).toBe(false); expect(hidden.conditions.find(condition => condition.id === 'adopted')?.status).not.toBe('Passed')
    await expect(a.reader.adoption(a.context, a.target)).rejects.toThrow(); expect(await a.state()).toEqual(trashState)
    const restored = await a.f.chatAudio.trash({ operationId: 'native-human-restores-same-audio-message', workspaceItemId: a.chat.workspaceItemId, messageId: current.id, expectedRevision: trashed.revision, restore: true })
    expect(restored.id).toBe(current.id); expect(restored.deletedAt).toBeUndefined()
    const completed = await a.evaluate(), adopted = await a.reader.adoption(a.context, a.target)
    expect(completed).toMatchObject({ status: 'Passed', complete: true }); expect(adopted.selections).toEqual([{ sourceOperationId: a.producerId, original: a.original, nativeAdoptionOperationId: a.producerId }])
    expect(a.f.audioSubmissions).toHaveLength(1); expect(a.f.submissions).toHaveLength(0); expect(a.f.videoRequests).toHaveLength(0); expect(a.f.f.notCalled).not.toHaveBeenCalled()
    await evidence('original-and-trash-boundaries.json', { status: 'Passed', boundary, profileDirectory: a.f.f.root, missingOriginal, restoredOriginal, trashed, hidden, restored, completed, adopted, original: a.original, providerSubmissions: a.f.audioSubmissions })
  }), 60000)
})
