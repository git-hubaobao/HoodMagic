import { mkdir, mkdtemp, writeFile, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeDecisionService } from './CreativeDecisionService'
import { inspectCreativeLocalOriginal } from './tools/createProductionCreativeDeliveryVerifier'
import { createAnimationContent } from '../../shared/animation/model'
import { createDirectorSceneContent } from '../../shared/workbench/directorDefaults'
import { CreativeGoalContracts } from './CreativeGoalContracts'
import { createProductionCreativeGoalReader } from './createProductionCreativeGoalReader'
import { CreativeObservationReviews } from './CreativeObservationReviews'
import { creativeFingerprint } from './CreativeStore'
import { parseCreativeGoalProposal } from './CreativeGoalProposalContract'
import type { GoalAdoptionSnapshot, GoalDeliverySnapshot, GoalNativeReader, GoalNativeRef, GoalNativeSnapshot, GoalObservationSnapshot, GoalProposal, GoalReadContext, GoalRef, GoalRequirement, GoalSlot, GoalSlotBinding } from './CreativeGoalTypes'

// These are deterministic Main reader fixtures. SQLite / the goal service /
// confirmation/CAS/restart are real; no model, provider or packaged UI is run.
const repositories: SqliteGenerationRepository[] = []
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(repositories.splice(0).map(repository => repository.close())) })
const refKey = (ref: GoalNativeRef) => `${ref.kind}:${ref.parentId ?? ''}:${ref.id}`
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const fixtureOriginalBytes = Buffer.from('real fixture original one')
const original = { id: 'artifact-one', sha256: sha(fixtureOriginalBytes.toString()), sizeBytes: fixtureOriginalBytes.byteLength }
const originalTwo = { id: 'artifact-two', sha256: sha('real fixture original two'), sizeBytes: Buffer.byteLength('real fixture original two') }
class FixtureReader implements GoalNativeReader {
  snapshots = new Map<string, GoalNativeSnapshot>()
  sources = new Map<string, GoalDeliverySnapshot>()
  existing = new Map<string, GoalSlotBinding>()
  selections = new Map<string, GoalAdoptionSnapshot>()
  observationRecords: GoalObservationSnapshot[] = []
  creations = new Map<string, Readonly<{ sourceOperationId: string; rootTurnId: string; refs: readonly GoalNativeRef[] }>>()
  versionOverrides = new Map<string, string>()
  originalPaths = new Map<string, Readonly<{ id: string; path: string; sha256: string; root: string }>>()
  afterVersions?: () => Promise<void>
  readCount = 0
  add(ref: GoalNativeRef, snapshot?: GoalNativeSnapshot, sourceOperationId?: string) {
    this.existing.set(refKey(ref), { ref, ...(sourceOperationId ? { sourceOperationId } : {}) })
    if (snapshot) this.snapshots.set(refKey(ref), snapshot)
  }
  async resolveExisting(_c: GoalReadContext, ref: GoalNativeRef) {
    const bound = this.existing.get(refKey(ref)); if (!bound) throw new Error('not granted')
    return structuredClone(bound)
  }
  async created(_c: GoalReadContext, operationId: string) { const found = this.creations.get(operationId); if (!found) throw new Error('not a native create'); return structuredClone(found) }
  async read(_c: GoalReadContext, ref: GoalNativeRef) { this.readCount++; const found = this.snapshots.get(refKey(ref)); if (!found) throw new Error('native unavailable'); return structuredClone(found) }
  async delivery(_c: GoalReadContext, binding: GoalSlotBinding) {
    this.readCount++; const found = this.sources.get(binding.sourceOperationId!); if (!found) throw new Error('source unavailable')
    const file = this.originalPaths.get(binding.sourceOperationId!)
    if (file && found.proofs.every(proof => proof.state === 'completed')) {
      try {
        const verified = await inspectCreativeLocalOriginal(file.id, file.path, { roots: [file.root], sha256: file.sha256 })
        return { ...structuredClone(found), proofs: [{ ...found.proofs[0]!, originals: [verified] }] }
      } catch { return { ...structuredClone(found), proofs: [{ ref: found.proofs[0]!.ref, state: 'unavailable' as const, reason: 'Actual fixture original missing or corrupt' }] } }
    }
    return structuredClone(found)
  }
  async adoption(_c: GoalReadContext, ref: GoalNativeRef) { this.readCount++; return structuredClone(this.selections.get(refKey(ref)) ?? { targetRef: ref, token: 'unadopted-1', selections: [] }) }
  async observations(_c: GoalReadContext, operationId: string) { return structuredClone(this.observationRecords.filter(o => o.sourceOperationId === operationId)) }
  async versions(_c: GoalReadContext, reads: readonly { key: string; token: string }[]) {
    await this.afterVersions?.()
    return Object.fromEntries(reads.map(read => [read.key, this.versionOverrides.get(read.key) ?? read.token]))
  }
}
const existing = (id: string, ref: GoalNativeRef): GoalSlot => ({ id, kind: ref.kind, source: 'existing', ref })
const native = (slots: readonly GoalSlot[], requirements: readonly GoalRequirement[]): GoalProposal => ({ purpose: 'goal_proposal', intent: 'native', slots, requirements })
const discussion: GoalProposal = { purpose: 'goal_proposal', intent: 'discussion', slots: [], requirements: [] }
async function setup(text = '请制作准确内容并采用到指定目标。', toolTarget?: GoalNativeRef) {
  const parent = resolve('../../tmp/native-goal-contracts/profiles'); await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'profile-')), database = join(directory, 'generation.sqlite'), repository = new SqliteGenerationRepository(database); repositories.push(repository)
  const data = new VideoToolDataStore(join(directory, 'data.json')), projects = new CreativeProjectService(repository, data)
  const created = await projects.createProject({ operationId: 'new-project', title: 'Goal contracts', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const rootTurnId = 'original-user-turn', session = await projects.session(created.sessionId)
  // Exactly the admitted Main input and original user message; NEVER seed an
  // approved/confirmed goal or answeredBy marker in a fixture.
  await projects.commit('admit-original-user-turn', { text }, [
    { kind: 'operation', id: rootTurnId, projectId: created.projectId, expectedRevision: 0, value: { phase: 'running', sessionId: created.sessionId, text, inputId: 'native-input-one', frozenInput: { ...(toolTarget ? { toolTarget } : {}), settings: { modelId: 'fixture-model' }, nativeGoalTurnId: rootTurnId, nativeGoalText: text, nativeGoalMessageId: 'user-message-one' }, toolOperationIds: [] } },
    { kind: 'session', id: session.id, projectId: created.projectId, expectedRevision: session.revision, value: { ...session.value, messages: [{ id: 'user-message-one', role: 'user', turnId: rootTurnId, text, createdAt: new Date().toISOString() }] } },
  ], null)
  const reader = new FixtureReader(), service = new CreativeGoalContracts(projects, reader), scope = { ...created, operationId: 'propose-goal' }
  return { directory, database, repository, data, projects, reader, service, scope, rootTurnId, text, created }
}
async function confirm(f: Awaited<ReturnType<typeof setup>>, proposal: GoalProposal) {
  const d = await f.service.propose(f.scope, f.rootTurnId, proposal)
  await f.service.answerHuman({ operationId: 'human-confirms-complete-goal', projectId: f.created.projectId, decisionId: d.decisionId, expectedRevision: d.revision, answer: 'confirm_complete_checklist' })
  const c = (await f.service.read(f.created.projectId, f.rootTurnId))!
  return { d, c, ref: { rootTurnId: c.rootTurnId, hash: c.hash, generation: c.generation } satisfies GoalRef }
}
async function sourceFixture(f: Awaited<ReturnType<typeof setup>>) {
  const sourceRef = { kind: 'generation_run' as const, id: 'native-run-one' }, targetRef = { kind: 'canvas_node' as const, id: 'native-target-node', parentId: 'native-target-workflow' }
  f.reader.add(sourceRef, undefined, 'produce-one'); f.reader.add(targetRef)
  f.reader.sources.set('produce-one', { token: 'native-source-1', sourceOperationId: 'produce-one', sourceRef, nativeStates: [{ ref: sourceRef, state: 'succeeded' }], proofs: [{ ref: sourceRef, state: 'completed', originals: [original] }] })
  const path = join(f.directory, 'original-one.bin'); await writeFile(path, fixtureOriginalBytes)
  f.reader.originalPaths.set('produce-one', { id: original.id, path, sha256: original.sha256, root: f.directory })
  const proposal = native([existing('source', sourceRef), existing('destination', targetRef)], [
    { id: 'terminal', kind: 'task_terminal', sourceSlot: 'source' },
    { id: 'originals', kind: 'originals', sourceSlot: 'source', count: 1 },
    { id: 'adoption', kind: 'adopted', sourceSlot: 'source', candidateIndex: 0, targetSlot: 'destination' },
  ])
  return { sourceRef, targetRef, proposal }
}
function canvasFixture(f: Awaited<ReturnType<typeof setup>>) {
  const workflow: WorkflowDocument = { ...createPrimaryWorkflow('native-canvas-owner'), revision: 1, nodes: [
    { id: 'prompt-real-id', type: 'prompt', position: { x: 0, y: 0 }, data: { label: 'Prompt', text: 'A red tree' } },
    { id: 'reference-real-id', type: 'image_asset', position: { x: 0, y: 100 }, data: { assetId: 'reference-asset-id', assetUrl: '', name: 'Reference', status: 'Active', namespace: 'hoodmagic' } },
    { id: 'generate-real-id', type: 'image_generation', position: { x: 300, y: 0 }, data: { label: 'Generate', providerProfileId: 'fixture-profile', modelConfigId: 'fixture-image-model', prompt: '', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1, functionMode: 'generate' } },
  ], edges: [
    { id: 'edge-real-1', sourceNodeId: 'prompt-real-id', sourceHandle: 'text', targetNodeId: 'generate-real-id', targetHandle: 'prompt', order: 0 },
    { id: 'edge-real-2', sourceNodeId: 'reference-real-id', sourceHandle: 'image', targetNodeId: 'generate-real-id', targetHandle: 'referenceImages', order: 0 },
  ] }
  const ref = { kind: 'workflow' as const, id: workflow.id, revision: 1 }
  f.reader.add(ref, { kind: 'canvas', ref, token: 'canvas-1', value: workflow })
  const r: GoalRequirement = { id: 'connected-img2img', kind: 'canvas_graph', targetSlot: 'canvas', exact: true,
    nodes: [{ key: 'text', type: 'prompt', data: { text: 'A red tree' } }, { key: 'reference', type: 'image_asset', data: { assetId: 'reference-asset-id' } }, { key: 'generate', type: 'image_generation', data: { modelConfigId: 'fixture-image-model', functionMode: 'generate', count: 1 } }],
    edges: [{ source: 'text', sourceHandle: 'text', target: 'generate', targetHandle: 'prompt', order: 0 }, { source: 'reference', sourceHandle: 'image', target: 'generate', targetHandle: 'referenceImages', order: 0 }] }
  return { workflow, ref, r, proposal: native([existing('canvas', ref)], [r]) }
}

describe('Main-owned complete goal contracts (deterministic reader + real SQLite)', () => {
  it('checks a new Type layer against the frozen image without requiring a document CREATE', async () => {
    const ref = { kind: 'photocraft' as const, id: 'open-image', revision: 1 }
    const f = await setup('在当前图片增加深蓝色可编辑文字，保留背景。', ref)
    const title = { id: 3, kind: 'Type', name: '雨夜站台', text: '雨夜站台', size: 64, visible: true, opacity: 1, color: '#14285a' }
    const background = { id: 2, kind: 'Pixel', name: 'Background', visible: true, opacity: 1 }
    const saved = { ...ref, revision: 2 }
    const value = { ...saved, title: '站台', width: 480, height: 320, layers: [title, background] }
    f.reader.add(ref, { kind: 'photocraft', ref: saved, token: 'saved', action: 'text', value })
    const proposal = native([{ id: 'doc', kind: 'photocraft', source: 'created' }], [
      { id: 'type', kind: 'photocraft_structure', targetSlot: 'doc', width: 480, height: 320, lastEdit: 'text',
        layers: [{ kind: 'Type', text: title.text, size: 64, color: '#14285A' }, { id: 2 }] },
    ])
    for (const other of [{ ...ref, id: 'foreign' }, saved]) {
      await expect(f.service.propose(f.scope, f.rootTurnId, native([existing('doc', other)], proposal.requirements)))
        .rejects.toMatchObject({ code: 'creative_goal_existing_identity_changed' })
    }
    const { c } = await confirm(f, proposal)
    expect(c.proposal.slots).toEqual([existing('doc', ref)])
    expect(c.bindings.doc).toEqual({ ref })
    expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(true)
    title.color = '#000000'
    expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(false)
  })

  it('keeps no-tool missed work unresolved, while explicit confirmed discussion creates no native object', async () => {
    const f = await setup('先讨论图生图的创作方向。')
    expect(await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).toMatchObject({ goal: 'unresolved', status: 'Blocked', complete: false })
    const d = await f.service.propose(f.scope, f.rootTurnId, discussion)
    expect(d.question).toContain(f.text); expect(d.question).toContain(sha(f.text)); expect(d.choices.map(c => c.id)).toEqual(['confirm_complete_checklist', 'revise_complete_checklist'])
    await expect(f.service.answerHuman({ operationId: 'plain-yes', projectId: f.created.projectId, decisionId: d.decisionId, expectedRevision: 1, answer: 'yes' })).rejects.toThrow('exact offered')
    expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(false)
    await f.service.answerHuman({ operationId: 'actual-human-answer', projectId: f.created.projectId, decisionId: d.decisionId, expectedRevision: 1, answer: 'confirm_complete_checklist' })
    expect(await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).toMatchObject({ goal: 'discussion', status: 'Passed', complete: true })
    expect(await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, false)).toMatchObject({ status: 'Blocked', complete: false, code: 'reply_not_ended' })
    expect(f.reader.readCount).toBe(0); expect((await f.projects.list('task', f.created.projectId))).toHaveLength(0)
  })
  it('rejects model authority, unknown fields and reuse of any generic human decision', async () => {
    const f = await setup()
    for (const extra of [{ approved: true }, { answeredBy: 'human' }, { rootTurnId: f.rootTurnId }, { goalHash: 'fake' }, { confirmation: { source: 'human' } }]) await expect(f.service.propose(f.scope, f.rootTurnId, { ...discussion, ...extra })).rejects.toThrow()
    const generic = await new CreativeDecisionService(f.projects).request({ ...f.scope, operationId: 'generic-question' }, { question: 'Continue?', choices: [{ id: 'confirm_complete_checklist', label: 'Yes' }, { id: 'other', label: 'No' }] })
    await expect(f.service.answerHuman({ operationId: 'generic-answer-cannot-confirm', projectId: f.created.projectId, decisionId: generic.decisionId, expectedRevision: 1, answer: 'confirm_complete_checklist' })).rejects.toThrow('generic answers never qualify')
    await expect(f.service.propose({ ...f.scope, workItemId: 'worker' }, f.rootTurnId, discussion)).rejects.toThrow('worker')
    expect((await f.service.read(f.created.projectId, f.rootTurnId))).toBeUndefined()
  })
  it('rejects an unsupported human observation goal before persisting a decision, goal or operation', async () => {
    const f = await setup(), fixture = await sourceFixture(f)
    const before = await f.projects.get('operation', f.rootTurnId)
    const requirements = [{ id: 'observe-human', kind: 'observed', sourceSlot: 'source', candidateIndex: 0, modality: 'image', review: 'human' }]
    await expect(f.service.propose(f.scope, f.rootTurnId, { ...fixture.proposal, requirements })).rejects.toMatchObject({ outcome: 'not_executed' })
    expect(await f.projects.get('operation', f.rootTurnId)).toEqual(before)
    expect(await f.projects.list('document', f.created.projectId)).toHaveLength(0)
    expect(await f.projects.get('operation', f.scope.operationId)).toBeUndefined()
    expect(await f.service.read(f.created.projectId, f.rootTurnId)).toBeUndefined()
    // Ordinary human decisions/approval policy remain separate from a claim
    // that a human reviewed frozen media under an unimplemented proof route.
    expect(() => parseCreativeGoalProposal({ ...fixture.proposal, requirements: [{ ...requirements[0], review: 'model' }] })).not.toThrow()
  })
  it('commits the exact human answer and root goal atomically, replays lost acknowledgments and survives SQLite reopen', async () => {
    const f = await setup('讨论，不制作。原文末尾必须保留。'), commit = f.projects.commit.bind(f.projects)
    vi.spyOn(f.projects, 'commit').mockImplementationOnce(async (...args) => { await commit(...args); throw new Error('request ack lost') })
    await expect(f.service.propose(f.scope, f.rootTurnId, discussion)).rejects.toThrow('request ack lost')
    const d = await f.service.propose(f.scope, f.rootTurnId, discussion), answer = { operationId: 'human-answer', projectId: f.created.projectId, decisionId: d.decisionId, expectedRevision: 1, answer: 'confirm_complete_checklist' }
    await expect(f.service.answerHuman({ ...answer, expectedRevision: 9 })).rejects.toThrow('changed')
    expect((await f.service.read(f.created.projectId, f.rootTurnId))!.status).toBe('pending_confirmation')
    vi.spyOn(f.projects, 'commit').mockImplementationOnce(async (...args) => { await commit(...args); throw new Error('answer ack lost') })
    await expect(f.service.answerHuman(answer)).rejects.toThrow('answer ack lost')
    const saved = await f.service.answerHuman(answer); expect(saved.revision).toBe(2)
    await f.repository.close(); const reopened = new SqliteGenerationRepository(f.database); repositories.push(reopened)
    const projects = new CreativeProjectService(reopened, f.data), service = new CreativeGoalContracts(projects, f.reader)
    expect(await service.answerHuman(answer)).toEqual(saved)
    expect(await service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).toMatchObject({ complete: true, goal: 'discussion' })
    expect((await projects.snapshot(f.created.projectId)).events.filter(e => e.type === 'goal_complete_checklist_answered')).toHaveLength(1)
    expect((await projects.list('document', f.created.projectId))).toHaveLength(1)
  })
  it('ANDs native terminal, original and exact current adoption; wrong source candidate/destination cannot borrow credit', async () => {
    const f = await setup(), fixture = await sourceFixture(f); await confirm(f, fixture.proposal)
    let result = await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)
    expect(result.complete).toBe(false); expect(result.conditions.map(c => [c.id, c.status])).toEqual([['terminal', 'Passed'], ['originals', 'Passed'], ['adoption', 'Failed']])
    f.reader.selections.set(refKey(fixture.targetRef), { token: 'adopted-1', targetRef: fixture.targetRef, selections: [{ sourceOperationId: 'produce-one', original: originalTwo, nativeAdoptionOperationId: 'native-adoption-real' }] })
    expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(false)
    f.reader.selections.set(refKey(fixture.targetRef), { token: 'adopted-2', targetRef: fixture.targetRef, selections: [{ sourceOperationId: 'foreign-produce', original, nativeAdoptionOperationId: 'native-adoption-real' }] })
    expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(false)
    f.reader.selections.set(refKey(fixture.targetRef), { token: 'adopted-3', targetRef: { ...fixture.targetRef, parentId: 'wrong-workflow' }, selections: [{ sourceOperationId: 'produce-one', original, nativeAdoptionOperationId: 'native-adoption-real' }] })
    expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).conditions.at(-1)?.code).toBe('adoption_target_identity_mismatch')
    f.reader.selections.set(refKey(fixture.targetRef), { token: 'adopted-4', targetRef: fixture.targetRef, selections: [{ sourceOperationId: 'produce-one', original, nativeAdoptionOperationId: 'native-adoption-real' }] })
    result = await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true); expect(result.complete).toBe(true)
    // Human unbind after a success must be observed on the next assessment.
    f.reader.selections.delete(refKey(fixture.targetRef)); expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(false)
  })
  it('records a succeeded native task separately from missing originals and preserves unknown rather than retrying', async () => {
    const f = await setup(), fixture = await sourceFixture(f); await confirm(f, fixture.proposal)
    const source = f.reader.sources.get('produce-one')!
    await unlink(join(f.directory, 'original-one.bin'))
    const result = await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)
    expect(result.conditions.find(r => r.id === 'terminal')!.status).toBe('Passed'); expect(result.conditions.find(r => r.id === 'originals')!.status).toBe('Failed')
    f.reader.sources.set('produce-one', { ...source, nativeStates: [{ ref: fixture.sourceRef, state: 'outcome_unknown' }], proofs: [{ ref: fixture.sourceRef, state: 'outcome_unknown' }] })
    const unknown = await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)
    expect(unknown.complete).toBe(false); expect(unknown.conditions.every(c => c.status === 'Blocked')).toBe(true)
    expect((await f.projects.list('operation', f.created.projectId)).filter(o => o.id.startsWith('produce-'))).toHaveLength(0)
  })
  it('requires the actual connected editable img2img graph; empty or partial graph and masked mode cannot pass', async () => {
    const f = await setup(), fixture = canvasFixture(f); await confirm(f, fixture.proposal)
    expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(true)
    f.reader.snapshots.set(refKey(fixture.ref), { kind: 'canvas', ref: fixture.ref, token: 'canvas-2', value: { ...fixture.workflow, edges: fixture.workflow.edges.slice(0, 1) } })
    expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(false)
    const masked = structuredClone(fixture.workflow); const node = masked.nodes.find(n => n.type === 'image_generation')!; if (node.type === 'image_generation') node.data.functionMode = 'image_editor'
    f.reader.snapshots.set(refKey(fixture.ref), { kind: 'canvas', ref: fixture.ref, token: 'canvas-3', value: masked })
    expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(false)
    f.reader.snapshots.set(refKey(fixture.ref), { kind: 'canvas', ref: fixture.ref, token: 'canvas-4', value: { ...fixture.workflow, nodes: [], edges: [] } })
    expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(false)
    const incompleteMask = structuredClone(fixture.proposal); if (incompleteMask.requirements[0]?.kind === 'canvas_graph') (incompleteMask.requirements[0].nodes[2]!.data as { functionMode: string }).functionMode = 'image_editor'
    expect(() => parseCreativeGoalProposal(incompleteMask)).toThrow('separate image/mask')
  })
  it('does not let one successful worker satisfy the full root or an unassigned follow-up', async () => {
    const f = await setup(), one = { kind: 'chat_message' as const, id: 'one', parentId: 'chat-one' }, two = { kind: 'chat_message' as const, id: 'two', parentId: 'chat-one' }
    f.reader.add(one, { kind: 'text', ref: one, token: 'text-one-1', text: 'First exact result' }); f.reader.add(two, { kind: 'text', ref: two, token: 'text-two-1', text: 'Missing second result' })
    const confirmed = await confirm(f, native([existing('one', one), existing('two', two)], [{ id: 'first', kind: 'text_exact', targetSlot: 'one', text: 'First exact result' }, { id: 'second', kind: 'text_exact', targetSlot: 'two', text: 'Second exact result' }]))
    await f.projects.commit('admitted-work', {}, [{ kind: 'work', id: 'worker-one', projectId: f.created.projectId, expectedRevision: 0, value: { sessionId: f.created.sessionId, state: 'running' } }], null)
    await f.service.assign({ ...f.scope, operationId: 'assign-first' }, confirmed.ref, 'worker-one', ['first'], 1)
    expect((await f.service.evaluateWork(f.created.projectId, 'worker-one', true)).complete).toBe(true)
    const root = await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)
    expect(root.complete).toBe(false); expect(root.conditions).toHaveLength(2)
    await expect(f.service.requireScope(f.created.projectId, { ...confirmed.ref, requirementIds: ['new-unrequested-upload'] })).rejects.toThrow('exact authorized')
    await expect(f.service.requireScope(f.created.projectId, { ...confirmed.ref, hash: sha('different objective'), requirementIds: ['first'] })).rejects.toThrow('exact version')
  })
  it('reads exact native Storyboard grid and cell content, including a later human cell edit', async () => {
    const f = await setup(), created = await f.repository.workbench({ type: 'createStoryboardBook', input: { commandId: 'native-goal-storyboard', title: 'Actual native storyboard' } })
    const column = created.columns.find(column => column.kind === 'text')!, cell = created.cells.find(cell => cell.columnId === column.columnId)!
    await f.repository.workbench({ type: 'applyStoryboardCommand', input: { commandId: 'native-exact-text', clientId: 'goal-test-human', bookId: created.book.bookId, guard: { cells: [{ cellId: cell.cellId, expectedValueRevision: cell.valueRevision }] }, operation: { kind: 'setCellValue', cellId: cell.cellId, value: { kind: 'text', text: 'Exact first shot dialogue.' } } } })
    const document = await f.repository.workbench({ type: 'getStoryboardBook', input: { bookId: created.book.bookId } }), ref = { kind: 'storyboard' as const, id: document.book.bookId, revision: document.book.revision }
    const requirement: GoalRequirement = { id: 'native-grid', kind: 'storyboard_grid', targetSlot: 'book', rowCount: document.rows.length, columns: document.columns.map(column => ({ kind: column.kind, bindingKind: column.binding.kind, ...('role' in column.binding ? { bindingRole: column.binding.role } : 'parameterKey' in column.binding ? { bindingRole: column.binding.parameterKey } : {}) })), cells: [{ row: document.rows.findIndex(row => row.rowId === cell.rowId), column: document.columns.findIndex(column => column.columnId === cell.columnId), valueKind: 'text', text: 'Exact first shot dialogue.' }] }
    f.reader.add(ref, { kind: 'storyboard', ref, token: 'storyboard-native-1', value: document })
    await confirm(f, native([existing('book', ref)], [requirement])); expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(true)
    const savedCell = document.cells.find(candidate => candidate.cellId === cell.cellId)!
    await f.repository.workbench({ type: 'applyStoryboardCommand', input: { commandId: 'human-edits-native-text', clientId: 'goal-test-human', bookId: document.book.bookId, guard: { cells: [{ cellId: cell.cellId, expectedValueRevision: savedCell.valueRevision }] }, operation: { kind: 'setCellValue', cellId: cell.cellId, value: { kind: 'text', text: 'Human revised dialogue.' } } } })
    const edited = await f.repository.workbench({ type: 'getStoryboardBook', input: { bookId: created.book.bookId } })
    f.reader.snapshots.set(refKey(ref), { kind: 'storyboard', ref, token: 'storyboard-native-2', value: edited })
    expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(false)
  })
  it('rejects an entire human revocation when a new assigned work appears after its collection read', async () => {
    const f = await setup(), fixture = canvasFixture(f), goal = await confirm(f, fixture.proposal), commit = f.projects.commit.bind(f.projects)
    const scope = { ...goal.ref, requirementIds: ['connected-img2img'] }
    vi.spyOn(f.projects, 'commit').mockImplementationOnce(async (...args) => {
      await commit('concurrent-new-worker', {}, [{ kind: 'work', id: 'phantom-work', projectId: f.created.projectId, expectedRevision: 0, value: { sessionId: f.created.sessionId, state: 'running', goalScope: scope } }], null)
      return commit(...args)
    })
    await expect(f.service.reviseHuman({ operationId: 'revoke-racing-worker', projectId: f.created.projectId, decisionId: goal.d.decisionId, expectedRevision: 2, answer: 'revise_complete_checklist' })).rejects.toMatchObject({ code: 'revision_conflict' })
    expect((await f.service.read(f.created.projectId, f.rootTurnId))!.status).toBe('confirmed')
    expect((await f.projects.get('document', goal.d.decisionId))!.revision).toBe(2)
    expect((await f.projects.get('work', 'phantom-work'))!.value.state).toBe('running')
    await f.service.reviseHuman({ operationId: 'revoke-after-reread', projectId: f.created.projectId, decisionId: goal.d.decisionId, expectedRevision: 2, answer: 'revise_complete_checklist' })
    expect((await f.projects.get('work', 'phantom-work'))!.value).toMatchObject({ state: 'waiting_user', reviewRequired: true })
  })
  it('binds a future slot only from a matching durable Main create identity and never replaces it with another operation', async () => {
    const f = await setup(), goal = await confirm(f, native([{ id: 'new-text', kind: 'chat_message', source: 'created' }], [{ id: 'body', kind: 'text_exact', targetSlot: 'new-text', text: 'Expected native text' }]))
    expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).conditions[0]?.code).toBe('goal_slot_unbound:new-text')
    const ref = { kind: 'chat_message' as const, id: 'main-created-text', parentId: 'native-chat' }, sourceOperationId = 'native-text-create'
    const sourceScope = { ...f.scope, operationId: sourceOperationId }
    await f.projects.commit('native-create-receipt', {}, [{ kind: 'operation', id: sourceOperationId, projectId: f.created.projectId, expectedRevision: 0, value: { tool: 'chat_text_write', scope: sourceScope, phase: 'completed', receipt: { operationId: sourceOperationId, artifacts: [ref] } } }], null)
    f.reader.creations.set(sourceOperationId, { sourceOperationId, rootTurnId: f.rootTurnId, refs: [ref] }); f.reader.add(ref, { kind: 'text', ref, token: 'created-text-1', text: 'Expected native text' })
    await f.service.bindCreated({ ...f.scope, operationId: 'bind-real' }, goal.ref, 'new-text', sourceOperationId, 0)
    expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(true)
    f.reader.creations.set('foreign-create', { sourceOperationId: 'foreign-create', rootTurnId: 'different-turn', refs: [{ ...ref, id: 'wrong-replacement' }] })
    await expect(f.service.bindCreated({ ...f.scope, operationId: 'bind-foreign' }, goal.ref, 'new-text', 'foreign-create', 0)).rejects.toMatchObject({ code: 'creative_goal_creation_unproven' })
    expect((await f.service.read(f.created.projectId, f.rootTurnId))!.bindings['new-text']!.ref.id).toBe(ref.id)
  })
  it('binds multiple future slots of the same kind only by their exact creation ordinals and never replaces a binding', async () => {
    const f = await setup(), first = { kind: 'chat_message' as const, id: 'exact-created-first', parentId: 'native-chat' }, second = { kind: 'chat_message' as const, id: 'exact-created-second', parentId: 'native-chat' }, replacement = { kind: 'chat_message' as const, id: 'different-created-first', parentId: 'native-chat' }
    const goal = await confirm(f, native([{ id: 'first-slot', kind: 'chat_message', source: 'created' }, { id: 'second-slot', kind: 'chat_message', source: 'created' }], [{ id: 'first-body', kind: 'text_exact', targetSlot: 'first-slot', text: 'First exact body' }, { id: 'second-body', kind: 'text_exact', targetSlot: 'second-slot', text: 'Second exact body' }]))
    for (const [ref, text] of [[first, 'First exact body'], [second, 'Second exact body'], [replacement, 'Replacement body']] as const) f.reader.add(ref, { kind: 'text', ref, token: ref.id, text })
    for (const [operationId, refs] of [['create-two-original-texts', [first, second]], ['another-real-create', [replacement]]] as const) {
      await f.projects.commit(`${operationId}:native-journal`, {}, [{ kind: 'operation', id: operationId, projectId: f.created.projectId, expectedRevision: 0, value: { tool: 'chat_text_write', scope: { ...f.scope, operationId }, phase: 'completed', receipt: { operationId, artifacts: refs } } }], null)
      f.reader.creations.set(operationId, { sourceOperationId: operationId, rootTurnId: f.rootTurnId, refs })
    }
    await expect(f.service.bindCreated({ ...f.scope, operationId: 'wrong-positive-ordinal' }, goal.ref, 'first-slot', 'create-two-original-texts', 2)).rejects.toMatchObject({ code: 'creative_goal_creation_unproven' })
    await expect(f.service.bindCreated({ ...f.scope, operationId: 'negative-ordinal' }, goal.ref, 'first-slot', 'create-two-original-texts', -1)).rejects.toMatchObject({ code: 'creative_goal_binding_invalid' })
    expect((await f.service.read(f.created.projectId, f.rootTurnId))!.bindings).toEqual({})
    await f.service.bindCreated({ ...f.scope, operationId: 'bind-second-exactly' }, goal.ref, 'second-slot', 'create-two-original-texts', 1)
    await f.service.bindCreated({ ...f.scope, operationId: 'bind-first-exactly' }, goal.ref, 'first-slot', 'create-two-original-texts', 0)
    expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(true)
    await expect(f.service.bindCreated({ ...f.scope, operationId: 'replace-first-with-another-create' }, goal.ref, 'first-slot', 'another-real-create', 0)).rejects.toMatchObject({ code: 'creative_goal_slot_already_bound' })
    expect((await f.service.read(f.created.projectId, f.rootTurnId))!.bindings['first-slot']).toEqual({ ref: first, sourceOperationId: 'create-two-original-texts', creationOrdinal: 0 })
  })
  it('confines a worker creation selector to its assigned slots and original own CREATE while the primary can integrate children', async () => {
    const f = await setup(), first = { kind: 'chat_message' as const, id: 'own-worker-created-text', parentId: 'native-chat' }, second = { kind: 'chat_message' as const, id: 'other-worker-created-text', parentId: 'native-chat' }
    const goal = await confirm(f, native([{ id: 'first-slot', kind: 'chat_message', source: 'created' }, { id: 'second-slot', kind: 'chat_message', source: 'created' }], [{ id: 'first-body', kind: 'text_exact', targetSlot: 'first-slot', text: 'First body' }, { id: 'second-body', kind: 'text_exact', targetSlot: 'second-slot', text: 'Second body' }]))
    await f.projects.commit('admit-first-worker', {}, [{ kind: 'work', id: 'worker-one', projectId: f.created.projectId, expectedRevision: 0, value: { sessionId: f.created.sessionId, state: 'running', goalScope: { ...goal.ref, requirementIds: ['first-body'] } } }], null)
    for (const [operationId, workItemId, ref, text] of [['first-worker-create', 'worker-one', first, 'First body'], ['other-worker-create', 'worker-two', second, 'Second body']] as const) {
      await f.projects.commit(`${operationId}:native-journal`, {}, [{ kind: 'operation', id: operationId, projectId: f.created.projectId, expectedRevision: 0, value: { tool: 'chat_text_write', scope: { ...f.scope, operationId, workItemId }, phase: 'completed', receipt: { operationId, artifacts: [ref] } } }], null)
      f.reader.creations.set(operationId, { sourceOperationId: operationId, rootTurnId: f.rootTurnId, refs: [ref] }); f.reader.add(ref, { kind: 'text', ref, token: ref.id, text })
    }
    const workerScope = { ...f.scope, workItemId: 'worker-one' }
    await expect(f.service.bindCreated({ ...workerScope, operationId: 'worker-cannot-bind-outside-slot' }, goal.ref, 'second-slot', 'first-worker-create', 0)).rejects.toMatchObject({ code: 'creative_goal_assignment_expansion' })
    await expect(f.service.bindCreated({ ...workerScope, operationId: 'worker-cannot-borrow-other-create' }, goal.ref, 'first-slot', 'other-worker-create', 0)).rejects.toMatchObject({ code: 'creative_goal_creation_unproven' })
    expect((await f.service.read(f.created.projectId, f.rootTurnId))!.bindings).toEqual({})
    await f.service.bindCreated({ ...workerScope, operationId: 'worker-binds-own-assigned-slot' }, goal.ref, 'first-slot', 'first-worker-create', 0)
    await f.service.bindCreated({ ...f.scope, operationId: 'primary-integrates-second-child' }, goal.ref, 'second-slot', 'other-worker-create', 0)
    expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(true)
  })
  it('rejects a worker binding when its persisted assignment is revoked after reader validation but before the binding CAS', async () => {
    const f = await setup(), ref = { kind: 'chat_message' as const, id: 'cas-worker-created-text', parentId: 'native-chat' }, sourceOperationId = 'worker-created-before-cas'
    const goal = await confirm(f, native([{ id: 'future', kind: 'chat_message', source: 'created' }], [{ id: 'body', kind: 'text_exact', targetSlot: 'future', text: 'Exact body' }]))
    await f.projects.commit('admit-binding-worker-and-source', {}, [
      { kind: 'work', id: 'binding-worker', projectId: f.created.projectId, expectedRevision: 0, value: { sessionId: f.created.sessionId, state: 'running', goalScope: { ...goal.ref, requirementIds: ['body'] } } },
      { kind: 'operation', id: sourceOperationId, projectId: f.created.projectId, expectedRevision: 0, value: { tool: 'chat_text_write', scope: { ...f.scope, operationId: sourceOperationId, workItemId: 'binding-worker' }, phase: 'completed', receipt: { operationId: sourceOperationId, artifacts: [ref] } } },
    ], null)
    f.reader.creations.set(sourceOperationId, { sourceOperationId, rootTurnId: f.rootTurnId, refs: [ref] }); f.reader.add(ref, { kind: 'text', ref, token: 'saved-created-body', text: 'Exact body' })
    const commit = f.projects.commit.bind(f.projects); let revoked = false
    const intercept = vi.spyOn(f.projects, 'commit').mockImplementation(async (...args) => {
      if (!revoked && args[0] === 'bind-worker-cas') {
        revoked = true; const work = (await f.projects.get('work', 'binding-worker'))!
        await commit('human-revokes-worker-during-bind', {}, [{ kind: 'work', id: work.id, projectId: f.created.projectId, expectedRevision: work.revision, value: { ...work.value, state: 'waiting_user', reviewRequired: true } }], null)
      }
      return commit(...args)
    })
    await expect(f.service.bindCreated({ ...f.scope, operationId: 'bind-worker-cas', workItemId: 'binding-worker' }, goal.ref, 'future', sourceOperationId, 0)).rejects.toMatchObject({ code: 'revision_conflict' }); intercept.mockRestore()
    expect(revoked).toBe(true); expect((await f.service.read(f.created.projectId, f.rootTurnId))!.bindings).toEqual({})
  })
  it('never binds a claimed created identity while the native authorization or save reader cannot resolve it', async () => {
    const f = await setup(), ref = { kind: 'chat_message' as const, id: 'unsaved-or-ungranted-created-text', parentId: 'native-chat' }, sourceOperationId = 'claimed-created-before-read'
    const goal = await confirm(f, native([{ id: 'future', kind: 'chat_message', source: 'created' }], [{ id: 'body', kind: 'text_exact', targetSlot: 'future', text: 'Saved exact body' }]))
    await f.projects.commit('claimed-create-native-journal', {}, [{ kind: 'operation', id: sourceOperationId, projectId: f.created.projectId, expectedRevision: 0, value: { tool: 'chat_text_write', scope: { ...f.scope, operationId: sourceOperationId }, phase: 'completed', receipt: { operationId: sourceOperationId, artifacts: [ref] } } }], null)
    f.reader.creations.set(sourceOperationId, { sourceOperationId, rootTurnId: f.rootTurnId, refs: [ref] })
    await expect(f.service.bindCreated({ ...f.scope, operationId: 'missing-native-read-refused' }, goal.ref, 'future', sourceOperationId, 0)).rejects.toMatchObject({ code: 'creative_goal_creation_unavailable' })
    expect((await f.service.read(f.created.projectId, f.rootTurnId))!.bindings).toEqual({})
  })
  it('compares native versions again and blocks a concurrent human edit after a successful native predicate', async () => {
    const f = await setup(), fixture = canvasFixture(f); await confirm(f, fixture.proposal)
    f.reader.versionOverrides.set(`native:${refKey(fixture.ref)}`, 'canvas-edited-by-human-2')
    const result = await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)
    expect(result).toMatchObject({ status: 'Blocked', complete: false, code: 'native_versions_changed' }); expect(result.conditions[0]!.status).toBe('Passed'); expect(result.conditions.at(-1)!.id).toBe('$versions')
  })
  it('human revision invalidates the old goal and pauses assigned work, including a revision during an evaluation', async () => {
    const f = await setup(), fixture = canvasFixture(f), goal = await confirm(f, fixture.proposal)
    await f.projects.commit('work-and-unknown', {}, [
      { kind: 'work', id: 'running-work', projectId: f.created.projectId, expectedRevision: 0, value: { sessionId: f.created.sessionId, state: 'running', goalScope: { ...goal.ref, requirementIds: ['connected-img2img'] }, deliveries: [{ operationId: 'old-original' }] } },
      { kind: 'work', id: 'unknown-work', projectId: f.created.projectId, expectedRevision: 0, value: { sessionId: f.created.sessionId, state: 'reconciliation_required', goalScope: { ...goal.ref, requirementIds: ['connected-img2img'] }, error: 'tool_effect_outcome_unknown' } },
    ], null)
    f.reader.afterVersions = async () => { delete f.reader.afterVersions; await f.service.reviseHuman({ operationId: 'human-revises-goal', projectId: f.created.projectId, decisionId: goal.d.decisionId, expectedRevision: 2, answer: 'revise_complete_checklist' }) }
    const result = await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)
    expect(result).toMatchObject({ complete: false, status: 'Blocked', code: 'goal_version_changed_during_evaluation' })
    expect((await f.projects.get('work', 'running-work'))!.value).toMatchObject({ state: 'waiting_user', reviewRequired: true, deliveries: [{ operationId: 'old-original' }] })
    expect((await f.projects.get('work', 'unknown-work'))!.value).toMatchObject({ state: 'reconciliation_required', error: 'tool_effect_outcome_unknown', reviewRequired: true })
    await expect(f.service.requireScope(f.created.projectId, { ...goal.ref, requirementIds: ['connected-img2img'] })).rejects.toThrow('exact version')
    const next = await f.service.propose({ ...f.scope, operationId: 'revised-proposal' }, f.rootTurnId, fixture.proposal)
    expect(next.decisionId).not.toBe(goal.d.decisionId); expect((await f.service.read(f.created.projectId, f.rootTurnId))!.generation).toBe(2)
  })
  it('requires actual wire media, exact source/range and a linked scoped conclusion; metadata or an unrelated review cannot pass', async () => {
    const f = await setup(), fixture = await sourceFixture(f)
    const observed: GoalRequirement = { id: 'observe', kind: 'observed', sourceSlot: 'source', candidateIndex: 0, modality: 'video_frames', frameTimesMs: [0, 125], review: 'model' }
    await confirm(f, { ...fixture.proposal, requirements: [fixture.proposal.requirements[0]!, fixture.proposal.requirements[1]!, observed] })
    const observation: GoalObservationSnapshot = { token: 'observation-1', rootTurnId: f.rootTurnId, sourceOperationId: 'produce-one', sourceSha256: original.sha256, modality: 'video_frames', observationOperationId: 'actual-observe', state: 'submitted_to_transport', actualFrameTimesMs: [0, 125], contentHashes: [sha('frame 0'), sha('frame 0.133333')], wireContentHashes: [], acknowledgedInputId: 'actual-input', conclusion: { actor: 'model', inputId: 'actual-input', observationOperationId: 'actual-observe', text: 'Inspected the two sampled frames only.' } }
    f.reader.observationRecords = [observation]
    expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(false)
    f.reader.observationRecords = [{ ...observation, wireContentHashes: observation.contentHashes, conclusion: { ...observation.conclusion!, inputId: 'different-input' } }]
    expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(false)
    f.reader.observationRecords = [{ ...observation, wireContentHashes: observation.contentHashes }]
    expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(true)
    f.reader.observationRecords = [{ ...observation, wireContentHashes: observation.contentHashes, actualFrameTimesMs: [0, 500] }]
    expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(false)
    // Old observations have no trusted request/extractor association. They
    // retain only the exact-time compatibility above, without a tolerance.
    f.reader.observationRecords = [{ ...observation, wireContentHashes: observation.contentHashes, actualFrameTimesMs: [0, 133.333] }]
    expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(false)
    const sampled: GoalObservationSnapshot = { ...observation, wireContentHashes: observation.contentHashes, requestedFrameTimesMs: [0, 125], actualFrameTimesMs: [0, 133.333] }
    f.reader.observationRecords = [sampled]
    expect(await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).toMatchObject({ status: 'Passed', complete: true })
    expect(f.reader.observationRecords[0]!.actualFrameTimesMs).toEqual([0, 133.333])
    // A different requested range cannot fall back to coincidentally exact
    // actual times once the original native mapping is available.
    f.reader.observationRecords = [{ ...sampled, requestedFrameTimesMs: [0, 100], actualFrameTimesMs: [0, 125] }]
    expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(false)
    // A known native receipt whose request proof is unavailable cannot be
    // treated as a legacy exact-time observation, or retain a stale mapping.
    f.reader.observationRecords = [{ ...observation, wireContentHashes: observation.contentHashes, frameRequestProofUnavailable: true }]
    expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(false)
    f.reader.observationRecords = [{ ...sampled, frameRequestProofUnavailable: true }]
    expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(false)
    f.reader.observationRecords = [{ ...sampled, sourceSha256: originalTwo.sha256 }]
    expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(false)
  })
  it('rejects source-text drift and does not truncate an oversized full checklist into a confirmation', async () => {
    const f = await setup(); await confirm(f, discussion)
    const root = (await f.projects.get('operation', f.rootTurnId))!
    await f.projects.commit('source-text-changed', {}, [{ kind: 'operation', id: root.id, projectId: f.created.projectId, expectedRevision: root.revision, value: { ...root.value, text: 'different source text' } }], null)
    await expect(f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).rejects.toThrow('full saved original user message')
    const large = await setup('完整原文'.repeat(2100)); await expect(large.service.propose(large.scope, large.rootTurnId, discussion)).rejects.toThrow('nothing was truncated')
    expect(await large.service.read(large.created.projectId, large.rootTurnId)).toBeUndefined(); expect(await large.projects.list('document', large.created.projectId)).toHaveLength(0)
  })
  it('evaluates complete animation layers/keyframe values/audio rather than any visible layer or compile success', async () => {
    const f = await setup(), content = createAnimationContent('Exact animation', 'title', label => `real-${label}`)
    const assetHash = sha('native audio bytes')
    const value = { id: 'real-animation', revision: 1, content: { ...content, assets: [{ id: 'actual-audio', contentId: 'content-audio', sha256: assetHash, mimeType: 'audio/wav', name: 'Narration' }], audio: [{ id: 'track-real', assetId: 'actual-audio', startFrame: 0, durationFrames: 100, trimStartSeconds: 0, volume: 0.8 }] }, createdAt: 'now', updatedAt: 'now' }
    const ref = { kind: 'animation' as const, id: value.id, revision: 1 }; f.reader.add(ref, { kind: 'animation', ref, token: 'animation-1', value })
    const requirement: GoalRequirement = { id: 'animation-structure', kind: 'animation_structure', targetSlot: 'animation', width: content.width, height: content.height, fps: content.fps, frameCount: content.frameCount, layers: content.layers.map(layer => ({ kind: layer.kind, text: layer.text, visible: layer.visible, startFrame: layer.startFrame, endFrame: layer.endFrame, transform: layer.transform, keyframes: layer.keyframes })), audio: [{ startFrame: 0, durationFrames: 100, trimStartSeconds: 0, volume: 0.8, assetSha256: assetHash }] }
    await confirm(f, native([existing('animation', ref)], [requirement])); expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(true)
    f.reader.snapshots.set(refKey(ref), { kind: 'animation', ref, token: 'animation-2', value: { ...value, content: { ...value.content, audio: [] } } })
    expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(false)
    const changed = structuredClone(value); (changed.content.layers[0]!.keyframes.scale![0]! as { value: number }).value = 99
    f.reader.snapshots.set(refKey(ref), { kind: 'animation', ref, token: 'animation-3', value: changed }); expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(false)
  })
  it('requires exact director shot/camera poses rather than a nondefault scene', async () => {
    const f = await setup(); let counter = 0
    const content = createDirectorSceneContent('Exact director scene', () => `actual-director-${++counter}`), value = { id: 'native-director', revision: 1, content, createdAt: 'now', updatedAt: 'now' }, ref = { kind: 'director_scene' as const, id: value.id, revision: 1 }
    f.reader.add(ref, { kind: 'director', ref, token: 'director-1', value })
    const requirement: GoalRequirement = { id: 'director', kind: 'director_structure', targetSlot: 'director', fps: content.timeline.fps, frameCount: content.timeline.frameCount, objects: content.objects.map(o => ({ kind: o.kind, visible: o.visible, position: o.position, quaternion: o.quaternion, scale: o.scale, positionKeys: o.positionKeys ?? [] })), cameras: content.cameras.map(camera => ({ keyframes: camera.keyframes })), shots: content.shots.map(shot => ({ cameraIndex: content.cameras.findIndex(camera => camera.id === shot.cameraId), firstFrame: shot.firstFrame, lastFrame: shot.lastFrame })) }
    await confirm(f, native([existing('director', ref)], [requirement])); expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(true)
    const changed = structuredClone(value); (changed.content.cameras[0]!.keyframes[0]!.position as unknown as number[])[0] = 999
    f.reader.snapshots.set(refKey(ref), { kind: 'director', ref, token: 'director-2', value: changed }); expect((await f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).complete).toBe(false)
  })
  it('composes the production reader with an actual persisted Storyboard and detects a later native edit', async () => {
    const f = await setup(), document = await f.repository.workbench({ type: 'createStoryboardBook', input: { commandId: 'production-reader-book', title: 'Native composition' } }), ref = { kind: 'storyboard' as const, id: document.book.bookId }
    const authorize = vi.fn(async () => { await f.projects.requireProject(f.created.projectId) }), saveBarrier = vi.fn(async () => {})
    const forbidden = async () => { throw new Error('A structure reader must not submit or collect a generation.') }
    const reader = createProductionCreativeGoalReader({ projects: f.projects, ports: { getStoryboardBook: id => f.repository.workbench({ type: 'getStoryboardBook', input: { bookId: id } }) }, animation: {} as never, verifier: { verify: forbidden, aggregate: forbidden, collect: forbidden }, authorizeRead: authorize, saveBarrier })
    const context = { ...f.created, rootTurnId: f.rootTurnId, hash: sha('native-storyboard-contract'), assessmentId: 'actual-read-one' }
    const resolved = await reader.resolveExisting(context, ref), first = await reader.read(context, resolved.ref)
    const cell = document.cells.find(cell => document.columns.some(column => column.columnId === cell.columnId && column.kind === 'text'))!
    await f.repository.workbench({ type: 'applyStoryboardCommand', input: { commandId: 'production-human-edit', clientId: 'human-native', bookId: document.book.bookId, guard: { cells: [{ cellId: cell.cellId, expectedValueRevision: cell.valueRevision }] }, operation: { kind: 'setCellValue', cellId: cell.cellId, value: { kind: 'text', text: 'Real saved edit' } } } })
    const key = `native:${refKey(ref)}`, versions = await reader.versions(context, [{ key, token: first.token }])
    expect(versions[key]).not.toBe(first.token); expect(authorize).toHaveBeenCalled(); expect(saveBarrier).toHaveBeenCalled()
  })
  it('takes future Canvas identities from permanent native assignments rather than arbitrary modified artifacts', async () => {
    const f = await setup(), fixture = canvasFixture(f), goal = await confirm(f, fixture.proposal), operationId = 'actual-native-create', root = (await f.projects.get('operation', f.rootTurnId))!, scope = { ...f.scope, operationId }
    const workflow = { ...fixture.workflow, appliedCanvasCommands: [{ commandId: operationId, graphRevision: 1, changedNodeIds: ['display-fake'], changedEdgeIds: [], appliedAt: 'now', nodeIdentityAssignments: [{ draftNodeId: 'model-local-key', permanentNodeId: fixture.workflow.nodes[0]!.id }, { draftNodeId: 'second-model-key', permanentNodeId: fixture.workflow.nodes[1]!.id }] }] }
    await f.projects.commit('actual-create-journal', {}, [
      { kind: 'operation', id: root.id, projectId: f.created.projectId, expectedRevision: root.revision, value: { ...root.value, toolOperationIds: [operationId] } },
      { kind: 'operation', id: operationId, projectId: f.created.projectId, expectedRevision: 0, value: { tool: 'canvas_create_nodes', phase: 'completed', scope, receipt: { tool: 'canvas_create_nodes', operationId, ...f.created, phase: 'completed', targets: [{ kind: 'workflow', id: workflow.id }], artifacts: [{ kind: 'canvas_node', id: 'display-fake', parentId: workflow.id }], result: {} } } },
    ], null)
    const forbidden = async () => { throw new Error('No generation boundary is needed.') }
    const reader = createProductionCreativeGoalReader({ projects: f.projects, ports: { getWorkflow: async () => workflow }, animation: {} as never, verifier: { verify: forbidden, aggregate: forbidden, collect: forbidden }, authorizeRead: async () => {}, saveBarrier: async () => {} })
    const context = { ...f.created, rootTurnId: f.rootTurnId, hash: goal.c.hash }, created = await reader.created(context, operationId)
    const exactAssignments = [fixture.workflow.nodes[0]!, fixture.workflow.nodes[1]!].map(node => ({ kind: 'canvas_node', id: node.id, parentId: workflow.id, revision: 1 }))
    expect(created.refs).toEqual(exactAssignments)
    workflow.nodes = [...workflow.nodes].reverse()
    expect((await reader.created(context, operationId)).refs).toEqual(exactAssignments)
    const currentNodes = workflow.nodes
    workflow.nodes = workflow.nodes.filter(node => node.id !== exactAssignments[0]!.id)
    await expect(reader.created(context, operationId)).rejects.toThrow('native_node_assignment_changed')
    workflow.nodes = currentNodes
    const row = (await f.projects.get('operation', operationId))!
    await f.projects.commit('turn-modify-is-not-create', {}, [{ kind: 'operation', id: row.id, projectId: f.created.projectId, expectedRevision: row.revision, value: { ...row.value, tool: 'canvas_read', receipt: { ...row.value.receipt as object, tool: 'canvas_read' } } }], null)
    await expect(reader.created(context, operationId)).rejects.toThrow('not_a_create')
  })
  it.each(['unscoped_original', 'old_hash', 'old_generation', 'unscoped_worker'] as const)('cannot bind a prior CREATE to a new confirmed goal through %s', async staleKind => {
    const f = await setup(), fixture = canvasFixture(f), first = await confirm(f, fixture.proposal), operationId = 'old-generation-native-create', root = (await f.projects.get('operation', f.rootTurnId))!, sourceScope = { ...f.scope, operationId }
    const workflow = { ...fixture.workflow, appliedCanvasCommands: [{ commandId: operationId, graphRevision: 1, changedNodeIds: [], changedEdgeIds: [], appliedAt: 'now', nodeIdentityAssignments: [{ draftNodeId: 'stable-draft', permanentNodeId: fixture.workflow.nodes[0]!.id }] }] }
    await f.projects.commit('old-source-create-journal', {}, [
      { kind: 'operation', id: root.id, projectId: f.created.projectId, expectedRevision: root.revision, value: { ...root.value, toolOperationIds: [operationId] } },
      { kind: 'operation', id: operationId, projectId: f.created.projectId, expectedRevision: 0, value: { tool: 'canvas_create_nodes', phase: 'completed', scope: sourceScope, receipt: { ...f.created, operationId, tool: 'canvas_create_nodes', phase: 'completed', targets: [{ kind: 'workflow', id: workflow.id }], artifacts: [], result: {} } } },
    ], null)
    const forbidden = async () => { throw new Error('Creation identity checks cannot submit media.') }
    const reader = createProductionCreativeGoalReader({ projects: f.projects, ports: { getWorkflow: async () => workflow }, animation: {} as never, verifier: { verify: forbidden, aggregate: forbidden, collect: forbidden }, authorizeRead: async () => {}, saveBarrier: async () => {} })
    expect((await reader.created({ ...f.created, rootTurnId: f.rootTurnId, hash: first.c.hash }, operationId)).refs[0]?.id).toBe(fixture.workflow.nodes[0]!.id)
    await f.service.reviseHuman({ operationId: 'human-revokes-before-new-generation', projectId: f.created.projectId, decisionId: first.d.decisionId, expectedRevision: 2, answer: 'revise_complete_checklist' })
    const proposal = await f.service.propose({ ...f.scope, operationId: 'second-generation-proposal' }, f.rootTurnId, fixture.proposal)
    await f.service.answerHuman({ operationId: 'human-confirms-second-generation', projectId: f.created.projectId, decisionId: proposal.decisionId, expectedRevision: proposal.revision, answer: 'confirm_complete_checklist' })
    const current = (await f.service.read(f.created.projectId, f.rootTurnId))!, context = { ...f.created, rootTurnId: f.rootTurnId, hash: current.hash }, currentScope = { rootTurnId: f.rootTurnId, hash: current.hash, generation: current.generation, requirementIds: ['connected-img2img'] }
    if (staleKind !== 'unscoped_original') {
      const source = (await f.projects.get('operation', operationId))!, worker = staleKind === 'unscoped_worker'
      await f.projects.commit('stale-input-cannot-inherit-latest-goal', {}, [
        { kind: 'operation', id: source.id, projectId: f.created.projectId, expectedRevision: source.revision, value: { ...source.value, scope: { ...sourceScope, ...(worker ? { workItemId: 'old-worker' } : {}) }, receipt: { ...source.value.receipt as object, ...(worker ? { workItemId: 'old-worker' } : {}) } } },
        { kind: 'operation', id: 'older-admitted-input', projectId: f.created.projectId, expectedRevision: 0, value: { phase: 'completed', sessionId: f.created.sessionId, inputId: 'old-input-native-id', frozenInput: root.value.frozenInput, toolOperationIds: [source.id], ...(worker ? { workItemId: 'old-worker' } : { goalScope: { ...currentScope, ...(staleKind === 'old_hash' ? { hash: first.c.hash } : { generation: first.c.generation }) } }) } },
        ...(worker ? [{ kind: 'work' as const, id: 'old-worker', projectId: f.created.projectId, expectedRevision: 0, value: { sessionId: f.created.sessionId, state: 'running', goalScope: currentScope } }] : []),
        ...(worker ? [{ kind: 'operation' as const, id: 'delegate-turn:old-worker', projectId: f.created.projectId, expectedRevision: 0, value: { turnId: f.rootTurnId } }] : []),
      ], null)
    }
    await expect(reader.created(context, operationId)).rejects.toThrow('same_root_create_required')
  })
  it('does not treat a generic assistant reply as an observation conclusion in the production reader', async () => {
    const f = await setup(), operationId = 'actual-source-producer', scope = { ...f.scope, operationId }, sourceRef = { kind: 'generation_run' as const, id: 'actual-original-run' }, session = await f.projects.session(f.created.sessionId), messageId = 'saved-generic-assistant-reply', root = (await f.projects.get('operation', f.rootTurnId))!, runtimeSessionId = 'actual-review-runtime'
    await f.projects.commit('actual-observation-records', {}, [
      { kind: 'operation', id: operationId, projectId: f.created.projectId, expectedRevision: 0, value: { tool: 'canvas_generate', scope, phase: 'completed', receipt: { operationId, ...f.created, tool: 'canvas_generate', phase: 'accepted', artifacts: [sourceRef], result: { runId: sourceRef.id } } } },
      { kind: 'operation', id: root.id, projectId: f.created.projectId, expectedRevision: root.revision, value: { ...root.value, runtimeSessionId } },
      { kind: 'observation', id: 'actual-wire-observation', projectId: f.created.projectId, expectedRevision: 0, value: { sessionId: f.created.sessionId, inputId: 'native-input-one', sourceRef, sourceHash: original.sha256, mediaKind: 'image', method: 'original', partHashes: [sha('actual pixels')], wireMedia: [{ mimeType: 'image/png', sha256: sha('actual pixels'), sizeBytes: Buffer.byteLength('actual pixels') }], state: 'submitted_to_transport' } },
      { kind: 'session', id: session.id, projectId: f.created.projectId, expectedRevision: session.revision, value: { ...session.value, runtimeSessionId, messages: [...session.value.messages, { id: messageId, role: 'assistant', turnId: f.rootTurnId, text: 'A generic reply without a review linkage.', createdAt: 'now' }] } },
    ], null)
    const forbidden = async () => { throw new Error('Observation records do not resubmit or collect a generation.') }
    let authorized = true
    const authorizeRead = vi.fn(async () => { if (!authorized) throw new Error('observation_native_permission_revoked') })
    const reader = createProductionCreativeGoalReader({ projects: f.projects, ports: {}, animation: {} as never, verifier: { verify: forbidden, aggregate: forbidden, collect: forbidden }, authorizeRead, saveBarrier: async () => {} }), context = { ...f.created, rootTurnId: f.rootTurnId, hash: sha('observation-contract') }
    const first = await reader.observations(context, operationId); expect(first).toHaveLength(1); expect(first[0]!.conclusion).toBeUndefined(); expect(first[0]!.acknowledgedInputId).toBeUndefined()
    const reviewOperationId = 'main-links-exact-observation-review', conclusion = 'The observed original contains a red foreground subject and a low-contrast background.'
    await new CreativeObservationReviews(f.projects).review({ ...f.scope, operationId: reviewOperationId }, { rootTurnId: f.rootTurnId, inputOperationId: root.id, inputId: 'native-input-one', runtimeSessionId, runtimeMessageId: 'actual-model-tool-call-message' }, { observationId: 'actual-wire-observation', conclusion })
    const linked = await reader.observations(context, operationId); expect(linked[0]!.conclusion).toEqual({ actor: 'model', inputId: 'native-input-one', observationOperationId: 'actual-wire-observation', text: conclusion }); expect(linked[0]!.acknowledgedInputId).toBe('native-input-one')
    expect(authorizeRead).toHaveBeenCalledWith(context, sourceRef)
    authorized = false
    await expect(reader.versions(context, [{ key: `observation:${operationId}:actual-wire-observation`, token: linked[0]!.token }])).rejects.toThrow('observation_native_permission_revoked')
    authorized = true
    const journal = (await f.projects.get('operation', reviewOperationId))!
    await f.projects.commit('review-journal-wrong-input', {}, [{ kind: 'operation', id: journal.id, projectId: f.created.projectId, expectedRevision: journal.revision, value: { ...journal.value, identity: { ...journal.value.identity as object, inputOperationId: 'unrelated-input' } } }], null)
    expect((await reader.observations(context, operationId))[0]!.conclusion).toBeUndefined()
  })
  it('uses actual persisted extractor frame times and requires every real wire part in a production review', async () => {
    const f = await setup(), operationId = 'video-source-producer', scope = { ...f.scope, operationId }, sourceRef = { kind: 'generation_run' as const, id: 'actual-video-original-run' }, session = await f.projects.session(f.created.sessionId), root = (await f.projects.get('operation', f.rootTurnId))!, runtimeSessionId = 'actual-video-review-runtime', partHashes = [sha('frame zero pixels'), sha('frame 1.25 pixels')]
    await f.projects.commit('actual-video-observation-records', {}, [
      { kind: 'operation', id: operationId, projectId: f.created.projectId, expectedRevision: 0, value: { tool: 'canvas_generate', scope, phase: 'completed', receipt: { operationId, ...f.created, tool: 'canvas_generate', phase: 'accepted', artifacts: [sourceRef], result: { runId: sourceRef.id } } } },
      { kind: 'operation', id: root.id, projectId: f.created.projectId, expectedRevision: root.revision, value: { ...root.value, runtimeSessionId } },
      { kind: 'observation', id: 'actual-video-wire-observation', projectId: f.created.projectId, expectedRevision: 0, value: { sessionId: f.created.sessionId, inputId: 'native-input-one', sourceRef, sourceHash: original.sha256, mediaKind: 'video', method: 'video_frames', requestedFrameTimesSeconds: [0, 999], partHashes, wireMedia: partHashes.map(sha256 => ({ mimeType: 'image/png', sha256, sizeBytes: 20 })), state: 'submitted_to_transport' } },
      { kind: 'session', id: session.id, projectId: f.created.projectId, expectedRevision: session.revision, value: { ...session.value, runtimeSessionId } },
    ], null)
    const forbidden = async () => { throw new Error('Review reads cannot submit or collect a generation.') }
    const reader = createProductionCreativeGoalReader({ projects: f.projects, ports: {}, animation: {} as never, verifier: { verify: forbidden, aggregate: forbidden, collect: forbidden }, authorizeRead: async () => {}, saveBarrier: async () => {} }), context = { ...f.created, rootTurnId: f.rootTurnId, hash: sha('video-observation-contract') }
    const identity = { rootTurnId: f.rootTurnId, inputOperationId: root.id, inputId: 'native-input-one', runtimeSessionId, runtimeMessageId: 'actual-video-model-tool-call' }, args = { observationId: 'actual-video-wire-observation', conclusion: 'The two listed frames show a small horizontal displacement; continuous motion and audio were not observed.' }
    const reviews = new CreativeObservationReviews(f.projects), reviewScope = { ...f.scope, operationId: 'actual-video-review' }
    await expect(reviews.review(reviewScope, identity, args)).rejects.toThrow('actual persisted frame timestamps')
    expect((await reader.observations(context, operationId))[0]!.actualFrameTimesMs).toEqual([])
    const prepared = (await f.projects.get('observation', args.observationId))!
    await f.projects.commit('save-native-extractor-times', {}, [{ kind: 'observation', id: prepared.id, projectId: f.created.projectId, expectedRevision: prepared.revision, value: { ...prepared.value, frameTimesSeconds: [0, 1.25] } }], null)
    await reviews.review(reviewScope, identity, args)
    const observed = (await reader.observations(context, operationId))[0]!
    expect(observed).toMatchObject({ modality: 'video_frames', actualFrameTimesMs: [0, 1250], acknowledgedInputId: 'native-input-one', conclusion: { text: args.conclusion } })
    expect(observed.requestedFrameTimesMs).toBeUndefined(); expect(observed.frameRequestProofUnavailable).toBeUndefined()
    const row = (await f.projects.get('observation', args.observationId))!
    await f.projects.commit('video-wire-does-not-match-parts', {}, [{ kind: 'observation', id: row.id, projectId: f.created.projectId, expectedRevision: row.revision, value: { ...row.value, wireMedia: [{ mimeType: 'image/png', sha256: partHashes[0], sizeBytes: 20 }] } }], null)
    const changed = (await reader.observations(context, operationId))[0]!
    expect(changed.conclusion).toBeUndefined(); expect(changed.acknowledgedInputId).toBeUndefined()
  })
  it('derives requested sample times only from the complete same-input Main native_observe receipt', async () => {
    const f = await setup(), operationId = 'mapped-video-source-producer', observeOperationId = 'original-main-native-observe', scope = { ...f.scope, operationId }, observeScope = { ...f.scope, operationId: observeOperationId }
    const sourceRef = { kind: 'generation_run' as const, id: 'mapped-video-original-run', revision: 1 }, sourceRevision = sourceRef.revision, session = await f.projects.session(f.created.sessionId), root = (await f.projects.get('operation', f.rootTurnId))!, runtimeSessionId = 'mapped-video-review-runtime'
    const frameBytes = [Buffer.from('frame zero pixels'), Buffer.from('frame 0.133333 pixels')], partHashes = frameBytes.map(bytes => createHash('sha256').update(bytes).digest('hex')), actualSeconds = [0, 0.133333], requestedSeconds = [0, 0.125]
    const observationId = `observation-tool-${creativeFingerprint([f.created.projectId, f.created.sessionId, null, observeOperationId])}`, result = {
      observation: { sourceRef, sourceHash: original.sha256, sourceRevision, sourceSizeBytes: original.sizeBytes, method: 'video_frames', limitations: ['Only the listed frames were supplied; continuous motion and audio were not observed.'] },
      media: frameBytes.map((bytes, index) => ({ type: 'image', mimeType: 'image/png', data: bytes.toString('base64'), sourceRef, sourceHash: original.sha256, sourceRevision, contentHash: partHashes[index]!, method: 'sampled_video_frame', frameTimeSeconds: actualSeconds[index]!, requestedFrameTimeSeconds: requestedSeconds[index]! })),
    }
    const nativeValue = { tool: 'native_observe', scope: observeScope, phase: 'completed', receipt: { operationId: observeOperationId, ...f.created, tool: 'native_observe', phase: 'completed', targets: [sourceRef], readVersions: [sourceRef], artifacts: [], result, warnings: [], nextActions: [], effect: 'none', execution: 'succeeded', delivery: 'ready' } }
    await f.projects.commit('complete-mapped-video-observation-records', {}, [
      { kind: 'operation', id: operationId, projectId: f.created.projectId, expectedRevision: 0, value: { tool: 'canvas_generate', scope, phase: 'completed', receipt: { operationId, ...f.created, tool: 'canvas_generate', phase: 'accepted', artifacts: [sourceRef], result: { runId: sourceRef.id } } } },
      { kind: 'operation', id: observeOperationId, projectId: f.created.projectId, expectedRevision: 0, value: nativeValue },
      { kind: 'operation', id: root.id, projectId: f.created.projectId, expectedRevision: root.revision, value: { ...root.value, runtimeSessionId, frozenInput: { ...root.value.frozenInput as object, nativeModelBinding: { modelId: 'mapped-video-model' } }, toolOperationIds: [operationId] } },
      { kind: 'observation', id: observationId, projectId: f.created.projectId, expectedRevision: 0, value: { sessionId: f.created.sessionId, inputOperationId: root.id, rootTurnId: f.rootTurnId, runtimeSessionId, modelId: 'mapped-video-model', inputId: 'native-input-one', sourceOperationId: observeOperationId, sourceRef, sourceHash: original.sha256, sourceRevision, sourceSizeBytes: original.sizeBytes, mediaKind: 'video', method: 'video_frames', frameTimesSeconds: actualSeconds, partHashes, wireMedia: frameBytes.map((bytes, index) => ({ mimeType: 'image/png', sha256: partHashes[index]!, sizeBytes: bytes.byteLength })), state: 'submitted_to_transport' } },
      { kind: 'session', id: session.id, projectId: f.created.projectId, expectedRevision: session.revision, value: { ...session.value, runtimeSessionId } },
    ], null)
    const forbidden = async () => { throw new Error('Native observation proof reads cannot submit, collect or resend media.') }
    const reader = createProductionCreativeGoalReader({ projects: f.projects, ports: {}, animation: {} as never, verifier: { verify: forbidden, aggregate: forbidden, collect: forbidden }, authorizeRead: async () => {}, saveBarrier: async () => {} }), context = { ...f.created, rootTurnId: f.rootTurnId, hash: sha('mapped-video-observation-contract') }
    await new CreativeObservationReviews(f.projects).review({ ...f.scope, operationId: 'mapped-video-model-review' }, { rootTurnId: f.rootTurnId, inputOperationId: root.id, inputId: 'native-input-one', runtimeSessionId, runtimeMessageId: 'mapped-video-model-tool-call' }, { observationId, conclusion: 'I reviewed the two supplied frames, including the actual second frame at 0.133333 seconds.' })
    const baseline = (await reader.observations(context, operationId))[0]!
    expect(baseline).toMatchObject({ requestedFrameTimesMs: [0, 125], actualFrameTimesMs: [0, 133.333], acknowledgedInputId: 'native-input-one' })
    expect(baseline.frameRequestProofUnavailable).toBeUndefined()
    const writeNative = async (label: string, value: typeof nativeValue) => {
      const row = (await f.projects.get('operation', observeOperationId))!
      await f.projects.commit(`mapped-native-${label}`, {}, [{ kind: 'operation', id: row.id, projectId: f.created.projectId, expectedRevision: row.revision, value }], null)
    }
    const invalidMappings: { name: string; mutate(value: typeof nativeValue): void }[] = [
      { name: 'missing-requested-time', mutate: value => { delete (value.receipt.result.media[1] as Partial<typeof result.media[number]>).requestedFrameTimeSeconds } },
      { name: 'out-of-range-requested-time', mutate: value => { value.receipt.result.media[1]!.requestedFrameTimeSeconds = 86401 } },
      { name: 'duplicate-requested-times', mutate: value => { value.receipt.result.media[1]!.requestedFrameTimeSeconds = 0 } },
      { name: 'header-source-ref', mutate: value => { value.receipt.result.observation.sourceRef.id = 'foreign-run' } },
      { name: 'header-source-hash', mutate: value => { value.receipt.result.observation.sourceHash = originalTwo.sha256 } },
      { name: 'header-source-size', mutate: value => { value.receipt.result.observation.sourceSizeBytes++ } },
      { name: 'header-source-revision', mutate: value => { value.receipt.result.observation.sourceRevision++ } },
      { name: 'header-observation-id', mutate: value => { Object.assign(value.receipt.result.observation, { observationId: 'foreign-observation' }) } },
      { name: 'part-source-ref', mutate: value => { value.receipt.result.media[1]!.sourceRef.id = 'foreign-run' } },
      { name: 'part-source-hash', mutate: value => { value.receipt.result.media[1]!.sourceHash = originalTwo.sha256 } },
      { name: 'part-source-revision', mutate: value => { value.receipt.result.media[1]!.sourceRevision++ } },
      { name: 'part-content-hash', mutate: value => { value.receipt.result.media[1]!.contentHash = sha('different frame') } },
      { name: 'part-actual-time', mutate: value => { value.receipt.result.media[1]!.frameTimeSeconds = 0.125 } },
      { name: 'missing-part', mutate: value => { value.receipt.result.media.pop() } },
      { name: 'foreign-session', mutate: value => { value.scope.sessionId = 'foreign-session'; value.receipt.sessionId = 'foreign-session' } },
      { name: 'foreign-project', mutate: value => { value.scope.projectId = 'foreign-project'; value.receipt.projectId = 'foreign-project' } },
      { name: 'foreign-worker', mutate: value => { Object.assign(value.scope, { workItemId: 'foreign-worker' }); Object.assign(value.receipt, { workItemId: 'foreign-worker' }) } },
    ]
    for (const invalid of invalidMappings) {
      const value = structuredClone(nativeValue); invalid.mutate(value); await writeNative(invalid.name, value)
      const observed = (await reader.observations(context, operationId))[0]!
      expect(observed.requestedFrameTimesMs, invalid.name).toBeUndefined()
      expect(observed.frameRequestProofUnavailable, invalid.name).toBe(true)
      expect(observed.actualFrameTimesMs, invalid.name).toEqual([0, 133.333])
    }
    await writeNative('restore-complete-proof', structuredClone(nativeValue))
    // Read-only observations are never delivery members. The exact Main
    // preparation identity, rather than a same-session match, binds the input.
    expect((await f.projects.get('operation', root.id))!.value.toolOperationIds).toEqual([operationId])
    const prepared = (await f.projects.get('observation', observationId))!
    for (const [index, value] of [
      { ...prepared.value, inputOperationId: 'foreign-admitted-input' },
      { ...prepared.value, runtimeSessionId: 'foreign-runtime' },
      { ...prepared.value, rootTurnId: 'foreign-root' },
      { ...prepared.value, modelId: 'foreign-model' },
      { ...prepared.value, inputOperationId: undefined },
    ].entries()) {
      const current = (await f.projects.get('observation', observationId))!
      await f.projects.commit(`mapped-native-wrong-preparation-${index}`, {}, [{ kind: 'observation', id: current.id, projectId: f.created.projectId, expectedRevision: current.revision, value }], null)
      const invalid = (await reader.observations(context, operationId))[0]!
      expect(invalid.requestedFrameTimesMs).toBeUndefined(); expect(invalid.frameRequestProofUnavailable).toBe(true)
      expect(invalid.actualFrameTimesMs).toEqual([0, 133.333])
    }
    const current = (await f.projects.get('observation', observationId))!
    await f.projects.commit('mapped-native-restore-preparation', {}, [{ kind: 'observation', id: current.id, projectId: f.created.projectId, expectedRevision: current.revision, value: prepared.value }], null)
    const before = (await reader.observations(context, operationId))[0]!, changed = structuredClone(nativeValue)
    changed.receipt.result.media[1]!.requestedFrameTimeSeconds = 0.12
    await writeNative('changed-requested-frame', changed)
    const key = `observation:${operationId}:${observationId}`
    expect((await reader.versions(context, [{ key, token: before.token }]))[key]).not.toBe(before.token)
    const changedMapping = (await reader.observations(context, operationId))[0]!
    expect(changedMapping).toMatchObject({ requestedFrameTimesMs: [0, 120], actualFrameTimesMs: [0, 133.333] })
    expect(changedMapping.frameRequestProofUnavailable).toBeUndefined()
    for (const [index, malformedId] of ['', null, 17].entries()) {
      const row = (await f.projects.get('observation', observationId))!
      await f.projects.commit(`mapped-native-malformed-source-id-${index}`, {}, [{ kind: 'observation', id: row.id, projectId: f.created.projectId, expectedRevision: row.revision, value: { ...row.value, sourceOperationId: malformedId } }], null)
      const malformed = (await reader.observations(context, operationId))[0]!
      expect(malformed.requestedFrameTimesMs).toBeUndefined(); expect(malformed.frameRequestProofUnavailable).toBe(true)
      expect(malformed.actualFrameTimesMs).toEqual([0, 133.333])
    }
  })
})
