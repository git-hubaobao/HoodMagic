import { afterEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeQueuedInputs } from './CreativeQueuedInputs'
import type { CreativeMutation, CreativeRequest } from '../../shared/creative/contracts'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
async function fixture() {
  const parent = path.resolve('../../tmp/creative-assistant-ux-2026-11-09/queue-tests'); await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(path.join(parent, 'sqlite-')), file = path.join(directory, 'generation.sqlite'), data = new VideoToolDataStore(path.join(directory, 'data.json'))
  let repo = new SqliteGenerationRepository(file), projects = new CreativeProjectService(repo, data), inputs = new CreativeQueuedInputs(projects)
  cleanup.push(() => repo.close())
  const created = await projects.createProject({ operationId: 'project', title: 'Durable queue', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const sibling = await projects.createSession({ operationId: 'sibling', projectId: created.projectId, title: 'B' }) as { sessionId: string }
  return { ...created, siblingId: sibling.sessionId, get projects() { return projects }, get inputs() { return inputs }, reopen: async () => { await repo.close(); repo = new SqliteGenerationRepository(file); projects = new CreativeProjectService(repo, data); inputs = new CreativeQueuedInputs(projects) },
    seed: async (mutations: CreativeMutation[]) => { for (let offset = 0; offset < mutations.length; offset += 500) await projects.commit(`seed-${offset}-${mutations[offset]!.id}`, { offset }, mutations.slice(offset, offset + 500), null) } }
}
const reference = { kind: 'object' as const, objectKind: 'animation', id: 'real-animation', revision: 7 }

describe('durable SQLite queue withdrawal and draft recovery', () => {
  it('withdraws every A input beyond one storage mutation batch, preserving B, unknown records and original identities across reopen', async () => {
    const f = await fixture(), originalFrozen = { modelConfigId: 'previous-model', permissions: { projectId: f.projectId }, configurationFingerprint: 'previous-policy' }
    const mutations: CreativeMutation[] = Array.from({ length: 505 }, (_, n) => ({ kind: 'operation', id: `pending-a-${String(n).padStart(3, '0')}`, projectId: f.projectId, expectedRevision: 0, value: { phase: 'queued', sessionId: f.sessionId, inputId: `msg_${n}`, text: `Saved A ${n}`, context: [reference], frozenInput: originalFrozen, queueOrder: n } }))
    mutations.push({ kind: 'operation', id: 'pending-b', projectId: f.projectId, expectedRevision: 0, value: { phase: 'queued', sessionId: f.siblingId, inputId: 'msg_b', text: 'B stays queued' } }, { kind: 'operation', id: 'unknown-a', projectId: f.projectId, expectedRevision: 0, value: { phase: 'reconciliation_required', sessionId: f.sessionId, inputId: 'msg_unknown', text: 'Never replay unknown' } })
    await f.seed(mutations)
    const b = (await f.projects.get('operation', 'pending-b'))!, unknown = (await f.projects.get('operation', 'unknown-a'))!
    const stop: Extract<CreativeRequest, { type: 'control' }> = { type: 'control', operationId: 'stop-all-a', projectId: f.projectId, scope: 'session', sessionId: f.sessionId, action: 'stop' }
    await f.inputs.controlSession(f.sessionId, stop)
    expect(await f.inputs.list(f.sessionId)).toEqual([])
    expect(await f.inputs.list(f.sessionId, true)).toHaveLength(505)
    expect((await f.projects.get('operation', 'pending-b'))!.value).toEqual(b.value)
    expect((await f.projects.get('operation', 'unknown-a'))!.value).toEqual(unknown.value)
    await f.reopen()
    const withdrawn = await f.inputs.list(f.sessionId, true)
    expect(withdrawn.every(input => input.state === 'withdrawn' && input.withdrawalReason === 'session_stop')).toBe(true)
    expect((await f.projects.session(f.sessionId)).value).toMatchObject({ paused: true })
    expect((await f.projects.session(f.sessionId)).value.queueStopPending).toBeUndefined()
    const old = (await f.projects.get('operation', 'pending-a-504'))!
    expect(old.value).toMatchObject({ inputId: 'msg_504', phase: 'cancelled', context: [reference], frozenInput: originalFrozen })
    const session = await f.projects.session(f.sessionId)
    await f.inputs.restoreDraft({ type: 'restoreQueuedDraft', operationId: 'recover-last', sessionId: session.id, inputOperationId: old.id, expectedSessionRevision: session.revision, expectedInputRevision: old.revision })
    expect((await f.projects.session(session.id)).value).toMatchObject({ draft: 'Saved A 504', draftContext: [reference], paused: true })
    expect((await f.projects.get('operation', old.id))!.value).toMatchObject({ inputId: 'msg_504', phase: 'cancelled', frozenInput: originalFrozen })
    expect(await f.inputs.list(session.id)).toEqual([])
  })
  it('finishes an interrupted durable stop locally after reopen before resume can expose the queue', async () => {
    const f = await fixture(), session = await f.projects.session(f.sessionId)
    await f.seed([{ kind: 'session', id: session.id, projectId: f.projectId, expectedRevision: session.revision, value: { ...session.value, paused: true, queueStopPending: 'interrupted-stop' } }, { kind: 'operation', id: 'interrupted-pending', projectId: f.projectId, expectedRevision: 0, value: { phase: 'queued', sessionId: session.id, inputId: 'msg_pending', text: 'Recover after crash', context: [reference] } }])
    await f.reopen()
    await f.inputs.controlSession(session.id, { type: 'control', operationId: 'explicit-resume', projectId: f.projectId, scope: 'session', sessionId: session.id, action: 'resume' })
    expect(await f.inputs.list(session.id)).toEqual([])
    expect(await f.inputs.list(session.id, true)).toMatchObject([{ operationId: 'interrupted-pending', state: 'withdrawn', context: [reference] }])
    expect((await f.projects.session(session.id)).value.paused).toBe(false)
  })
  it('recovers only never-started withdrawn input and protects foreign, stale, occupied and subsequently edited drafts', async () => {
    const f = await fixture()
    await f.seed([{ kind: 'operation', id: 'withdrawn', projectId: f.projectId, expectedRevision: 0, value: { phase: 'cancelled', withdrawnBeforeStart: true, sessionId: f.sessionId, inputId: 'msg_original', text: 'Recover me', context: [reference] } }, { kind: 'operation', id: 'unknown', projectId: f.projectId, expectedRevision: 0, value: { phase: 'reconciliation_required', sessionId: f.sessionId, inputId: 'msg_unknown', text: 'Unknown' } }, { kind: 'operation', id: 'started-cancelled', projectId: f.projectId, expectedRevision: 0, value: { phase: 'cancelled', sessionId: f.sessionId, inputId: 'msg_started', text: 'Already ran', runtimeSessionId: 'ses_started' } }])
    let session = await f.projects.session(f.sessionId)
    const request: Extract<CreativeRequest, { type: 'restoreQueuedDraft' }> = { type: 'restoreQueuedDraft', operationId: 'recover', sessionId: session.id, inputOperationId: 'withdrawn', expectedSessionRevision: session.revision, expectedInputRevision: 1 }
    for (const patch of [{ expectedSessionRevision: 0 }, { expectedInputRevision: 0 }, { inputOperationId: 'unknown' }, { inputOperationId: 'started-cancelled' }, { sessionId: f.siblingId }]) await expect(f.inputs.restoreDraft({ ...request, ...patch })).rejects.toMatchObject({ detail: { code: 'input_recovery_changed' } })
    await f.projects.saveDraft({ operationId: 'other-draft', sessionId: session.id, expectedRevision: session.revision, draft: 'Keep my newer draft', context: [] })
    session = await f.projects.session(session.id)
    await expect(f.inputs.restoreDraft({ ...request, expectedSessionRevision: session.revision })).rejects.toMatchObject({ detail: { code: 'input_draft_conflict' } })
    expect((await f.projects.session(session.id)).value.draft).toBe('Keep my newer draft')
    await f.projects.saveDraft({ operationId: 'clear-draft', sessionId: session.id, expectedRevision: session.revision, draft: '', context: [] })
    session = await f.projects.session(session.id)
    const accepted = { ...request, expectedSessionRevision: session.revision }
    expect(await f.inputs.restoreDraft(accepted)).toMatchObject({ restored: true, draft: 'Recover me', context: [reference] })
    session = await f.projects.session(session.id)
    await f.projects.saveDraft({ operationId: 'later-human-edit', sessionId: session.id, expectedRevision: session.revision, draft: 'Human continues editing', context: [] })
    await f.inputs.restoreDraft(accepted)
    expect((await f.projects.session(session.id)).value.draft).toBe('Human continues editing')
    expect((await f.projects.get('operation', 'withdrawn'))!.value).toMatchObject({ phase: 'cancelled', inputId: 'msg_original' })
  })
})
