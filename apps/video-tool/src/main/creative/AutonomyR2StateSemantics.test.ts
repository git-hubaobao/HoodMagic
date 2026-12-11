import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { CreativeConversationEvent, CreativeRecord } from '../../shared/creative/contracts'
import type { CreativeToolReceipt } from '../../shared/creative/tools'
import { creativeActivitySteps, creativeTurnExecutionPresentation, creativeVisibleActivitySteps } from '../../renderer/src/features/creative/creativeRuntimePresentation'
import { assessCreativeInputDelivery } from './CreativeInputDeliveryAssessment'
import { continueCreativeGoal } from './CreativeGoalRepair'
import { RuntimeToolLoopGuard } from './runtime/RuntimeToolLoopGuard'

const proofs: Record<string, unknown>[] = []
afterEach(() => vi.restoreAllMocks())
afterAll(async () => {
  const output = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/validation/state-semantics'); await mkdir(output, { recursive: true })
  await writeFile(join(output, `report-${Date.now()}.json`), JSON.stringify({ status: proofs.length === 5 ? 'Passed' : 'Failed', expectedProofs: 5, actualProofs: proofs.length,
    boundary: 'Actual production pure presentation, native delivery assessment, no-progress guard and accepted-task continuation selection with controlled immutable records/ports. U only: no SQLite, transport, autonomous model, native supplier, Renderer/CSS, process restart or packaged app. The scheduler test verifies one original persistent-registration decision and reuse of an existing durable-record DTO; actual durable storage/recovery has separate M/D evidence.', proofs }, null, 2) + '\n', { flag: 'wx' })
})
const record = (id: string, value: Record<string, unknown>, kind: CreativeRecord['kind'] = 'operation'): CreativeRecord => ({ kind, id, projectId: 'p', revision: 1, createdAt: '2026-11-17T00:00:00Z', updatedAt: '2026-11-17T00:00:00Z', value })
const event = (partId: string, sequence: number, state: CreativeConversationEvent['state'], extra: Partial<CreativeConversationEvent> = {}): CreativeConversationEvent => ({ projectId: 'p', sessionId: 's', turnId: 't', sequence, type: 'tool_summary', partId, tool: 'canvas_read', ...(state ? { state } : {}), ...extra })
const receipt = (operationId: string, phase: CreativeToolReceipt['phase'], extra: Partial<CreativeToolReceipt> = {}): CreativeToolReceipt => ({ operationId, projectId: 'p', sessionId: 's', tool: 'chat_video_generate', phase, artifacts: [], targets: [], readVersions: [], warnings: [], nextActions: [], result: {}, ...extra })

