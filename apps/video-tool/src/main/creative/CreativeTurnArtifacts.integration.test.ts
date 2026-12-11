import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { CreativeToolReceipt, CreativeToolScope } from '../../shared/creative/tools'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeTurnArtifacts } from './CreativeTurnArtifacts'
import { creativeFingerprint } from './CreativeStore'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })

async function fixture() {
  const parent = resolve('../../tmp/creative-native-review/turn-artifacts')
  await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'profile-')), databasePath = join(directory, 'generation.sqlite')
  let repository = new SqliteGenerationRepository(databasePath)
  cleanup.push(() => repository.close())
  const data = new VideoToolDataStore(join(directory, 'data.json')); await data.read()
  let projects = new CreativeProjectService(repository, data)
  const created = await projects.createProject({ operationId: 'project', title: 'Receipt provenance without presentation cards', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const turnId = 'actual-primary-input', documentId = 'actual-editable-document', originalRef = { kind: 'document' as const, id: documentId, revision: 1 }
  await projects.commit('seed-native-turn', { turnId }, [
    { kind: 'document', id: documentId, projectId: created.projectId, expectedRevision: 0, value: { title: 'Human editable original', text: 'Keep the actual saved draft and its presentation reference.' } },
    { kind: 'operation', id: turnId, projectId: created.projectId, expectedRevision: 0, value: { phase: 'running', inputId: 'actual-runtime-input', sessionId: created.sessionId, artifactRefs: [originalRef] } },
  ], null)
  await projects.appendMessage(created.sessionId, { id: 'actual-public-answer', turnId, role: 'assistant', text: 'Saved draft', refs: [originalRef] }, 'append-public-answer')
  const scope = (operationId: string, workItemId?: string): CreativeToolScope => ({ ...created, operationId, ...(workItemId ? { workItemId } : {}) })
  const persist = async (receipt: CreativeToolReceipt) => {
    const trusted = scope(receipt.operationId, receipt.workItemId)
    await projects.commit(`${receipt.operationId}:journal`, { receipt }, [{ kind: 'operation', id: receipt.operationId, projectId: created.projectId, expectedRevision: 0, value: { phase: 'completed', scope: trusted, tool: receipt.tool, receipt } }], receipt)
    return trusted
  }
  const receipt = (operationId: string, tool: string, phase: CreativeToolReceipt['phase'], result: unknown = {}): CreativeToolReceipt => ({ ...scope(operationId), tool, phase, targets: [], artifacts: [], readVersions: [], warnings: [], nextActions: [], result })
  const assertPresentation = async () => {
    expect((await projects.get('operation', turnId))?.value.artifactRefs).toEqual([originalRef])
    expect((await projects.session(created.sessionId)).value.messages.find(message => message.id === 'actual-public-answer')?.refs).toEqual([originalRef])
    expect((await projects.get('document', documentId))?.value.text).toBe('Keep the actual saved draft and its presentation reference.')
    expect(await projects.list('link', created.projectId)).toEqual([])
  }
  return { created, turnId, originalRef, scope, persist, receipt, assertPresentation,
    projects: () => projects, artifacts: () => new CreativeTurnArtifacts(projects),
    reopen: async () => { await repository.close(); repository = new SqliteGenerationRepository(databasePath); projects = new CreativeProjectService(repository, data) },
  }
}

describe('durable native operation provenance independent of presentation refs', () => {
  it.each(['accepted', 'queued'] as const)('records a real accepted delegation returned as %s without creating a presentation object', async state => {
    const f = await fixture(), durable = f.receipt('actual-delegation', 'harness_delegate', 'accepted', { workItemId: 'actual-delegation', state: 'queued' })
    const trusted = await f.persist(durable), before = await f.projects().get('operation', durable.operationId)
    await f.artifacts().record(trusted, f.turnId, { operationId: durable.operationId, state, targetRefs: [], workItemId: durable.operationId })
    expect((await f.projects().get('operation', f.turnId))?.value.toolOperationIds).toEqual([durable.operationId])
    expect(await f.projects().get('operation', durable.operationId)).toEqual(before)
    await f.assertPresentation()
    await f.reopen()
    expect((await f.projects().get('operation', f.turnId))?.value.toolOperationIds).toEqual([durable.operationId])
    await f.assertPresentation()
  })

  it('records a completed zero-original failure collection by its exact Main operation identity without claiming an artifact', async () => {
    const f = await fixture(), source = f.receipt('actual-media-source', 'chat_image_generate', 'accepted', { taskId: 'actual-native-image-task' })
    const sourceScope = await f.persist(source), original = await f.projects().get('operation', source.operationId)
    const collected: CreativeToolReceipt = { ...f.receipt('actual-failure-collection', 'delivery_collect', 'completed', { sourceOperationId: source.operationId, sourceTool: source.tool, terminalFailure: true, proofs: [{ ref: { kind: 'image_task', id: 'actual-native-image-task' }, state: 'unavailable', terminalFailure: true }] }), effect: 'none', execution: 'failed', delivery: 'blocked' }
    const trusted = await f.persist(collected), journal = await f.projects().get('operation', collected.operationId)
    const artifacts = f.artifacts()
    await artifacts.record(trusted, f.turnId, { ...collected, state: collected.phase, targetRefs: [] })
    await artifacts.record(trusted, f.turnId, { ...collected, state: collected.phase, targetRefs: [] })
    expect((await f.projects().get('operation', f.turnId))?.value.toolOperationIds).toEqual([collected.operationId])
    expect(await f.projects().get('operation', collected.operationId)).toEqual(journal)
    expect(await f.projects().get('operation', sourceScope.operationId)).toEqual(original)
    await f.assertPresentation()
    await f.reopen()
    expect((await f.projects().get('operation', f.turnId))?.value.toolOperationIds).toEqual([collected.operationId])
    await f.assertPresentation()
  })

  it.each(['project', 'session'] as const)('does not append an operation or presentation refs to a foreign %s turn', async mismatch => {
    const f = await fixture(), durable = f.receipt('actual-owned-write', 'project_document', 'completed', { documentId: f.originalRef.id, revision: 1 }), trusted = await f.persist(durable)
    const foreign = mismatch === 'project'
      ? await f.projects().createProject({ operationId: 'foreign-project', title: 'Foreign project', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
      : { projectId: f.created.projectId, ...await f.projects().createSession({ operationId: 'foreign-session', projectId: f.created.projectId, title: 'Sibling conversation' }) as { sessionId: string } }
    const foreignTurnId = 'foreign-input'
    await f.projects().commit('seed-foreign-input', { foreignTurnId }, [{ kind: 'operation', id: foreignTurnId, projectId: foreign.projectId, expectedRevision: 0, value: { phase: 'running', inputId: 'foreign-runtime-input', sessionId: foreign.sessionId } }], null)
    const before = await f.projects().get('operation', foreignTurnId), sessionBefore = await f.projects().session(foreign.sessionId)
    await f.artifacts().record(trusted, foreignTurnId, { ...durable, state: durable.phase, targetRefs: [f.originalRef] })
    expect(await f.projects().get('operation', foreignTurnId)).toEqual(before)
    expect(await f.projects().session(foreign.sessionId)).toEqual(sessionBefore)
    expect(await f.projects().store.workbench({ type: 'creativeReceipt', input: { operationId: `${durable.operationId}:conversation-artifacts:${creativeFingerprint(foreignTurnId)}` } })).toBeUndefined()
    await f.assertPresentation()
  })

  it('shows worker artifacts in the parent conversation while keeping its operation identity on the exact worker input', async () => {
    const f = await fixture(), workerId = 'actual-worker', workerTurnId = 'actual-worker-followup', workerRef = { kind: 'document' as const, id: 'actual-worker-document', revision: 1 }
    await f.projects().commit('seed-worker-input', { workerTurnId }, [
      { kind: 'document', id: workerRef.id, projectId: f.created.projectId, expectedRevision: 0, value: { title: 'Worker editable original', text: 'A real saved worker result.' } },
      { kind: 'operation', id: workerTurnId, projectId: f.created.projectId, expectedRevision: 0, value: { phase: 'running', inputId: 'actual-worker-runtime-input', sessionId: f.created.sessionId, workItemId: workerId } },
    ], null)
    const durable: CreativeToolReceipt = { ...f.receipt('actual-initial-worker-write', 'project_document', 'completed', { documentId: workerRef.id, revision: workerRef.revision }), workItemId: workerId }
    const trusted = await f.persist(durable), runtime = { ...durable, state: durable.phase, targetRefs: [workerRef] }, artifacts = f.artifacts()
    // One actual native operation is projected to the worker input and the
    // parent turn. Presentation receipts must retain both carrier identities.
    await artifacts.record(trusted, workerTurnId, runtime)
    await artifacts.record(trusted, f.turnId, runtime)
    await artifacts.record(trusted, workerTurnId, runtime)
    await artifacts.record(trusted, f.turnId, runtime)
    expect((await f.projects().get('operation', workerTurnId))?.value.toolOperationIds).toEqual([durable.operationId])
    expect((await f.projects().get('operation', f.turnId))?.value.toolOperationIds ?? []).toEqual([])
    expect((await f.projects().get('operation', f.turnId))?.value.artifactRefs).toEqual([f.originalRef, workerRef])
    expect((await f.projects().session(f.created.sessionId)).value.messages.find(message => message.id === 'actual-public-answer')?.refs).toEqual([f.originalRef, workerRef])
    const followup: CreativeToolReceipt = { ...durable, operationId: 'actual-worker-followup-write' }, followupScope = await f.persist(followup)
    await artifacts.record(followupScope, workerTurnId, { ...followup, state: followup.phase, targetRefs: [workerRef] })
    expect((await f.projects().get('operation', workerTurnId))?.value.toolOperationIds).toEqual([durable.operationId, followup.operationId])
    expect((await f.projects().get('operation', workerTurnId))?.value.artifactRefs).toEqual([workerRef])
    expect(await f.projects().list('link', f.created.projectId)).toEqual([])
    await f.reopen()
    const beforeNative = await f.projects().get('operation', durable.operationId)
    await f.artifacts().record(trusted, workerTurnId, runtime)
    await f.artifacts().record(trusted, f.turnId, runtime)
    expect(await f.projects().get('operation', durable.operationId)).toEqual(beforeNative)
    expect((await f.projects().get('operation', f.turnId))?.value.toolOperationIds ?? []).toEqual([])
    expect((await f.projects().get('operation', workerTurnId))?.value.toolOperationIds).toEqual([durable.operationId, followup.operationId])
  })

  it.each(['native_continue_after', 'request_decision'] as const)('does not invent a durable operation for a %s control receipt', async tool => {
    const f = await fixture(), trusted = f.scope(`actual-${tool}`), before = await f.projects().get('operation', f.turnId)
    expect(await f.projects().get('operation', trusted.operationId)).toBeUndefined()
    await f.artifacts().record(trusted, f.turnId, { operationId: trusted.operationId, state: 'completed', targetRefs: [], tool })
    expect(await f.projects().get('operation', f.turnId)).toEqual(before)
    await f.assertPresentation()
  })
})
