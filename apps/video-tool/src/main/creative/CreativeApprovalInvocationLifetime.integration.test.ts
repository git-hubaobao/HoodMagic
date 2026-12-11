import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { CreativeToolApproval } from '../../shared/creative/contracts'
import type { CreativeToolScope } from '../../shared/creative/tools'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeToolApprovals } from './CreativeToolApprovals'
import { createCreativeProjectAdmissionBarrier } from './CreativeProjectAdmissionBarrier'
import type { RuntimeToolInvocation, RuntimeToolReceipt } from './runtime/contracts'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
const wait = async (read: () => Promise<boolean>) => { const deadline = Date.now() + 2500; while (!await read()) { if (Date.now() > deadline) throw new Error('approval_lifetime_fixture_timeout'); await new Promise(done => setTimeout(done, 5)) } }
const args = { title: 'One exact rejected native action', text: 'This native document must not be recreated under a replacement model call ID.', expectedRevision: 0 }
const normalizedSameArgs = { expectedRevision: 0, text: args.text, title: args.title }

async function fixture() {
  const temporary = resolve('../../tmp/autonomy-r2-runtime/approval-lifetime'); await mkdir(temporary, { recursive: true })
  const directory = await mkdtemp(join(temporary, 'profile-')), repository = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
  cleanup.push(() => repository.close())
  const projects = new CreativeProjectService(repository, new VideoToolDataStore(join(directory, 'data.json')))
  const created = await projects.createProject({ operationId: 'lifetime-project', title: 'Exact original approval lifetime', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const runtimeSessionId = 'original-runtime-session', runtimeKey = 'original-runtime-epoch'
  const service = new CreativeHarnessService({ projects, directory,
    admission: createCreativeProjectAdmissionBarrier({ resolveGenerationProjects: async () => [] }), ports: {}, animation: {} as AnimationApi,
    extensions: new CreativeExtensions({ projects, root: join(directory, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
    runtimeExecutable: async () => { throw new Error('No official runtime in this Main authority fixture') }, runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }),
    resolveModel: async () => { throw new Error('No model/network request is authorized by this local authority fixture') },
  })
  cleanup.push(() => service.close())
  const context = { projectId: created.projectId, ownerSessionId: created.sessionId, runtimeKey, storeId: 'original-scheduler', extensionFingerprint: '', runtime: { stop: vi.fn(async () => {}), close: async () => {} }, scheduler: { shutdown: async () => {}, waitForIdle: async () => {}, snapshot: () => ({ works: [], budgets: {}, paused: false }), cancel: async () => {}, pause: async () => {} } }
  const access = service as unknown as { runtimes: Map<string, Promise<unknown>>; turnsByRuntimeSession: Map<string, string>; toolApprovals: CreativeToolApprovals; execute(projectId: string, context: unknown, invocation: RuntimeToolInvocation, signal: AbortSignal): Promise<RuntimeToolReceipt> }
  access.runtimes.set(runtimeKey, Promise.resolve(context))
  const bindTurn = async (turnId: string, options: { rootTurnId?: string; sessionId?: string; runtimeSessionId?: string } = {}) => {
    const ownerSessionId = options.sessionId ?? created.sessionId, ownerRuntimeSessionId = options.runtimeSessionId ?? runtimeSessionId
    const session = (await projects.get('session', ownerSessionId))!
    const previousTurn = access.turnsByRuntimeSession.get(ownerRuntimeSessionId), previous = previousTurn ? await projects.get('operation', previousTurn) : undefined
    await projects.commit(`bind-explicit-user-turn:${turnId}`, {}, [
      { kind: 'session', id: ownerSessionId, projectId: created.projectId, expectedRevision: session.revision, value: { ...session.value, runtimeSessionId: ownerRuntimeSessionId, runtimeBinding: runtimeKey, messages: [...session.value.messages as unknown[], { id: turnId, turnId, role: 'user', text: 'Create the requested native document once.', createdAt: new Date().toISOString() }] } },
      { kind: 'operation', id: turnId, projectId: created.projectId, expectedRevision: 0, value: { phase: 'running', sessionId: ownerSessionId, runtimeSessionId: ownerRuntimeSessionId, runtimeKey, inputId: `input-${turnId}`, text: 'Create the requested native document once.', ...(options.rootTurnId ? { frozenInput: { nativeGoalTurnId: options.rootTurnId } } : {}) } },
      ...(previous ? [{ kind: 'operation' as const, id: previous.id, projectId: created.projectId, expectedRevision: previous.revision, value: { ...previous.value, phase: 'completed' } }] : []),
    ], null)
    access.turnsByRuntimeSession.set(ownerRuntimeSessionId, turnId)
  }
  await bindTurn('original-proven-user-turn')
  const settings = await service.settings()
  await service.request({ type: 'saveSettings', operationId: 'manual-policy', expectedRevision: settings.revision, settings: { ...settings.settings, reviewPolicy: 'manual' } })
  const pending = async () => (await service.request({ type: 'toolApprovals', projectId: created.projectId, sessionId: created.sessionId })).result as CreativeToolApproval[]
  let verdict = 0
  const answer = (approval: CreativeToolApproval, decision: 'approve' | 'reject') => service.request({ type: 'resolveToolApproval', projectId: created.projectId, sessionId: created.sessionId, operationId: `human-verdict-${++verdict}`, approvalId: approval.id, expectedRevision: approval.revision, decision })
  const invoke = (callId: string, signal = new AbortController().signal, messageId = 'original-model-message', inputArgs = args, ownerRuntimeSessionId = runtimeSessionId) => access.execute(created.projectId, context, { sessionId: ownerRuntimeSessionId, messageId, callId, toolName: 'project_document', args: inputArgs }, signal)
  const automatic = async () => { const current = await service.settings(); await service.request({ type: 'saveSettings', operationId: 'switch-automatic-without-new-user-turn', expectedRevision: current.revision, settings: { ...current.settings, reviewPolicy: 'automatic' } }) }
  const evidence = async (scenario: string, status: 'Passed' | 'Failed', data: Record<string, unknown>) => {
    const output = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/runtime/approval-lifetime', scenario); await mkdir(output, { recursive: true })
    await writeFile(join(output, `actual-main-audit-${Date.now()}.json`), JSON.stringify({ status, scenario, boundary: 'Production CreativeHarnessService.execute and ToolApprovals + disk SQLite/ProjectService. Trusted runtime-session mapping and explicit durable owning user turn. No official runtime/model/renderer/package UI or provider was used.', profile: directory, ...created, runtimeSessionId, runtimeKey, activeTurnId: access.turnsByRuntimeSession.get(runtimeSessionId), documents: await projects.list('document', created.projectId), approvals: await access.toolApprovals.list(created.projectId, created.sessionId, true), gates: await service.gates.list(created.projectId), ...data }, null, 2), { flag: 'wx' })
  }
  return { projects, created, service, approvals: access.toolApprovals, pending, answer, invoke, automatic, bindTurn, evidence }
}

describe('R04 exact live invocation expiry and same-turn rejected action identity through production Main', () => {
  it('does not revive a retired live call when a late approval verdict is recorded', async () => {
    const f = await fixture(), execution = f.invoke('retired-original-call').catch(error => error)
    await wait(async () => (await f.pending()).length === 1)
    const approval = (await f.pending())[0]!, record = (await f.projects.get('operation', approval.id))!, scope = record.value.scope as CreativeToolScope
    expect(approval.turnId).toBe('original-proven-user-turn')
    f.approvals.retire(scope)
    const lateVerdict = await f.answer(approval, 'approve'), outcome = await execution
    const duplicate = await f.invoke('retired-original-call').catch(error => error)
    await f.evidence('retired-late-approve', 'Passed', { approval, lateVerdict, outcome: { code: outcome.code, outcome: outcome.outcome }, duplicate: { code: duplicate.code }, original: await f.projects.get('operation', scope.operationId) })
    expect(outcome).toMatchObject({ code: 'tool_approval_interrupted', outcome: 'not_executed' })
    expect(duplicate).toMatchObject({ code: 'tool_approval_interrupted' })
    expect(await f.projects.list('document', f.created.projectId)).toEqual([])
    expect(await f.pending()).toEqual([])
  })

  it('rejects late approval after abort invalidates the exact pending invocation', async () => {
    const f = await fixture(), controller = new AbortController(), execution = f.invoke('aborted-original-call', controller.signal).catch(error => error)
    await wait(async () => (await f.pending()).length === 1)
    const approval = (await f.pending())[0]!
    controller.abort(); const outcome = await execution
    const lateVerdict = await f.answer(approval, 'approve').catch(error => error)
    await f.evidence('aborted-late-approve', 'Passed', { approval, outcome: { code: outcome.code }, lateVerdict: { code: lateVerdict.code } })
    expect(outcome).toMatchObject({ code: 'tool_approval_interrupted', outcome: 'not_executed' })
    expect(lateVerdict).toMatchObject({ code: 'tool_approval_interrupted' })
    expect(await f.projects.list('document', f.created.projectId)).toEqual([])
  })

  it.each(['manual', 'automatic'] as const)('keeps one proven user-turn rejection authoritative when model changes call/message IDs under %s policy', async policy => {
    const f = await fixture(), first = f.invoke('model-call-a').catch(error => error)
    await wait(async () => (await f.pending()).length === 1)
    const rejected = (await f.pending())[0]!
    expect(rejected.turnId).toBe('original-proven-user-turn')
    await f.answer(rejected, 'reject'); expect(await first).toMatchObject({ code: 'tool_approval_rejected' })
    const sameIdentity = await f.invoke('model-call-a').catch(error => error)
    expect(sameIdentity).toMatchObject({ code: 'tool_approval_rejected' })
    if (policy === 'automatic') await f.automatic()
    let settled = false
    const replacement = f.invoke('model-call-b', new AbortController().signal, 'replacement-model-message', normalizedSameArgs).then(value => { settled = true; return value }, error => { settled = true; return error })
    await wait(async () => settled || (await f.pending()).length > 0)
    const replacementApprovals = await f.pending(), documentsBeforeCleanup = await f.projects.list('document', f.created.projectId)
    // Retain the observed second prompt before rejecting it solely to release
    // this test's waiter; the assertion below still fails on that re-prompt.
    if (replacementApprovals.length) await f.answer(replacementApprovals[0]!, 'reject')
    const outcome = await replacement
    const passed = replacementApprovals.length === 0 && documentsBeforeCleanup.length === 0 && outcome.code === 'tool_approval_rejected'
    await f.evidence(`rejected-new-model-identity-${policy}`, passed ? 'Passed' : 'Failed', { rejected, policyAfterRejection: policy, sameArgsDifferentPropertyOrder: normalizedSameArgs, replacementApprovalsBeforeCleanup: replacementApprovals, documentsBeforeCleanup, outcome: { code: outcome.code, state: outcome.state }, sameIdentityCode: sameIdentity.code })
    expect(replacementApprovals).toEqual([])
    expect(documentsBeforeCleanup).toEqual([])
    expect(outcome).toMatchObject({ code: 'tool_approval_rejected', outcome: 'not_executed' })
  })

  it('permits the same native action only after an explicit new user turn supplies fresh authority', async () => {
    const f = await fixture(), first = f.invoke('old-model-call').catch(error => error)
    await wait(async () => (await f.pending()).length === 1)
    await f.answer((await f.pending())[0]!, 'reject'); expect(await first).toMatchObject({ code: 'tool_approval_rejected' })
    await f.bindTurn('explicit-new-user-turn'); await f.automatic()
    const outcome = await f.invoke('new-user-authorized-call', new AbortController().signal, 'new-user-model-message', normalizedSameArgs)
    await f.evidence('explicit-new-user-turn', 'Passed', { outcome })
    expect(outcome.state).toBe('completed')
    expect(await f.projects.list('document', f.created.projectId)).toHaveLength(1)
  })

  it('keeps the original rejection across a persisted automatic repair input sharing the same root goal', async () => {
    const f = await fixture(), first = f.invoke('root-rejected-call').catch(error => error)
    await wait(async () => (await f.pending()).length === 1)
    await f.answer((await f.pending())[0]!, 'reject'); expect(await first).toMatchObject({ code: 'tool_approval_rejected' })
    await f.bindTurn('persisted-repair-followup', { rootTurnId: 'original-proven-user-turn' }); await f.automatic()
    const outcome = await f.invoke('repair-new-call', new AbortController().signal, 'repair-model-message', normalizedSameArgs).catch(error => error)
    await f.evidence('repair-same-root-rejection', outcome.code === 'tool_approval_rejected' ? 'Passed' : 'Failed', { repairInput: await f.projects.get('operation', 'persisted-repair-followup'), outcome: { code: outcome.code, state: outcome.state } })
    expect(outcome).toMatchObject({ code: 'tool_approval_rejected', outcome: 'not_executed' })
    expect(await f.projects.list('document', f.created.projectId)).toEqual([])
    expect(await f.pending()).toEqual([])
  })

  it('allows a different authorized action in the same user turn without reviving its rejected action', async () => {
    const f = await fixture(), first = f.invoke('rejected-content').catch(error => error)
    await wait(async () => (await f.pending()).length === 1)
    await f.answer((await f.pending())[0]!, 'reject'); expect(await first).toMatchObject({ code: 'tool_approval_rejected' })
    await f.automatic()
    const differentArgs = { ...args, text: 'A different authorized result chosen after the original action was rejected.' }
    const outcome = await f.invoke('different-content-call', new AbortController().signal, 'different-action-message', differentArgs)
    const refusedAgain = await f.invoke('old-content-another-id', new AbortController().signal, 'another-message', normalizedSameArgs).catch(error => error)
    await f.evidence('changed-args-same-turn', 'Passed', { differentArgs, outcome, refusedAgain: { code: refusedAgain.code } })
    expect(outcome.state).toBe('completed')
    expect(refusedAgain).toMatchObject({ code: 'tool_approval_rejected' })
    expect((await f.projects.list('document', f.created.projectId)).map(row => row.value.text)).toEqual([differentArgs.text])
  })

  it('scopes a human rejection to its owning session while a new explicitly owned session can execute its action', async () => {
    const f = await fixture(), first = f.invoke('session-a-rejected').catch(error => error)
    await wait(async () => (await f.pending()).length === 1)
    await f.answer((await f.pending())[0]!, 'reject'); expect(await first).toMatchObject({ code: 'tool_approval_rejected' })
    const second = await f.projects.createSession({ operationId: 'explicit-second-session', projectId: f.created.projectId, title: 'Independent explicit goal' }) as { sessionId: string }
    await f.bindTurn('second-session-explicit-user-turn', { sessionId: second.sessionId, runtimeSessionId: 'second-runtime-session' }); await f.automatic()
    const outcome = await f.invoke('session-b-new-call', new AbortController().signal, 'second-session-model-message', normalizedSameArgs, 'second-runtime-session')
    const originalStillRefused = await f.invoke('session-a-replacement', new AbortController().signal, 'session-a-another-message', normalizedSameArgs).catch(error => error)
    await f.evidence('independent-owning-session', 'Passed', { secondSession: second, outcome, originalStillRefused: { code: originalStillRefused.code } })
    expect(outcome.state).toBe('completed')
    expect(originalStillRefused).toMatchObject({ code: 'tool_approval_rejected' })
    expect((await f.projects.list('document', f.created.projectId)).map(row => row.value.sourceSessionId)).toEqual([second.sessionId])
  })

  it('rechecks the original action rejection after another already-waiting call receives a later approval', async () => {
    const f = await fixture(), first = f.invoke('parallel-original-reject').catch(error => error), concurrent = f.invoke('parallel-second-call', new AbortController().signal, 'parallel-model-message', normalizedSameArgs).catch(error => error)
    await wait(async () => (await f.pending()).length === 2)
    const requests = await f.pending()
    await f.answer(requests[0]!, 'reject')
    await f.answer(requests[1]!, 'approve')
    const results = await Promise.all([first, concurrent])
    await f.evidence('parallel-reject-before-approved-dispatch', results.every(result => result.code === 'tool_approval_rejected') ? 'Passed' : 'Failed', { requests, results: results.map(result => ({ code: result.code, state: result.state })) })
    expect(results).toEqual([expect.objectContaining({ code: 'tool_approval_rejected' }), expect.objectContaining({ code: 'tool_approval_rejected' })])
    expect(await f.projects.list('document', f.created.projectId)).toEqual([])
  })

  it('reads the durable action refusal after reconstructing the approval authority without relying on retired IDs', async () => {
    const f = await fixture(), first = f.invoke('durable-original-reject').catch(error => error)
    await wait(async () => (await f.pending()).length === 1)
    const original = (await f.pending())[0]!
    await f.answer(original, 'reject'); expect(await first).toMatchObject({ code: 'tool_approval_rejected' })
    const reconstructed = new CreativeToolApprovals(f.projects); cleanup.push(() => reconstructed.close())
    const outcome = await reconstructed.assertNotRejected({ scope: { ...f.created, operationId: 'replacement-in-reconstructed-Main' }, toolName: 'project_document', args: normalizedSameArgs, turnId: 'original-proven-user-turn' }).then(() => undefined, error => error)
    await f.evidence('durable-rejection-authority-reconstructed', outcome?.code === 'tool_approval_rejected' ? 'Passed' : 'Failed', { original, outcome: { code: outcome?.code } })
    expect(outcome).toMatchObject({ code: 'tool_approval_rejected' })
    expect(await f.projects.list('document', f.created.projectId)).toEqual([])
  })
})
