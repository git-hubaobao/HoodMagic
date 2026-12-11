import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { AnimationDeletionImpact, AnimationDocument, AnimationPurgeReceipt } from '../../shared/animation/contracts'
import type { CreativeRecord, CreativeToolApproval } from '../../shared/creative/contracts'
import type { CreativeToolReceipt } from '../../shared/creative/tools'
import type { NativeMcpClientBinding } from '../../shared/nativeTools/mcp'
import { AnimationService } from '../animation/AnimationService'
import { createAnimationManagedAssets } from '../animation/AnimationManagedAssets'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import { createCreativeProjectAdmissionBarrier } from './CreativeProjectAdmissionBarrier'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const close of cleanup.splice(0).reverse()) await close()
})
async function until(condition: () => Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 150; attempt++) {
    if (await condition()) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('animation_purge_approval_fixture_timeout')
}

/** Actual SQLite, native lifecycle transactions, managed PNG originals and the
 * production external Main entry. No model, provider or render runtime starts. */
async function fixture() {
  const f = await templateServiceTestFixture()
  cleanup.push(() => f.close({ preserveFiles: true }))
  const projects = new CreativeProjectService(f.store, f.data)
  const created = await projects.createProject({ operationId: 'purge-project', title: 'Native purge review', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const second = await projects.createSession({ operationId: 'purge-second-session', projectId: created.projectId, title: 'Unrelated conversation' }) as { sessionId: string }
  const binding = (sessionId = created.sessionId): NativeMcpClientBinding => ({ clientId: `purge-client-${sessionId}`, projectId: created.projectId, sessionId, revision: 1 })
  for (const sessionId of [created.sessionId, second.sessionId]) {
    const client = binding(sessionId)
    await projects.commit(`grant-${sessionId}`, {}, [{ kind: 'operation', id: client.clientId, projectId: created.projectId, expectedRevision: 0, value: { kind: 'native_mcp_client', name: 'Explicit isolated purge client', projectId: created.projectId, sessionId, credentialId: `fixture-local-only-${sessionId}`, revoked: false } }], null)
  }
  const forbidden = vi.fn(async (): Promise<never> => { throw new Error('This native purge fixture must never resolve a model, start a runtime or call a supplier.') })
  const animation = new AnimationService({
    persistence: { execute: input => f.store.workbench({ type: 'animationCall', input }) },
    assets: createAnimationManagedAssets({ library: f.library, store: f.store, dialog: f.dialog as never, dataDirectory: f.dataDirectory }),
    directory: path.join(f.root, 'animation'), createFrames: forbidden,
  })
  cleanup.push(() => animation.dispose())
  const makeService = () => {
    const service = new CreativeHarnessService({
      projects, animation, ports: {}, directory: path.join(f.root, 'creative'),
      admission: createCreativeProjectAdmissionBarrier({ resolveGenerationProjects: async () => [] }),
      extensions: new CreativeExtensions({ projects, root: path.join(f.root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
      resolveModel: forbidden, runtimeExecutable: forbidden, runtimeCheck: forbidden,
    })
    cleanup.push(() => service.close())
    return service
  }
  const service = makeService()
  const settings = await service.settings()
  await service.request({ type: 'saveSettings', operationId: 'automatic-review-policy', expectedRevision: settings.revision, settings: { ...settings.settings, reviewPolicy: 'automatic' } })
  const call = (operationId: string, name: string, args: unknown, sessionId = created.sessionId, entry = service) => entry.executeExternalTool(binding(sessionId), { operationId, name, args })
  const pending = async (entry = service, sessionId = created.sessionId) => (await entry.request({ type: 'toolApprovals', projectId: created.projectId, sessionId })).result as CreativeToolApproval[]
  const review = (approval: CreativeToolApproval, decision: 'approve' | 'reject', operationId = `human-${approval.id}`, entry = service, sessionId = created.sessionId) => entry.request({ type: 'resolveToolApproval', operationId, projectId: created.projectId, sessionId, approvalId: approval.id, expectedRevision: approval.revision, decision })
  const onePending = async () => { await until(async () => (await pending()).length === 1); return (await pending())[0]! }
  const detached = async (withOriginal = false) => {
    let document = (await call('create-source', 'animation_create', { title: 'Editable source 原件', template: 'title' })).result as AnimationDocument
    let sibling: AnimationDocument | undefined
    if (withOriginal) {
      const original = f.original.originals.find(item => item.content.mimeType === 'image/png')!
      f.picker(original.filePath)
      document = await animation.importAsset({ operationId: 'human-import-local-png', animationId: document.id, expectedRevision: document.revision })
      sibling = (await call('duplicate-with-shared-original', 'animation_duplicate', { animationId: document.id, expectedRevision: document.revision, title: 'Shared original retained by another source' })).result as AnimationDocument
    }
    const trashed = (await call('trash-source', 'animation_trash', { animationId: document.id, expectedRevision: document.revision })).result as AnimationDocument
    const unlinked = (await call('detach-source', 'animation_set_projects', { animationId: document.id, expectedRevision: trashed.revision, projectIds: [] })).result as AnimationDocument
    const impact = (await call('inspect-detached-impact', 'animation_deletion_impact', { animationId: document.id })).result as AnimationDeletionImpact
    expect(impact).toMatchObject({ animationId: document.id, revision: unlinked.revision, canPurge: true, projectLinks: [], deletedAt: expect.any(String) })
    return { document: unlinked, sibling, impact, args: { animationId: document.id, expectedRevision: unlinked.revision, impactFingerprint: impact.impactFingerprint } }
  }
  const raw = (animationId: string) => f.store.workbench({ type: 'animationCall', input: { type: 'get', input: { animationId } } })
  const proof = async (name: string, detail: Record<string, unknown>) => {
    expect(forbidden).not.toHaveBeenCalled(); expect(f.notCalled).not.toHaveBeenCalled()
    const directory = path.resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native')
    await mkdir(directory, { recursive: true })
    await writeFile(path.join(directory, `purge-live-main-${name}.json`), JSON.stringify({ status: 'Passed', boundary: 'Actual production Harness.executeExternalTool and AnimationService over SQLite and managed local originals. Human resolution is the real owning-conversation Main request. No model autonomy, supplier generation, Electron process restart or packaged UI claim.', profile: f.root, projectId: created.projectId, sessionId: created.sessionId, modelRequests: 0, supplierRequests: 0, ...detail }, null, 2))
  }
  return { f, projects, created, second, binding, animation, service, makeService, call, pending, review, onePending, detached, raw, proof }
}

describe('native animation permanent deletion through the owning Main conversation', () => {
  it('requires a live human approval even under automatic policy, purges once and replays the original receipt while real shared PNG bytes survive', async () => {
    const f = await fixture(), source = await f.detached(true)
    const asset = source.document.content.assets[0]!, original = await f.f.library.managed.resolve(asset.contentId)
    const before = await readFile(original.filePath), beforeHash = createHash('sha256').update(before).digest('hex')
    const nativePurge = vi.spyOn(f.animation, 'purge')
    const execution = f.call('purge-approved-source', 'animation_purge', source.args).catch(error => error)
    const approval = await f.onePending()
    expect(approval).toMatchObject({ toolName: 'animation_purge', sessionId: f.created.sessionId, status: 'pending' })
    expect(approval.summary.zh).toContain('无法恢复'); expect(approval.summary.en).toContain('cannot be undone')
    expect(approval.summary.en).toContain(source.document.id)
    expect(nativePurge).not.toHaveBeenCalled()
    expect(await f.raw(source.document.id)).toEqual(source.document)
    expect(await f.projects.get('operation', 'purge-approved-source')).toBeUndefined()
    await f.review(approval, 'approve')
    const receipt = await execution as CreativeToolReceipt
    expect(receipt).toMatchObject({ operationId: 'purge-approved-source', tool: 'animation_purge', phase: 'completed', effect: 'committed', execution: 'succeeded' })
    const nativeReceipt = receipt.result as AnimationPurgeReceipt
    expect(nativeReceipt).toMatchObject({ operationId: 'purge-approved-source', animationId: source.document.id, revision: source.document.revision, impactFingerprint: source.impact.impactFingerprint })
    expect(nativeReceipt.retainedContentIds).toContain(asset.contentId)
    expect(nativePurge).toHaveBeenCalledTimes(1)
    expect(nativePurge).toHaveBeenCalledWith({ ...source.args, operationId: 'purge-approved-source', confirmation: 'PERMANENTLY_DELETE_ANIMATION' })
    expect(await f.raw(source.document.id)).toBeUndefined()
    expect(await f.animation.versions(source.document.id)).toEqual([])
    expect(await f.animation.get(source.sibling!.id)).toEqual(source.sibling)
    const after = await readFile((await f.f.library.managed.resolve(asset.contentId)).filePath)
    expect(after).toEqual(before)
    expect(createHash('sha256').update(after).digest('hex')).toBe(asset.sha256)
    expect(await f.call('purge-approved-source', 'animation_purge', source.args)).toEqual(receipt)
    await f.service.close()
    const restored = f.makeService(); await restored.initialize()
    expect(await f.call('purge-approved-source', 'animation_purge', source.args, f.created.sessionId, restored)).toEqual(receipt)
    expect(nativePurge).toHaveBeenCalledTimes(1)
    expect(await f.pending(restored)).toEqual([])
    expect(await restored.gates.list(f.created.projectId)).toEqual([])
    await f.proof('approved-once-original-retained', { receipt, nativePurgeCalls: nativePurge.mock.calls.length, retainedSiblingId: source.sibling!.id, originalContentId: asset.contentId, beforeSha256: beforeHash, afterSha256: createHash('sha256').update(after).digest('hex'), originalReceiptReplayedAfterHarnessRestart: true })
  }, 20000)

  it('persists the original human rejection, rejects its exact token after restart and never deletes or creates an unknown gate', async () => {
    const f = await fixture(), source = await f.detached(), nativePurge = vi.spyOn(f.animation, 'purge')
    const execution = f.call('purge-rejected-source', 'animation_purge', source.args).catch(error => error)
    const approval = await f.onePending()
    await f.review(approval, 'reject')
    expect(await execution).toMatchObject({ code: 'tool_approval_rejected', outcome: 'not_executed' })
    const rejected = (await f.projects.get('operation', 'purge-rejected-source'))!
    expect(rejected.value).toMatchObject({ phase: 'rejected', tool: 'animation_purge', rejectionCode: 'tool_approval_rejected', outcome: 'not_executed' })
    await expect(f.call('purge-rejected-source', 'animation_purge', source.args)).rejects.toMatchObject({ code: 'tool_approval_rejected', outcome: 'not_executed' })
    await expect(f.call('purge-rejected-source', 'animation_purge', { ...source.args, expectedRevision: source.args.expectedRevision + 1 })).rejects.toMatchObject({ code: 'operation_identity_conflict', outcome: 'not_executed' })
    await f.service.close()
    const restored = f.makeService(); await restored.initialize()
    await expect(f.call('purge-rejected-source', 'animation_purge', source.args, f.created.sessionId, restored)).rejects.toMatchObject({ code: 'tool_approval_rejected', outcome: 'not_executed' })
    expect(await f.projects.get('operation', 'purge-rejected-source')).toEqual(rejected)
    expect(await f.raw(source.document.id)).toEqual(source.document)
    expect(nativePurge).not.toHaveBeenCalled()
    expect(await f.pending(restored)).toEqual([])
    expect(await restored.gates.list(f.created.projectId)).toEqual([])
    await f.proof('rejected-original-token', { originalOperation: rejected, nativePurgeCalls: 0, exactRejectionRetainedAfterHarnessRestart: true })
  }, 20000)

  it('refuses a different conversation, changed pending arguments and an old approval without granting a later purge', async () => {
    const f = await fixture(), source = await f.detached(), nativePurge = vi.spyOn(f.animation, 'purge')
    await expect(f.call('wrong-session-purge', 'animation_purge', source.args, f.second.sessionId)).rejects.toMatchObject({ code: 'creative_object_not_granted', outcome: 'not_executed' })
    const first = f.call('first-reviewed-purge', 'animation_purge', source.args).catch(error => error), old = await f.onePending()
    await expect(f.review(old, 'approve', 'wrong-session-approval', f.service, f.second.sessionId)).rejects.toMatchObject({ code: 'tool_approval_scope_invalid', outcome: 'not_executed' })
    await expect(f.call('first-reviewed-purge', 'animation_purge', { ...source.args, impactFingerprint: '0'.repeat(64) })).rejects.toMatchObject({ code: 'operation_identity_conflict', outcome: 'not_executed' })
    expect((await f.pending())[0]!.id).toBe(old.id)
    expect(nativePurge).not.toHaveBeenCalled()
    await f.review(old, 'reject')
    expect(await first).toMatchObject({ code: 'tool_approval_rejected' })
    const later = f.call('later-explicit-purge', 'animation_purge', source.args).catch(error => error), current = await f.onePending()
    expect(current.id).not.toBe(old.id)
    await expect(f.review(old, 'approve', 'reuse-obsolete-approval')).rejects.toMatchObject({ code: 'tool_approval_interrupted', outcome: 'not_executed' })
    expect((await f.pending())[0]!.id).toBe(current.id)
    expect(await f.raw(source.document.id)).toEqual(source.document)
    await f.review(current, 'reject')
    expect(await later).toMatchObject({ code: 'tool_approval_rejected' })
    expect(nativePurge).not.toHaveBeenCalled()
    expect(await f.service.gates.list(f.created.projectId)).toEqual([])
    await f.proof('scope-identity-obsolete-approval', { wrongSessionRefused: true, changedArgumentsRefused: true, oldApprovalId: old.id, laterApprovalId: current.id, nativePurgeCalls: 0 })
  }, 20000)

  it('uses completed exact detach authority only for impact and purge, never for ordinary get or save or another conversation', async () => {
    const f = await fixture(), source = await f.detached(), nativeSave = vi.spyOn(f.animation, 'save')
    for (const sessionId of [f.created.sessionId, f.second.sessionId]) {
      await expect(f.call(`detached-get-${sessionId}`, 'animation_get', { animationId: source.document.id }, sessionId)).rejects.toMatchObject({ code: 'creative_object_not_granted', outcome: 'not_executed' })
      await expect(f.call(`detached-save-${sessionId}`, 'animation_save', { animationId: source.document.id, expectedRevision: source.document.revision, content: { ...source.document.content, title: 'Unauthorized edit' } }, sessionId)).rejects.toMatchObject({ code: 'creative_object_not_granted', outcome: 'not_executed' })
    }
    await expect(f.call('foreign-impact', 'animation_deletion_impact', { animationId: source.document.id }, f.second.sessionId)).rejects.toMatchObject({ code: 'creative_object_not_granted', outcome: 'not_executed' })
    expect((await f.call('own-impact-recheck', 'animation_deletion_impact', { animationId: source.document.id })).result).toEqual(source.impact)
    expect(nativeSave).not.toHaveBeenCalled()
    expect(await f.raw(source.document.id)).toEqual(source.document)
    expect(await f.service.gates.list(f.created.projectId)).toEqual([])
    await f.proof('detached-authority-is-narrow', { sourceRevision: source.document.revision, sameOwnerImpactAllowed: true, ordinaryGetSaveRefusedForBothSessions: true, otherSessionImpactRefused: true, nativeSaveCalls: 0 })
  }, 20000)

  it.each(['human_restore', 'native_revision_change', 'client_revocation'] as const)('revalidates %s made while human approval is pending and refuses the approved stale purge', async race => {
    const f = await fixture(), source = await f.detached(), nativePurge = vi.spyOn(f.animation, 'purge')
    const execution = f.call('raced-purge', 'animation_purge', source.args).catch(error => error), approval = await f.onePending()
    let current = source.document
    if (race === 'human_restore') current = await f.animation.restoreTrashed({ operationId: 'human-restores-before-approval', animationId: current.id, expectedRevision: current.revision })
    else if (race === 'native_revision_change') current = await f.animation.setProjects({ operationId: 'human-changes-associations-before-approval', animationId: current.id, expectedRevision: current.revision, projectIds: [] })
    else {
      const grant = (await f.projects.get('operation', f.binding().clientId))!
      await f.projects.commit('human-revokes-client', {}, [{ kind: 'operation', id: grant.id, projectId: grant.projectId, expectedRevision: grant.revision, value: { ...grant.value, revoked: true } }], null)
    }
    await f.review(approval, 'approve')
    const refusal = await execution
    expect(refusal).toMatchObject({ outcome: 'not_executed' })
    expect(['creative_object_not_granted', 'animation_revision_conflict', 'mcp_client_revoked', 'mcp_scope_invalid', 'mcp_client_unavailable']).toContain(refusal.code)
    expect(nativePurge).not.toHaveBeenCalled()
    expect(await f.raw(current.id)).toEqual(current)
    expect(await f.service.gates.list(f.created.projectId)).toEqual([])
    await f.proof(`pending-${race}`, { approvalId: approval.id, originalRevision: source.document.revision, currentRevision: current.revision, refusal: { code: refusal.code, outcome: refusal.outcome }, nativePurgeCalls: 0 })
  }, 20000)

  it.each(['session_stop', 'actual_unknown_commit'] as const)('rechecks %s after human approval and the last awaited native impact read, before any purge dispatch', async race => {
    const f = await fixture(), source = await f.detached(), nativePurge = vi.spyOn(f.animation, 'purge')
    const assertApproved = f.service.toolApprovals.assertApproved.bind(f.service.toolApprovals)
    let approved = false, postApprovalImpacts = 0, held = false
    let release!: () => void
    const released = new Promise<void>(resolve => { release = resolve })
    vi.spyOn(f.service.toolApprovals, 'assertApproved').mockImplementation(async (...args) => { await assertApproved(...args); approved = true })
    const deletionImpact = f.animation.deletionImpact.bind(f.animation)
    vi.spyOn(f.animation, 'deletionImpact').mockImplementation(async animationId => {
      const realImpact = await deletionImpact(animationId)
      // After the actual live approval: review authorization, review's own
      // impact, then the registry's final authorization. Pause that last real
      // native read after it returned, never substitute an impact or grant.
      if (approved && animationId === source.document.id && ++postApprovalImpacts === 3) { held = true; await released }
      return realImpact
    })
    const execution = f.call('final-boundary-purge', 'animation_purge', source.args).catch(error => error)
    const approval = await f.onePending()
    let originalGate: Awaited<ReturnType<typeof f.service.gates.list>> = []
    let originalUnknown: CreativeRecord<Record<string, unknown>> | undefined
    let committed: AnimationDocument | undefined
    try {
      await f.review(approval, 'approve')
      await until(async () => held)
      expect(approved).toBe(true)
      expect(postApprovalImpacts).toBe(3)
      expect(nativePurge).not.toHaveBeenCalled()
      if (race === 'session_stop') {
        await f.service.request({ type: 'control', operationId: 'human-stops-after-approval', projectId: f.created.projectId, sessionId: f.created.sessionId, scope: 'session', action: 'stop' })
        expect((await f.projects.session(f.created.sessionId)).value.paused).toBe(true)
      } else {
        const commit = f.projects.commit.bind(f.projects)
        const nativeCreate = f.animation.create.bind(f.animation)
        vi.spyOn(f.animation, 'create').mockImplementation(async input => { committed = await nativeCreate(input); return committed })
        const receiptLoss = vi.spyOn(f.projects, 'commit').mockImplementation(async (...args) => {
          if (args[0] === 'actually-committed-lost-receipt:receipt') throw new Error('Fixture lost Harness receipt after native create publication')
          return commit(...args)
        })
        await expect(f.call('actually-committed-lost-receipt', 'animation_create', { title: 'Real native source with lost receipt', template: 'title' })).rejects.toThrow('lost Harness receipt')
        receiptLoss.mockRestore()
        expect(committed).toBeDefined()
        expect(await f.animation.get(committed!.id)).toEqual(committed)
        originalUnknown = await f.projects.get('operation', 'actually-committed-lost-receipt')
        expect(originalUnknown!.value.phase).toBe('reconciliation_required')
        originalGate = await f.service.gates.list(f.created.projectId)
        expect(originalGate).toHaveLength(1)
        expect(originalGate[0]!.value.unknownEffects).toMatchObject([{ operationId: 'actually-committed-lost-receipt', tool: 'animation_create', reason: 'response_lost' }])
      }
    } finally { release() }
    const refusal = await execution
    expect(refusal).toMatchObject({ outcome: 'not_executed' })
    if (race === 'session_stop') expect(['session_paused', 'tool_approval_interrupted']).toContain(refusal.code)
    else expect(refusal.code).toBe('creative_effect_reconciliation_required')
    expect(nativePurge).not.toHaveBeenCalled()
    expect(await f.raw(source.document.id)).toEqual(source.document)
    expect(await f.service.gates.list(f.created.projectId)).toEqual(originalGate)
    if (originalUnknown) {
      expect(await f.projects.get('operation', originalUnknown.id)).toEqual(originalUnknown)
      await expect(f.call('actually-committed-lost-receipt', 'animation_create', { title: 'Real native source with lost receipt', template: 'title' })).rejects.toMatchObject({ code: 'creative_effect_reconciliation_required' })
      expect(await f.animation.get(committed!.id)).toEqual(committed)
      expect(await f.service.gates.list(f.created.projectId)).toEqual(originalGate)
    }
    await f.proof(`final-boundary-${race}`, { approvalId: approval.id, postApprovalImpactsAtControlledAwait: 3, refusal: { code: refusal.code, outcome: refusal.outcome }, originalUnknownOperation: originalUnknown ?? null, originalGate, nativePurgeCalls: 0, actualCommittedSourceId: committed?.id ?? null })
  }, 20000)

  it('interrupts a pending human confirmation on Harness restart and does not approve or delete it from saved history', async () => {
    const f = await fixture(), source = await f.detached(), nativePurge = vi.spyOn(f.animation, 'purge')
    const execution = f.call('restart-pending-purge', 'animation_purge', source.args).catch(error => error), approval = await f.onePending()
    await f.service.close()
    expect(await execution).toMatchObject({ code: 'tool_approval_interrupted', outcome: 'not_executed' })
    const restored = f.makeService(); await restored.initialize()
    expect(await f.pending(restored)).toEqual([])
    const history = (await restored.request({ type: 'toolApprovals', projectId: f.created.projectId, sessionId: f.created.sessionId, includeResolved: true })).result as CreativeToolApproval[]
    expect(history).toContainEqual(expect.objectContaining({ id: approval.id, status: 'interrupted' }))
    await expect(f.review(approval, 'approve', 'late-after-restart', restored)).rejects.toMatchObject({ code: 'tool_approval_interrupted', outcome: 'not_executed' })
    await expect(f.call('restart-pending-purge', 'animation_purge', source.args, f.created.sessionId, restored)).rejects.toMatchObject({ code: 'tool_approval_interrupted', outcome: 'not_executed' })
    expect(nativePurge).not.toHaveBeenCalled()
    expect(await f.raw(source.document.id)).toEqual(source.document)
    expect(await restored.gates.list(f.created.projectId)).toEqual([])
    await f.proof('restart-interrupts-pending', { approvalId: approval.id, savedHistoryStatus: 'interrupted', staleApprovalRefused: true, originalTokenNotResubmitted: true, nativePurgeCalls: 0 })
  }, 20000)
})
