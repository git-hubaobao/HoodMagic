import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CreativeEntityKind, CreativeRecord } from '../../shared/creative/contracts'
import type { CreativeToolScope } from '../../shared/creative/tools'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../shared/nativeTools/contracts'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { creativeMediaWire } from './CreativeMediaWire'
import { CreativeObservationReviews, type ObservationReviewIdentity, type ObservationReviewOperationValue } from './CreativeObservationReviews'
import { CreativeProjectService } from './CreativeProjectService'
import { KnownToolRejectionError } from './CreativeToolRejection'

const repositories: SqliteGenerationRepository[] = []
const rootDirectory = fileURLToPath(new URL('../../../../../', import.meta.url))
const evidenceDirectory = join(rootDirectory, 'output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/observation-reviews')
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6gSIAAAAASUVORK5CYII=', 'base64')
const sourceHash = createHash('sha256').update(png).digest('hex')
const wireMedia = creativeMediaWire({ messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: `data:image/png;base64,${png.toString('base64')}` } }] }] })

afterEach(async () => { vi.restoreAllMocks(); await Promise.all(repositories.splice(0).map(repository => repository.close())) })

/** SQLite and production service behavior only. The image request is a local
 * deterministic wire fixture; this suite does not claim a runtime/model call. */
async function fixture(worker = false) {
  const parent = join(rootDirectory, 'tmp/creative-runtime/observation-reviews')
  await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'profile-')), database = join(directory, 'generation.sqlite')
  let repository = new SqliteGenerationRepository(database)
  repositories.push(repository)
  const data = new VideoToolDataStore(join(directory, 'data.json')); await data.read()
  let projects = new CreativeProjectService(repository, data)
  const { projectId, sessionId } = await projects.createProject({ operationId: 'create', title: 'Actual observation review', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const identity: ObservationReviewIdentity = { rootTurnId: 'original-user-turn', inputOperationId: worker ? 'delegate-turn:worker' : 'original-user-turn', inputId: worker ? 'worker-input' : 'original-input', runtimeSessionId: worker ? 'worker-runtime' : 'primary-runtime', runtimeMessageId: 'actual-runtime-assistant-message' }
  const scope: CreativeToolScope = { projectId, sessionId, operationId: 'original-review-operation', ...(worker ? { workItemId: 'worker' } : {}) }
  const session = await projects.session(sessionId)
  await projects.commit('seed-admitted-input', { worker }, [
    { kind: 'session', id: session.id, projectId, expectedRevision: session.revision, value: { ...session.value, runtimeSessionId: 'primary-runtime', messages: [{ id: 'original-user-message', role: 'user', turnId: identity.rootTurnId, text: 'Inspect the original local image and explain the composition.', createdAt: '2026-11-13T00:00:00.000Z' }] } },
    { kind: 'operation', id: identity.rootTurnId, projectId, expectedRevision: 0, value: { phase: worker ? 'completed' : 'running', sessionId, inputId: 'original-input', text: 'Inspect the original local image and explain the composition.', frozenInput: { modelConfigId: 'fixture-model' }, runtimeSessionId: 'primary-runtime' } },
    ...(worker ? [
      { kind: 'work' as const, id: 'worker', projectId, expectedRevision: 0, value: { state: 'running', sessionId, inputId: identity.inputId, runtimeSessionId: identity.runtimeSessionId } },
      { kind: 'operation' as const, id: identity.inputOperationId, projectId, expectedRevision: 0, value: { kind: 'native_worker_context', phase: 'completed', sessionId, workItemId: 'worker', inputId: identity.inputId, runtimeSessionId: identity.runtimeSessionId, frozenInput: { nativeGoalTurnId: identity.rootTurnId }, contextEnvelope: { version: 2, identity: { projectId, sessionId, workItemId: 'worker', turnId: identity.inputOperationId, inputId: identity.inputId }, admission: { source: { inputOperationId: identity.inputOperationId, sourceSessionId: sessionId, sourceTurnId: identity.rootTurnId } }, dispatch: { runtimeSessionId: identity.runtimeSessionId } } } },
    ] : []),
    { kind: 'observation', id: 'actual-image-observation', projectId, expectedRevision: 0, value: { sessionId, ...(worker ? { workItemId: 'worker' } : {}), inputId: identity.inputId, reference: { kind: 'library_entry', id: 'original-image', revision: 3, placementId: 'local-placement', placementRevision: 2, contentKind: 'image' }, sourceHash, method: 'bounded_image', modelId: 'fixture-model', state: 'submitted_to_transport', partHashes: wireMedia.map(media => media.sha256), partCount: 1, wireMedia, limitations: ['Only the listed bounded image was supplied.'], contractVersion: NATIVE_TOOL_CONTRACT_VERSION } },
  ], null)
  const args = { observationId: 'actual-image-observation', conclusion: 'The frame contains a centered high-contrast subject. The supplied bounded image does not establish motion or sound.' }
  async function change(kind: CreativeEntityKind, id: string, update: (value: Record<string, unknown>) => Record<string, unknown>) {
    const row = await projects.get(kind, id)
    if (!row) throw new Error('Test target missing.')
    await projects.commit(`change-${kind}-${id}-${row.revision}`, { kind, id, revision: row.revision }, [{ kind, id, ...(row.projectId ? { projectId: row.projectId } : {}), expectedRevision: row.revision, value: update(row.value) }], null)
  }
  async function reopen() {
    await repository.close()
    repository = new SqliteGenerationRepository(database); repositories.push(repository)
    projects = new CreativeProjectService(repository, data)
  }
  return { directory, database, projectId, sessionId, identity, scope, args, change, reopen,
    get projects() { return projects },
    review: (actualScope = scope, actualIdentity = identity, actualArgs: unknown = args) => new CreativeObservationReviews(projects).review(actualScope, actualIdentity, actualArgs),
    observation: () => projects.get('observation', args.observationId),
  }
}

describe('actual model observation conclusion journal', () => {
  it('atomically writes full model text and safe receipt, and reopens the same immutable operation without another mutation', async () => {
    const f = await fixture(), result = await f.review()
    expect(result).toMatchObject({ operationId: f.scope.operationId, tool: 'native_observation_review', phase: 'completed', effect: 'committed', execution: 'succeeded', delivery: 'not_required', contractVersion: NATIVE_TOOL_CONTRACT_VERSION, result: { observationId: f.args.observationId, revision: 2, conclusion: { actor: 'model', text: f.args.conclusion, inputId: f.identity.inputId, messageId: f.identity.runtimeMessageId, rootTurnId: f.identity.rootTurnId, inputOperationId: f.identity.inputOperationId, observationOperationId: f.scope.operationId } } })
    const operation = await f.projects.get<ObservationReviewOperationValue>('operation', f.scope.operationId)
    expect(operation?.value).toMatchObject({ kind: 'native_observation_review', phase: 'completed', scope: f.scope, identity: f.identity, args: f.args, receipt: result })
    expect((await f.observation())?.value).toMatchObject({ sourceHash, state: 'submitted_to_transport', partHashes: [sourceHash], wireMedia, conclusion: (result.result as { conclusion: unknown }).conclusion })
    expect(JSON.stringify(result)).not.toContain('base64')
    await f.change('session', f.sessionId, value => ({ ...value, paused: true, runtimeSessionId: 'later-runtime' }))
    await f.reopen()
    expect(await f.review()).toEqual(result)
    expect((await f.observation())?.revision).toBe(2)
    expect((await f.projects.get('operation', f.scope.operationId))?.revision).toBe(1)
    await mkdir(evidenceDirectory, { recursive: true })
    await writeFile(join(evidenceDirectory, 'sqlite-reopen-receipt.json'), JSON.stringify({ status: 'Passed', boundary: 'production service and real SQLite; deterministic local media wire; no runtime/model/supplier call', database: f.database, operation, receipt: result, observation: await f.observation() }, null, 2))
  })

  it('accepts actual worker admission without pretending its completed carrier is a primary input', async () => {
    const f = await fixture(true)
    expect((await f.projects.get('operation', f.identity.inputOperationId))?.value.phase).toBe('completed')
    expect(await f.review()).toMatchObject({ workItemId: 'worker', result: { conclusion: { inputId: 'worker-input', inputOperationId: 'delegate-turn:worker', rootTurnId: f.identity.rootTurnId } } })
  })

  it.each(['project', 'session', 'input', 'runtime', 'root', 'worker'] as const)('rejects a foreign Main %s identity without writing a receipt', async dimension => {
    const f = await fixture()
    const scope = { ...f.scope }, identity = { ...f.identity }
    if (dimension === 'project') scope.projectId = 'foreign-project'
    if (dimension === 'session') scope.sessionId = 'foreign-session'
    if (dimension === 'worker') scope.workItemId = 'foreign-worker'
    if (dimension === 'input') identity.inputId = 'foreign-input'
    if (dimension === 'runtime') identity.runtimeSessionId = 'foreign-runtime'
    if (dimension === 'root') identity.rootTurnId = 'foreign-root'
    await expect(f.review(scope, identity)).rejects.toBeInstanceOf(KnownToolRejectionError)
    expect((await f.observation())?.value.conclusion).toBeUndefined()
    expect(await f.projects.get('operation', f.scope.operationId)).toBeUndefined()
  })

  it.each(['prepared', 'foreign-session', 'foreign-input', 'foreign-work', 'empty-hashes', 'missing-wire', 'mismatched-wire', 'audio', 'metadata-only'] as const)('refuses %s observations before their text can become evaluation evidence', async mode => {
    const f = await fixture()
    await f.change('observation', f.args.observationId, value => {
      if (mode === 'prepared') return { ...value, state: 'prepared' }
      if (mode === 'foreign-session') return { ...value, sessionId: 'another-session' }
      if (mode === 'foreign-input') return { ...value, inputId: 'another-input' }
      if (mode === 'foreign-work') return { ...value, workItemId: 'another-worker' }
      if (mode === 'empty-hashes') return { ...value, partHashes: [] }
      if (mode === 'missing-wire') return { ...value, wireMedia: [] }
      if (mode === 'mismatched-wire') return { ...value, partHashes: ['f'.repeat(64)] }
      if (mode === 'audio') return { ...value, mediaKind: 'audio', method: 'original', reference: { kind: 'library_entry', id: 'audio', contentKind: 'audio' } }
      return { ...value, partHashes: undefined, thumbnail: 'preview-only', title: 'A clear image' }
    })
    await expect(f.review()).rejects.toBeInstanceOf(KnownToolRejectionError)
    expect((await f.observation())?.value.conclusion).toBeUndefined()
    expect(await f.projects.get('operation', f.scope.operationId)).toBeUndefined()
  })

  it.each(['frame-analysis', 'video_frames'] as const)('preserves actual %s timestamps and source digest; rejects an unproven frame time', async method => {
    const f = await fixture()
    await f.change('observation', f.args.observationId, value => ({ ...value, method, mediaKind: 'video', reference: { kind: 'library_entry', id: 'actual-video', contentKind: 'video', revision: 4 }, frameTimesSeconds: [], rangeSeconds: { start: 0, end: 2 } }))
    await expect(f.review()).rejects.toMatchObject({ code: 'native_observation_frames_unproven' })
    await f.change('observation', f.args.observationId, value => ({ ...value, frameTimesSeconds: [1.25] }))
    await f.review()
    expect((await f.observation())?.value).toMatchObject({ sourceHash, method, frameTimesSeconds: [1.25], rangeSeconds: { start: 0, end: 2 }, conclusion: { text: f.args.conclusion } })
  })

  it('accepts Main native original-image provenance with sourceRef and rejects model authority or proof fields', async () => {
    const f = await fixture()
    for (const extra of ['scope', 'sourceHash', 'method', 'frameTimesSeconds', 'actor', 'inputId', 'modelUnderstood']) {
      await expect(f.review(f.scope, f.identity, { ...f.args, [extra]: true })).rejects.toMatchObject({ code: 'native_parameter_invalid', diagnostics: [{ path: `$.${extra}`, effect: 'none' }] })
    }
    await expect(f.review(f.scope, f.identity, { ...f.args, conclusion: ' ' })).rejects.toMatchObject({ code: 'native_parameter_invalid', diagnostics: [{ path: '$.conclusion' }] })
    await f.change('observation', f.args.observationId, value => { const { reference: _reference, ...rest } = value; return { ...rest, method: 'original', mediaKind: 'image', sourceRef: { kind: 'image_task', id: 'actual-output', parentId: 'task', revision: 1 } } })
    expect(await f.review()).toMatchObject({ targets: [{ kind: 'image_task', id: 'actual-output', parentId: 'task', revision: 1 }] })
  })

  it('permits one CAS winner for competing review IDs and preserves the first actual conclusion', async () => {
    const f = await fixture()
    const scopes = [f.scope, { ...f.scope, operationId: 'competing-review' }]
    const results = await Promise.allSettled(scopes.map((scope, index) => f.review(scope, f.identity, { ...f.args, conclusion: `actual evaluation ${index}` })))
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    const failure = results.find(result => result.status === 'rejected') as PromiseRejectedResult
    expect(failure.reason).toBeInstanceOf(KnownToolRejectionError)
    expect(['revision_conflict', 'native_observation_already_reviewed']).toContain(failure.reason.code)
    expect((await f.observation())?.revision).toBe(2)
    expect((await f.projects.list('operation', f.projectId)).filter(row => row.value.tool === 'native_observation_review')).toHaveLength(1)
  })

  it('replays one original ID concurrently, but refuses changed arguments under that same ID', async () => {
    const f = await fixture()
    const receipts = await Promise.all([f.review(), f.review()])
    expect(receipts[0]).toEqual(receipts[1])
    expect((await f.observation())?.revision).toBe(2)
    await expect(f.review(f.scope, f.identity, { ...f.args, conclusion: 'replace the previous actual evaluation' })).rejects.toMatchObject({ code: 'operation_identity_conflict' })
    expect((await f.observation())?.value.conclusion).toMatchObject({ text: f.args.conclusion })
  })

  it('treats a same-ID different-argument concurrent immutable receipt refusal as known and preserves one result', async () => {
    const f = await fixture()
    const results = await Promise.allSettled([f.review(), f.review(f.scope, f.identity, { ...f.args, conclusion: 'A different concurrent evaluation must not replace the first original.' })])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    const failure = results.find(result => result.status === 'rejected') as PromiseRejectedResult
    expect(failure.reason).toBeInstanceOf(KnownToolRejectionError)
    expect(failure.reason).toMatchObject({ code: 'operation_identity_conflict', outcome: 'not_executed', diagnostics: [{ effect: 'none', category: 'conflict' }] })
    expect((await f.observation())?.revision).toBe(2)
    expect((await f.projects.get('operation', f.scope.operationId))?.revision).toBe(1)
  })

  it.each(['project', 'session', 'admitted-input', 'root-input', 'work', 'observation'] as const)('checks %s in the same SQLite transaction instead of trusting a prior read', async dimension => {
    const f = await fixture(true), commit = f.projects.commit.bind(f.projects)
    let changed = false
    const intercepted = vi.spyOn(f.projects, 'commit').mockImplementation(async (...parameters) => {
      if (parameters[0] === f.scope.operationId && !changed) {
        changed = true
        const [kind, id]: [CreativeEntityKind, string] = dimension === 'project' ? ['project', f.projectId] : dimension === 'session' ? ['session', f.sessionId] : dimension === 'admitted-input' ? ['operation', f.identity.inputOperationId] : dimension === 'root-input' ? ['operation', f.identity.rootTurnId] : dimension === 'work' ? ['work', 'worker'] : ['observation', f.args.observationId]
        const row = await f.projects.get(kind, id) as CreativeRecord
        await commit(`racing-${dimension}`, { dimension }, [{ kind, id, ...(row.projectId ? { projectId: row.projectId } : {}), expectedRevision: row.revision, value: { ...row.value, changedByHuman: true } }], null)
      }
      return commit(...parameters)
    })
    await expect(f.review()).rejects.toMatchObject({ code: 'revision_conflict', outcome: 'not_executed' })
    intercepted.mockRestore()
    expect((await f.observation())?.value.conclusion).toBeUndefined()
    expect(await f.projects.get('operation', f.scope.operationId)).toBeUndefined()
  })

  it('keeps a lost postcommit response unknown, then resolves only the exact persisted original after reopen', async () => {
    const f = await fixture(), commit = f.projects.commit.bind(f.projects)
    let attempts = 0
    const intercepted = vi.spyOn(f.projects, 'commit').mockImplementation(async (...parameters) => {
      if (parameters[0] !== f.scope.operationId) return commit(...parameters)
      attempts++
      await commit(...parameters)
      throw new Error('deterministic response lost after actual SQLite commit')
    })
    await expect(f.review()).rejects.toThrow('response lost after actual SQLite commit')
    expect(attempts).toBe(1)
    intercepted.mockRestore()
    const original = await f.projects.get<ObservationReviewOperationValue>('operation', f.scope.operationId)
    await f.reopen()
    expect(await f.review()).toEqual(original?.value.receipt)
    expect((await f.observation())?.revision).toBe(2)
    expect((await f.projects.list('operation', f.projectId)).filter(row => row.value.tool === 'native_observation_review')).toHaveLength(1)
  })

  it('does not resend or replace an original unknown operation with no immutable result', async () => {
    const f = await fixture()
    await f.projects.commit('seed-unknown', { operationId: f.scope.operationId }, [{ kind: 'operation', id: f.scope.operationId, projectId: f.projectId, expectedRevision: 0, value: { tool: 'native_observation_review', phase: 'outcome_unknown', scope: f.scope, identity: f.identity, args: f.args, error: 'original response lost' } }], null)
    await f.reopen()
    const commit = vi.spyOn(f.projects, 'commit')
    await expect(f.review()).rejects.toMatchObject({ code: 'native_observation_review_reconciliation_required', diagnostics: [{ recovery: 'inspect_original', operationId: f.scope.operationId, effect: 'none' }] })
    expect(commit).not.toHaveBeenCalled()
    expect((await f.projects.get('operation', f.scope.operationId))?.value.phase).toBe('outcome_unknown')
    expect((await f.observation())?.value.conclusion).toBeUndefined()
  })
})
