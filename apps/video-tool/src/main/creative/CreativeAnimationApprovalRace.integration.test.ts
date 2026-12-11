import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import type { AnimationDocument } from '../../shared/animation/contracts'
import { AnimationError } from '../../shared/animation/model'
import type { CreativeReviewPolicy, CreativeToolApproval } from '../../shared/creative/contracts'
import type { CreativeToolScope } from '../../shared/creative/tools'
import { AnimationService } from '../animation/AnimationService'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { deserializeGenerationStorageError, serializeGenerationStorageError } from '../features/generation/sqlite/SqliteGenerationWorkerProtocol'
import { VideoToolDataStore } from '../videoToolDataStore'
import type { WorkbenchStorePort } from '../workbench/WorkbenchStoreContracts'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeExtensions } from './CreativeExtensions'
import { createCreativeProjectAdmissionBarrier } from './CreativeProjectAdmissionBarrier'
import { KnownToolRejectionError } from './CreativeToolRejection'
import { creativeFingerprint } from './CreativeStore'
import { HarnessScheduler } from './runtime/HarnessScheduler'
import type { OpenCodeRuntimeAdapter } from './runtime/OpenCodeRuntimeAdapter'
import type { RuntimeToolInvocation, RuntimeToolReceipt } from './runtime/contracts'

const cleanup: (() => Promise<unknown> | void)[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const close of cleanup.splice(0).reverse()) await close()
})
const forbidden = async (): Promise<never> => { throw new Error('No runtime, media, frames, provider or external calls in this approval-race fixture.') }
async function waitUntil(condition: () => Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 150; attempt++) {
    if (await condition()) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('animation_approval_race_fixture_timeout')
}

