import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { GoalNativeReader, GoalNativeRef, GoalProposal, GoalRequirement } from './CreativeGoalTypes'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeGoalContracts } from './CreativeGoalContracts'
import { CreativeEffectGateService } from './CreativeEffectGate'
import { CreativeContinuations } from './CreativeContinuations'
import { continueCreativeGoal } from './CreativeGoalRepair'
import { parseCreativeGoalProposal } from './CreativeGoalProposalContract'

const cleanup: (() => Promise<unknown>)[] = [], proofs: Record<string, unknown>[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
afterAll(async () => {
  const output = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/validation/media-goal-boundaries'); await mkdir(output, { recursive: true })
  await writeFile(join(output, `report-${Date.now()}.json`), JSON.stringify({ status: proofs.length === 3 ? 'Passed' : 'Failed', expectedProofs: 3, actualProofs: proofs.length,
    boundary: 'Production Main automatic goal admission/evaluator/repair/SQLite and actual WorkflowRepository graph save/read. Native reader reads real saved graph and enforces its exact project identity. Original image/mask IDs in the graph are deterministic identity fixtures, not actual media bytes. No media task is generated: finished-media requirements deliberately remain missing. No model/runtime/supplier/Renderer/package execution. These M proofs establish contract and saved-graph boundaries, not autonomous semantic planning or real finished-media delivery.', proofs }, null, 2) + '\n', { flag: 'wx' })
})

async function fixture(finished = true) {
  const parent = resolve('../../tmp/autonomy-r2-validation/media-goal-boundaries'); await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'profile-')), repository = new SqliteGenerationRepository(join(directory, 'generation.sqlite')); cleanup.push(() => repository.close())
  const data = new VideoToolDataStore(join(directory, 'data.json')), projects = new CreativeProjectService(repository, data)
  const created = await projects.createProject({ operationId: 'media-goal-project', title: 'Workflow and finished-media distinction', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const workflows = new WorkflowRepository({ dataDirectory: directory, assertProjectExists: async id => { await projects.requireProject(id, false) } })
  const initial = await workflows.getPrimaryWorkflow(created.projectId)
  const graph: WorkflowDocument = { ...initial, nodes: [
    { id: 'exact-prompt', type: 'prompt', position: { x: 0, y: 0 }, data: { label: 'Prompt', text: 'A red tree based on the original reference' } },
    { id: 'exact-reference', type: 'image_asset', position: { x: 0, y: 100 }, data: { assetId: 'authorized-reference-identity', assetUrl: 'hoodmagic-media://asset/authorized-reference-identity', name: 'Reference', status: 'Active', namespace: 'hoodmagic' } },
    { id: 'exact-generator', type: 'image_generation', position: { x: 300, y: 0 }, data: { label: 'Image', providerProfileId: 'authorized-provider', modelConfigId: 'authorized-image-model', prompt: '', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1, functionMode: 'generate' } },
  ], edges: [
    { id: 'exact-prompt-edge', sourceNodeId: 'exact-prompt', sourceHandle: 'text', targetNodeId: 'exact-generator', targetHandle: 'prompt', order: 0 },
    { id: 'exact-reference-edge', sourceNodeId: 'exact-reference', sourceHandle: 'image', targetNodeId: 'exact-generator', targetHandle: 'referenceImages', order: 0 },
  ] }
  const saved = await workflows.saveWorkflow({ workflow: graph, expectedRevision: initial.revision }), target: GoalNativeRef = { kind: 'workflow', id: saved.id }
  const rootId = 'media-goal-original-user-turn', text = finished ? 'Create the editable connected reference-image workflow AND deliver the finished generated image original. Do not replace the finished image with a draft.' : 'Create an editable connected reference-image workflow only. Leave generation for my later manual action.'
  const session = await projects.session(created.sessionId)
  await projects.commit('media-goal-admit-user-root', {}, [
    { kind: 'settings', id: 'creative-settings', expectedRevision: 0, value: { reviewPolicy: 'automatic' } },
    { kind: 'operation', id: rootId, projectId: created.projectId, expectedRevision: 0, value: { phase: 'completed', sessionId: created.sessionId, inputId: 'media-goal-original-input', text, toolOperationIds: [], frozenInput: { settings: { reviewPolicy: 'automatic' }, nativeContextPermission: { accessPolicy: 'project_native', writeTargetRefs: [] }, nativeGoalText: text, nativeGoalTurnId: rootId, nativeGoalMessageId: 'media-goal-original-message' } } },
    { kind: 'session', id: session.id, projectId: created.projectId, expectedRevision: session.revision, value: { ...session.value, messages: [{ id: 'media-goal-original-message', role: 'user', turnId: rootId, text, createdAt: '2026-11-17T00:00:00Z' }] } },
  ], null)
  const forbidden = vi.fn(async (): Promise<never> => { throw Error('No media generation, transport, adoption, observation or new source identity is permitted in this contract test') })
  const readGraph = async (ref: GoalNativeRef) => { if (ref.kind !== 'workflow' || ref.id !== target.id) throw Error('No authorized exact saved workflow'); return workflows.getWorkflow(ref.id) }
  const reader: GoalNativeReader = { resolveExisting: async (_context, ref) => { const value = await readGraph(ref); return { ref: { ...ref, id: value.id } } }, created: forbidden,
    read: async (_context, ref) => { const value = await readGraph(ref); return { kind: 'canvas', ref, token: `saved-native-workflow:${value.id}:${value.revision}`, value } },
    delivery: forbidden, adoption: forbidden, observations: forbidden,
    versions: async (_context, reads) => { const value = await workflows.getWorkflow(target.id); return Object.fromEntries(reads.map(read => [read.key, `saved-native-workflow:${value.id}:${value.revision}`])) },
  }
  const graphRequirement: GoalRequirement = { id: 'editable-reference-workflow', kind: 'canvas_graph', targetSlot: 'workflow', exact: true,
    nodes: [{ key: 'prompt', type: 'prompt', data: { text: 'A red tree based on the original reference' } }, { key: 'reference', type: 'image_asset', data: { assetId: 'authorized-reference-identity' } }, { key: 'generate', type: 'image_generation', data: { modelConfigId: 'authorized-image-model', functionMode: 'generate', count: 1 } }],
    edges: [{ source: 'prompt', sourceHandle: 'text', target: 'generate', targetHandle: 'prompt', order: 0 }, { source: 'reference', sourceHandle: 'image', target: 'generate', targetHandle: 'referenceImages', order: 0 }] }
  const workflowOnly: GoalProposal = { purpose: 'goal_proposal', intent: 'native', slots: [{ id: 'workflow', kind: 'workflow', source: 'existing', ref: target }], requirements: [graphRequirement] }
  const proposal: GoalProposal = finished ? { ...workflowOnly, slots: [...workflowOnly.slots, { id: 'finished-media', kind: 'generation_run', source: 'created' }], requirements: [...workflowOnly.requirements, { id: 'finished-task', kind: 'task_terminal', sourceSlot: 'finished-media' }, { id: 'finished-original', kind: 'originals', sourceSlot: 'finished-media', count: 1 }] } : workflowOnly
  const goals = new CreativeGoalContracts(projects, reader), gates = new CreativeEffectGateService(projects), continuations = new CreativeContinuations({ projects, observe: forbidden, admit: forbidden, authorizeDispatch: forbidden, dispatch: forbidden })
  await goals.proposeAutonomous({ ...created, operationId: 'media-goal-original-admission' }, rootId, proposal)
  return { directory, projects, created, workflows, reader, forbidden, rootId, text, saved, target, graphRequirement, workflowOnly, proposal, goals, gates, continuations,
    evaluate: () => goals.evaluateRoot(created.projectId, rootId, true),
    repair: async () => continueCreativeGoal({ projects, goals, gates, reader, continuations }, (await projects.get('operation', rootId))!, await goals.evaluateRoot(created.projectId, rootId, true)),
  }
}

describe('Autonomy R2 saved native workflow versus complete media goal', () => {
  it('accepts the complete saved workflow goal while the same graph cannot satisfy a finished-media goal', async () => {
    const workflow = await fixture(false), finished = await fixture(true)
    expect(await workflow.evaluate()).toMatchObject({ complete: true, status: 'Passed', conditions: [{ id: 'editable-reference-workflow', status: 'Passed' }] })
    const evaluation = await finished.evaluate()
    expect(evaluation.complete).toBe(false)
    expect(evaluation.conditions.map(condition => [condition.id, condition.status])).toEqual([['editable-reference-workflow', 'Passed'], ['finished-task', 'Blocked'], ['finished-original', 'Blocked']])
    expect((await finished.workflows.getWorkflow(finished.target.id)).nodes).toHaveLength(3)
    expect(finished.forbidden).not.toHaveBeenCalled(); expect(workflow.forbidden).not.toHaveBeenCalled()
    proofs.push({ id: 'actual-saved-workflow-only-complete-finished-media-still-missing', workflowEvaluation: await workflow.evaluate(), finishedEvaluation: evaluation, savedWorkflow: finished.saved, noGeneration: true })
  })

  it('keeps ordinary reference-image generation distinct from separate source-and-mask editing', async () => {
    const f = await fixture(false)
    expect((await f.evaluate()).complete).toBe(true)
    const maskProposal = structuredClone(f.workflowOnly)
    if (maskProposal.requirements[0]?.kind !== 'canvas_graph') throw Error('Expected graph requirement')
    const changed = { ...maskProposal, requirements: [{ ...maskProposal.requirements[0], nodes: maskProposal.requirements[0].nodes.map(node => node.key === 'generate' ? { ...node, data: { ...node.data, functionMode: 'image_editor' as const } } : node) }] }
    expect(() => parseCreativeGoalProposal(changed)).toThrow('separate image/mask')
    const current = await f.workflows.getWorkflow(f.target.id), masked: WorkflowDocument = { ...current, nodes: current.nodes.map(node => node.type === 'image_generation' ? { ...node, data: { ...node.data, functionMode: 'image_editor', imageEditorSource: { sourceNodeId: 'exact-reference', assetId: 'authorized-reference-identity' }, invocationInputs: [{ kind: 'asset', role: 'image', order: 0, assetId: 'authorized-reference-identity', contentIdentity: 'sha256:source-identity-fixture' }, { kind: 'asset', role: 'mask', order: 1, assetId: 'separate-mask-identity', contentIdentity: 'sha256:mask-identity-fixture' }] } } : node) }
    const savedMask = await f.workflows.saveWorkflow({ workflow: masked, expectedRevision: current.revision })
    const evaluation = await f.evaluate()
    expect(evaluation).toMatchObject({ complete: false, conditions: [{ id: 'editable-reference-workflow', status: 'Failed' }] })
    expect(f.forbidden).not.toHaveBeenCalled()
    proofs.push({ id: 'actual-saved-reference-generate-not-mask-and-mask-needs-two-identities', ordinarySavedGraph: f.saved, maskedSavedGraph: savedMask, evaluation, malformedMaskProposalRefused: true })
  })

  it('refuses downgrade to workflow-only or discussion and queues only missing media while preserving the complete original goal', async () => {
    const f = await fixture(true), goalBefore = (await f.goals.read(f.created.projectId, f.rootId))!, nativeBefore = await f.workflows.getWorkflow(f.target.id)
    for (const proposal of [f.workflowOnly, { purpose: 'goal_proposal', intent: 'discussion', slots: [], requirements: [] }]) await expect(f.goals.proposeAutonomous({ ...f.created, operationId: `media-goal-downgrade-${proposal.intent}-${proposal.slots.length}` }, f.rootId, proposal)).rejects.toMatchObject({ code: 'creative_goal_already_proposed' })
    expect(await f.repair()).toBe('repair_queued')
    const [repair] = (await f.projects.list('operation', f.created.projectId)).filter(row => row.value.repairOf === f.rootId)
    const objective = JSON.parse(String(repair!.value.text))
    expect(objective).toMatchObject({ rootTurnId: f.rootId, goalHash: goalBefore.hash, passedRequirementIds: ['editable-reference-workflow'], missing: [{ id: 'finished-task' }, { id: 'finished-original' }] })
    expect(repair!.value.frozenInput).toMatchObject({ nativeGoalText: f.text, nativeGoalTurnId: f.rootId })
    expect(repair!.value.goalScope).toMatchObject({ hash: goalBefore.hash, requirementIds: ['editable-reference-workflow', 'finished-task', 'finished-original'] })
    expect(await f.goals.read(f.created.projectId, f.rootId)).toEqual(goalBefore)
    expect(await f.workflows.getWorkflow(f.target.id)).toEqual(nativeBefore)
    expect((await f.evaluate()).complete).toBe(false); expect(f.forbidden).not.toHaveBeenCalled()
    proofs.push({ id: 'no-draft-downgrade-original-finished-goal-immutable-missing-media-only-repair', originalGoal: goalBefore, repair: repair!.value, repairObjective: objective, savedWorkflowUnchanged: true, noMediaSubmission: true })
  })
})
