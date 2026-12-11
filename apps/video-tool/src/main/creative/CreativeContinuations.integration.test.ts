import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { CreativeToolReceipt, CreativeToolScope } from '../../shared/creative/tools'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeContinuations } from './CreativeContinuations'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import { KnownToolRejectionError } from './CreativeToolRejection'
import { CreativeDeliveryVerifier, type CreativeDeliveryProof } from './tools/CreativeDeliveryVerifier'

type Continuation = Awaited<ReturnType<CreativeContinuations['register']>>
type Dependencies = ConstructorParameters<typeof CreativeContinuations>[0]
const repositories: SqliteGenerationRepository[] = []
const engines: CreativeContinuations[] = []
const harnesses: CreativeHarnessService[] = []
afterEach(async () => {
  engines.splice(0).forEach(engine => engine.close())
  await Promise.all(harnesses.splice(0).map(service => service.close()))
  await Promise.all(repositories.splice(0).map(repository => repository.close()))
})

async function fixture() {
  const parent = resolve('../../tmp/creative-runtime/continuations')
  await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'profile-')), database = join(directory, 'generation.sqlite')
  let repository = new SqliteGenerationRepository(database)
  repositories.push(repository)
  const data = new VideoToolDataStore(join(directory, 'data.json'))
  await data.read()
  let projects = new CreativeProjectService(repository, data)
  const created = await projects.createProject({ operationId: 'create-parent', title: 'Durable continuation', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const proofs = new Map<string, readonly CreativeDeliveryProof[]>()
  const observed: string[] = [], dispatched: Continuation[] = []
  const verifier = () => new CreativeDeliveryVerifier({ projects, inspect: async source => proofs.get(source.operationId) ?? [] })
  const accepted = (sessionId: string, sourceOperationId: string): CreativeToolReceipt => ({
    operationId: sourceOperationId, tool: 'canvas_generate', projectId: created.projectId, sessionId,
    phase: 'accepted', effect: 'committed', execution: 'accepted', delivery: 'pending',
    targets: [], artifacts: [{ kind: 'generation_run', id: `run-${sourceOperationId}` }],
    readVersions: [], warnings: [], nextActions: [], result: { runId: `run-${sourceOperationId}` },
  })
  async function source(label: string, sessionId = created.sessionId, workItemId?: string) {
    const turnId = `turn-${label}`, sourceOperationId = `native-${label}`
    const scope: CreativeToolScope = { projectId: created.projectId, sessionId, operationId: `register-${label}`, ...(workItemId ? { workItemId } : {}) }
    const receipt = { ...accepted(sessionId, sourceOperationId), ...(workItemId ? { workItemId } : {}) }
    await projects.commit(`seed-${label}`, { label, sessionId, workItemId }, [
      { kind: 'operation', id: turnId, projectId: created.projectId, expectedRevision: 0, value: { phase: 'completed', sessionId, frozenInput: { modelConfigId: 'fixed-original-model', configurationFingerprint: 'frozen-configuration', settings: { reviewPolicy: 'automatic' }, inputContext: 'Keep the original image and human edit.' } } },
      { kind: 'operation', id: sourceOperationId, projectId: created.projectId, expectedRevision: 0, value: { phase: 'completed', tool: receipt.tool, scope: { ...scope, operationId: sourceOperationId }, receipt } },
    ], null)
    const proof: CreativeDeliveryProof = { ref: { kind: 'library_entry', id: `original-${label}`, revision: 1 }, state: 'completed', originals: [{ id: `content-${label}.png`, sha256: `hash-${label}`, sizeBytes: 95 }] }
    proofs.set(sourceOperationId, [proof])
    return { scope, turnId, sourceOperationId, proof, input: { sourceOperationId, stepId: 'adopt-and-continue', objective: 'Adopt the verified original and finish the already requested layout.' } }
  }
  async function writeInput(record: Continuation, phase: string) {
    const original = await projects.get('operation', record.value.runtimeInputOperationId)
    await projects.commit(`input-write-${record.id}-${phase}`, { id: record.value.runtimeInputOperationId, phase }, [{
      kind: 'operation', id: record.value.runtimeInputOperationId, projectId: record.projectId,
      expectedRevision: original?.revision ?? 0,
      value: { ...original?.value, phase, sessionId: record.value.sessionId, ...(record.value.workItemId ? { workItemId: record.value.workItemId } : {}), sourceOperationId: record.value.sourceOperationId, continuationId: record.id, dispatchClaimId: record.value.dispatchClaimId, dispatchBoundaryVersion: record.value.dispatchBoundaryVersion, inputId: `fixed-input-${record.id}` },
    }], { inputId: `fixed-input-${record.id}` })
  }
  function engine(overrides: Omit<Partial<Omit<Dependencies, 'projects'>>, 'verifyCompleted'> & { verifyCompleted?: Dependencies['verifyCompleted'] | undefined } = {}) {
    const { verifyCompleted: overrideVerifier, ...otherOverrides } = overrides
    const verifyCompleted = Object.hasOwn(overrides, 'verifyCompleted') ? overrideVerifier : async () => true
    const service = new CreativeContinuations({
      projects,
      observe: async (scope, sourceOperationId) => { observed.push(sourceOperationId); return verifier().collect({ scope, sourceOperationId }) },
      admit: async () => true,
      authorizeDispatch: async () => {},
      dispatch: async record => { dispatched.push(record); await writeInput(record, 'running') },
      ...(verifyCompleted ? { verifyCompleted } : {}),
      ...otherOverrides,
    })
    engines.push(service)
    return service
  }
  async function reopen() {
    engines.forEach(service => service.close())
    await repository.close()
    repository = new SqliteGenerationRepository(database)
    repositories.push(repository)
    projects = new CreativeProjectService(repository, data)
  }
  async function session(label: string) {
    return (await projects.createSession({ operationId: `session-${label}`, projectId: created.projectId, title: label }) as { sessionId: string }).sessionId
  }
  return { directory, database, created, proofs, observed, dispatched, source, engine, reopen, session, writeInput,
    get projects() { return projects },
    row: (id: string) => projects.get<Continuation['value']>('continuation', id),
  }
}

function reconcileIdentity(record: Continuation) {
  return { projectId: record.projectId!, sessionId: record.value.sessionId, continuationId: record.id, expectedRevision: record.revision, runtimeInputOperationId: record.value.runtimeInputOperationId, dispatchClaimId: record.value.dispatchClaimId! }
}
function notAdmittedProof(record: Continuation) {
  return { kind: 'main_durable_admission_absent' as const, continuationId: record.id, runtimeInputOperationId: record.value.runtimeInputOperationId, dispatchClaimId: record.value.dispatchClaimId!, proofId: `original-admission-check-${record.id}-${record.revision}`, checkedAt: '2026-11-13T00:00:00.000Z' }
}
/** Actual Main authorization with SQLite projects/links/leases. Runtime and
 * supplier boundaries fail if called; these tests do not claim model evidence. */
async function mainAuthority(f: Awaited<ReturnType<typeof fixture>>) {
  const forbidden = async () => { throw new Error('This Main authorization test must not execute a runtime or model.') }
  const service = new CreativeHarnessService({ projects: f.projects, directory: join(f.directory, 'creative'), ports: {}, animation: {} as AnimationApi,
    extensions: new CreativeExtensions({ projects: f.projects, root: join(f.directory, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
    resolveModel: forbidden, runtimeExecutable: forbidden, runtimeCheck: forbidden,
  })
  harnesses.push(service)
  const main = service as unknown as { admitContinuation(record: Continuation): Promise<boolean>; authorize(scope: CreativeToolScope, refs: CreativeToolReceipt['targets'], access: 'write', tool: string): Promise<void> }
  return { service, authorize: async (record: Continuation) => {
    if (await main.admitContinuation(record) === false) throw new KnownToolRejectionError('continuation_busy', 'Main has an active input.')
    const source = await f.projects.get('operation', record.value.sourceOperationId), receipt = source?.value.receipt as CreativeToolReceipt | undefined
    if (!receipt) throw new KnownToolRejectionError('continuation_source_missing', 'The original native source is missing.')
    await main.authorize(record.value.scope, receipt.targets, 'write', 'native_continuation')
  } }
}

describe('durable continuation identity, claims and native delivery boundaries', () => {
  it('revoking one original goal pauses only its continuations in the same conversation and preserves unknown identity', async () => {
    const f = await fixture(), first = await f.source('goal-a'), second = await f.source('goal-b'), service = f.engine()
    const goalA = { rootTurnId: first.turnId, hash: 'a'.repeat(64), generation: 1, requirementIds: ['adopt-a'] }, goalB = { rootTurnId: second.turnId, hash: 'b'.repeat(64), generation: 1, requirementIds: ['adopt-b'] }
    const a = await service.register(first.scope, first.turnId, first.input, { scope: goalA, readChecks: [] })
    const b = await service.register(second.scope, second.turnId, second.input, { scope: goalB, readChecks: [] })
    const before = (await f.projects.get('continuation', a.id))!
    await f.projects.commit('persist-original-unknown-goal-a', {}, [{ kind: 'continuation', id: a.id, projectId: f.created.projectId, expectedRevision: before.revision, value: { ...before.value, state: 'reconciliation_required', dispatchClaimId: 'original-unknown-claim-a', dispatchBoundaryVersion: 1 } }], null)
    const bBefore = await f.projects.get('continuation', b.id)
    await service.stop(f.created.projectId, f.created.sessionId, undefined, first.turnId)
    const stopped = (await f.projects.get('continuation', a.id))!
    expect(stopped.value).toMatchObject({ state: 'reconciliation_required', stopRequested: true, dispatchClaimId: 'original-unknown-claim-a', runtimeInputOperationId: a.value.runtimeInputOperationId, error: 'execution_stopped_unknown' })
    expect(await f.projects.get('continuation', b.id)).toEqual(bBefore)
    await service.tick()
    expect(f.dispatched.map(record => record.id)).toEqual([b.id])
    expect((await f.projects.get('continuation', a.id))!.value).toMatchObject({ state: 'reconciliation_required', stopRequested: true, dispatchClaimId: 'original-unknown-claim-a' })
  })

  it('deduplicates the same logical step and freezes its original model, while rejecting a changed objective or foreign source scope', async () => {
    const f = await fixture(), input = await f.source('stable'), engine = f.engine()
    const original = await engine.register(input.scope, input.turnId, input.input)
    const repeated = await engine.register({ ...input.scope, operationId: 'new-read-of-same-step' }, input.turnId, input.input)
    expect(repeated).toEqual(original)
    expect((await f.projects.list('continuation', f.created.projectId))).toHaveLength(1)
    expect(original.value.frozenInput).toMatchObject({ modelConfigId: 'fixed-original-model', inputContext: 'Keep the original image and human edit.' })
    await expect(engine.register(input.scope, input.turnId, { ...input.input, objective: 'Silently replace the original task.' })).rejects.toMatchObject({ code: 'continuation_identity_conflict' })
    await expect(engine.register({ ...input.scope, sessionId: await f.session('foreign') }, input.turnId, input.input)).rejects.toMatchObject({ code: 'continuation_source_invalid' })
    await expect(engine.register(input.scope, input.turnId, { ...input.input, stepId: '../other-step' })).rejects.toMatchObject({ code: 'continuation_input_invalid' })
    expect(f.dispatched).toEqual([])
  })

  it('leaves a busy admission pending, then dispatches once when both current admission checks allow it', async () => {
    const f = await fixture(), input = await f.source('busy')
    let busy = true, checks = 0
    const engine = f.engine({ admit: async () => { checks++; return !busy } })
    const row = await engine.register(input.scope, input.turnId, input.input)
    await engine.tick()
    expect((await f.row(row.id))?.value.state).toBe('waiting_native')
    expect(f.observed).toEqual([]); expect(f.dispatched).toEqual([])
    busy = false
    await engine.tick(); await engine.tick()
    expect(checks).toBe(3)
    expect(f.observed).toEqual([input.sourceOperationId])
    expect(f.dispatched.map(item => item.value.runtimeInputOperationId)).toEqual([row.value.runtimeInputOperationId])
    expect((await f.projects.get('operation', row.value.runtimeInputOperationId))?.value).toMatchObject({ phase: 'running', sourceOperationId: input.sourceOperationId })
  })

  it('rechecks admission after native collection and resumes a persisted ready step after SQLite reopen without submitting the source again', async () => {
    const f = await fixture(), input = await f.source('ready')
    let allowed = false, checks = 0
    const engine = f.engine({ admit: async () => ++checks === 1 || allowed })
    const row = await engine.register(input.scope, input.turnId, input.input)
    await engine.tick()
    expect((await f.row(row.id))?.value.state).toBe('ready')
    expect(f.dispatched).toEqual([])
    allowed = true
    await f.reopen()
    const restored = f.engine({ admit: async () => allowed })
    await restored.tick()
    expect(f.dispatched).toHaveLength(1)
    expect((await f.projects.get('operation', input.sourceOperationId))?.value.receipt).toMatchObject({ phase: 'accepted', operationId: input.sourceOperationId })
  })

  it('allows only one dispatch claim when two independent instances tick the same SQLite step concurrently', async () => {
    const f = await fixture(), input = await f.source('concurrent'), first = f.engine(), second = f.engine()
    const row = await first.register(input.scope, input.turnId, input.input)
    await Promise.all([first.tick(), second.tick()])
    expect(f.dispatched).toHaveLength(1)
    expect((await f.row(row.id))?.value).toMatchObject({ state: 'dispatching', runtimeInputOperationId: row.value.runtimeInputOperationId })
    expect((await f.row(row.id))?.value.dispatchClaimId).toMatch(/^[\w-]+$/u)
    expect((await f.projects.list('operation', f.created.projectId)).filter(item => item.id === row.value.runtimeInputOperationId)).toHaveLength(1)
  })

  it('does not redispatch a durable claim with no input receipt after an actual SQLite close/reopen', async () => {
    const f = await fixture(), input = await f.source('crash-claim')
    const first = f.engine({ dispatch: async row => { f.dispatched.push(row) } })
    const row = await first.register(input.scope, input.turnId, input.input)
    await first.tick()
    const claimed = await f.row(row.id)
    expect(claimed?.value.state).toBe('dispatching')
    expect(await f.projects.get('operation', row.value.runtimeInputOperationId)).toBeUndefined()
    await f.reopen()
    const restored = f.engine()
    await restored.tick(); await restored.tick(); await restored.resume(f.created.projectId, input.scope.sessionId)
    expect((await f.row(row.id))?.value).toMatchObject({ state: 'reconciliation_required', error: 'continuation_dispatch_receipt_missing', runtimeInputOperationId: row.value.runtimeInputOperationId, dispatchClaimId: claimed?.value.dispatchClaimId })
    expect(f.dispatched).toHaveLength(1)
  })

  it.each(['failed', 'partial', 'cancelled', 'unknown'] as const)('retains a %s native terminal receipt without treating it as a successful delivery or dispatching', async status => {
    const f = await fixture(), input = await f.source(`native-${status}`), engine = f.engine()
    if (status === 'failed') f.proofs.set(input.sourceOperationId, [{ ...input.proof, state: 'cancelled', terminalFailure: true, reason: 'The original provider returned a definite failure.' }])
    if (status === 'partial') f.proofs.set(input.sourceOperationId, [input.proof, { ...input.proof, ref: { kind: 'generation_run', id: 'failed-second-output' }, state: 'cancelled', terminalFailure: true }])
    if (status === 'cancelled') f.proofs.set(input.sourceOperationId, [{ ...input.proof, state: 'cancelled' }])
    if (status === 'unknown') f.proofs.set(input.sourceOperationId, [{ ...input.proof, state: 'outcome_unknown', reason: 'Original submission acknowledgement is unknown.' }])
    const row = await engine.register(input.scope, input.turnId, input.input)
    await engine.tick(); await engine.tick()
    const saved = await f.row(row.id)
    expect(saved?.value.state).toBe(status === 'unknown' ? 'reconciliation_required' : 'waiting_user')
    expect(saved?.value.receipt).toMatchObject({ execution: status === 'unknown' ? 'outcome_unknown' : status === 'cancelled' ? 'cancelled' : 'failed', delivery: status === 'partial' ? 'partial' : 'blocked' })
    expect(f.dispatched).toEqual([])
    expect((await f.projects.get('operation', input.sourceOperationId))?.value.receipt).toMatchObject({ operationId: input.sourceOperationId, phase: 'accepted' })
    if (status === 'unknown') {
      await engine.resume(f.created.projectId, input.scope.sessionId)
      expect((await f.row(row.id))?.value.state).toBe('reconciliation_required')
      expect(f.observed).toEqual([input.sourceOperationId])
    }
  })

  it('requires verified artifacts and complete proofs, and bounds missing-original observation without regenerating', async () => {
    const f = await fixture(), empty = await f.source('empty-receipt'), missing = await f.source('missing-original')
    f.proofs.set(missing.sourceOperationId, [{ ...missing.proof, state: 'unavailable', reason: 'Managed original has not materialized.' }])
    const engine = f.engine({ observe: async (scope, sourceOperationId) => sourceOperationId === empty.sourceOperationId
      ? { ...({ operationId: scope.operationId, tool: 'delivery_collect', projectId: scope.projectId, sessionId: scope.sessionId, phase: 'completed', targets: [], artifacts: [], readVersions: [], warnings: [], nextActions: [], result: { proofs: [] } } satisfies CreativeToolReceipt) }
      : new CreativeDeliveryVerifier({ projects: f.projects, inspect: async source => f.proofs.get(source.operationId) ?? [] }).collect({ scope, sourceOperationId }) })
    const a = await engine.register(empty.scope, empty.turnId, empty.input), b = await engine.register(missing.scope, missing.turnId, missing.input)
    await engine.tick()
    expect((await f.row(a.id))?.value).toMatchObject({ state: 'waiting_user', error: 'source_delivery_not_verified' })
    expect((await f.row(b.id))?.value).toMatchObject({ state: 'waiting_original', observations: 1 })
    for (let index = 1; index < 21; index++) await engine.tick()
    expect((await f.row(b.id))?.value).toMatchObject({ state: 'waiting_user', observations: 20, error: 'original_unavailable' })
    expect(f.dispatched).toEqual([])
  })

  it('pauses only conversation A; late native completion does not wake it while B dispatches normally', async () => {
    const f = await fixture(), a = await f.source('session-a'), b = await f.source('session-b', await f.session('B')), engine = f.engine()
    const first = await engine.register(a.scope, a.turnId, a.input), second = await engine.register(b.scope, b.turnId, b.input)
    await engine.stop(f.created.projectId, a.scope.sessionId)
    await engine.tick(); await engine.tick()
    expect((await f.row(first.id))?.value.state).toBe('paused')
    expect((await f.row(second.id))?.value.state).toBe('dispatching')
    expect(f.observed).toEqual([b.sourceOperationId])
    expect(f.dispatched.map(item => item.value.sessionId)).toEqual([b.scope.sessionId])
    await engine.resume(f.created.projectId, a.scope.sessionId)
    await engine.tick()
    expect(f.dispatched.map(item => item.value.sessionId).sort()).toEqual([a.scope.sessionId, b.scope.sessionId].sort())
  })

  it('observes the durable original after acknowledgement loss and SQLite restart, completing only that input without replacement', async () => {
    const f = await fixture(), input = await f.source('lost-ack')
    const first = f.engine({ dispatch: async row => { f.dispatched.push(row); await f.writeInput(row, 'completed'); throw new Error('The original input committed, but its acknowledgement was lost.') } })
    const row = await first.register(input.scope, input.turnId, input.input)
    await first.tick()
    const original = await f.projects.get('operation', row.value.runtimeInputOperationId)
    const originalClaim = (await f.row(row.id))!.value.dispatchClaimId
    expect((await f.row(row.id))?.value).toMatchObject({ state: 'reconciliation_required', error: 'continuation_dispatch_unknown' })
    expect(original?.value).toMatchObject({ phase: 'completed', sourceOperationId: input.sourceOperationId })
    await f.reopen()
    let checks = 0
    const restored = f.engine({ verifyCompleted: async () => { checks++; return true } })
    await restored.tick(); await restored.resume(f.created.projectId, input.scope.sessionId); await restored.tick()
    expect(await f.projects.get('operation', row.value.runtimeInputOperationId)).toEqual(original)
    expect((await f.row(row.id))?.value).toMatchObject({ state: 'completed', observedInputPhase: 'completed', dispatchClaimId: originalClaim })
    expect(checks).toBe(1)
    expect(f.dispatched).toHaveLength(1)
  })

  it('does not call an ended runtime input delivered until the Main delivery verifier confirms its requested result', async () => {
    const f = await fixture(), input = await f.source('no-delivery')
    let verified = 0
    const engine = f.engine({ dispatch: async row => { f.dispatched.push(row); await f.writeInput(row, 'completed') }, verifyCompleted: async () => { verified++; return false } })
    const row = await engine.register(input.scope, input.turnId, input.input)
    await engine.tick(); await engine.tick()
    expect((await f.row(row.id))?.value).toMatchObject({ state: 'waiting_user', error: 'continuation_delivery_not_verified' })
    expect(verified).toBe(1)
    await engine.resume(f.created.projectId, input.scope.sessionId); await engine.tick()
    expect((await f.row(row.id))?.value.state).toBe('waiting_user')
    expect(f.dispatched).toHaveLength(1)
  })

  it('requires another current admission after permission or target changes, keeping the same source and input identities', async () => {
    const f = await fixture(), input = await f.source('revoked')
    let permitted = false
    const engine = f.engine({ admit: async () => { if (!permitted) throw new KnownToolRejectionError('grant_revoked', 'The target changed or its permission was revoked.'); return true } })
    const row = await engine.register(input.scope, input.turnId, input.input)
    await engine.tick()
    expect((await f.row(row.id))?.value).toMatchObject({ state: 'waiting_user', error: 'continuation_permission_or_target_changed' })
    expect(f.observed).toEqual([]); expect(f.dispatched).toEqual([])
    permitted = true
    await engine.resume(f.created.projectId, input.scope.sessionId); await engine.tick()
    expect(f.dispatched).toHaveLength(1)
    expect(f.dispatched[0]?.value.runtimeInputOperationId).toBe(row.value.runtimeInputOperationId)
    expect(f.dispatched[0]?.value.sourceOperationId).toBe(input.sourceOperationId)
  })

  it('keeps a stop that races the native dispatch refusal paused, and classifies a definite pre-submit dispatch refusal as waiting_user', async () => {
    const f = await fixture(), stopped = await f.source('stopped-dispatch'), rejected = await f.source('known-dispatch', await f.session('Other'))
    let engine: CreativeContinuations
    engine = f.engine({ dispatch: async row => {
      f.dispatched.push(row)
      if (row.value.sessionId === stopped.scope.sessionId) await engine.stop(f.created.projectId, stopped.scope.sessionId)
      throw new KnownToolRejectionError('native_current_permission_denied', 'No runtime input was admitted.')
    } })
    const a = await engine.register(stopped.scope, stopped.turnId, stopped.input), b = await engine.register(rejected.scope, rejected.turnId, rejected.input)
    await engine.tick(); await engine.tick()
    expect((await f.row(a.id))?.value).toMatchObject({ state: 'paused', error: 'execution_stopped' })
    expect((await f.row(b.id))?.value).toMatchObject({ state: 'waiting_user', error: 'continuation_dispatch_rejected' })
    expect(await f.projects.get('operation', a.value.runtimeInputOperationId)).toBeUndefined()
    expect(await f.projects.get('operation', b.value.runtimeInputOperationId)).toBeUndefined()
    expect(f.dispatched).toHaveLength(2)
  })

  it('reconciles only the original admitted input after SQLite reopen, then observes its real completed delivery without another dispatch', async () => {
    const f = await fixture(), input = await f.source('existing-input')
    const first = f.engine({ dispatch: async record => { f.dispatched.push(record); await f.writeInput(record, 'queued'); throw new Error('The input acknowledgement was lost.') } })
    const registered = await first.register(input.scope, input.turnId, input.input)
    await first.tick()
    const claimed = (await f.row(registered.id))!, original = await f.projects.get('operation', claimed.value.runtimeInputOperationId)
    await f.reopen()
    let proofCalls = 0
    const restored = f.engine({ proveNotAdmitted: async () => { proofCalls++; return { kind: 'unknown' } } })
    const observed = await restored.reconcile(reconcileIdentity((await f.row(claimed.id))!))
    expect(observed.value).toMatchObject({ state: 'dispatching', observedInputPhase: 'queued', runtimeInputOperationId: claimed.value.runtimeInputOperationId, dispatchClaimId: claimed.value.dispatchClaimId })
    expect(await f.projects.get('operation', claimed.value.runtimeInputOperationId)).toEqual(original)
    await f.writeInput(observed, 'reconciliation_required'); await restored.tick()
    expect((await f.row(claimed.id))?.value).toMatchObject({ state: 'reconciliation_required', observedInputPhase: 'reconciliation_required' })
    await f.writeInput((await f.row(claimed.id))!, 'completed'); await restored.tick(); await restored.tick()
    expect((await f.row(claimed.id))?.value).toMatchObject({ state: 'completed', observedInputPhase: 'completed' })
    expect(proofCalls).toBe(0); expect(f.dispatched).toHaveLength(1)
    expect((await f.projects.list('operation', f.created.projectId)).filter(record => record.value.continuationId === claimed.id).map(record => record.id)).toEqual([claimed.value.runtimeInputOperationId])
  })

  it('fails closed when an admitted input ended but no Main delivery verifier is installed', async () => {
    const f = await fixture(), input = await f.source('missing-verifier')
    const engine = f.engine({ verifyCompleted: undefined, dispatch: async record => { f.dispatched.push(record); await f.writeInput(record, 'completed') } })
    const row = await engine.register(input.scope, input.turnId, input.input)
    await engine.tick(); await engine.tick()
    expect((await f.row(row.id))?.value).toMatchObject({ state: 'waiting_user', observedInputPhase: 'completed', error: 'continuation_delivery_not_verified' })
    expect(f.dispatched).toHaveLength(1)
  })

  it('rejects stale, foreign and replaced reconciliation identities before asking Main for evidence', async () => {
    const f = await fixture(), input = await f.source('reconcile-identity')
    let proofCalls = 0
    const engine = f.engine({ dispatch: async record => { f.dispatched.push(record) }, proveNotAdmitted: async () => { proofCalls++; return { kind: 'unknown' } } })
    const registered = await engine.register(input.scope, input.turnId, input.input)
    await engine.tick()
    const row = (await f.row(registered.id))!, exact = reconcileIdentity(row)
    for (const extra of ['proof', 'confirmed', 'override', 'force']) await expect(engine.reconcile({ ...exact, [extra]: true } as never)).rejects.toMatchObject({ code: 'continuation_reconcile_input_invalid' })
    for (const expectedRevision of ['1', 0, -1, 1.5, Number.NaN]) await expect(engine.reconcile({ ...exact, expectedRevision } as never)).rejects.toMatchObject({ code: 'continuation_reconcile_input_invalid' })
    await expect(engine.reconcile({ ...exact, runtimeInputOperationId: 'x'.repeat(513) })).rejects.toMatchObject({ code: 'continuation_reconcile_input_invalid' })
    await expect(engine.reconcile({ ...exact, dispatchClaimId: ' claim-with-whitespace' })).rejects.toMatchObject({ code: 'continuation_reconcile_input_invalid' })
    await expect(engine.reconcile({ ...exact, expectedRevision: row.revision - 1 })).rejects.toMatchObject({ code: 'continuation_revision_conflict' })
    await expect(engine.reconcile({ ...exact, sessionId: await f.session('foreign-reconciliation') })).rejects.toMatchObject({ code: 'continuation_scope_invalid' })
    await expect(engine.reconcile({ ...exact, runtimeInputOperationId: 'replacement-input' })).rejects.toMatchObject({ code: 'continuation_identity_conflict' })
    await expect(engine.reconcile({ ...exact, dispatchClaimId: 'replacement-claim' })).rejects.toMatchObject({ code: 'continuation_identity_conflict' })
    await f.writeInput(row, 'completed')
    const original = (await f.projects.get('operation', row.value.runtimeInputOperationId))!
    await f.projects.commit('foreign-continuation-owner', {}, [{ kind: 'operation', id: original.id, projectId: original.projectId, expectedRevision: original.revision, value: { ...original.value, continuationId: 'a-different-continuation' } }], null)
    await expect(engine.reconcile(exact)).rejects.toMatchObject({ code: 'continuation_input_identity_conflict' })
    expect((await f.row(row.id))?.value.dispatchClaimId).toBe(row.value.dispatchClaimId)
    expect(proofCalls).toBe(0); expect(f.dispatched).toHaveLength(1)
  })

  it('keeps absent original admission unknown after restart, explicit inspection, resume and repeated ticks when Main cannot prove non-admission', async () => {
    const f = await fixture(), input = await f.source('unproven-admission')
    const first = f.engine({ dispatch: async record => { f.dispatched.push(record); throw new Error('Original admission outcome is unavailable.') } })
    const registered = await first.register(input.scope, input.turnId, input.input)
    await first.tick()
    const original = (await f.row(registered.id))!
    await f.reopen()
    let proofCalls = 0
    const restored = f.engine({ proveNotAdmitted: async () => { proofCalls++; return { kind: 'unknown', reason: 'original_runtime_admission_unavailable' } } })
    await restored.reconcile(reconcileIdentity((await f.row(original.id))!))
    await restored.resume(f.created.projectId, input.scope.sessionId)
    for (let index = 0; index < 5; index++) await restored.tick()
    expect((await f.row(original.id))?.value).toMatchObject({ state: 'reconciliation_required', runtimeInputOperationId: original.value.runtimeInputOperationId, dispatchClaimId: original.value.dispatchClaimId, error: 'original_runtime_admission_unavailable' })
    expect(await f.projects.get('operation', original.value.runtimeInputOperationId)).toBeUndefined()
    expect(proofCalls).toBe(1); expect(f.dispatched).toHaveLength(1)
  })

  it.each(['foreign-proof', 'legacy-claim'] as const)('rejects %s instead of treating absent local input as proof of non-admission', async mode => {
    const f = await fixture(), input = await f.source(mode)
    const engine = f.engine({ dispatch: async record => { f.dispatched.push(record); throw new Error('Unknown original admission.') }, proveNotAdmitted: async record => ({ ...notAdmittedProof(record), ...(mode === 'foreign-proof' ? { dispatchClaimId: 'another-claim' } : {}) }) })
    const registered = await engine.register(input.scope, input.turnId, input.input)
    await engine.tick()
    let row = (await f.row(registered.id))!
    if (mode === 'legacy-claim') {
      await f.projects.commit('restore-legacy-boundary', {}, [{ kind: 'continuation', id: row.id, projectId: row.projectId, expectedRevision: row.revision, value: { ...row.value, dispatchBoundaryVersion: undefined } }], null)
      row = (await f.row(row.id))!
    }
    await expect(engine.reconcile(reconcileIdentity(row))).rejects.toMatchObject({ code: 'continuation_evidence_invalid' })
    await engine.tick(); await engine.resume(f.created.projectId, input.scope.sessionId); await engine.tick()
    expect((await f.row(row.id))?.value).toMatchObject({ state: 'reconciliation_required', dispatchClaimId: row.value.dispatchClaimId })
    expect((await f.row(row.id))?.value.dispatchBoundaryVersion).toBe(mode === 'legacy-claim' ? undefined : 1)
    expect(f.dispatched).toHaveLength(1)
  })

  it('persists a trusted non-admission proof, reuses the original claim across SQLite restart, and consumes that proof before a newly unknown attempt', async () => {
    const f = await fixture(), input = await f.source('proven-not-admitted')
    const first = f.engine({ dispatch: async record => { f.dispatched.push(record); throw new Error('Original admission acknowledgement is unknown.') }, proveNotAdmitted: async record => notAdmittedProof(record) })
    const registered = await first.register(input.scope, input.turnId, input.input)
    await first.tick()
    const original = (await f.row(registered.id))!, source = await f.projects.get('operation', input.sourceOperationId)
    const ready = await first.reconcile(reconcileIdentity(original))
    expect(ready.value).toMatchObject({ state: 'ready', dispatchClaimId: original.value.dispatchClaimId, dispatchBoundaryVersion: 1, notAdmittedProof: { runtimeInputOperationId: original.value.runtimeInputOperationId, dispatchClaimId: original.value.dispatchClaimId } })
    await f.reopen()
    let newProofCalls = 0
    const restored = f.engine({ dispatch: async record => { f.dispatched.push(record); throw new Error('The explicit same-identity admission now has another unknown acknowledgement.') }, proveNotAdmitted: async () => { newProofCalls++; return { kind: 'unknown' } } })
    await restored.tick()
    const unknown = (await f.row(original.id))!
    expect(unknown.value).toMatchObject({ state: 'reconciliation_required', runtimeInputOperationId: original.value.runtimeInputOperationId, dispatchClaimId: original.value.dispatchClaimId, dispatchBoundaryVersion: 1 })
    expect(unknown.value.notAdmittedProof).toBeUndefined()
    await restored.resume(f.created.projectId, input.scope.sessionId)
    for (let index = 0; index < 5; index++) await restored.tick()
    expect(f.dispatched).toHaveLength(2)
    expect(f.dispatched.every(record => record.value.runtimeInputOperationId === original.value.runtimeInputOperationId && record.value.dispatchClaimId === original.value.dispatchClaimId)).toBe(true)
    expect(newProofCalls).toBe(0)
    expect(await f.projects.get('operation', input.sourceOperationId)).toEqual(source)
    expect(await f.projects.get('operation', original.value.runtimeInputOperationId)).toBeUndefined()
  })

  it('does not let a Main proof or late original observation undo a stop racing explicit reconciliation', async () => {
    const f = await fixture(), input = await f.source('stop-reconciliation')
    let engine: CreativeContinuations
    engine = f.engine({ dispatch: async record => { f.dispatched.push(record); throw new Error('Unknown admission.') }, proveNotAdmitted: async record => { await engine.stop(f.created.projectId, record.value.sessionId); return notAdmittedProof(record) } })
    const registered = await engine.register(input.scope, input.turnId, input.input)
    await engine.tick()
    const unknown = (await f.row(registered.id))!
    await expect(engine.reconcile(reconcileIdentity(unknown))).rejects.toMatchObject({ code: 'continuation_revision_conflict' })
    expect((await f.row(unknown.id))?.value).toMatchObject({ state: 'reconciliation_required', stopRequested: true, dispatchClaimId: unknown.value.dispatchClaimId })
    await f.writeInput((await f.row(unknown.id))!, 'completed')
    await engine.tick()
    expect((await f.row(unknown.id))?.value).toMatchObject({ state: 'reconciliation_required', stopRequested: true, observedInputPhase: 'completed' })
    expect(f.dispatched).toHaveLength(1)
  })

  it('honors a stop after the durable claim and extra authorization gate, before invoking dispatch', async () => {
    const f = await fixture(), input = await f.source('stop-after-claim')
    let engine: CreativeContinuations
    engine = f.engine({ authorizeDispatch: async record => { expect(record.value.dispatchClaimId).toBeTruthy(); await engine.stop(f.created.projectId, record.value.sessionId) } })
    const registered = await engine.register(input.scope, input.turnId, input.input)
    await engine.tick(); await engine.tick()
    expect((await f.row(registered.id))?.value).toMatchObject({ state: 'paused', stopRequested: true, error: 'execution_stopped' })
    expect(f.dispatched).toEqual([])
    expect(await f.projects.get('operation', registered.value.runtimeInputOperationId)).toBeUndefined()
  })

  it.each(['grant-revoked', 'human-takeover', 'session-archived', 'project-archived', 'project-trashed'] as const)('uses actual Main authorization after claim and prevents dispatch when %s races collection', async fault => {
    const f = await fixture(), input = await f.source(`main-${fault}`), targetId = `library-${fault}`
    const source = (await f.projects.get('operation', input.sourceOperationId))!, receipt = source.value.receipt as CreativeToolReceipt
    await f.projects.commit('persist-target-authority', {}, [
      { kind: 'link', id: 'continuation-target-grant', projectId: f.created.projectId, expectedRevision: 0, value: { objectKind: 'library_entry', objectId: targetId, relation: 'owned', access: 'write' } },
      { kind: 'operation', id: source.id, projectId: source.projectId, expectedRevision: source.revision, value: { ...source.value, receipt: { ...receipt, targets: [{ kind: 'library_entry', id: targetId }] } } },
    ], null)
    const originalSource = await f.projects.get('operation', source.id), main = await mainAuthority(f)
    let checks = 0
    const engine = f.engine({ authorizeDispatch: async record => {
      expect((await f.row(record.id))?.value).toMatchObject({ state: 'dispatching', dispatchClaimId: record.value.dispatchClaimId, dispatchBoundaryVersion: 1 })
      checks++
      if (fault === 'grant-revoked') {
        const link = (await f.projects.get('link', 'continuation-target-grant'))!
        await f.projects.commit('revoke-original-link', {}, [{ kind: 'link', id: link.id, projectId: link.projectId, expectedRevision: link.revision, value: { ...link.value, access: 'read' } }], null)
      } else if (fault === 'human-takeover') {
        await f.projects.commit('human-takes-native-target', {}, [{ kind: 'lease', id: 'human-target-lease', projectId: f.created.projectId, expectedRevision: 0, value: { targetId, actor: 'human', active: true } }], null)
      } else if (fault === 'session-archived') {
        const session = await f.projects.session(input.scope.sessionId)
        await f.projects.updateSession({ type: 'updateSession', operationId: 'archive-original-session', sessionId: session.id, expectedRevision: session.revision, lifecycle: 'archived' })
      } else {
        const project = await f.projects.requireProject(f.created.projectId)
        await f.projects.updateProject({ operationId: 'archive-or-trash-original-project', projectId: project.id, expectedRevision: project.revision, lifecycle: fault === 'project-trashed' ? 'trashed' : 'archived' })
      }
      await main.authorize(record)
    } })
    const registered = await engine.register(input.scope, input.turnId, input.input)
    await main.authorize(registered)
    await engine.tick(); await engine.tick()
    const denied = (await f.row(registered.id))!
    expect(denied.value).toMatchObject({ state: 'waiting_user', error: 'continuation_dispatch_rejected', dispatchBoundaryVersion: 1 })
    expect(denied.value.dispatchClaimId).toBeTruthy(); expect(checks).toBe(1)
    expect(f.dispatched).toEqual([])
    expect(await f.projects.get('operation', registered.value.runtimeInputOperationId)).toBeUndefined()
    expect(await f.projects.get('operation', source.id)).toEqual(originalSource)
    await main.service.close(); await f.reopen(); await f.engine().tick()
    expect((await f.row(registered.id))?.value).toMatchObject({ state: 'waiting_user', dispatchClaimId: denied.value.dispatchClaimId })
    expect(f.dispatched).toEqual([])
  })
})