async function fixture(workerProtocol: boolean) {
  const parent = path.resolve(process.cwd(), '../../tmp/creative-assistant-feedback-2026-11-10/animation-approval-races')
  await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(path.join(parent, 'profile-'))
  const repository = new SqliteGenerationRepository(path.join(directory, 'generation.sqlite'))
  cleanup.push(() => repository.close())
  // Real repository and owned production worker error codec; no fabricated
  // operation records, native save implementation or EffectGate seed values.
  const store: WorkbenchStorePort = { workbench: async request => {
    try { return await repository.workbench(request) }
    catch (error) { throw workerProtocol ? deserializeGenerationStorageError(serializeGenerationStorageError(error)) : error }
  } }
  const data = new VideoToolDataStore(path.join(directory, 'data.json'))
  await data.read()
  const projects = new CreativeProjectService(store, data)
  const created = await projects.createProject({ operationId: 'project', title: 'Animation approval races', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const session = await projects.session(created.sessionId)
  await projects.commit('runtime-mapping', {}, [{ kind: 'session', id: session.id, projectId: created.projectId, expectedRevision: session.revision, value: { ...session.value, runtimeSessionId: 'runtime-primary', runtimeBinding: session.id } }], null)
  let onAnimationChanged: (() => void) | undefined
  const animation = new AnimationService({
    persistence: { execute: input => store.workbench({ type: 'animationCall', input }) },
    directory: path.join(directory, 'animation'),
    assets: { read: forbidden, import: forbidden, publish: forbidden, exportFile: forbidden },
    createFrames: forbidden, changed: () => onAnimationChanged?.(),
  })
  cleanup.push(() => animation.dispose())
  const admission = createCreativeProjectAdmissionBarrier({ resolveGenerationProjects: async () => [] })
  const service = new CreativeHarnessService({
    projects, directory: path.join(directory, 'creative'), animation, admission, ports: {},
    extensions: { close: async () => {} } as unknown as CreativeExtensions,
    resolveModel: forbidden, runtimeExecutable: forbidden, runtimeCheck: forbidden,
  })
  cleanup.push(() => service.close())
  const runtime = { stop: forbidden, close: async () => {} } as unknown as OpenCodeRuntimeAdapter
  const scheduler = new HarnessScheduler({
    projectId: created.projectId, runtime, verifyDelivery: async () => false,
    store: {
      load: async () => undefined,
      save: async (snapshot, expectedRevision) => {
        await projects.commit(`scheduler-${snapshot.revision}`, snapshot, [{ kind: 'settings', id: 'approval-race-scheduler', projectId: created.projectId, expectedRevision, value: snapshot }], null)
      },
    },
  })
  const context = { projectId: created.projectId, ownerSessionId: created.sessionId, runtimeKey: created.sessionId, storeId: 'approval-race-scheduler', runtime, scheduler, extensionFingerprint: '' }
  ;(service as unknown as { runtimes: Map<string, Promise<unknown>> }).runtimes.set(created.sessionId, Promise.resolve(context))
  const execute = service as unknown as { execute(projectId: string, context: unknown, input: RuntimeToolInvocation, signal: AbortSignal): Promise<RuntimeToolReceipt> }
  const operationId = (callId: string) => `tool-${createHash('sha256').update(`${created.projectId}:runtime-primary:message:${callId}`).digest('hex')}`
  const call = (toolName: string, args: Record<string, unknown>, callId: string) => execute.execute(created.projectId, context, { sessionId: 'runtime-primary', messageId: 'message', callId, toolName, args }, new AbortController().signal)
  const setPolicy = async (reviewPolicy: CreativeReviewPolicy, operationId: string) => {
    const current = await service.settings()
    return service.request({ type: 'saveSettings', operationId, expectedRevision: current.revision, settings: { ...current.settings, reviewPolicy } })
  }
  await setPolicy('automatic', 'initial-review-policy')
  const create = async () => (await call('animation_create', { title: 'Original', template: 'title' }, 'animation-create')).result as AnimationDocument
  const pending = async () => (await service.request({ type: 'toolApprovals', projectId: created.projectId, sessionId: created.sessionId })).result as CreativeToolApproval[]
  const approve = (approval: CreativeToolApproval, decision: 'approve' | 'reject' = 'approve') => service.request({ type: 'resolveToolApproval', operationId: `human-${approval.id}`, projectId: created.projectId, sessionId: created.sessionId, approvalId: approval.id, expectedRevision: approval.revision, decision })
  const onePending = async () => { await waitUntil(async () => (await pending()).length === 1); return (await pending())[0]! }
  const replayJournal = async (callId: string, tool = 'animation_save') => {
    const id = operationId(callId), record = (await projects.get('operation', id))!
    const scope: CreativeToolScope = { ...created, operationId: id }
    return service.journal.run({ operationId: id, fingerprint: record.value.fingerprint as string, tool, scope }, forbidden)
  }
  return { directory, repository, projects, animation, service, scheduler, admission, created, call, operationId, setPolicy, create, pending, approve, onePending, replayJournal, notification(fn: () => void) { onAnimationChanged = fn } }
}

describe('animation review revalidation through real Main and SQLite', () => {
  for (const workerProtocol of [false, true]) {
    const transport = workerProtocol ? 'owned worker codec' : 'in-process SQLite'

    it(`never writes a rejected or preflight-refused targeted fade (${transport})`, async () => {
      const f = await fixture(workerProtocol), original = await f.create()
      const layerId = original.content.layers.find(layer => layer.kind === 'text')!.id
      const args = { animationId: original.id, expectedRevision: original.revision, edit: { type: 'set_title_fade_in', layerId, durationSeconds: 1 } }
      const nativeAttempt = vi.spyOn(f.animation, 'saveFade')
      await f.setPolicy('manual', 'fade-manual-review')
      const refused = f.call('animation_save', args, 'reject-fade').catch(error => error)
      await f.approve(await f.onePending(), 'reject')
      expect(await refused).toMatchObject({ code: 'tool_approval_rejected', outcome: 'not_executed' })
      await expect(f.call('animation_save', args, 'reject-fade')).rejects.toMatchObject({ code: 'tool_approval_rejected' })
      expect(nativeAttempt).not.toHaveBeenCalled()

      const leased = f.call('animation_save', { ...args, edit: { ...args.edit, durationSeconds: 1.5 } }, 'leased-fade').catch(error => error)
      const approval = await f.onePending()
      await f.animation.editorLease({ animationId: original.id, editorId: 'human-editor', action: 'acquire' })
      await f.approve(approval)
      expect(await leased).toMatchObject({ code: 'animation_manual_lease_active', outcome: 'not_executed' })
      await f.animation.editorLease({ animationId: original.id, editorId: 'human-editor', action: 'release' })
      await f.setPolicy('automatic', 'fade-automatic-review')
      await expect(f.call('animation_save', { ...args, edit: { ...args.edit, layerId: 'not-in-film' } }, 'invalid-fade')).rejects.toMatchObject({ code: 'animation_fade_invalid', outcome: 'not_executed' })
      for (const id of ['leased-fade', 'invalid-fade']) {
        expect((await f.projects.get('operation', f.operationId(id)))?.value).toMatchObject({ phase: 'rejected', outcome: 'not_executed' })
      }
      expect(nativeAttempt).toHaveBeenCalledTimes(2)
      expect(await f.service.gates.list(f.created.projectId)).toEqual([])
      expect(await f.animation.get(original.id)).toEqual(original)
      expect((await f.animation.versions(original.id)).map(version => version.revision)).toEqual([1])
    })

    it(`keeps a targeted fade saved before receipt loss without replay or duplicate revision (${transport})`, async () => {
      const f = await fixture(workerProtocol), original = await f.create()
      const layer = original.content.layers.find(layer => layer.kind === 'text')!
      const args = { animationId: original.id, expectedRevision: original.revision, edit: { type: 'set_title_fade_in', layerId: layer.id, durationSeconds: 1 } }
      const callId = 'fade-lost-receipt', operationId = f.operationId(callId)
      const nativeAttempt = vi.spyOn(f.animation, 'saveFade'), commit = f.projects.commit.bind(f.projects)
      const loss = vi.spyOn(f.projects, 'commit').mockImplementation(async (...input) => {
        if (input[0] === `${operationId}:receipt`) throw Error('targeted fade receipt lost')
        return commit(...input)
      })
      await expect(f.call('animation_save', args, callId)).rejects.toThrow('targeted fade receipt lost')
      loss.mockRestore()
      expect((await f.projects.get('operation', operationId))?.value.phase).toBe('reconciliation_required')
      expect((await f.service.gates.list(f.created.projectId))[0]?.value.unknownEffects).toMatchObject([{ operationId, tool: 'animation_save', reason: 'response_lost' }])
      await expect(f.replayJournal(callId)).rejects.toThrow('operation_outcome_requires_reconciliation_no_resubmission')
      expect(nativeAttempt).toHaveBeenCalledTimes(1)
      const saved = await f.animation.get(original.id)
      expect(saved?.content.layers.find(item => item.id === layer.id)?.keyframes.opacity?.map(key => key.frame)).toEqual([0, original.content.fps])
      expect((await f.animation.versions(original.id)).map(version => version.revision)).toEqual([2, 1])
    })

    it(`rejects a pending stale save after a native lease and human revision, with zero Agent publication (${transport})`, async () => {
      const f = await fixture(workerProtocol), original = await f.create()
      await f.setPolicy('manual', 'manual-review')
      const args = { animationId: original.id, expectedRevision: original.revision, content: { ...original.content, title: 'Stale Agent title' } }
      const execution = f.call('animation_save', args, 'waiting-human-revision').catch(error => error)
      const approval = await f.onePending()
      expect(await f.projects.get('operation', f.operationId('waiting-human-revision'))).toBeUndefined()
      let exclusive = false
      await f.admission.runDeletion(f.created.projectId, async () => { exclusive = true })
      expect(exclusive).toBe(true) // Approval waits must not own the deletion barrier.
      await f.animation.editorLease({ animationId: original.id, editorId: 'human-editor', action: 'acquire' })
      const human = await f.animation.save({ operationId: 'human-save', animationId: original.id, editorId: 'human-editor', expectedRevision: original.revision, content: { ...original.content, title: 'Human revision' } })
      const nativeAgentAttempt = vi.spyOn(f.animation, 'save')
      await f.approve(approval)
      const refusal = await execution
      expect(refusal).toBeInstanceOf(KnownToolRejectionError)
      expect(refusal).toMatchObject({ code: 'animation_revision_conflict', outcome: 'not_executed' })
      expect(nativeAgentAttempt).toHaveBeenCalledTimes(1)
      const rejected = (await f.projects.get('operation', f.operationId('waiting-human-revision')))!
      expect(rejected.value).toMatchObject({ phase: 'rejected', rejectionCode: 'animation_revision_conflict', outcome: 'not_executed' })
      expect(await f.service.gates.list(f.created.projectId)).toEqual([])
      expect(await f.animation.get(original.id)).toEqual(human)
      expect((await f.animation.versions(original.id)).map(version => [version.revision, version.content.title])).toEqual([[2, 'Human revision'], [1, 'Original']])
      await expect(f.replayJournal('waiting-human-revision')).rejects.toMatchObject({ code: 'animation_revision_conflict', outcome: 'not_executed' })
      await expect(f.call('animation_save', args, 'waiting-human-revision')).rejects.toMatchObject({ code: 'animation_revision_conflict' })
      expect(nativeAgentAttempt).toHaveBeenCalledTimes(1)
      expect(await f.animation.deletionImpact(original.id)).toMatchObject({ canTrash: false, blockers: expect.arrayContaining([expect.objectContaining({ code: 'animation_manual_lease_active', id: 'human-editor' })]) })
      await expect(f.animation.trash({ operationId: 'trash-while-editing', animationId: original.id, expectedRevision: human.revision })).rejects.toMatchObject({ code: 'animation_deletion_blocked' })
      await f.animation.editorLease({ animationId: original.id, editorId: 'human-editor', action: 'release' })
      expect((await f.animation.deletionImpact(original.id)).canTrash).toBe(true)
      expect(await f.projects.get('operation', rejected.id)).toEqual(rejected)
      expect(await f.animation.get(original.id)).toEqual(human)
    })

    it(`classifies a native lease-only refusal as not executed without inventing an unknown gate (${transport})`, async () => {
      const f = await fixture(workerProtocol), original = await f.create()
      await f.setPolicy('manual', 'manual-review')
      const args = { animationId: original.id, expectedRevision: original.revision, content: { ...original.content, title: 'Must never publish' } }
      const nativeAttempt = vi.spyOn(f.animation, 'save')
      const execution = f.call('animation_save', args, 'waiting-lease-only').catch(error => error)
      const approval = await f.onePending()
      expect(nativeAttempt).not.toHaveBeenCalled()
      await f.animation.editorLease({ animationId: original.id, editorId: 'human-editor', action: 'acquire' })
      await f.approve(approval)
      const refusal = await execution
      // This classification requires proof at the native transaction boundary;
      // an unchanged readback alone is insufficient to infer not_executed.
      expect.soft(refusal).toBeInstanceOf(KnownToolRejectionError)
      expect.soft(refusal).toMatchObject({ code: 'animation_manual_lease_active', outcome: 'not_executed' })
      const rejected = (await f.projects.get('operation', f.operationId('waiting-lease-only')))!
      expect.soft(rejected.value).toMatchObject({ phase: 'rejected', rejectionCode: 'animation_manual_lease_active', outcome: 'not_executed' })
      expect.soft(await f.service.gates.list(f.created.projectId)).toEqual([])
      expect(nativeAttempt).toHaveBeenCalledTimes(1)
      expect(await f.animation.get(original.id)).toEqual(original)
      expect((await f.animation.versions(original.id)).map(version => version.revision)).toEqual([1])
      expect((await f.animation.deletionImpact(original.id)).blockers).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'animation_manual_lease_active' })]))
      await expect(f.animation.trash({ operationId: 'trash-while-leased', animationId: original.id, expectedRevision: original.revision })).rejects.toMatchObject({ code: 'animation_deletion_blocked' })
      await f.animation.editorLease({ animationId: original.id, editorId: 'human-editor', action: 'release' })
      expect.soft((await f.animation.deletionImpact(original.id)).canTrash).toBe(true)
      await expect(f.replayJournal('waiting-lease-only')).rejects.toMatchObject({ code: 'animation_manual_lease_active', outcome: 'not_executed' })
      expect(nativeAttempt).toHaveBeenCalledTimes(1)
      expect(await f.projects.get('operation', rejected.id)).toEqual(rejected)
    })

    it(`rechecks an actually produced unknown gate after approval and never resubmits a saved native write (${transport})`, async () => {
      const f = await fixture(workerProtocol), original = await f.create()
      await f.setPolicy('manual', 'manual-review')
      const waitingArgs = { animationId: original.id, expectedRevision: original.revision, content: { ...original.content, title: 'Waiting action must not publish' } }
      const waitingCall = 'waiting-new-gate', waitingId = f.operationId(waitingCall)
      const execution = f.call('animation_save', waitingArgs, waitingCall).catch(error => error)
      const approval = await f.onePending()
      expect(await f.projects.get('operation', waitingId)).toBeUndefined()
      await f.setPolicy('automatic', 'future-automatic')
      expect((await f.pending()).map(item => item.id)).toEqual([approval.id])
      const nativeAttempt = vi.spyOn(f.animation, 'save'), commit = f.projects.commit.bind(f.projects)
      const lostCall = 'actually-saved-lost-receipt', lostId = f.operationId(lostCall)
      const committedArgs = { animationId: original.id, expectedRevision: original.revision, content: { ...original.content, title: 'Durably saved before receipt loss' } }
      const receiptLoss = vi.spyOn(f.projects, 'commit').mockImplementation(async (...args) => {
        if (args[0] === `${lostId}:receipt`) throw new Error('fixture Harness receipt lost after native publication')
        return commit(...args)
      })
      await expect(f.call('animation_save', committedArgs, lostCall)).rejects.toThrow('receipt lost')
      receiptLoss.mockRestore()
      const unknown = (await f.projects.get('operation', lostId))!
      expect(unknown.value.phase).toBe('reconciliation_required')
      expect(nativeAttempt).toHaveBeenCalledTimes(1)
      const saved = await f.animation.get(original.id)
      expect(saved).toMatchObject({ revision: 2, content: { title: 'Durably saved before receipt loss' } })
      const [gate] = await f.service.gates.list(f.created.projectId)
      expect(gate!.value.unknownEffects).toMatchObject([{ operationId: lostId, tool: 'animation_save', reason: 'response_lost' }])
      expect((await f.animation.deletionImpact(original.id)).blockers).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'animation_operation_unreviewed', id: gate!.id })]))
      await expect(f.animation.trash({ operationId: 'trash-with-unknown', animationId: original.id, expectedRevision: saved.revision })).rejects.toMatchObject({ code: 'animation_deletion_blocked' })
      const nativeJournal = vi.spyOn(f.service.journal, 'run')
      await f.approve(approval)
      const refusal = await execution
      expect(refusal).toBeInstanceOf(KnownToolRejectionError)
      expect(refusal).toMatchObject({ code: 'creative_effect_reconciliation_required', outcome: 'not_executed' })
      // This later request never enters the native journal, but Main persists
      // its exact known refusal without replacing the earlier unknown write.
      expect(nativeJournal).not.toHaveBeenCalled()
      nativeJournal.mockRestore()
      const waitingScope: CreativeToolScope = { projectId: f.created.projectId, sessionId: f.created.sessionId, operationId: waitingId }
      const waitingFingerprint = creativeFingerprint({ scope: waitingScope, tool: 'animation_save', args: waitingArgs })
      const rejected = (await f.projects.get('operation', waitingId))!
      expect(rejected).toMatchObject({ kind: 'operation', id: waitingId, projectId: f.created.projectId, revision: 1 })
      expect(rejected.value).toMatchObject({ tool: 'animation_save', fingerprint: waitingFingerprint, phase: 'rejected', rejectionCode: 'creative_effect_reconciliation_required', outcome: 'not_executed' })
      expect(rejected.value.scope).toEqual(waitingScope)
      expect(rejected.value.receipt).toBeUndefined()
      expect(rejected.value.diagnostics).toEqual([expect.objectContaining({ code: 'creative_effect_reconciliation_required', category: 'permission', effect: 'none', recovery: 'inspect_original', operationId: waitingId })])
      expect(refusal.diagnostics).toEqual(rejected.value.diagnostics)
      const replayExecute = vi.fn(forbidden)
      await expect(f.service.journal.run({ operationId: waitingId, fingerprint: waitingFingerprint, tool: 'animation_save', scope: waitingScope }, replayExecute)).rejects.toMatchObject({ code: 'creative_effect_reconciliation_required', outcome: 'not_executed', diagnostics: rejected.value.diagnostics })
      expect(replayExecute).not.toHaveBeenCalled()
      await expect(f.call('animation_save', waitingArgs, waitingCall)).rejects.toMatchObject({ code: 'creative_effect_reconciliation_required', outcome: 'not_executed' })
      expect(nativeAttempt).toHaveBeenCalledTimes(1)
      expect(nativeAttempt.mock.calls.map(([input]) => input.operationId)).toEqual([lostId]) // Zero saves for the waiting request or either replay.
      expect(await f.animation.get(original.id)).toEqual(saved)
      expect((await f.animation.versions(original.id)).map(version => [version.revision, version.content.title])).toEqual([[2, 'Durably saved before receipt loss'], [1, 'Original']])
      expect(await f.projects.get('operation', rejected.id)).toEqual(rejected)
      expect(await f.projects.get('operation', unknown.id)).toEqual(unknown)
      expect(await f.projects.get('operation', gate!.id)).toEqual(gate)
      expect(await f.service.gates.list(f.created.projectId)).toEqual([gate])
      await expect(f.call('animation_save', committedArgs, lostCall)).rejects.toThrow('receipt lost')
      await expect(f.replayJournal(lostCall)).rejects.toThrow('operation_outcome_requires_reconciliation_no_resubmission')
      expect(nativeAttempt).toHaveBeenCalledTimes(1)
      await f.service.gates.releaseFromHuman({ operationId: 'human-reviewed-actual-save', projectId: f.created.projectId, gateId: gate!.id, expectedRevision: gate!.revision, reason: 'Read native r2, keep its saved result and allow future work without replay.' })
      expect(await f.service.gates.list(f.created.projectId)).toEqual([])
      expect(await f.projects.get('operation', unknown.id)).toEqual(unknown)
      // Human reconciliation permits future work; it cannot turn the original
      // waiting refusal into a new native save under the same identity.
      await expect(f.replayJournal(waitingCall)).rejects.toMatchObject({ code: 'creative_effect_reconciliation_required', outcome: 'not_executed' })
      expect(await f.projects.get('operation', rejected.id)).toEqual(rejected)
      expect(nativeAttempt).toHaveBeenCalledTimes(1)
      expect(await f.animation.get(original.id)).toEqual(saved)
      expect((await f.animation.deletionImpact(original.id)).canTrash).toBe(true)
      const trashed = await f.animation.trash({ operationId: 'trash-after-human-review', animationId: original.id, expectedRevision: saved.revision })
      expect(trashed.deletedAt).toBeTruthy()
      expect(trashed.content).toEqual(saved.content)
      expect((await f.animation.versions(original.id)).map(version => version.revision)).toEqual([3, 2, 1])
      expect(await f.projects.get('operation', unknown.id)).toEqual(unknown)
    })
  }

  it('does not trust a service-thrown animation lease code without native preflight provenance', async () => {
    const f = await fixture(true), original = await f.create()
    const nativeAttempt = vi.spyOn(f.animation, 'save').mockRejectedValue(new AnimationError('animation_manual_lease_active', 'Spoofed service error is not proof.'))
    await expect(f.call('animation_save', { animationId: original.id, expectedRevision: original.revision, content: original.content }, 'spoofed-code')).rejects.not.toBeInstanceOf(KnownToolRejectionError)
    expect((await f.projects.get('operation', f.operationId('spoofed-code')))!.value.phase).toBe('reconciliation_required')
    expect(await f.service.gates.list(f.created.projectId)).toHaveLength(1)
    expect(await f.animation.get(original.id)).toEqual(original)
    await expect(f.replayJournal('spoofed-code')).rejects.toThrow('operation_outcome_requires_reconciliation_no_resubmission')
    expect(nativeAttempt).toHaveBeenCalledTimes(1)
  })

  for (const notification of ['same-code', 'trusted-earlier-refusal'] as const) it(`keeps a committed save unknown when a post-publication callback throws ${notification}`, async () => {
    const f = await fixture(true), original = await f.create()
    let lateError: unknown = new AnimationError('animation_manual_lease_active', 'Late same-code notification error')
    if (notification === 'trusted-earlier-refusal') {
      await f.animation.editorLease({ animationId: original.id, editorId: 'human-editor', action: 'acquire' })
      lateError = await f.animation.save({ operationId: 'capture-native-refusal', animationId: original.id, expectedRevision: original.revision, content: original.content }).catch(error => error)
      expect(lateError).toBeInstanceOf(KnownToolRejectionError)
      await f.animation.editorLease({ animationId: original.id, editorId: 'human-editor', action: 'release' })
    }
    f.notification(() => { throw lateError })
    const nativeAttempt = vi.spyOn(f.animation, 'save'), callId = `postpublication-${notification}`
    const args = { animationId: original.id, expectedRevision: original.revision, content: { ...original.content, title: 'Published before callback failure' } }
    await expect(f.call('animation_save', args, callId)).rejects.not.toBeInstanceOf(KnownToolRejectionError)
    expect((await f.projects.get('operation', f.operationId(callId)))!.value.phase).toBe('reconciliation_required')
    expect(await f.service.gates.list(f.created.projectId)).toHaveLength(1)
    expect(await f.animation.get(original.id)).toMatchObject({ revision: 2, content: { title: 'Published before callback failure' } })
    expect((await f.animation.versions(original.id)).map(version => version.revision)).toEqual([2, 1])
    await expect(f.replayJournal(callId)).rejects.toThrow('operation_outcome_requires_reconciliation_no_resubmission')
    expect(nativeAttempt).toHaveBeenCalledTimes(1)
  })
})
