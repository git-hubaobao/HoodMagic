import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'

import {
  createAcceptedGenerationRun,
  createGenerationRunEvent,
  type GenerationArtifact,
  type GenerationRun,
  type NewGenerationRunEvent,
} from '@hoodmagic/generation-core'
import { afterEach, describe, expect, it } from 'vitest'

import { WorkflowRuntimeSubscriptionHub } from '../../../workflows/WorkflowRuntimeSubscriptionHub'
import { SqliteGenerationRepository } from './SqliteGenerationRepository'

const directories: string[] = []
const repositories: SqliteGenerationRepository[] = []

afterEach(async () => {
  await Promise.all(repositories.splice(0).map((repository) => repository.close()))
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const fixture = async (initialNow = '2026-07-01T00:00:00.000Z') => {
  let now = initialNow
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-generation-retention-'))
  const databasePath = join(directory, 'generation.db')
  const repository = new SqliteGenerationRepository(databasePath, { now: () => now })
  directories.push(directory)
  repositories.push(repository)
  return {
    databasePath,
    repository,
    setNow: (value: string): void => {
      now = value
    },
  }
}

const acceptedRun = (id: string, sequence: number, overrides: Partial<GenerationRun> = {}): GenerationRun => ({
  ...createAcceptedGenerationRun(
    {
      type: 'start_generation',
      commandId: `command-${id}`,
      workflowId: 'workflow-retention',
      nodeId: 'node-retention',
      mediaKind: 'image',
      inputSnapshot: { prompt: id },
      configurationSnapshot: { model: 'retention-model' },
      submittedBy: 'user',
      expectedNodeRevision: 0,
    },
    sequence,
    {
      clock: { now: () => '2026-06-01T00:00:00.000Z' },
      ids: { nextId: () => id },
    },
  ),
  ...overrides,
})

const artifactFor = (run: GenerationRun): GenerationArtifact => ({
  id: `artifact-${run.id}`,
  runId: run.id,
  workflowId: run.workflowId,
  nodeId: run.nodeId,
  mediaKind: run.mediaKind,
  role: 'primary',
  outputIndex: 0,
  isPrimary: true,
  availability: 'available',
  locator: { kind: 'controlled_local', url: `hoodmagic-media://image/${run.id}` },
  contentIdentity: `sha256:${run.id}`,
  metadata: {},
  createdAt: '2026-06-01T00:01:00.000Z',
  remoteAssetLinks: [],
})

const eventFor = (
  run: GenerationRun,
  eventId: string,
  type: NewGenerationRunEvent['type'],
  payload: NewGenerationRunEvent['payload'] = {},
): NewGenerationRunEvent =>
  createGenerationRunEvent(
    {
      workflowId: run.workflowId,
      nodeId: run.nodeId,
      runId: run.id,
      type,
      revision: run.revision,
      payload,
      correlationId: `correlation-${eventId}`,
    },
    {
      clock: { now: () => '2026-06-01T00:00:00.000Z' },
      ids: { nextId: () => eventId },
    },
  )

const scalar = (databasePath: string, sql: string, ...parameters: readonly SQLInputValue[]): number => {
  const database = new DatabaseSync(databasePath)
  try {
    const row = database.prepare(sql).get(...parameters) as Record<string, unknown> | undefined
    return Number(row ? Object.values(row)[0] : NaN)
  } finally {
    database.close()
  }
}

describe('SQLite generation event retention', () => {
  it('defaults to a no-op forever policy and rejects noncanonical maintenance inputs', async () => {
    const { repository } = await fixture()

    await expect(repository.readRetentionPolicy()).resolves.toEqual({
      eventReplayDays: null,
      terminalRunDays: null,
      maxEventsPerPass: 1_000,
    })
    await expect(repository.planEventCompaction({ plannedAt: '2026-08-01T00:00:00.000Z' })).resolves.toMatchObject({
      selectedEventCount: 0,
    })
    await expect(repository.executeEventCompaction({ executedAt: '2026-08-01T00:00:00.000Z' })).resolves.toMatchObject({
      deletedEventCount: 0,
    })
    await expect(
      repository.updateRetentionPolicy({ eventReplayDays: 0, terminalRunDays: null, maxEventsPerPass: 1 }),
    ).rejects.toThrow(/event replay days/u)
    await expect(repository.planEventCompaction({ plannedAt: '2026-08-01T00:00:00Z' })).rejects.toThrow(
      /canonical ISO-8601 UTC/u,
    )
  })

  it('compacts only a bounded continuous prefix, archives key events, and preserves the runtime watermark', async () => {
    const { databasePath, repository } = await fixture()
    const run = acceptedRun('run-compaction', 1, {
      providerBinding: {
        provider: 'provider-compaction',
        accountScope: 'account-compaction',
        providerTaskId: 'task-compaction',
        boundAt: '2026-06-01T00:00:00.000Z',
      },
    })
    const artifact = artifactFor(run)
    const accepted = eventFor(run, 'event-accepted', 'run.accepted')
    const events = [
      accepted,
      eventFor(run, 'event-progress', 'run.progressed', { percent: 25 }),
      eventFor(run, 'event-status', 'run.status_changed', { status: 'running' }),
      eventFor(run, 'event-artifact', 'artifact.created', { artifactId: 'artifact-1' }),
      eventFor(run, 'event-submitted', 'run.submitted'),
      eventFor(run, 'event-provider', 'provider.bound'),
      eventFor(run, 'event-selection', 'selection.changed'),
      eventFor(run, 'event-command', 'command.claimed'),
      eventFor(run, 'event-terminal', 'run.succeeded'),
    ]
    await repository.transact(run.workflowId, async (unitOfWork) => {
      await unitOfWork.insertRun(run)
      await unitOfWork.putArtifacts([artifact])
      await unitOfWork.claimCommand({
        commandId: run.commandId,
        fingerprint: run.commandFingerprint,
        runId: run.id,
        claimedAt: run.acceptedAt,
      })
      await unitOfWork.appendEvents(events)
    })
    await repository.recordMaterializationStart({
      operationId: 'compaction-materialization',
      workflowId: run.workflowId,
      runId: run.id,
      nodeId: run.nodeId,
      operation: 'generation_output',
      occurredAt: '2026-06-01T00:00:00.000Z',
    })
    const setupDatabase = new DatabaseSync(databasePath)
    try {
      setupDatabase
        .prepare(`
          INSERT INTO selections(
            workflow_id, node_id, selection_id, policy, availability, revision,
            has_newer_version, run_id, artifact_id, submission_sequence, accepted_at, updated_at
          ) VALUES (?, ?, ?, 'pinned', 'available', 0, 0, ?, ?, ?, ?, ?)
        `)
        .run(
          run.workflowId,
          run.nodeId,
          'selection-compaction',
          run.id,
          artifact.id,
          run.submissionSequence,
          run.acceptedAt,
          '2026-06-01T00:00:00.000Z',
        )
    } finally {
      setupDatabase.close()
    }
    const preservedCounts = Object.freeze({
      artifacts: scalar(databasePath, 'SELECT COUNT(*) AS count FROM artifacts WHERE workflow_id = ?', run.workflowId),
      claims: scalar(
        databasePath,
        'SELECT COUNT(*) AS count FROM command_claims WHERE workflow_id = ?',
        run.workflowId,
      ),
      materializations: scalar(
        databasePath,
        'SELECT COUNT(*) AS count FROM materialization_journal WHERE workflow_id = ?',
        run.workflowId,
      ),
      providers: scalar(
        databasePath,
        'SELECT COUNT(*) AS count FROM provider_bindings WHERE workflow_id = ?',
        run.workflowId,
      ),
      selections: scalar(
        databasePath,
        'SELECT COUNT(*) AS count FROM selections WHERE workflow_id = ?',
        run.workflowId,
      ),
    })
    await repository.updateRetentionPolicy({ eventReplayDays: 1, terminalRunDays: null, maxEventsPerPass: 100 })

    await expect(
      repository.planEventCompaction({ plannedAt: '2026-08-01T00:00:00.000Z', workflowId: run.workflowId }),
    ).resolves.toMatchObject({
      selectedEventCount: events.length,
      archiveEventCount: 7,
      workflows: [{ workflowId: run.workflowId, replayFloor: 0, compactThroughSequence: events.length }],
    })
    await expect(
      repository.executeEventCompaction({ executedAt: '2026-08-01T00:00:00.000Z', workflowId: run.workflowId }),
    ).resolves.toMatchObject({
      deletedEventCount: events.length,
      archiveEventCount: 7,
      workflows: [{ workflowId: run.workflowId, replayFloor: events.length }],
    })

    await expect(repository.readAtomicProjection(run.workflowId)).resolves.toMatchObject({ watermark: events.length })
    await expect(repository.readAtomicEventSlice(run.workflowId, 0, 100)).resolves.toEqual({
      events: [],
      watermark: events.length,
    })
    expect(scalar(databasePath, 'SELECT COUNT(*) AS count FROM run_events WHERE workflow_id = ?', run.workflowId)).toBe(
      0,
    )
    const database = new DatabaseSync(databasePath)
    try {
      expect(
        database
          .prepare('SELECT type FROM run_event_archive WHERE workflow_id = ? ORDER BY workflow_sequence')
          .all(run.workflowId),
      ).toEqual([
        { type: 'run.accepted' },
        { type: 'artifact.created' },
        { type: 'run.submitted' },
        { type: 'provider.bound' },
        { type: 'selection.changed' },
        { type: 'command.claimed' },
        { type: 'run.succeeded' },
      ])
      expect(
        scalar(databasePath, 'SELECT COUNT(*) AS count FROM artifacts WHERE workflow_id = ?', run.workflowId),
      ).toBe(preservedCounts.artifacts)
      expect(
        scalar(databasePath, 'SELECT COUNT(*) AS count FROM command_claims WHERE workflow_id = ?', run.workflowId),
      ).toBe(preservedCounts.claims)
      expect(
        scalar(
          databasePath,
          'SELECT COUNT(*) AS count FROM materialization_journal WHERE workflow_id = ?',
          run.workflowId,
        ),
      ).toBe(preservedCounts.materializations)
      expect(
        scalar(databasePath, 'SELECT COUNT(*) AS count FROM provider_bindings WHERE workflow_id = ?', run.workflowId),
      ).toBe(preservedCounts.providers)
      expect(
        scalar(databasePath, 'SELECT COUNT(*) AS count FROM selections WHERE workflow_id = ?', run.workflowId),
      ).toBe(preservedCounts.selections)
      expect(database.prepare('SELECT content_identity FROM artifacts WHERE id = ?').get(artifact.id)).toEqual({
        content_identity: artifact.contentIdentity,
      })
    } finally {
      database.close()
    }

    await expect(
      repository.transact(run.workflowId, (unitOfWork) => unitOfWork.appendEvents([accepted])),
    ).resolves.toEqual([expect.objectContaining({ eventId: 'event-accepted', workflowSequence: 1, runSequence: 1 })])
    await expect(
      repository.transact(run.workflowId, (unitOfWork) =>
        unitOfWork.appendEvents([{ ...accepted, payload: { changed: true } }]),
      ),
    ).rejects.toMatchObject({ code: 'event_conflict' })
    await expect(
      repository.transact(run.workflowId, (unitOfWork) =>
        unitOfWork.appendEvents([eventFor(run, 'event-second-terminal', 'run.failed')]),
      ),
    ).rejects.toMatchObject({ code: 'terminal_event_conflict' })
    const afterFloor = eventFor(run, 'event-after-floor', 'artifact.materialized')
    await repository.transact(run.workflowId, (unitOfWork) => unitOfWork.appendEvents([afterFloor]))
    const hub = new WorkflowRuntimeSubscriptionHub({
      source: {
        readAtomicSnapshot: async () => {
          throw new Error('The event-retention test does not request a snapshot.')
        },
        readEventSlice: (workflowId, afterSequence, limit) =>
          repository.readAtomicEventSlice(workflowId, afterSequence, limit),
      },
    })
    try {
      await expect(hub.readEvents({ workflowId: run.workflowId, afterSequence: 0, limit: 100 })).resolves.toMatchObject(
        {
          events: [],
          resyncRequired: true,
        },
      )
      await expect(
        hub.readEvents({ workflowId: run.workflowId, afterSequence: events.length, limit: 100 }),
      ).resolves.toMatchObject({
        lastSequence: events.length + 1,
        events: [{ eventId: afterFloor.eventId, workflowSequence: events.length + 1 }],
        resyncRequired: false,
      })
    } finally {
      hub.dispose()
    }
    await expect(
      repository.executeEventCompaction({ executedAt: '2026-08-01T00:00:00.000Z', workflowId: run.workflowId }),
    ).resolves.toMatchObject({
      deletedEventCount: 1,
      workflows: [
        {
          previousReplayFloor: events.length,
          replayFloor: events.length + 1,
        },
      ],
    })
  })

  it('rolls back archive, deletion, and floor movement together on a compaction fault', async () => {
    const { databasePath, repository } = await fixture()
    const run = acceptedRun('run-rollback', 1)
    await repository.transact(run.workflowId, async (unitOfWork) => {
      await unitOfWork.insertRun(run)
      await unitOfWork.appendEvents([
        eventFor(run, 'event-rollback-accepted', 'run.accepted'),
        eventFor(run, 'event-rollback-progress', 'run.progressed'),
      ])
    })
    await repository.updateRetentionPolicy({ eventReplayDays: 1, terminalRunDays: null, maxEventsPerPass: 100 })
    const database = new DatabaseSync(databasePath)
    try {
      database.exec(`
        CREATE TRIGGER retention_rollback_trigger
        BEFORE DELETE ON run_events
        WHEN OLD.event_id = 'event-rollback-progress'
        BEGIN SELECT RAISE(ABORT, 'forced retention rollback'); END;
      `)
    } finally {
      database.close()
    }

    await expect(
      repository.executeEventCompaction({ executedAt: '2026-08-01T00:00:00.000Z', workflowId: run.workflowId }),
    ).rejects.toThrow('forced retention rollback')
    expect(scalar(databasePath, 'SELECT COUNT(*) AS count FROM run_events WHERE workflow_id = ?', run.workflowId)).toBe(
      2,
    )
    expect(
      scalar(databasePath, 'SELECT COUNT(*) AS count FROM run_event_archive WHERE workflow_id = ?', run.workflowId),
    ).toBe(0)
    expect(
      scalar(databasePath, 'SELECT replay_floor FROM workflow_event_retention WHERE workflow_id = ?', run.workflowId),
    ).toBe(0)
  })

  it('respects the pass bound and never skips a newer event to compact a later old event', async () => {
    const { databasePath, repository, setNow } = await fixture('2026-06-01T00:00:00.000Z')
    const run = acceptedRun('run-prefix', 1)
    await repository.transact(run.workflowId, (unitOfWork) => unitOfWork.insertRun(run))
    await repository.transact(run.workflowId, (unitOfWork) =>
      unitOfWork.appendEvents([
        eventFor(run, 'event-prefix-1', 'run.progressed'),
        eventFor(run, 'event-prefix-2', 'run.progressed'),
      ]),
    )
    setNow('2026-07-31T00:00:00.000Z')
    await repository.transact(run.workflowId, (unitOfWork) =>
      unitOfWork.appendEvents([eventFor(run, 'event-prefix-new', 'run.progressed')]),
    )
    setNow('2026-06-01T00:00:00.000Z')
    await repository.transact(run.workflowId, (unitOfWork) =>
      unitOfWork.appendEvents([eventFor(run, 'event-prefix-later-old', 'run.progressed')]),
    )
    await repository.updateRetentionPolicy({ eventReplayDays: 1, terminalRunDays: null, maxEventsPerPass: 2 })

    await expect(
      repository.planEventCompaction({ plannedAt: '2026-07-31T00:00:00.000Z', workflowId: run.workflowId }),
    ).resolves.toMatchObject({
      selectedEventCount: 2,
      workflows: [{ replayFloor: 0, compactThroughSequence: 2 }],
    })
    await expect(
      repository.executeEventCompaction({ executedAt: '2026-07-31T00:00:00.000Z', workflowId: run.workflowId }),
    ).resolves.toMatchObject({
      deletedEventCount: 2,
      workflows: [{ replayFloor: 2 }],
    })
    await expect(
      repository.planEventCompaction({ plannedAt: '2026-07-31T00:00:00.000Z', workflowId: run.workflowId }),
    ).resolves.toMatchObject({
      selectedEventCount: 0,
      workflows: [{ replayFloor: 2, compactThroughSequence: null }],
    })
    await expect(repository.readAtomicEventSlice(run.workflowId, 2, 100)).resolves.toMatchObject({
      events: [
        { eventId: 'event-prefix-new', workflowSequence: 3 },
        { eventId: 'event-prefix-later-old', workflowSequence: 4 },
      ],
      watermark: 4,
    })
    expect(
      scalar(databasePath, 'SELECT replay_floor FROM workflow_event_retention WHERE workflow_id = ?', run.workflowId),
    ).toBe(2)
  })

  it('reports terminal run eligibility without deleting protected user data', async () => {
    const { databasePath, repository } = await fixture()
    const run = acceptedRun('run-protected', 1, {
      status: 'succeeded',
      completedAt: '2026-06-01T00:02:00.000Z',
      updatedAt: '2026-06-01T00:02:00.000Z',
      providerBinding: {
        provider: 'provider-retention',
        accountScope: 'account-retention',
        providerTaskId: 'task-retention',
        boundAt: '2026-06-01T00:01:00.000Z',
      },
    })
    const artifact = artifactFor(run)
    await repository.transact(run.workflowId, async (unitOfWork) => {
      await unitOfWork.insertRun(run)
      await unitOfWork.putArtifacts([artifact])
      await unitOfWork.claimCommand({
        commandId: run.commandId,
        fingerprint: run.commandFingerprint,
        runId: run.id,
        claimedAt: run.acceptedAt,
      })
      await unitOfWork.acquireExecutionLease({
        workflowId: run.workflowId,
        runId: run.id,
        ownerId: 'retention-owner',
        acquiredAt: '2026-07-31T00:00:00.000Z',
        expiresAt: '2026-08-02T00:00:00.000Z',
      })
    })
    await repository.recordMaterializationStart({
      operationId: 'retention-materialization',
      workflowId: run.workflowId,
      runId: run.id,
      nodeId: run.nodeId,
      operation: 'generation_output',
      occurredAt: '2026-07-31T00:00:00.000Z',
    })
    const database = new DatabaseSync(databasePath)
    try {
      database
        .prepare(`
          INSERT INTO selections(
            workflow_id, node_id, selection_id, policy, availability, revision,
            has_newer_version, run_id, artifact_id, submission_sequence, accepted_at, updated_at
          ) VALUES (?, ?, ?, 'pinned', 'available', 0, 0, ?, ?, ?, ?, ?)
        `)
        .run(
          run.workflowId,
          run.nodeId,
          'selection-retention',
          run.id,
          artifact.id,
          run.submissionSequence,
          run.acceptedAt,
          '2026-07-31T00:00:00.000Z',
        )
    } finally {
      database.close()
    }
    await repository.updateRetentionPolicy({ eventReplayDays: null, terminalRunDays: 1, maxEventsPerPass: 10 })
    const before = await repository.readMaintenanceSnapshot()

    await expect(
      repository.planRunRetention({ plannedAt: '2026-08-01T00:00:00.000Z', workflowId: run.workflowId }),
    ).resolves.toMatchObject({
      wouldDeleteCount: 0,
      protectedRunCount: 1,
      runs: [
        {
          runId: run.id,
          action: 'report_only',
          protectionReasons: expect.arrayContaining([
            'succeeded',
            'artifacts',
            'selection',
            'command_claim',
            'provider_binding',
            'incomplete_materialization',
            'active_lease',
          ]),
        },
      ],
    })
    await expect(repository.readMaintenanceSnapshot()).resolves.toEqual(before)
    expect(scalar(databasePath, 'SELECT COUNT(*) AS count FROM artifacts WHERE run_id = ?', run.id)).toBe(1)
  })
})
