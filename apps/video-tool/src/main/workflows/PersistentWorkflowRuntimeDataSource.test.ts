import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import {
  createAcceptedGenerationRun,
  createGenerationRunEvent,
  type GenerationArtifact,
  type GenerationRun,
  type GenerationSelection,
  reduceGenerationRun,
} from '@hoodmagic/generation-core'
import type { WorkflowDocument, WorkflowVideoNodeRun } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WORKFLOW_RUNTIME_LIMITS } from '../../shared/ipc/workflowRuntime'
import { JsonGenerationRuntimeReadModel } from '../features/generation/JsonGenerationRuntimeReadModel'
import { JsonGenerationStore } from '../features/generation/JsonGenerationStore'
import { migrateLegacyWorkflowRuns } from '../features/generation/sqlite/migration/LegacyWorkflowRunMigration'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import {
  GENERATION_DATABASE_SCHEMA_VERSION,
  openGenerationDatabase,
} from '../features/generation/sqlite/SqliteGenerationSchema'
import {
  PersistentWorkflowRuntimeDataSource,
  WORKFLOW_RUNTIME_LEGACY_EVENT_CAPABILITY,
} from './PersistentWorkflowRuntimeDataSource'
import { type WorkflowRuntimeSchedule, WorkflowRuntimeSubscriptionHub } from './WorkflowRuntimeSubscriptionHub'
import { WorkflowRepository } from './workflowRepository'

const directories: string[] = []
const timestamp = (second: number): string => `2026-07-28T00:00:${String(second).padStart(2, '0')}.000Z`

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const withImageNode = (workflow: WorkflowDocument): WorkflowDocument => ({
  ...workflow,
  nodes: [
    ...workflow.nodes,
    {
      id: 'image-v2',
      type: 'image_generation',
      position: { x: 700, y: 320 },
      data: {
        label: 'Image V2',
        providerProfileId: 'image-provider',
        modelConfigId: 'image-model',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
      },
    },
  ],
})

const legacyVideoRun = (workflowId: string): WorkflowVideoNodeRun => ({
  mediaKind: 'video',
  id: 'legacy-video-run',
  commandId: 'legacy-video-command',
  workflowId,
  nodeId: 'video-1',
  status: 'succeeded',
  inputSnapshot: {
    promptNodeId: 'prompt-1',
    prompt: 'Legacy video',
    references: [],
    provider: 'hoodmagic',
    providerProfileFingerprint: 'legacy-profile-fingerprint',
    model: 'doubao-seedance-2-0-260128',
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
    enableWebSearch: false,
    watermark: false,
    returnLastFrame: false,
  },
  inputFingerprint: 'legacy-video-fingerprint',
  request: {
    provider: 'hoodmagic',
    model: 'doubao-seedance-2-0-260128',
    prompt: 'Legacy video',
    mode: 'text_only',
    content: [{ type: 'text', text: 'Legacy video' }],
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
  },
  taskId: 'legacy-provider-task',
  output: {
    availability: 'available',
    videoUrl: 'https://media.example.test/legacy-video.mp4',
    createdAt: timestamp(3),
  },
  createdAt: timestamp(1),
  updatedAt: timestamp(3),
  completedAt: timestamp(3),
})

const succeededV2Run = (workflowId: string): GenerationRun => {
  let run = createAcceptedGenerationRun(
    {
      type: 'start_generation',
      commandId: 'v2-image-command',
      workflowId,
      nodeId: 'image-v2',
      mediaKind: 'image',
      inputSnapshot: { prompt: 'V2 image' },
      configurationSnapshot: { modelConfigId: 'image-model' },
      submittedBy: 'user',
      expectedNodeRevision: 1,
    },
    1,
    {
      clock: { now: () => timestamp(4) },
      ids: { nextId: () => 'v2-image-run' },
    },
  )
  for (const status of ['preparing', 'prepared', 'submitting', 'finalizing'] as const) {
    run = reduceGenerationRun(run, run.revision, { type: 'advance', status, at: timestamp(5) })
  }
  return reduceGenerationRun(run, run.revision, {
    type: 'succeed',
    artifactIds: ['v2-image-artifact'],
    at: timestamp(6),
  })
}

const v2Artifact = (run: GenerationRun): GenerationArtifact => ({
  id: 'v2-image-artifact',
  runId: run.id,
  workflowId: run.workflowId,
  nodeId: run.nodeId,
  mediaKind: 'image',
  role: 'image',
  outputIndex: 0,
  isPrimary: true,
  availability: 'available',
  locator: { kind: 'controlled_local', url: 'hoodmagic-image://artifact/v2-image-artifact' },
  contentIdentity: 'sha256:v2-image',
  metadata: { mimeType: 'image/png' },
  createdAt: timestamp(6),
})

