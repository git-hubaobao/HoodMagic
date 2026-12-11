import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { CreativeSnapshot, CreativeToolApproval } from '../../shared/creative/contracts'
import type { CreativeEffectGateView } from '../../shared/creative/effects'
import type { RuntimeToolInvocation, RuntimeToolReceipt } from './runtime/contracts'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeExtensions } from './CreativeExtensions'

const cleanup: (() => Promise<unknown> | unknown)[] = [], proofs: Record<string, unknown>[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
afterAll(async () => {
  const directory = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/validation/receipt-recovery')
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, `report-${Date.now()}.json`), JSON.stringify({ status: proofs.length === 3 ? 'Passed' : 'Failed', expectedProofs: 3, actualProofs: proofs.length,
    boundary: 'Actual production Harness/ProjectService/SQLite, real native project_document writes, immutable original approval/release reads and exact turn provenance. Controlled runtime context only; no runtime transport, autonomous model, supplier, Renderer remount or packaged EXE. New Harness is a service reconstruction rather than an Electron process restart. Unknown native edit intentionally loses the outer Harness receipt after the native document commit; an already successful native card and public saved document remain locatable, without claiming the unknown edit succeeded.', proofs }, null, 2) + '\n', { flag: 'wx' })
})
async function wait(condition: () => Promise<boolean>) { for (let n = 0; n < 200; n++) { if (await condition()) return; await new Promise(done => setTimeout(done, 5)) } throw Error('receipt_recovery_timeout') }
async function fixture() {
  const parent = resolve('../../tmp/autonomy-r2-validation/receipt-recovery'); await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'profile-')), repository = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
  cleanup.push(() => repository.close())
  const projects = new CreativeProjectService(repository, new VideoToolDataStore(join(directory, 'data.json')))
  const created = await projects.createProject({ operationId: 'receipt-project', title: 'Exact receipt authority', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const second = await projects.createSession({ operationId: 'receipt-second', projectId: created.projectId, title: 'Independent sibling' }) as { sessionId: string }
  const make = () => new CreativeHarnessService({ projects, directory, ports: {}, animation: {} as AnimationApi,
    extensions: new CreativeExtensions({ projects, root: join(directory, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
    runtimeExecutable: async () => { throw Error('No runtime launch in receipt authority tests') }, runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }),
    resolveModel: async () => ({ binding: { providerId: 'fixture', modelId: 'receipt-model', protocol: 'chat_completions', toolCallingVerified: true, contextTokens: 32000, maxOutputTokens: 4096 }, transport: async () => { throw Error('No model request in receipt authority tests') } }),
  })
  const service = make(); cleanup.push(() => service.close())
  const settings = await service.settings()
  await service.request({ type: 'saveSettings', operationId: 'receipt-settings', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'receipt-model', reviewPolicy: 'automatic' } })
  const session = await projects.session(created.sessionId), runtimeSessionId = 'receipt-original-runtime', runtimeKey = 'receipt-runtime-key'
  await projects.commit('receipt-bind-context', {}, [{ kind: 'session', id: session.id, projectId: created.projectId, expectedRevision: session.revision, value: { ...session.value, runtimeSessionId, runtimeBinding: runtimeKey } }], null)
  const context = { projectId: created.projectId, ownerSessionId: created.sessionId, runtimeKey, storeId: 'receipt-scheduler', extensionFingerprint: '', runtime: { close: async () => {} }, scheduler: { shutdown: async () => {}, waitForIdle: async () => {}, snapshot: () => ({ works: [], budgets: {}, paused: false }) } }
  const invoke = (callId: string, toolName: string, args: unknown) => (service as unknown as { execute(projectId: string, context: unknown, invocation: RuntimeToolInvocation, signal: AbortSignal): Promise<RuntimeToolReceipt> }).execute(created.projectId, context, { sessionId: runtimeSessionId, messageId: 'receipt-model-message', callId, toolName, args }, new AbortController().signal)
  const gates = async () => (await service.request({ type: 'effectGates', projectId: created.projectId, sessionId: created.sessionId })).result as readonly CreativeEffectGateView[]
  return { directory, repository, projects, created, second, service, make, invoke, gates, runtimeSessionId }
}

describe('Autonomy R2 exact receipt recovery across independent observations', () => {
  it('reads the original durable approval through a reconstructed Main service without dispatching it again', async () => {
    const f = await fixture(), controller = new AbortController(), scope = { ...f.created, operationId: 'receipt-approval-original-call' }
    const waiting = f.service.toolApprovals.wait({ scope, toolName: 'project_document', args: { title: 'Saved pending proposal', text: 'not dispatched by this authority test' }, turnId: 'receipt-owning-turn', summary: { zh: '保存精确修改', en: 'Save this exact change' } }, controller.signal)
    cleanup.push(() => { controller.abort() })
    await wait(async () => (await f.service.toolApprovals.list(f.created.projectId, f.created.sessionId)).length === 1)
    const approval = (await f.service.toolApprovals.list(f.created.projectId, f.created.sessionId))[0]!
    const original = { operationId: 'receipt-original-human-approval', projectId: f.created.projectId, sessionId: f.created.sessionId, approvalId: approval.id, expectedRevision: approval.revision, decision: 'approve' as const }
    const resolution = (await f.service.request({ type: 'resolveToolApproval', ...original })).result as CreativeToolApproval
    await waiting
    const originalApproval = await f.projects.get('operation', approval.id)
    await f.service.close()
    const fresh = f.make(); cleanup.push(() => fresh.close()); await fresh.initialize()
    const before = await f.projects.list('operation', f.created.projectId), events = (await f.projects.snapshot(f.created.projectId)).events
    const recovered = (await fresh.request({ type: 'readToolApprovalResolution', original })).result
    expect(recovered).toEqual({ state: 'applied', receipt: resolution })
    expect((await fresh.request({ type: 'readToolApprovalResolution', original })).result).toEqual(recovered)
    await expect(fresh.toolApprovals.wait({ scope, toolName: 'project_document', args: { title: 'Saved pending proposal', text: 'not dispatched by this authority test' }, turnId: 'receipt-owning-turn', summary: { zh: '保存精确修改', en: 'Save this exact change' } }, new AbortController().signal)).rejects.toMatchObject({ code: 'tool_approval_interrupted' })
    expect(await f.projects.list('operation', f.created.projectId)).toEqual(before)
    expect((await f.projects.snapshot(f.created.projectId)).events).toEqual(events)
    expect(await f.projects.get('operation', approval.id)).toEqual(originalApproval)
    expect(await f.projects.list('document', f.created.projectId)).toEqual([])
    proofs.push({ id: 'fresh-main-original-review-receipt-read-no-dispatch', original, recovered, resolution, unchangedOperationCount: before.length, noNativeDispatch: true })
  })

  it('keeps a known human release authoritative when a subsequent observation refresh fails and a new real gate exists', async () => {
    const f = await fixture(), originalEffect = 'receipt-real-unknown-effect'
    await f.projects.commit('receipt-original-unknown', {}, [{ kind: 'operation', id: originalEffect, projectId: f.created.projectId, expectedRevision: 0, value: { phase: 'reconciliation_required', sessionId: f.created.sessionId, inputId: 'receipt-unknown-input', text: 'Do not resubmit this original' } }], null)
    await f.service.gates.recordUnknown({ scope: { ...f.created, operationId: originalEffect }, tool: 'primary_input', reason: 'response_lost' })
    const [gate] = await f.gates(), original = { operationId: 'receipt-known-human-release', projectId: f.created.projectId, gateId: gate!.id, expectedRevision: gate!.revision, reason: 'Exact human review of this original only' }
    const known = (await f.service.request({ type: 'resolveEffectGate', ...original })).result
    await f.service.gates.recordUnknown({ scope: { ...f.created, operationId: 'receipt-new-actual-unknown' }, tool: 'project_document', reason: 'response_lost' })
    const before = await f.projects.list('operation', f.created.projectId), originalRow = await f.projects.get('operation', originalEffect)
    const refresh = vi.spyOn(f.service, 'readiness').mockRejectedValueOnce(Error('Deliberate read-only readiness refresh failure after known release'))
    await expect(f.service.request({ type: 'readiness', sessionId: f.created.sessionId })).rejects.toThrow('refresh failure')
    refresh.mockRestore()
    const recovered = (await f.service.request({ type: 'readEffectGateRelease', ...original })).result
    expect(recovered).toMatchObject({ state: 'applied', receipt: known, gate: { value: { active: true, unknownEffects: [{ operationId: 'receipt-new-actual-unknown' }] } } })
    expect((await f.service.readiness({ sessionId: f.created.sessionId })).canSubmit).toBe(false)
    expect(await f.projects.get('operation', originalEffect)).toEqual(originalRow)
    expect(await f.projects.list('operation', f.created.projectId)).toEqual(before)
    expect((await f.projects.snapshot(f.created.projectId)).events.filter(event => event.type === 'effect_reconciliation_released_by_human')).toHaveLength(1)
    proofs.push({ id: 'known-human-release-survives-refresh-failure-new-gate-stays-active', original, known, recovered, originalBusinessRow: originalRow, releaseCount: 1 })
  })

  it('locates an unknown native edit at its exact original turn while preserving the saved native object and independent sibling scope', async () => {
    const f = await fixture(), turnId = 'receipt-unknown-native-owning-turn', documentId = 'receipt-real-native-document'
    await f.projects.commit('receipt-owning-input', {}, [{ kind: 'operation', id: turnId, projectId: f.created.projectId, expectedRevision: 0, value: { phase: 'running', inputId: 'receipt-owning-input', sessionId: f.created.sessionId, text: 'Create then edit this exact native document', frozenInput: {} } }], null)
    ;(f.service as unknown as { turnsByRuntimeSession: Map<string, string> }).turnsByRuntimeSession.set(f.runtimeSessionId, turnId)
    await f.invoke('receipt-create-native', 'project_document', { documentId, expectedRevision: 0, title: 'Exact saved original', text: 'First editable body' })
    const commit = f.projects.commit.bind(f.projects)
    const loss = vi.spyOn(f.projects, 'commit').mockImplementation(async (...args) => {
      if (args[0].endsWith(':receipt') && args[2].some(change => change.kind === 'operation' && change.value.tool === 'project_document')) throw Error('Deliberate outer Harness receipt loss after actual native edit')
      return commit(...args)
    })
    const originalError = await f.invoke('receipt-edit-native-unknown', 'project_document', { documentId, expectedRevision: 1, title: 'Exact saved original', text: 'Second body actually saved before outer receipt loss' }).catch(error => error)
    expect(originalError).toMatchObject({ message: expect.stringContaining('receipt loss') })
    loss.mockRestore()
    const [gate] = await f.gates(), originalId = gate!.value.unknownEffects[0]!.operationId
    const original = await f.projects.get('operation', originalId), locations = (await f.service.request({ type: 'reviewLocations', ...f.created })).result as { items: { id: string; kind: string; turnId: string; pending: boolean }[] }
    expect(locations.items).toContainEqual({ id: gate!.id, kind: 'gate', turnId, pending: true })
    const snapshot = (await f.service.request({ type: 'snapshot', projectId: f.created.projectId })).snapshot as CreativeSnapshot
    expect(snapshot.documents.find(doc => doc.id === documentId)).toMatchObject({ revision: 2, value: { sourceSessionId: f.created.sessionId, text: 'Second body actually saved before outer receipt loss' } })
    const events = (await f.service.request({ type: 'conversationEvents', sessionId: f.created.sessionId })).result as { events: { turnId: string; state?: string; targetRefs?: unknown[] }[] }
    expect(events.events).toContainEqual(expect.objectContaining({ turnId, targetRefs: [{ kind: 'document', id: documentId, revision: 1 }] }))
    expect(events.events).toContainEqual(expect.objectContaining({ turnId, state: 'reconciliation_required' }))
    expect((await f.service.request({ type: 'reviewLocations', projectId: f.created.projectId, sessionId: f.second.sessionId })).result).toEqual({ items: [] })
    await expect(f.service.gates.assertAllowed({ projectId: f.created.projectId, sessionId: f.second.sessionId, operationId: 'receipt-sibling-independent' }, 'write')).resolves.toBeUndefined()
    await expect(f.service.gates.assertAllowed({ ...f.created, operationId: 'receipt-changed-id-must-not-bypass' }, 'write')).rejects.toThrow('unknown outcome')
    // The live invocation cache reuses its original rejection. It does not
    // re-enter the native journal or allocate another operation identity.
    expect(await f.invoke('receipt-edit-native-unknown', 'project_document', { documentId, expectedRevision: 1, title: 'Exact saved original', text: 'Second body actually saved before outer receipt loss' }).catch(error => error)).toBe(originalError)
    expect(await f.projects.get('operation', originalId)).toEqual(original)
    expect((await f.projects.get('document', documentId))?.revision).toBe(2)
    proofs.push({ id: 'actual-native-unknown-edit-exact-owning-turn-native-location-and-sibling', gate, locations, originalBusinessOperation: original, nativeDocument: snapshot.documents.find(doc => doc.id === documentId), knownOriginalNativeRefs: [{ kind: 'document', id: documentId, revision: 1 }], nativeEditCount: 1, noReplay: true })
  })
})
