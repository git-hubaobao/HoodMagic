import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { CreativeSnapshot } from '../../shared/creative/contracts'
import type { CreativeToolScope } from '../../shared/creative/tools'
import type { RuntimeToolInvocation, RuntimeToolReceipt } from './runtime/contracts'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeExtensions } from './CreativeExtensions'
import { recordCreativeRuntimeConnection } from './CreativeRuntimeConnection'
import { creativeTurnExecutionPresentation } from '../../renderer/src/features/creative/creativeRuntimePresentation'

const cleanup: (() => Promise<unknown> | unknown)[] = [], proofs: Record<string, unknown>[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); vi.restoreAllMocks() })
afterAll(async () => {
  const output = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/validation/fact-boundaries')
  await mkdir(output, { recursive: true })
  await writeFile(join(output, `report-${Date.now()}.json`), JSON.stringify({ status: proofs.length === 5 ? 'Passed' : 'Failed', expectedProofs: 5, actualProofs: proofs.length,
    boundary: 'Actual production Harness/ProjectService/decision/review/continuation/connection endpoints and SQLite. Native project_document execution is real; worker and input scheduling records are deterministic persisted fixtures, with no runtime transport. The pure presentation function only establishes the motion flag, not real CSS/IPC. A registered follow-up on an already-completed native document is not an accepted media provider job. No autonomous model, real media supplier, physical IME, production Electron process or packaged UI.', proofs }, null, 2) + '\n', { flag: 'wx' })
})
const wait = async (condition: () => Promise<boolean>) => { for (let n = 0; n < 200; n++) { if (await condition()) return; await new Promise(done => setTimeout(done, 5)) } throw Error('fact_boundary_timeout') }
function documentId(receipt: RuntimeToolReceipt): string {
  const ref = receipt.targetRefs[0]
  if (!ref || typeof ref !== 'object' || !('id' in ref) || typeof ref.id !== 'string' || !('kind' in ref) || ref.kind !== 'document') throw Error('Expected exact native document artifact')
  return ref.id
}
async function fixture() {
  const parent = resolve('../../tmp/autonomy-r2-validation/fact-boundaries'); await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'profile-')), database = join(directory, 'generation.sqlite'), dataFile = join(directory, 'data.json')
  const repository = new SqliteGenerationRepository(database); cleanup.push(() => repository.close())
  const projects = new CreativeProjectService(repository, new VideoToolDataStore(dataFile))
  const { projectId, sessionId } = await projects.createProject({ operationId: 'facts-create-project', title: 'R2 exact independent facts', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const created = { projectId, sessionId }
  const sibling = await projects.createSession({ operationId: 'facts-create-sibling', projectId: created.projectId, title: 'Independent B' }) as { sessionId: string }
  const service = new CreativeHarnessService({ projects, directory, ports: {}, animation: {} as AnimationApi,
    extensions: new CreativeExtensions({ projects, root: join(directory, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
    runtimeExecutable: async () => { throw Error('No runtime launch authorized in facts test') }, runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }),
    resolveModel: async () => ({ binding: { providerId: 'local-fixture', modelId: 'facts-model', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 32000 }, transport: async () => { throw Error('No model transport authorized in facts test') } }),
  }); cleanup.push(() => service.close())
  const settings = await service.settings()
  await service.request({ type: 'saveSettings', operationId: 'facts-settings', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'facts-model', reviewPolicy: 'automatic' } })
  const session = await projects.session(created.sessionId), runtimeSessionId = 'fixture-runtime-session', runtimeKey = 'fixture-runtime-binding'
  await projects.commit('facts-bind-runtime', {}, [{ kind: 'session', id: session.id, projectId: created.projectId, expectedRevision: session.revision, value: { ...session.value, runtimeSessionId, runtimeBinding: runtimeKey } }], null)
  const context = { projectId: created.projectId, ownerSessionId: created.sessionId, runtimeKey, storeId: 'fixture-scheduler', extensionFingerprint: '', runtime: { close: async () => {} }, scheduler: { shutdown: async () => {}, waitForIdle: async () => {}, snapshot: () => ({ works: [], budgets: {}, paused: false }) } }
  const invoke = (callId: string, toolName: string, args: unknown) => (service as unknown as { execute(projectId: string, context: unknown, invocation: RuntimeToolInvocation, signal: AbortSignal): Promise<RuntimeToolReceipt> }).execute(created.projectId, context, { sessionId: runtimeSessionId, messageId: 'facts-original-model-message', callId, toolName, args }, new AbortController().signal)
  const read = (sessionId = created.sessionId) => service.readiness({ sessionId })
  const draft = async (text: string) => { const current = await projects.session(created.sessionId); await projects.saveDraft({ operationId: `facts-draft-${current.revision}`, sessionId: current.id, expectedRevision: current.revision, draft: text }) }
  return { directory, database, dataFile, repository, projects, created, sibling, service, read, draft, runtimeSessionId, runtimeKey, invoke }
}

describe('Autonomy R2 independent Main fact boundaries', () => {
  it('retains admitted input, actual artifact, persistent follow-up, live worker, exact review and connection facts together without treating one as delivery', async () => {
    const f = await fixture(), turnId = 'facts-original-turn', session = await f.projects.session(f.created.sessionId)
    await f.projects.commit('facts-seed-admitted-input', {}, [
      { kind: 'operation', id: turnId, projectId: f.created.projectId, expectedRevision: 0, value: { phase: 'running', inputId: 'facts-original-input', sessionId: session.id, inputClaim: { claimId: 'facts-original-claim' }, text: 'Create and verify the complete work', frozenInput: { settings: { modelId: 'facts-model' } } } },
      { kind: 'operation', id: 'facts-next-fifo', projectId: f.created.projectId, expectedRevision: 0, value: { phase: 'queued', inputId: 'facts-next-input', sessionId: session.id, text: 'Independent later request', queueOrder: 2 } },
      { kind: 'work', id: 'facts-running-worker', projectId: f.created.projectId, expectedRevision: 0, value: { sessionId: session.id, state: 'running', objective: 'Keep editing the second native object' } },
      { kind: 'work', id: 'facts-review-worker', projectId: f.created.projectId, expectedRevision: 0, value: { sessionId: session.id, state: 'waiting_user', objective: 'Await this exact review' } },
    ], null)
    ;(f.service as unknown as { turnsByRuntimeSession: Map<string, string> }).turnsByRuntimeSession.set(f.runtimeSessionId, turnId)
    const artifact = await f.invoke('create-document', 'project_document', { title: 'Actual editable saved result', text: 'Exact native document body', expectedRevision: 0 })
    const source = (await f.projects.get('operation', artifact.operationId!))!, scope = source.value.scope as CreativeToolScope
    const continuation = await f.service.continuations.register(scope, turnId, { sourceOperationId: source.id, stepId: 'verify-saved-document', objective: 'Read the saved result before any subsequent step' })
    const controller = new AbortController()
    const reviewPromise = f.service.toolApprovals.wait({ scope: { ...f.created, workItemId: 'facts-review-worker', operationId: 'facts-review-call' }, toolName: 'project_document', args: { title: 'Later edit', text: 'not executed' }, turnId, summary: { zh: '审核精确后续修改', en: 'Review this exact follow-up edit' } }, controller.signal).catch(error => error)
    cleanup.push(async () => { controller.abort(); await reviewPromise })
    await wait(async () => (await f.service.toolApprovals.list(f.created.projectId, session.id)).length === 1)
    await recordCreativeRuntimeConnection(f.projects, { ...f.created, runtimeKey: f.runtimeKey, state: 'reconnecting' })
    const before = await f.projects.list('operation', f.created.projectId), ready = await f.read()
    const snapshot = (await f.service.request({ type: 'snapshot', projectId: f.created.projectId })).snapshot as CreativeSnapshot
    const waiting = (await f.service.request({ type: 'nativeContinuations', ...f.created })).result as { id: string; value: { sourceOperationId: string; state: string } }[]
    const locations = (await f.service.request({ type: 'reviewLocations', ...f.created })).result as { items: { id: string; turnId: string; pending: boolean }[] }
    expect(ready).toMatchObject({ admission: { operationId: turnId, inputId: 'facts-original-input', claimId: 'facts-original-claim', state: 'submitted' }, run: { state: 'waiting_user', turnId, waitingReason: 'approval', synchronizing: true }, controls: { canStop: true }, queue: [{ operationId: 'facts-next-fifo' }] })
    expect(snapshot.work.map(work => [work.id, work.value.state])).toEqual(expect.arrayContaining([['facts-running-worker', 'running'], ['facts-review-worker', 'waiting_user']]))
    expect(waiting).toContainEqual(expect.objectContaining({ id: continuation.id, value: expect.objectContaining({ sourceOperationId: source.id, state: 'waiting_native' }) }))
    expect(locations.items).toContainEqual(expect.objectContaining({ turnId, pending: true }))
    expect((await f.projects.get('document', documentId(artifact)))?.value.text).toBe('Exact native document body')
    expect((await f.projects.get('operation', turnId))?.value.phase).toBe('running')
    expect(await f.projects.list('operation', f.created.projectId)).toEqual(before)
    proofs.push({ id: 'admission-execution-wait-review-artifact-connection-independent-readonly', ready, workers: snapshot.work, waiting, locations, artifact, nativeDocument: await f.projects.get('document', documentId(artifact)), caveat: 'The artifact is actually saved. This assertion does not certify an entire native goal or a media provider result.' })
    controller.abort(); await reviewPromise
  })

  it('marks a disconnected active original as synchronizing and suppresses the pure motion flag while preserving all execution and gate records', async () => {
    const f = await fixture()
    await f.projects.commit('facts-active-disconnect', {}, [{ kind: 'operation', id: 'facts-active-original', projectId: f.created.projectId, expectedRevision: 0, value: { phase: 'running', sessionId: f.created.sessionId, inputId: 'facts-active-input' } }], null)
    const original = await f.projects.get('operation', 'facts-active-original')
    await recordCreativeRuntimeConnection(f.projects, { ...f.created, runtimeKey: f.runtimeKey, state: 'connected' })
    expect((await f.read()).run.synchronizing).toBe(false)
    await recordCreativeRuntimeConnection(f.projects, { ...f.created, runtimeKey: f.runtimeKey, state: 'disconnected' })
    const ready = await f.read(), view = creativeTurnExecutionPresentation({ sessionId: f.created.sessionId, turnId: 'facts-active-original', tools: [], execution: { sessionId: f.created.sessionId, turnId: 'facts-active-original', ...ready.run }, language: 'en' })
    expect(ready.run).toMatchObject({ state: 'running', synchronizing: true, turnId: 'facts-active-original' })
    expect(view).toMatchObject({ state: 'running', dynamic: false, label: 'Synchronizing · Last confirmed state' })
    expect(await f.projects.get('operation', 'facts-active-original')).toEqual(original)
    expect(await f.service.gates.list(f.created.projectId)).toEqual([])
    proofs.push({ id: 'main-disconnect-freshness-and-pure-no-live-motion', ready, presentation: view, originalInputUnchanged: true, scope: 'Main persisted observation plus pure flag only; actual CSS motion and live transport remain separate R/D/P assertions.' })
  })

  it('keeps workers and their reviews distinct and applies unknown gates only to the exact current worker or session scope', async () => {
    const f = await fixture()
    await f.projects.commit('facts-workers', {}, ['one', 'two'].map(id => ({ kind: 'work' as const, id: `facts-${id}`, projectId: f.created.projectId, expectedRevision: 0, value: { sessionId: f.created.sessionId, state: 'running' } })), null)
    const scope = { ...f.created, workItemId: 'facts-one', operationId: 'facts-one-unknown' }
    await f.service.gates.recordUnknown({ scope, tool: 'project_document', reason: 'response_lost' })
    const before = await f.projects.list('work', f.created.projectId)
    await expect(f.service.gates.assertAllowed({ ...scope, operationId: 'facts-one-new-id' }, 'write')).rejects.toThrow('unknown outcome')
    await expect(f.service.gates.assertAllowed({ ...scope, workItemId: 'facts-two', operationId: 'facts-two-independent' }, 'write')).resolves.toBeUndefined()
    await expect(f.service.gates.assertAllowed({ ...f.created, sessionId: f.sibling.sessionId, operationId: 'facts-sibling-independent' }, 'write')).resolves.toBeUndefined()
    expect((await f.read()).run.state).toBe('running')
    expect(await f.projects.list('work', f.created.projectId)).toEqual(before)
    proofs.push({ id: 'effective-work-gate-does-not-collapse-running-sibling-facts', workers: before, ready: await f.read(), owningWorkerRefused: true, otherWorkerAndConversationAvailable: true })
  })

  it('keeps stop reachable while waiting for a semantic decision and preserves the decision, draft, actual result and other session', async () => {
    const f = await fixture(), artifact = await f.invoke('stop-saved-document', 'project_document', { title: 'Saved before decision', text: 'Preserve exact accepted bytes', expectedRevision: 0 })
    await f.draft('尚未发送的中文草稿，停止后保留。')
    const decision = await f.service.decisions.request({ ...f.created, operationId: 'facts-ask-semantic-decision' }, { question: 'Choose the actual style', choices: [{ id: 'a', label: 'Style A' }, { id: 'b', label: 'Style B' }] })
    const sibling = await f.projects.session(f.sibling.sessionId), native = await f.projects.get('document', documentId(artifact)), pending = await f.projects.get('document', decision.decisionId)
    expect(await f.read()).toMatchObject({ run: { state: 'waiting_user', waitingReason: 'decision' }, controls: { canStop: true } })
    await f.service.request({ type: 'control', operationId: 'facts-stop-waiting-decision', ...f.created, scope: 'session', action: 'stop' })
    expect((await f.projects.session(f.created.sessionId)).value).toMatchObject({ paused: true, draft: '尚未发送的中文草稿，停止后保留。' })
    expect(await f.projects.get('document', decision.decisionId)).toEqual(pending)
    expect(await f.projects.get('document', documentId(artifact))).toEqual(native)
    expect(await f.projects.session(f.sibling.sessionId)).toEqual(sibling)
    expect((await f.read()).controls?.canStop).toBe(false)
    proofs.push({ id: 'stop-waiting-decision-preserves-native-draft-and-sibling', decision, pendingDecisionUnchanged: true, native, session: await f.projects.session(f.created.sessionId), siblingUnchanged: true })
  })

  it('archives and restores an exact conversation with draft references, native content and messages unchanged across SQLite reopen', async () => {
    const f = await fixture(), artifact = await f.invoke('archive-saved-document', 'project_document', { title: 'Human editable archive result', text: 'Native result survives archive', expectedRevision: 0 })
    await f.draft('Draft retained while the chat is archived')
    const before = await f.projects.session(f.created.sessionId), native = await f.projects.get('document', documentId(artifact)), sibling = await f.projects.session(f.sibling.sessionId)
    await f.service.request({ type: 'updateSession', operationId: 'facts-archive-session', sessionId: before.id, expectedRevision: before.revision, lifecycle: 'archived' })
    const archived = await f.projects.session(before.id)
    expect(archived.value).toEqual({ ...before.value, lifecycle: 'archived' })
    expect(await f.read()).toMatchObject({ canSubmit: false, blockers: expect.arrayContaining([expect.objectContaining({ code: 'conversation_archived' })]) })
    await f.service.close(); await f.repository.close()
    const reopened = new SqliteGenerationRepository(f.database); cleanup.push(() => reopened.close())
    const projects = new CreativeProjectService(reopened, new VideoToolDataStore(f.dataFile))
    expect(await projects.session(before.id)).toEqual(archived)
    expect(await projects.get('document', documentId(artifact))).toEqual(native)
    const restored = await projects.updateSession({ type: 'updateSession', operationId: 'facts-restore-session', sessionId: before.id, expectedRevision: archived.revision, lifecycle: 'active' })
    expect((await projects.session(before.id)).value).toEqual({ ...before.value, lifecycle: 'active' })
    expect(await projects.session(f.sibling.sessionId)).toEqual(sibling)
    proofs.push({ id: 'archive-restore-reopen-preserves-exact-draft-messages-native', archived, restored, native, siblingUnchanged: true, database: f.database })
  })
})