const v2Selection = (run: GenerationRun): GenerationSelection => ({
  id: 'v2-image-selection',
  workflowId: run.workflowId,
  nodeId: run.nodeId,
  policy: 'auto_latest_success',
  availability: 'available',
  revision: 0,
  hasNewerVersion: false,
  runId: run.id,
  artifactId: 'v2-image-artifact',
  submissionSequence: run.submissionSequence,
  acceptedAt: run.acceptedAt,
  updatedAt: timestamp(6),
})

const createFixture = async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-workflow-runtime-source-'))
  directories.push(directory)
  const repository = new WorkflowRepository({ dataDirectory: directory, generationRuntimeV2: true })
  const initial = await repository.getPrimaryWorkflow('workflow-runtime-project')
  const workflow = await repository.saveWorkflow({
    workflow: withImageNode(initial),
    expectedRevision: initial.revision,
  })
  const legacy = legacyVideoRun(workflow.id)
  await repository.saveRun(legacy)
  const selectedWorkflow = await repository.selectRun({
    workflowId: workflow.id,
    nodeId: legacy.nodeId,
    runId: legacy.id,
    expectedRevision: workflow.revision,
  })
  const store = new JsonGenerationStore(directory, () => timestamp(8))
  const run = succeededV2Run(workflow.id)
  const artifact = v2Artifact(run)
  const selection = v2Selection(run)
  await store.transact(workflow.id, async (unitOfWork) => {
    await unitOfWork.insertRun(run)
    await unitOfWork.putArtifacts([artifact])
    await unitOfWork.insertSelection(selection)
    await unitOfWork.appendEvents([
      createGenerationRunEvent(
        {
          workflowId: workflow.id,
          nodeId: run.nodeId,
          runId: run.id,
          type: 'artifact.materialized',
          revision: run.revision,
          correlationId: run.commandId,
          payload: { artifactId: artifact.id },
        },
        {
          clock: { now: () => timestamp(7) },
          ids: { nextId: () => 'v2-event-1' },
        },
      ),
    ])
  })
  return { directory, repository, selectedWorkflow, store, run }
}

