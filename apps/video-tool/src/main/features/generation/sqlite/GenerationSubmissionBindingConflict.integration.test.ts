import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

import {
  GenerationApplicationService,
  GenerationQueryService,
  type GenerationApplicationServiceDependencies,
  type GenerationArtifact,
  type GenerationExecutor,
  type GenerationRun,
  type StartGenerationCommand,
} from '@hoodmagic/generation-core'
import { expect, it, vi } from 'vitest'

import { SqliteGenerationRepository } from './SqliteGenerationRepository'

const temporaryRoot = fileURLToPath(new URL('../../../../../../../tmp/generation-binding-conflict/', import.meta.url))
const now = () => '2026-11-09T12:00:00.000Z'
const command = (name: string): StartGenerationCommand => ({
  type: 'start_generation', commandId: 'command-' + name, workflowId: 'workflow-' + name,
  nodeId: 'video-1', mediaKind: 'video', inputSnapshot: { prompt: name },
  configurationSnapshot: { model: 'local-video-fixture' },
  graphSnapshot: { revision: 1 }, expectedNodeRevision: 1, submittedBy: 'user',
})
const artifactFor = (run: GenerationRun): GenerationArtifact => ({
  id: 'artifact-' + run.id, runId: run.id, workflowId: run.workflowId, nodeId: run.nodeId,
  mediaKind: 'video', role: 'video', outputIndex: 0, isPrimary: true, availability: 'available',
  locator: { kind: 'controlled_local', url: 'hoodmagic-media://video/' + run.id },
  contentIdentity: 'sha256:local-binding-regression', metadata: { mimeType: 'video/mp4' }, createdAt: now(),
})

it('persists a cross-workflow accepted binding conflict as unknown without replacing, polling or resubmitting its owner', async () => {
  await mkdir(temporaryRoot, { recursive: true })
  const directory = await mkdtemp(join(temporaryRoot, 'sqlite-'))
  const databasePath = join(directory, 'generation.sqlite')
  let store = new SqliteGenerationRepository(databasePath)
  const jobs: (() => Promise<GenerationRun>)[] = []
  const submit = vi.fn<GenerationExecutor['submit']>(async () => ({
    disposition: 'provider_accepted', provider: 'volcengine', accountScope: 'preserved-connection',
    providerTaskId: 'reused-local-task', providerTaskRoutingSnapshot: { contract: 'local-only' },
  }))
  const reconcile = vi.fn<GenerationExecutor['reconcile']>(async run => ({
    status: 'provider_succeeded', artifacts: [artifactFor(run)],
  }))
  const executor: GenerationExecutor = {
    mediaKind: 'video', capabilities: {
      mediaKind: 'video', asynchronous: true, supportsCancellation: false, supportsReconciliation: true,
      supportsMultipleOutputs: false, supportsIdempotencyKey: false, maxOutputs: 1, acceptedInputMedia: [],
    },
    prepare: async () => ({}), submit, reconcile, cancel: async () => ({ disposition: 'unsupported' }),
  }
  const dependencies = (): GenerationApplicationServiceDependencies => ({
    unitOfWork: store, runDirectory: store,
    scheduler: { schedule: async (_reference, _reason, operation) => { jobs.push(operation) } },
    nodeRevisionGuard: { withValidatedNodeRevision: (input, operation) => operation(input) },
    preSubmitValidator: { validate: async () => ({ ok: true }) }, executors: { video: executor },
    clock: { now }, ids: { nextId: scope => scope + '-' + randomUUID() },
    cancellationFor: () => ({ aborted: false, throwIfAborted() {} }),
    toRunError: () => ({ code: 'unexpected', message: 'Unexpected fixture error.', retryable: false }),
  })
  const runNext = () => {
    const next = jobs.shift()
    if (!next) throw new Error('Expected a scheduled operation.')
    return next()
  }
  try {
    let service = new GenerationApplicationService(dependencies())
    let queries = new GenerationQueryService(dependencies())
    const original = await service.start(command('original'))
    await expect(runNext()).resolves.toMatchObject({ status: 'queued' })
    await expect(runNext()).resolves.toMatchObject({ status: 'succeeded' })
    const originalSnapshot = await queries.getRun(original.id)
    const originalArtifacts = await queries.getArtifacts(original.id)

    const conflicting = await service.start(command('conflicting'))
    await expect(runNext()).rejects.toMatchObject({ code: 'provider_binding_conflict' })
    await expect(queries.getRun(conflicting.id)).resolves.toMatchObject({
      status: 'submission_unknown', error: { code: 'provider_binding_conflict', retryable: false },
    })
    expect(await queries.getRun(conflicting.id)).not.toHaveProperty('providerBinding')
    expect(jobs).toHaveLength(0)
    await expect(queries.getRun(original.id)).resolves.toEqual(originalSnapshot)
    await expect(queries.getArtifacts(original.id)).resolves.toEqual(originalArtifacts)
    await expect(store.transact(conflicting.workflowId, unit => unit.getProviderTaskRoutingSnapshot(conflicting.id))).resolves.toBeUndefined()

    const database = new DatabaseSync(databasePath, { readOnly: true })
    try {
      expect(database.prepare('SELECT run_id, provider_task_id FROM provider_bindings').all()).toEqual([
        { run_id: original.id, provider_task_id: 'reused-local-task' },
      ])
      const last = database.prepare('SELECT payload_json FROM run_events WHERE run_id=? ORDER BY run_sequence DESC LIMIT 1').get(conflicting.id)
      expect(JSON.parse(String(last?.payload_json))).toMatchObject({
        status: 'submission_unknown', code: 'provider_binding_conflict', retryable: false,
      })
    } finally { database.close() }

    await store.close()
    store = new SqliteGenerationRepository(databasePath)
    service = new GenerationApplicationService(dependencies())
    queries = new GenerationQueryService(dependencies())
    await expect(service.recoverOnStartup()).resolves.toMatchObject([
      { run: { id: conflicting.id, status: 'submission_unknown' }, action: 'inspect_unknown_submission', scheduled: false },
    ])
    expect(jobs).toHaveLength(0)
    await expect(service.retry({
      type: 'retry_generation', commandId: 'retry-unknown', sourceRunId: conflicting.id, mode: 'same_snapshot',
    })).rejects.toMatchObject({ code: 'illegal_transition' })
    await expect(service.reconcile(conflicting.id)).resolves.toMatchObject({ status: 'submission_unknown' })
    await expect(service.start(command('conflicting'))).resolves.toMatchObject({ id: conflicting.id, status: 'submission_unknown' })
    await expect(runNext()).resolves.toMatchObject({ id: conflicting.id, status: 'submission_unknown' })
    expect(submit).toHaveBeenCalledTimes(2)
    expect(reconcile).toHaveBeenCalledTimes(1)
    await expect(queries.getRun(original.id)).resolves.toEqual(originalSnapshot)
    await expect(queries.getArtifacts(original.id)).resolves.toEqual(originalArtifacts)
  } finally {
    await store.close()
    expect(dirname(directory)).toBe(temporaryRoot.replace(/[\\/]$/u, ''))
    await rm(directory, { recursive: true, force: true })
  }
})