describe('Autonomy R2 independent state semantics', () => {
  it('keeps original admission, running execution, accepted wait, pending review, saved target and disconnected observation independent from delivery', async () => {
    const admitted = record('t', { phase: 'running', inputId: 'original-input', inputClaim: { claimId: 'original-claim' }, toolOperationIds: ['saved-document', 'accepted-video'] })
    const saved = receipt('saved-document', 'completed', { tool: 'project_document', result: { documentId: 'editable-original', revision: 4 } })
    const accepted = receipt('accepted-video', 'accepted', { result: { taskId: 'original-video-task' } })
    const originals = new Map([['saved-document', record('saved-document', { phase: 'completed', receipt: saved })], ['accepted-video', record('accepted-video', { phase: 'completed', receipt: accepted })]])
    const aggregate = vi.fn(async () => ({ verified: true, delivery: 'ready' as const })), verifier = { aggregate, verify: vi.fn(), collect: vi.fn() }
    const before = JSON.stringify({ admitted, originals: [...originals] })
    const assessed = await assessCreativeInputDelivery({ projectId: 'p', sessionId: 's', turn: admitted, projects: { get: async (_kind, id) => originals.get(id) }, verifier })
    expect(assessed).toEqual({ verified: false, delivery: 'pending' }); expect(aggregate).not.toHaveBeenCalled()
    const tools = [event('saved-document', 1, 'completed', { targetRefs: [{ kind: 'document', id: 'editable-original', revision: 4 }] }), event('accepted-video', 2, 'waiting_media'), event('actual-review', 3, 'waiting_user')]
    const view = creativeTurnExecutionPresentation({ tools, sessionId: 's', turnId: 't', execution: { sessionId: 's', turnId: 't', state: 'waiting_user', waitingReason: 'approval', synchronizing: true, unresolvedOperationIds: [] }, language: 'en' })
    expect(view).toMatchObject({ state: 'waiting_user', phase: 'approval', dynamic: false, label: 'Synchronizing · Last confirmed state' })
    expect(view.tools.map(item => item.partId)).toEqual(['saved-document', 'accepted-video', 'actual-review'])
    expect(view.tools[0]!.targetRefs).toEqual([{ kind: 'document', id: 'editable-original', revision: 4 }])
    const ended = creativeTurnExecutionPresentation({ tools, status: event('runtime-ended', 4, 'completed'), sessionId: 's', turnId: 't', language: 'en' })
    expect(ended.state).toBe('completed')
    expect(await assessCreativeInputDelivery({ projectId: 'p', sessionId: 's', turn: admitted, projects: { get: async (_kind, id) => originals.get(id) }, verifier })).toEqual(assessed)
    expect(JSON.stringify({ admitted, originals: [...originals] })).toBe(before)
    proofs.push({ id: 'six-facts-pure-reply-review-connection-not-native-delivery', admitted, assessed, view, endedState: ended.state, nativeTarget: saved.result })
  })

  it('keeps an older active worker and exact pending review visible together when only successful history folds', () => {
    const running = event('worker-running', 1, 'running'), pending = event('worker-review', 2, 'waiting_user')
    const successful = Array.from({ length: 12 }, (_, i) => event(`successful-${i}`, i + 3, 'completed', { tool: 'canvas_apply', activity: { action: { zh: '修改画板', en: 'Edit Canvas' }, category: 'write' } }))
    const steps = creativeActivitySteps([running, pending, ...successful]), visible = creativeVisibleActivitySteps(steps, 3)
    expect(visible.visible.map(step => step.latest.partId)).toEqual(['worker-running', 'worker-review', 'successful-9', 'successful-10', 'successful-11'])
    expect(visible.earlier).toHaveLength(9); expect(visible.earlier.every(step => step.latest.state === 'completed')).toBe(true)
    expect(steps).toHaveLength(14)
    proofs.push({ id: 'pure-running-worker-review-coexist-only-successful-history-folds', visible: visible.visible.map(step => ({ id: step.latest.partId, state: step.latest.state })), foldedSuccessfulCount: visible.earlier.length })
  })

  it('uses only current exact unresolved operation identities while retaining old and foreign history as independent facts', () => {
    const tools = [event('old-unknown', 1, 'reconciliation_required'), event('current-unknown', 2, 'reconciliation_required'), event('foreign-turn', 3, 'reconciliation_required', { turnId: 'other-turn' }), event('foreign-session', 4, 'reconciliation_required', { sessionId: 'other-session' }), event('native-saved', 5, 'completed')]
    const current = { sessionId: 's', turnId: 't', state: 'running' as const }
    const blocked = creativeTurnExecutionPresentation({ tools, sessionId: 's', turnId: 't', execution: { ...current, unresolvedOperationIds: ['current-unknown'] }, language: 'en' })
    expect(blocked.state).toBe('reconciliation_required'); expect(blocked.dynamic).toBe(false)
    const released = creativeTurnExecutionPresentation({ tools, sessionId: 's', turnId: 't', execution: { ...current, unresolvedOperationIds: [] }, language: 'en' })
    expect(released).toMatchObject({ state: 'running', dynamic: true })
    expect(released.tools.map(item => item.partId)).toEqual(['old-unknown', 'current-unknown', 'native-saved'])
    const wrongExecution = creativeTurnExecutionPresentation({ tools: [], sessionId: 's', turnId: 't', execution: { sessionId: 'other-session', turnId: 't', state: 'reconciliation_required' }, language: 'en' })
    expect(wrongExecution.execution).toBeUndefined(); expect(wrongExecution.state).toBe('completed')
    proofs.push({ id: 'pure-current-exact-gate-scope-old-foreign-history-not-authority', blocked, released, foreignExecutionIgnored: true })
  })

  it('does not count elapsed time or a still pending model/native invocation as repeated business observations', () => {
    const guard = new RuntimeToolLoopGuard('long-session', 'long-input'), before = guard.snapshot()
    guard.modelStarted(); guard.toolStarted()
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-18T23:59:59Z'))
    expect(guard.draining).toBe(true); expect(guard.snapshot()).toEqual(before)
    expect(guard.correction()).toBeUndefined(); expect(guard.shouldStop()).toBe(false); expect(guard.stopProof()).toBeUndefined()
    guard.modelFinished(); expect(guard.draining).toBe(true)
    guard.toolFinished(); expect(guard.draining).toBe(false)
    expect(guard.snapshot().observations).toBe(0); expect(guard.stopProof()).toBeUndefined()
    guard.returned({ sessionId: 'long-session', inputId: 'long-input', messageId: 'actual-completed-message', callId: 'actual-finished-read', toolName: 'canvas_read', args: { workflowId: 'original-canvas' } }, { operationId: 'original-long-read', state: 'read', targetRefs: [], result: { id: 'original-canvas', nodes: [{ id: 'actual-node' }] } })
    expect(guard.snapshot().observations).toBe(1); expect(guard.correction()).toBeUndefined()
    proofs.push({ id: 'pure-long-task-clock-and-pending-not-business-cycles', before, afterActualCompletion: guard.snapshot(), noPrematureProof: true })
  })

  it('selects one persistent continuation for an accepted original and reuses that exact saved wait instead of busy polling or queuing repair', async () => {
    const root = record('root-original', { sessionId: 's', frozenInput: { nativeGoalTurnId: 'root-original', nativeGoalText: 'Deliver the finished original video' }, toolOperationIds: ['original-accepted-video'] })
    const source = record('original-accepted-video', { phase: 'completed', scope: { projectId: 'p', sessionId: 's', operationId: 'original-accepted-video' }, receipt: receipt('original-accepted-video', 'accepted') })
    const goal = { version: 2, status: 'confirmed', hash: 'original-goal-hash', generation: 3, admission: { kind: 'policy_admitted' }, proposal: { requirements: [{ id: 'finished-original' }] } }
    const saved: { value: { sourceOperationId: string; goalScope: { rootTurnId: string }; state: string } }[] = []
    const register = vi.fn(async (_scope, _turn, input, admission) => { const entry = { value: { sourceOperationId: input.sourceOperationId, goalScope: admission.scope, state: 'waiting_native' } }; saved.push(entry); return entry })
    const commit = vi.fn(async () => { throw Error('Accepted work must not queue another repair') }), nativeRead = vi.fn(async () => { throw Error('Accepted task must use its own continuation, not inline busy polling') })
    const dependencies = { projects: { get: async (_kind: string, id: string) => id === root.id ? root : id === source.id ? source : undefined, session: async () => record('s', { paused: false, lifecycle: 'active' }, 'session'), list: async () => [], commit }, goals: { read: async () => goal, admissionChecks: async () => [] }, gates: { contextFacts: async () => ({ gates: [] }) }, reader: { read: nativeRead }, continuations: { list: async () => saved, register } } as unknown as Parameters<typeof continueCreativeGoal>[0]
    const evaluation = { goal: 'native', status: 'Failed', replyEnded: true, complete: false, code: 'native_goal_incomplete', goalRef: { rootTurnId: root.id, hash: goal.hash, generation: goal.generation }, conditions: [{ id: 'finished-original', status: 'Blocked', code: 'native_not_terminal', refs: [] }] } as const
    expect(await continueCreativeGoal(dependencies, root, evaluation)).toBe('waiting_native')
    expect(await continueCreativeGoal(dependencies, root, evaluation)).toBe('waiting_native')
    expect(register).toHaveBeenCalledTimes(1)
    expect(register).toHaveBeenCalledWith({ projectId: 'p', sessionId: 's', operationId: 'goal-wait:root-original:original-accepted-video' }, root.id, expect.objectContaining({ sourceOperationId: source.id, stepId: expect.stringMatching(/^goal-/u), objective: expect.stringContaining('Never regenerate or resubmit this source') }), { scope: { rootTurnId: root.id, hash: goal.hash, generation: goal.generation, requirementIds: ['finished-original'] }, readChecks: [] })
    expect(commit).not.toHaveBeenCalled(); expect(nativeRead).not.toHaveBeenCalled()
    saved[0]!.value.state = 'reconciliation_required'
    expect(await continueCreativeGoal(dependencies, root, evaluation)).toBe('unknown')
    expect(register).toHaveBeenCalledTimes(1)
    proofs.push({ id: 'pure-original-accepted-task-one-durable-wait-selection-no-busy-poll', registration: register.mock.calls[0], existingWait: saved, registerCalls: register.mock.calls.length, inlineReads: nativeRead.mock.calls.length, repairCommits: commit.mock.calls.length })
  })
})
