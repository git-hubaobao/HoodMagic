import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Worker } from 'node:worker_threads'

import {
  createAcceptedGenerationRun,
  createGenerationArtifact,
  createGenerationRunEvent,
  type GenerationArtifact,
  type GenerationRun,
  reduceGenerationRun,
} from '@hoodmagic/generation-core'
import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'

import { adoptCanvasAssetOutput } from '../GenerationRuntimeHostAssetAdoption'
import { subscribePersistedGenerationEvents } from '../GenerationStoreEvents'
import { SqliteGenerationRepositoryClosedError } from './SqliteGenerationRepository'
import { SqliteGenerationWorkerStore } from './SqliteGenerationWorkerStore'
import { creativeFingerprint } from '../../../creative/CreativeStore'
import { authoritativeCasProof } from '../../../persistence/AuthoritativeCasRefusal'

const workerBundle = vi.hoisted(() => ({ directory: '' }))

vi.mock('./SqliteGenerationWorker?nodeWorker', async () => {
  const [{ mkdirSync, mkdtempSync }, { join: joinPath, resolve: resolvePath }, { pathToFileURL }, { Worker }] =
    await Promise.all([import('node:fs'), import('node:path'), import('node:url'), import('node:worker_threads')])
  const { build } = await import('vite')
  const temporaryDirectory = resolvePath(process.cwd(), '..', '..', 'tmp')
  mkdirSync(temporaryDirectory, { recursive: true })
  workerBundle.directory = mkdtempSync(joinPath(temporaryDirectory, 'hoodmagic-generation-worker-bundle-'))
  await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      emptyOutDir: true,
      outDir: workerBundle.directory,
      rollupOptions: {
        input: resolve(__dirname, 'SqliteGenerationWorker.ts'),
        external: ['sharp'],
        output: { entryFileNames: 'worker.mjs', paths: { sharp: pathToFileURL(createRequire(import.meta.url).resolve('sharp')).href } },
      },
      ssr: true,
      target: 'node24',
    },
    ssr: { noExternal: true, target: 'node' },
  })
  const workerUrl = pathToFileURL(joinPath(workerBundle.directory, 'worker.mjs'))
  return {
    default: (options: ConstructorParameters<typeof Worker>[1]) => new Worker(workerUrl, options),
  }
})

const directories: string[] = []
const stores: SqliteGenerationWorkerStore[] = []
const testTemporaryRoot = resolve(process.cwd(), '..', '..', 'tmp')

afterAll(async () => {
  if (workerBundle.directory) await rm(workerBundle.directory, { recursive: true, force: true })
})