describe('PersistentWorkflowRuntimeDataSource', () => {
  it('returns a composite snapshot with a V2 durable watermark and snapshot-only legacy video projection', async () => {
    const { directory, repository, selectedWorkflow } = await createFixture()
    const source = new PersistentWorkflowRuntimeDataSource({
      workflowRepository: repository,
      generationReadModel: new JsonGenerationRuntimeReadModel(directory),
    })

    const snapshot = await source.readAtomicSnapshot(selectedWorkflow.id)

    expect(snapshot.documentProjection).toMatchObject({
      id: selectedWorkflow.id,
      revision: selectedWorkflow.revision,
    })
    expect(snapshot.lastSequence).toBe(1)
    expect(snapshot.runs.map((run) => [run.id, run.mediaKind])).toEqual([
      ['v2-image-run', 'image'],
      ['legacy-video-run', 'video'],
    ])
    expect(snapshot.artifacts.map((artifact) => [artifact.id, artifact.runId])).toEqual([
      ['v2-image-artifact', 'v2-image-run'],
      ['legacy-video-artifact:legacy-video-run:0', 'legacy-video-run'],
    ])
    expect(snapshot.selections).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'v2-image-selection',
          nodeId: 'image-v2',
          artifactId: 'v2-image-artifact',
        }),
        expect.objectContaining({
          nodeId: 'video-1',
          runId: 'legacy-video-run',
          artifactId: 'legacy-video-artifact:legacy-video-run:0',
          availability: 'available',
        }),
      ]),
    )
    expect(source.legacyEventCapability).toBe(WORKFLOW_RUNTIME_LEGACY_EVENT_CAPABILITY)
    expect(source.legacyEventCapability).toMatchObject({
      mode: 'snapshot_only',
      eventScope: 'v2_generation_only',
      defaultWritePolicy: 'read_only_when_v2_enabled',
    })
    expect(source.subscribePersistedEvents).toBeTypeOf('function')
  })

  it('uses the indexed projection without listing workflow-run JSON after SQLite cutover', async () => {
    const { directory, repository, selectedWorkflow } = await createFixture()
    const listRuns = vi.fn(async () => {
      throw new Error('SQLite runtime must not inspect workflow-run JSON.')
    })
    const source = new PersistentWorkflowRuntimeDataSource({
      workflowRepository: {
        getWorkflow: repository.getWorkflow.bind(repository),
        listRuns,
        getGenerationCompatibilityShadow: () => {
          throw new Error('SQLite runtime must not build a JSON compatibility shadow.')
        },
        legacyWorkflowRunReadEnabled: false,
      },
      generationReadModel: new JsonGenerationRuntimeReadModel(directory),
    })

    const snapshot = await source.readAtomicSnapshot(selectedWorkflow.id)

    expect(listRuns).not.toHaveBeenCalled()
    expect(snapshot.runs.map((run) => run.id)).toEqual(['v2-image-run'])
    expect(snapshot.artifacts.map((artifact) => artifact.id)).toEqual(['v2-image-artifact'])
    expect(snapshot.lastSequence).toBe(1)
  })

  it('reads a migrated legacy video projection from SQLite after JSON cutover without replay events', async () => {
    const { directory, selectedWorkflow } = await createFixture()
    const databasePath = join(directory, 'generation-storage', 'generation-runtime.sqlite')
    await mkdir(join(directory, 'generation-storage'), { recursive: true })
    const database = new DatabaseSync(databasePath)
    openGenerationDatabase(database, timestamp(10))
    try {
      await expect(
        migrateLegacyWorkflowRuns({
          database,
          sourceRoot: join(directory, 'workflow-runs'),
          backupParent: join(directory, 'generation-storage', 'legacy-backups'),
          migrationRoot: join(directory, 'generation-storage', 'migration', 'workflow-runs'),
          targetSchemaVersion: GENERATION_DATABASE_SCHEMA_VERSION,
          now: () => timestamp(10),
        }),
      ).resolves.toMatchObject({
        report: {
          quarantinedWorkflows: 0,
          failedWorkflows: 0,
          totals: { runs: 1, artifacts: 1, events: 0, claims: 1 },
        },
      })
    } finally {
      database.close()
    }

    const sqliteWorkflowRepository = new WorkflowRepository({
      dataDirectory: directory,
      generationRuntimeV2: true,
      legacyWorkflowRunReadEnabled: false,
    })
    const listRuns = vi
      .spyOn(sqliteWorkflowRepository, 'listRuns')
      .mockRejectedValue(new Error('SQLite runtime must not inspect workflow-run JSON.'))
    const compatibilityShadow = vi
      .spyOn(sqliteWorkflowRepository, 'getGenerationCompatibilityShadow')
      .mockImplementation(() => {
        throw new Error('SQLite runtime must not build a JSON compatibility shadow.')
      })
    const firstReadModel = new SqliteGenerationRepository(databasePath)
    try {
      const first = new PersistentWorkflowRuntimeDataSource({
        workflowRepository: sqliteWorkflowRepository,
        generationReadModel: firstReadModel,
      })

      const beforeRestart = await first.readAtomicSnapshot(selectedWorkflow.id)

      expect(beforeRestart.runs.map((run) => [run.id, run.mediaKind, run.legacySource?.kind])).toEqual([
        ['legacy-video-run', 'video', 'video'],
      ])
      expect(beforeRestart.artifacts.map((artifact) => [artifact.id, artifact.runId, artifact.role])).toEqual([
        ['legacy-video-artifact:legacy-video-run:0', 'legacy-video-run', 'video'],
      ])
      expect(beforeRestart.selections).toEqual([
        expect.objectContaining({
          nodeId: 'video-1',
          runId: 'legacy-video-run',
          artifactId: 'legacy-video-artifact:legacy-video-run:0',
          availability: 'available',
        }),
      ])
      await expect(first.readEventSlice(selectedWorkflow.id, 0, 10)).resolves.toEqual({
        watermark: 0,
        events: [],
      })
      expect(listRuns).not.toHaveBeenCalled()
      expect(compatibilityShadow).not.toHaveBeenCalled()

      await firstReadModel.close()
      const restartedReadModel = new SqliteGenerationRepository(databasePath)
      try {
        const afterRestart = await new PersistentWorkflowRuntimeDataSource({
          workflowRepository: sqliteWorkflowRepository,
          generationReadModel: restartedReadModel,
        }).readAtomicSnapshot(selectedWorkflow.id)

        expect(afterRestart).toEqual(beforeRestart)
      } finally {
        await restartedReadModel.close()
      }
    } finally {
      await firstReadModel.close()
    }
  })

  it('does not synthesize replay events or advance the V2 watermark when a legacy video projection changes', async () => {
    const { directory, repository, selectedWorkflow } = await createFixture()
    const activeLegacy = {
      ...legacyVideoRun(selectedWorkflow.id),
      id: 'legacy-video-active',
      commandId: 'legacy-video-active-command',
      status: 'preparing' as const,
    }
    await repository.saveRun(activeLegacy)
    const source = new PersistentWorkflowRuntimeDataSource({
      workflowRepository: repository,
      generationReadModel: new JsonGenerationRuntimeReadModel(directory),
    })
    const before = await source.readEventSlice(selectedWorkflow.id, 0, 10)

    await repository.updateRun(selectedWorkflow.id, activeLegacy.id, (current) => ({
      ...current,
      status: 'failed',
      error: { code: 'legacy_provider_failed', message: 'Legacy provider failed.' },
      updatedAt: timestamp(9),
      completedAt: timestamp(9),
    }))

    await expect(source.readEventSlice(selectedWorkflow.id, before.watermark, 10)).resolves.toEqual({
      watermark: before.watermark,
      events: [],
    })
  })

  it('reads events and their watermark in one generation transaction', async () => {
    const { directory, repository, selectedWorkflow } = await createFixture()
    const calls: string[] = []
    const readModel = new JsonGenerationRuntimeReadModel(directory)
    const source = new PersistentWorkflowRuntimeDataSource({
      workflowRepository: repository,
      generationReadModel: {
        readAtomicProjection: (workflowId) => readModel.readAtomicProjection(workflowId),
        readAtomicEventSlice: (workflowId, afterSequence, limit) => {
          calls.push('readAtomicEventSlice')
          return readModel.readAtomicEventSlice(workflowId, afterSequence, limit)
        },
      },
    })

    await expect(source.readEventSlice(selectedWorkflow.id, 0, 10)).resolves.toMatchObject({
      watermark: 1,
      events: [
        {
          workflowSequence: 1,
          payload: {
            artifactId: 'v2-image-artifact',
            run: { id: 'v2-image-run' },
            artifact: { id: 'v2-image-artifact' },
            selection: { id: 'v2-image-selection' },
          },
        },
      ],
    })
    expect(calls).toEqual(['readAtomicEventSlice'])
  })

  it('recovers the identical snapshot after Main reconstruction from persisted JSON', async () => {
    const { directory, selectedWorkflow } = await createFixture()
    const first = new PersistentWorkflowRuntimeDataSource({
      workflowRepository: new WorkflowRepository({ dataDirectory: directory, generationRuntimeV2: true }),
      generationReadModel: new JsonGenerationRuntimeReadModel(directory),
    })
    const beforeRestart = await first.readAtomicSnapshot(selectedWorkflow.id)
    const afterRestart = await new PersistentWorkflowRuntimeDataSource({
      workflowRepository: new WorkflowRepository({ dataDirectory: directory, generationRuntimeV2: true }),
      generationReadModel: new JsonGenerationRuntimeReadModel(directory),
    }).readAtomicSnapshot(selectedWorkflow.id)

    expect(afterRestart).toEqual(beforeRestart)
  })

  it('wakes a subscribed Hub immediately after a durable append while retaining its polling fallback', async () => {
    const { directory, repository, selectedWorkflow, store, run } = await createFixture()
    const source = new PersistentWorkflowRuntimeDataSource({
      workflowRepository: repository,
      generationReadModel: new JsonGenerationRuntimeReadModel(directory),
    })
    const scheduled: Array<() => void> = []
    const schedule: WorkflowRuntimeSchedule = (callback) => {
      scheduled.push(callback)
      return () => undefined
    }
    const batches: unknown[] = []
    const hub = new WorkflowRuntimeSubscriptionHub({
      source,
      schedule,
      createToken: () => 'polling-fallback-token',
      pollIntervalMs: 250,
    })
    hub.subscribe(
      {
        id: 'renderer-1',
        send: (batch) => {
          batches.push(batch)
        },
      },
      {
        workflowId: selectedWorkflow.id,
        afterSequence: 1,
        batchLimit: 10,
        maxBatchBytes: WORKFLOW_RUNTIME_LIMITS.batchBytesMaximum,
      },
    )
    scheduled.shift()?.()
    await expect.poll(() => scheduled.length).toBe(1)
    scheduled.shift()

    await store.transact(selectedWorkflow.id, (unitOfWork) =>
      unitOfWork.appendEvents([
        createGenerationRunEvent(
          {
            workflowId: selectedWorkflow.id,
            nodeId: run.nodeId,
            runId: run.id,
            type: 'run.progressed',
            revision: run.revision,
            correlationId: run.commandId,
            payload: { progress: 100 },
          },
          {
            clock: { now: () => timestamp(9) },
            ids: { nextId: () => 'v2-event-2' },
          },
        ),
      ]),
    )
    expect(scheduled).toHaveLength(1)
    scheduled.shift()?.()
    await expect
      .poll(() => batches)
      .toEqual([
        expect.objectContaining({
          fromSequence: 1,
          toSequence: 2,
          events: [
            expect.objectContaining({
              eventId: 'v2-event-2',
              workflowSequence: 2,
              payload: expect.objectContaining({ run: expect.objectContaining({ id: 'v2-image-run' }) }),
            }),
          ],
        }),
      ])
    hub.dispose()
  })
})
