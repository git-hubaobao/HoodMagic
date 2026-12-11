import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeGoalContracts } from './CreativeGoalContracts'
import { creativeFingerprint } from './CreativeStore'
import type { GoalNativeReader, GoalNativeRef, GoalNativeSnapshot, GoalPolicyAdmissionResult, GoalProposal, GoalScope } from './CreativeGoalTypes'

// Actual SQLite, Main goal admission, immutable native identities and restart.
// Reader facts are deterministic local fixtures; this is neither model planning,
// a real media supplier nor an Electron/package UI test.
const repositories = new Set<SqliteGenerationRepository>()
const proofs: Readonly<Record<string, unknown>>[] = []
const output = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/validation/goal-policy')
afterEach(async () => { vi.restoreAllMocks(); await Promise.all([...repositories].map(repository => repository.close())); repositories.clear() })
afterAll(async () => {
  await mkdir(output, { recursive: true })
  await writeFile(join(output, `report-${Date.now()}.json`), JSON.stringify({
    status: proofs.length === 12 ? 'Passed' : 'Failed', expectedProofs: 12, actualProofs: proofs.length,
    boundary: 'Production CreativeGoalContracts + CreativeProjectService + real SQLite; native reader snapshots are deterministic fixtures. No runtime, model, supplier, cloud upload or packaged App.',
    realAutonomousModel: 'Unrun', realMediaSupplier: 'Unrun', productionElectronMain: 'Unrun', actualPackage: 'Unrun', proofs,
  }, null, 2) + '\n', { flag: 'wx' })
})
const discussion: GoalProposal = { purpose: 'goal_proposal', intent: 'discussion', slots: [], requirements: [] }
const proposal: GoalProposal = {
  purpose: 'goal_proposal', intent: 'native',
  slots: [{ id: 'first', kind: 'chat_message', source: 'created' }, { id: 'second', kind: 'chat_message', source: 'created' }],
  requirements: [{ id: 'first-text', kind: 'text_exact', targetSlot: 'first', text: 'First native body' }, { id: 'second-text', kind: 'text_exact', targetSlot: 'second', text: 'Second native body' }],
}
const refs = [{ kind: 'chat_message' as const, id: 'first-native-message', parentId: 'native-chat' }, { kind: 'chat_message' as const, id: 'second-native-message', parentId: 'native-chat' }] as const
async function setup(frozenPolicy: 'automatic' | 'manual' = 'automatic', currentPolicy: 'automatic' | 'manual' = 'automatic') {
  const parent = resolve('../../tmp/autonomy-r2-validation/goal-policy'); await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'profile-')), database = join(directory, 'generation.sqlite'), repository = new SqliteGenerationRepository(database); repositories.add(repository)
  const data = new VideoToolDataStore(join(directory, 'data.json')), projects = new CreativeProjectService(repository, data)
  const created = await projects.createProject({ operationId: 'project-create', title: 'R2 Main policy authority', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const rootTurnId = 'original-admitted-root', text = '请自主创建两条原生正文，读取核验后交付可人工续改的作品。', userMessageId = 'saved-original-user-message'
  const session = await projects.session(created.sessionId), permission = { accessPolicy: 'project_native', writeTargetRefs: [] }
  await projects.commit('admit-exact-root-and-user', {}, [
    { kind: 'settings', id: 'creative-settings', expectedRevision: 0, value: { reviewPolicy: currentPolicy } },
    { kind: 'operation', id: rootTurnId, projectId: created.projectId, expectedRevision: 0, value: { phase: 'running', sessionId: created.sessionId, inputId: 'admitted-input-id', text, frozenInput: { settings: { reviewPolicy: frozenPolicy }, nativeContextPermission: permission, nativeGoalTurnId: rootTurnId, nativeGoalText: text, nativeGoalMessageId: userMessageId }, toolOperationIds: [] } },
    { kind: 'session', id: created.sessionId, projectId: created.projectId, expectedRevision: session.revision, value: { ...session.value, messages: [{ id: userMessageId, role: 'user', turnId: rootTurnId, text, createdAt: new Date().toISOString() }] } },
  ], null)
  const snapshots = new Map<string, GoalNativeSnapshot>()
  const forbidden = vi.fn(async (): Promise<never> => { throw Error('This scenario must not read a media delivery, adoption or observation.') })
  const reader: GoalNativeReader = {
    resolveExisting: vi.fn(async (_context, ref: GoalNativeRef) => ({ ref })),
    created: vi.fn(async (_context, sourceOperationId) => ({ sourceOperationId, rootTurnId, refs })),
    read: vi.fn(async (_context, ref) => { const snapshot = snapshots.get(ref.id); if (!snapshot) throw Error('Native object is not available'); return snapshot }),
    delivery: forbidden, adoption: forbidden, observations: forbidden,
    versions: vi.fn(async (_context, reads: readonly Readonly<{ key: string; token: string }>[]) => Object.fromEntries(reads.map(read => [read.key, read.token]))),
  }
  const service = new CreativeGoalContracts(projects, reader), scope = { ...created, operationId: 'policy-propose' }
  const switchPolicy = async (reviewPolicy: 'automatic' | 'manual') => { const row = (await projects.get('settings', 'creative-settings'))!; await projects.commit(`switch-policy-${row.revision}`, {}, [{ kind: 'settings', id: row.id, expectedRevision: row.revision, value: { ...row.value, reviewPolicy } }], null) }
  return { directory, database, repository, data, projects, service, reader, snapshots, scope, rootTurnId, created, userMessageId, text, permission, switchPolicy, forbidden }
}
async function admitted(f: Awaited<ReturnType<typeof setup>>) {
  const result = await f.service.proposeAutonomous(f.scope, f.rootTurnId, proposal)
  expect(result.state).toBe('policy_admitted')
  return result as GoalPolicyAdmissionResult
}
describe('Autonomy R2 Main-owned automatic goal admission', () => {
  it('admits the saved full root once with a version 2 policy receipt, no human decision and exact original source', async () => {
    const f = await setup(), result = await admitted(f), contract = (await f.service.read(f.created.projectId, f.rootTurnId))!
    expect(result).toMatchObject({ source: 'Main_policy', policyVersion: 'autonomy-2026-11-17.1', contractVersion: 2 })
    expect(contract).toMatchObject({ version: 2, status: 'confirmed', decisionId: '', userMessageId: f.userMessageId, proposal, admission: { kind: 'policy_admitted', inputId: 'admitted-input-id', permissionHash: creativeFingerprint(f.permission) } })
    expect(contract.confirmation).toBeUndefined()
    expect(await f.projects.list('document', f.created.projectId)).toHaveLength(0)
    const receipt = (await f.projects.get('operation', contract.admission!.operationId))!
    expect(receipt.value).toMatchObject({ kind: 'goal_policy_admission', phase: 'completed', rootTurnId: f.rootTurnId, hash: contract.hash, admission: contract.admission })
    await expect(f.service.proposeAutonomous(f.scope, f.rootTurnId, proposal)).resolves.toEqual(result)
    await expect(f.service.proposeAutonomous({ ...f.scope, operationId: 'cannot-replace-admitted-goal' }, f.rootTurnId, proposal)).rejects.toMatchObject({ code: 'creative_goal_already_proposed' })
    expect((await f.projects.list('operation', f.created.projectId)).filter(row => row.value.kind === 'goal_policy_admission')).toHaveLength(1)
    expect(f.forbidden).not.toHaveBeenCalled()
    proofs.push({ id: 'automatic-v2-original-source-no-decision-idempotence', result, contract, receiptRevision: receipt.revision })
  })
  it('carries exact root and policy receipt revisions into the same SQLite admission CAS', async () => {
    const f = await setup(), result = await admitted(f), scope: GoalScope = { ...result.goalRef, requirementIds: ['first-text'] }
    await expect(f.service.requireScope(f.created.projectId, scope)).resolves.toMatchObject({ version: 2, status: 'confirmed' })
    const checks = await f.service.admissionChecks(f.created.projectId, scope), contract = (await f.service.read(f.created.projectId, f.rootTurnId))!
    expect(checks).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'operation', id: f.rootTurnId }), expect.objectContaining({ kind: 'operation', id: contract.admission!.operationId })]))
    const receipt = (await f.projects.get('operation', contract.admission!.operationId))!
    await f.projects.commit('concurrent-policy-receipt-change', {}, [{ kind: 'operation', id: receipt.id, projectId: f.created.projectId, expectedRevision: receipt.revision, value: { ...receipt.value, auditRevision: 'changed' } }], null)
    await expect(f.projects.commit('stale-goal-followup-admission', {}, [{ kind: 'operation', id: 'must-not-admit-followup', projectId: f.created.projectId, expectedRevision: 0, value: { phase: 'queued' } }], null, undefined, checks)).rejects.toThrow()
    expect(await f.projects.get('operation', 'must-not-admit-followup')).toBeUndefined()
    proofs.push({ id: 'version2-root-policy-CAS-admission', scope, checks, staleCommitPrevented: true })
  })
  it('binds actual created identities, confines workers, and re-evaluates saved native facts after SQLite reconstruction', async () => {
    const f = await setup(), result = await admitted(f), goalRef = result.goalRef
    await f.projects.commit('admit-local-worker', {}, [{ kind: 'work', id: 'admitted-worker', projectId: f.created.projectId, expectedRevision: 0, value: { sessionId: f.created.sessionId, state: 'running' } }], null)
    const assignment = await f.service.assign({ ...f.scope, operationId: 'assign-only-first-requirement' }, goalRef, 'admitted-worker', ['first-text'], 1)
    const workerScope = { ...f.scope, operationId: 'worker-bind-first-created', workItemId: 'admitted-worker' }
    const sourceOperationId = 'actual-main-create'
    await f.projects.commit('persist-native-creation-receipt', {}, [{ kind: 'operation', id: sourceOperationId, projectId: f.created.projectId, expectedRevision: 0, value: { phase: 'completed', scope: { ...workerScope, operationId: sourceOperationId }, receipt: { operationId: sourceOperationId, artifacts: refs } } }], null)
    await expect(f.service.bindCreated({ ...workerScope, operationId: 'worker-cannot-bind-unassigned' }, goalRef, 'second', sourceOperationId, 1)).rejects.toMatchObject({ code: 'creative_goal_assignment_expansion' })
    await f.service.bindCreated(workerScope, goalRef, 'first', sourceOperationId, 0)
    await f.service.bindCreated({ ...f.scope, operationId: 'primary-bind-second' }, goalRef, 'second', sourceOperationId, 1)
    const checks = await f.service.admissionChecks(f.created.projectId, assignment, 'admitted-worker')
    expect(checks).toContainEqual(expect.objectContaining({ kind: 'work', id: 'admitted-worker', expectedRevision: 2 }))
    await expect(f.service.admissionChecks(f.created.projectId, { ...assignment, requirementIds: ['first-text', 'second-text'] }, 'admitted-worker')).rejects.toMatchObject({ code: 'creative_goal_assignment_expansion' })
    f.snapshots.set(refs[0].id, { kind: 'text', ref: refs[0], token: 'first-revision-1', text: 'First native body' })
    f.snapshots.set(refs[1].id, { kind: 'text', ref: refs[1], token: 'second-revision-1', text: 'Missing required second body' })
    await expect(f.service.evaluateWork(f.created.projectId, 'admitted-worker', true)).resolves.toMatchObject({ status: 'Passed', complete: true })
    await expect(f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).resolves.toMatchObject({ complete: false })
    await f.repository.close(); repositories.delete(f.repository)
    const reopened = new SqliteGenerationRepository(f.database); repositories.add(reopened)
    const projects = new CreativeProjectService(reopened, new VideoToolDataStore(join(f.directory, 'data.json'))), service = new CreativeGoalContracts(projects, f.reader)
    await expect(service.requireScope(f.created.projectId, assignment)).resolves.toMatchObject({ version: 2, bindings: { first: { ref: refs[0] }, second: { ref: refs[1] } } })
    f.snapshots.set(refs[1].id, { kind: 'text', ref: refs[1], token: 'second-revision-2', text: 'Second native body' })
    const evaluation = await service.evaluateRoot(f.created.projectId, f.rootTurnId, true)
    expect(evaluation).toMatchObject({ goal: 'native', status: 'Passed', complete: true })
    expect(f.forbidden).not.toHaveBeenCalled()
    proofs.push({ id: 'policy-created-worker-restart-actual-readback', assignment, checks, evaluation, database: f.database })
  })
  it.each([['manual', 'automatic'], ['automatic', 'manual']] as const)('keeps frozen %s / current %s policy under human review', async (frozen, current) => {
    const f = await setup(frozen, current), result = await f.service.proposeAutonomous(f.scope, f.rootTurnId, discussion)
    expect(result.state).toBe('waiting_user')
    const contract = (await f.service.read(f.created.projectId, f.rootTurnId))!
    expect(contract).toMatchObject({ version: 1, status: 'pending_confirmation' }); expect(contract.admission).toBeUndefined()
    await f.switchPolicy('automatic')
    await expect(f.service.proposeAutonomous({ ...f.scope, operationId: 'policy-switch-cannot-approve-pending' }, f.rootTurnId, discussion)).rejects.toMatchObject({ code: 'creative_goal_already_proposed' })
    await expect(f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).resolves.toMatchObject({ status: 'Blocked', complete: false })
    expect((await f.projects.get('document', contract.decisionId))!.value).toMatchObject({ status: 'pending' })
    proofs.push({ id: `human-pending-survives-policy-change-${frozen}-${current}`, version: contract.version, decisionId: contract.decisionId })
  })
  it('retains legacy propose human-only semantics even under automatic policy', async () => {
    const f = await setup(), pending = await f.service.propose(f.scope, f.rootTurnId, discussion)
    expect(pending.state).toBe('waiting_user')
    await expect(f.service.proposeAutonomous({ ...f.scope, operationId: 'cannot-migrate-legacy-pending' }, f.rootTurnId, discussion)).rejects.toMatchObject({ code: 'creative_goal_already_proposed' })
    await f.service.answerHuman({ operationId: 'actual-human-confirms-legacy', projectId: f.created.projectId, decisionId: pending.decisionId, expectedRevision: pending.revision, answer: 'confirm_complete_checklist' })
    expect((await f.service.read(f.created.projectId, f.rootTurnId))!).toMatchObject({ version: 1, confirmation: { humanOperationId: 'actual-human-confirms-legacy' } })
    await expect(f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).resolves.toMatchObject({ status: 'Passed', complete: true })
    proofs.push({ id: 'legacy-human-only-actual-human-route', decisionId: pending.decisionId })
  })
  it('rejects model-supplied authority and worker root replacement without persisting an admission', async () => {
    const f = await setup()
    for (const extra of [{ approved: true }, { source: 'Main_policy' }, { authority: 'Main' }, { policyVersion: 'autonomy-2026-11-17.1' }, { reviewPolicy: 'automatic' }, { rootTurnId: f.rootTurnId }, { admission: { kind: 'policy_admitted' } }]) {
      await expect(f.service.proposeAutonomous(f.scope, f.rootTurnId, { ...proposal, ...extra })).rejects.toMatchObject({ outcome: 'not_executed' })
    }
    await expect(f.service.proposeAutonomous({ ...f.scope, workItemId: 'worker' }, f.rootTurnId, proposal)).rejects.toMatchObject({ code: 'creative_goal_primary_required' })
    expect(await f.service.read(f.created.projectId, f.rootTurnId)).toBeUndefined()
    expect(await f.projects.list('document', f.created.projectId)).toHaveLength(0)
    expect((await f.projects.list('operation', f.created.projectId)).some(row => row.value.kind === 'goal_policy_admission')).toBe(false)
    proofs.push({ id: 'closed-model-authority-and-primary-root-only', injectedVariants: 7, workerRejected: true })
  })
  it.each(['original-user-text', 'permission', 'policy-receipt', 'input-id', 'source-root'] as const)('rejects %s tampering before admitting more native work', async fault => {
    const f = await setup(), result = await admitted(f), goalScope: GoalScope = { ...result.goalRef, requirementIds: ['first-text'] }
    const root = (await f.projects.get('operation', f.rootTurnId))!
    if (fault === 'policy-receipt') {
      const contract = (await f.service.read(f.created.projectId, f.rootTurnId))!, receipt = (await f.projects.get('operation', contract.admission!.operationId))!
      await f.projects.commit('tamper-policy-receipt', {}, [{ kind: 'operation', id: receipt.id, projectId: f.created.projectId, expectedRevision: receipt.revision, value: { ...receipt.value, phase: 'unknown' } }], null)
    } else if (fault === 'original-user-text') {
      const session = await f.projects.session(f.created.sessionId), text = `${f.text} 此文本已被改写。`
      await f.projects.commit('tamper-full-original-user-source', {}, [
        { kind: 'operation', id: root.id, projectId: f.created.projectId, expectedRevision: root.revision, value: { ...root.value, text } },
        { kind: 'session', id: session.id, projectId: f.created.projectId, expectedRevision: session.revision, value: { ...session.value, messages: session.value.messages.map(message => ({ ...message, text })) } },
      ], null)
    } else {
      const fixed = root.value.frozenInput as Record<string, unknown>
      await f.projects.commit(`tamper-${fault}`, {}, [{ kind: 'operation', id: root.id, projectId: f.created.projectId, expectedRevision: root.revision, value: { ...root.value, ...(fault === 'input-id' ? { inputId: 'changed-input' } : fault === 'source-root' ? { workItemId: 'forged-primary' } : { frozenInput: { ...fixed, nativeContextPermission: { accessPolicy: 'expanded' } } }) } }], null)
    }
    await expect(f.service.requireScope(f.created.projectId, goalScope)).rejects.toMatchObject({ outcome: 'not_executed' })
    await expect(f.service.admissionChecks(f.created.projectId, goalScope)).rejects.toMatchObject({ outcome: 'not_executed' })
    await expect(f.service.evaluateRoot(f.created.projectId, f.rootTurnId, true)).rejects.toMatchObject({ outcome: 'not_executed' })
    proofs.push({ id: `policy-source-tamper-rejected-${fault}`, followupAdmissionPrevented: true })
  })
})