afterEach(async () => {
  await Promise.allSettled(stores.splice(0).map((store) => store.close()))
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const workerStoreFixture = async (
  options: ConstructorParameters<typeof SqliteGenerationWorkerStore>[1] = {},
): Promise<SqliteGenerationWorkerStore> => {
  await mkdir(testTemporaryRoot, { recursive: true })
  const directory = await mkdtemp(join(testTemporaryRoot, 'hoodmagic-generation-worker-'))
  directories.push(directory)
  const store = new SqliteGenerationWorkerStore(join(directory, 'generation.db'), options)
  stores.push(store)
  return store
}

const acceptedRun = (id: string, workflowId = 'workflow-worker'): GenerationRun =>
  createAcceptedGenerationRun(
    {
      type: 'start_generation',
      commandId: `command-${id}`,
      workflowId,
      nodeId: 'node-worker',
      mediaKind: 'video',
      inputSnapshot: { prompt: id },
      configurationSnapshot: { model: 'video-model' },
      submittedBy: 'user',
      expectedNodeRevision: 1,
    },
    1,
    {
      clock: { now: () => '2026-07-30T04:00:00.000Z' },
      ids: { nextId: () => id },
    },
  )

const adoptedCanvasWorkflow = (): WorkflowDocument => {
  const base = createPrimaryWorkflow('worker-asset-adoption', '2026-08-11T00:00:00.000Z')
  return {
    ...base,
    revision: 4,
    nodes: [
      ...base.nodes,
      {
        id: 'worker-uploaded-image',
        type: 'image_generation',
        position: { x: 120, y: 120 },
        data: {
          label: 'Worker uploaded image',
          prompt: '',
          providerProfileId: 'provider-1',
          modelConfigId: 'image-model',
          size: '1024x1024',
          quality: 'auto',
          outputFormat: 'png',
          count: 1,
          sourceAsset: {
            assetId: 'worker-upload-1',
            assetUrl: 'hoodmagic-image://asset/worker-upload-1',
            name: 'Worker upload',
            namespace: 'hoodmagic',
            status: 'Active',
          },
        },
      },
    ],
  }
}

const succeededWorkerImageVersion = (workflow: WorkflowDocument, version: 1 | 2) => {
  const at = `2026-08-11T00:00:0${version}.000Z`
  const dependencies = {
    clock: { now: () => at },
    ids: { nextId: (scope: string) => `${scope}-worker-image-version-${version}` },
  }
  let run = createAcceptedGenerationRun(
    {
      type: 'start_generation',
      commandId: `worker-image-version-command-${version}`,
      workflowId: workflow.id,
      nodeId: 'worker-uploaded-image',
      mediaKind: 'image',
      inputSnapshot: { prompt: `Worker image version ${version}` },
      configurationSnapshot: { model: 'image-model' },
      submittedBy: 'user',
      expectedNodeRevision: workflow.revision,
    },
    version,
    dependencies,
  )
  for (const status of ['preparing', 'prepared', 'submitting', 'finalizing'] as const) {
    run = reduceGenerationRun(run, run.revision, { type: 'advance', status, at })
  }
  const artifact = createGenerationArtifact(
    {
      run,
      role: 'image',
      outputIndex: 0,
      isPrimary: true,
      locator: { kind: 'controlled_local', url: `hoodmagic-image://artifact/worker-image-version-${version}` },
      contentIdentity: `sha256:${String(version).repeat(64)}`,
      metadata: { version },
    },
    dependencies,
  )
  run = reduceGenerationRun(run, run.revision, { type: 'artifact_materialized', artifactId: artifact.id, at })
  run = reduceGenerationRun(run, run.revision, { type: 'succeed', artifactIds: [artifact.id], at })
  return Object.freeze({ run, artifact })
}

describe('SqliteGenerationWorkerStore', () => {
  it('atomically reorders the complete active creative project set through the worker port and preserves durable replay and CAS proof', async () => {
    const store = await workerStoreFixture()
    await store.workbench({ type: 'creativeCommit', input: { operationId: 'worker-projects', fingerprint: creativeFingerprint('worker-projects'), mutations: ['a', 'b', 'archived'].map(id => ({ kind: 'project', id, expectedRevision: 0, value: { title: id, creationMode: 'mixed', lifecycle: id === 'archived' ? 'archived' : 'active', brief: '', sortOrder: 12 } })), result: null } })
    const request = { type: 'reorderProjects' as const, operationId: 'worker-project-order', scope: 'active' as const, projects: [{ projectId: 'b', expectedRevision: 1 }, { projectId: 'a', expectedRevision: 1 }] }
    const expected = { scope: 'active', projects: [{ projectId: 'b', revision: 2, sortOrder: 0 }, { projectId: 'a', revision: 2, sortOrder: 1 }] }
    expect(await store.workbench({ type: 'creativeReorderProjects', input: { request } })).toEqual(expected)
    expect(await store.workbench({ type: 'creativeReorderProjects', input: { request } })).toEqual(expected)
    expect(await store.workbench({ type: 'creativeGet', input: { kind: 'project', id: 'archived' } })).toMatchObject({ revision: 1, value: { lifecycle: 'archived', sortOrder: 12 } })
    const error = await store.workbench({ type: 'creativeReorderProjects', input: { request: { ...request, operationId: 'worker-stale-order' } } }).catch(error => error)
    expect(error).toMatchObject({ code: 'revision_conflict' })
    expect(authoritativeCasProof(error)).toEqual({ source: 'creative', code: 'revision_conflict' })
    expect(await store.workbench({ type: 'creativeReceipt', input: { operationId: 'worker-stale-order' } })).toBeUndefined()
    expect((await store.workbench({ type: 'creativeEvents', input: {} })).filter(event => event.type === 'projects_reordered')).toHaveLength(1)
  })
  it('atomically supersedes existing image versions with an uploaded Asset baseline through the worker transaction port', async () => {
    const store = await workerStoreFixture({ transactionTimeoutMs: 1_000 })
    const workflow = adoptedCanvasWorkflow()
    const first = succeededWorkerImageVersion(workflow, 1)
    const second = succeededWorkerImageVersion(workflow, 2)
    let sequence = 0

    await store.adoptReadOnlyProjection(first.run, [first.artifact])
    await store.adoptReadOnlyProjection(second.run, [second.artifact])
    const adoption = await adoptCanvasAssetOutput(
      {
        commandId: 'worker-adopt-upload-after-existing-image-versions',
        workflowId: workflow.id,
        nodeId: 'worker-uploaded-image',
        expectedWorkflowRevision: workflow.revision,
        assetId: 'worker-upload-1',
        mediaKind: 'image',
        contentIdentity: `sha256:${'a'.repeat(64)}`,
        locator: { kind: 'controlled_local', url: 'hoodmagic-image://asset/worker-upload-1' },
        metadata: {
          assetId: 'worker-upload-1',
          assetType: 'Image',
          contentHash: 'a'.repeat(64),
          width: 1024,
          height: 1024,
          sourceKind: 'asset',
        },
      },
      {
        assertAccepting: () => undefined,
        clock: { now: () => '2026-08-11T00:00:10.000Z' },
        getWorkflow: async () => workflow,
        ids: { nextId: (scope) => `${scope}-worker-adoption-${++sequence}` },
        notifyRunUpdated: () => undefined,
        store,
      },
    )

    expect(adoption).toMatchObject({
      run: { purpose: 'asset_adoption', status: 'succeeded' },
      artifact: { origin: 'uploaded_asset', contentIdentity: `sha256:${'a'.repeat(64)}` },
      selection: { runId: adoption.run.id, artifactId: adoption.artifact.id },
    })
    await expect(store.readAtomicProjection(workflow.id)).resolves.toMatchObject({
      runs: expect.arrayContaining([
        expect.objectContaining({ id: first.run.id }),
        expect.objectContaining({ id: second.run.id }),
      ]),
      selections: [expect.objectContaining({ runId: adoption.run.id, artifactId: adoption.artifact.id })],
    })
  })

  it('commits a Main-owned uploaded Asset baseline through the worker transaction port', async () => {
    const store = await workerStoreFixture({ transactionTimeoutMs: 1_000 })
    const workflow = adoptedCanvasWorkflow()
    let sequence = 0

    const adoption = await adoptCanvasAssetOutput(
      {
        commandId: 'worker-adopt-upload-1',
        workflowId: workflow.id,
        nodeId: 'worker-uploaded-image',
        expectedWorkflowRevision: workflow.revision,
        assetId: 'worker-upload-1',
        mediaKind: 'image',
        contentIdentity: `sha256:${'a'.repeat(64)}`,
        locator: { kind: 'controlled_local', url: 'hoodmagic-image://asset/worker-upload-1' },
        metadata: {
          assetId: 'worker-upload-1',
          assetType: 'Image',
          contentHash: 'a'.repeat(64),
          width: 1024,
          height: 1024,
          sourceKind: 'asset',
        },
      },
      {
        assertAccepting: () => undefined,
        clock: { now: () => '2026-08-11T00:00:00.000Z' },
        getWorkflow: async () => workflow,
        ids: { nextId: (scope) => `${scope}-${++sequence}` },
        notifyRunUpdated: () => undefined,
        store,
      },
    )

    expect(adoption).toMatchObject({
      run: { purpose: 'asset_adoption', status: 'succeeded' },
      artifact: { origin: 'uploaded_asset', contentIdentity: `sha256:${'a'.repeat(64)}` },
      selection: { nodeId: 'worker-uploaded-image', artifactId: adoption.artifact.id },
    })
    await expect(store.readAtomicProjection(workflow.id)).resolves.toMatchObject({
      runs: [expect.objectContaining({ id: adoption.run.id, purpose: 'asset_adoption' })],
      selections: [expect.objectContaining({ artifactId: adoption.artifact.id, runId: adoption.run.id })],
    })
  })

  it('publishes committed worker events, suppresses rolled-back events and isolates workflow reads', async () => {
    const store = await workerStoreFixture()
    const run = acceptedRun('run-worker-events')
    await store.transact(run.workflowId, (unitOfWork) => unitOfWork.insertRun(run))
    const committed = createGenerationRunEvent(
      {
        workflowId: run.workflowId,
        nodeId: run.nodeId,
        runId: run.id,
        type: 'run.accepted',
        revision: run.revision,
        payload: {},
      },
      {
        clock: { now: () => '2026-07-30T04:00:01.000Z' },
        ids: { nextId: () => 'event-worker-committed' },
      },
    )
    const published: string[] = []
    const unsubscribe = subscribePersistedGenerationEvents((event) => published.push(event.eventId))
    try {
      await store.transact(run.workflowId, (unitOfWork) => unitOfWork.appendEvents([committed]))
      await expect(
        store.transact(run.workflowId, async (unitOfWork) => {
          await unitOfWork.appendEvents([{ ...committed, eventId: 'event-worker-rolled-back' }])
          throw new Error('worker rollback')
        }),
      ).rejects.toThrow('worker rollback')
    } finally {
      unsubscribe()
    }

    expect(published).toEqual(['event-worker-committed'])
    await expect(store.readAtomicProjection(run.workflowId)).resolves.toMatchObject({
      runs: [{ id: run.id }],
      watermark: 1,
    })
    await expect(store.readAtomicEventSlice(run.workflowId, 0, 100)).resolves.toMatchObject({
      events: [
        {
          eventId: committed.eventId,
          workflowSequence: 1,
          payload: { run: { id: run.id } },
        },
      ],
      watermark: 1,
    })
    await store.transact('workflow-other', async (unitOfWork) => {
      await expect(unitOfWork.getRun(run.id)).resolves.toBeUndefined()
    })
  })

  it('runs maintenance journaling, snapshots and verified backup inside the owned worker', async () => {
    const store = await workerStoreFixture()
    const run = acceptedRun('run-worker-maintenance')
    const artifact: GenerationArtifact = {
      id: 'artifact-worker-maintenance',
      runId: run.id,
      workflowId: run.workflowId,
      nodeId: run.nodeId,
      mediaKind: run.mediaKind,
      origin: 'provider_generation',
      role: 'video',
      outputIndex: 0,
      isPrimary: true,
      availability: 'available',
      locator: { kind: 'controlled_local', url: 'hoodmagic-media://video/artifact-worker-maintenance' },
      contentIdentity: 'sha256:worker-maintenance',
      metadata: {},
      createdAt: '2026-07-31T01:00:00.000Z',
      remoteAssetLinks: [],
    }
    await store.transact(run.workflowId, async (unitOfWork) => {
      await unitOfWork.insertRun(run)
      await unitOfWork.putArtifacts([artifact])
    })
    const started = await store.recordMaterializationStart({
      operationId: 'worker-materialization',
      workflowId: run.workflowId,
      runId: run.id,
      nodeId: run.nodeId,
      operation: 'persist_artifact',
      occurredAt: '2026-07-31T01:01:00.000Z',
    })
    expect(started.state).toBe('pending')
    await store.transitionMaterialization({
      operationId: started.operationId,
      expectedState: 'pending',
      state: 'failed',
      occurredAt: '2026-07-31T01:02:00.000Z',
      lastErrorCode: 'disk_full',
    })
    await expect(store.listIncompleteMaterializations()).resolves.toMatchObject([
      { operationId: started.operationId, state: 'failed', lastErrorCode: 'disk_full' },
    ])
    await expect(store.readMaintenanceSnapshot()).resolves.toMatchObject({
      counts: { workflows: 1, runs: 1, artifacts: 1, pendingMaterializations: 1 },
    })
    await expect(store.listControlledArtifacts()).resolves.toEqual([artifact])
    await expect(store.readRetentionPolicy()).resolves.toEqual({
      eventReplayDays: null,
      terminalRunDays: null,
      maxEventsPerPass: 1_000,
    })
    await expect(
      store.updateRetentionPolicy({ eventReplayDays: 7, terminalRunDays: 30, maxEventsPerPass: 99 }),
    ).resolves.toEqual({ eventReplayDays: 7, terminalRunDays: 30, maxEventsPerPass: 99 })
    await expect(
      store.planEventCompaction({ plannedAt: '2026-07-31T01:03:00.000Z', workflowId: run.workflowId }),
    ).resolves.toMatchObject({ selectedEventCount: 0 })
    await expect(
      store.planRunRetention({ plannedAt: '2026-07-31T01:03:00.000Z', workflowId: run.workflowId }),
    ).resolves.toMatchObject({ wouldDeleteCount: 0 })

    await mkdir(testTemporaryRoot, { recursive: true })
    const backupDirectory = await mkdtemp(join(testTemporaryRoot, 'hoodmagic-generation-worker-backup-'))
    directories.push(backupDirectory)
    const backupPath = join(backupDirectory, 'generation.sqlite')
    const evidence = await store.createBackup(backupPath, '2026-07-31T01:03:00.000Z')
    expect(evidence.sha256).toMatch(/^[a-f0-9]{64}$/u)
    const backup = new DatabaseSync(backupPath, { readOnly: true })
    try {
      expect(backup.prepare('SELECT COUNT(*) AS count FROM generation_runs').get()).toEqual({ count: 1 })
    } finally {
      backup.close()
    }
  })

  it('bounds a lost transaction owner and remains usable after the worker rolls it back', async () => {
    const store = await workerStoreFixture({ transactionTimeoutMs: 100 })
    await expect(store.transact('workflow-timeout', () => new Promise<never>(() => undefined))).rejects.toThrow(
      /exceeded 100 milliseconds/u,
    )
    await expect(store.findWorkflowId('missing-after-timeout')).resolves.toBeUndefined()
  })

  it('makes close concurrent and rejects calls admitted after shutdown begins', async () => {
    const store = await workerStoreFixture()
    const firstClose = store.close()
    await expect(store.findWorkflowId('run-after-close')).rejects.toBeInstanceOf(SqliteGenerationRepositoryClosedError)
    await expect(Promise.all([firstClose, store.close(), store.close()])).resolves.toEqual([
      undefined,
      undefined,
      undefined,
    ])
  })

  it('settles pending and future work when the worker exits unexpectedly', async () => {
    const store = await workerStoreFixture()
    const run = acceptedRun('run-worker-exit')
    await store.transact(run.workflowId, (unitOfWork) => unitOfWork.insertRun(run))
    let started: (() => void) | undefined
    const operationStarted = new Promise<void>((resolvePromise) => {
      started = resolvePromise
    })
    const pending = store.transact(run.workflowId, async () => {
      started?.()
      await new Promise<never>(() => undefined)
    })
    await operationStarted

    const worker = (store as unknown as { worker: Worker }).worker
    const pendingFailure = expect(pending).rejects.toThrow(/transaction port closed|worker exited/u)
    await worker.terminate()

    await pendingFailure
    await expect(store.findWorkflowId(run.id)).rejects.toThrow(/worker exited/u)
  })
})


it('round trips the side-effect-free provider occupancy query through the worker', async () => {
  const store = await workerStoreFixture()
  expect(await store.listProviderConfigurationTaskReferences()).toEqual([])
})
