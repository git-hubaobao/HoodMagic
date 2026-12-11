import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { DatabaseSync } from 'node:sqlite'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { SqliteGenerationRepository } from './SqliteGenerationRepository'
import { openGenerationDatabase } from './SqliteGenerationSchema'

const RUN_COUNT = 10_000
const ARTIFACTS_PER_RUN = 3
const EVENTS_PER_RUN = 10
const HISTORY_P95_BUDGET_MS = 100
const ACTIVE_RECOVERY_P95_BUDGET_MS = 100
const EVENT_REPLAY_P95_BUDGET_MS = 200
const WORKFLOW_ID = 'workflow-b13-performance'
const NODE_ID = 'node-b13-performance'

type BenchmarkMeasurement = Readonly<{
  p50Ms: number
  p95Ms: number
  samples: number
}>

const percentile = (values: readonly number[], fraction: number): number => {
  const sorted = [...values].sort((left, right) => left - right)
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)] ?? Number.NaN
}

const round = (value: number): number => Number(value.toFixed(3))

const measure = async (operation: () => Promise<void>, samples = 25): Promise<BenchmarkMeasurement> => {
  for (let index = 0; index < 5; index += 1) await operation()
  const durations: number[] = []
  for (let index = 0; index < samples; index += 1) {
    const startedAt = performance.now()
    await operation()
    durations.push(performance.now() - startedAt)
  }
  return Object.freeze({
    p50Ms: round(percentile(durations, 0.5)),
    p95Ms: round(percentile(durations, 0.95)),
    samples,
  })
}

const seedLargeFixture = (databasePath: string): number => {
  const startedAt = performance.now()
  const database = new DatabaseSync(databasePath)
  try {
    openGenerationDatabase(database, '2026-07-30T00:00:00.000Z')
    database.exec('PRAGMA synchronous=OFF; BEGIN IMMEDIATE')
    const insertWorkflow = database.prepare(`
      INSERT INTO workflows(id, runtime_sequence, created_at, updated_at)
      VALUES (?, ?, ?, ?)
    `)
    const insertRun = database.prepare(`
      INSERT INTO generation_runs(
        id, workflow_id, node_id, media_kind, status, revision, submission_sequence,
        event_sequence, command_id, command_fingerprint, input_snapshot_json,
        configuration_snapshot_json, submitted_by, expected_node_revision,
        accepted_at, updated_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const insertArtifact = database.prepare(`
      INSERT INTO artifacts(
        id, workflow_id, run_id, node_id, media_kind, role, output_index,
        is_primary, availability, locator_kind, locator_value, content_identity,
        metadata_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const insertArtifactReference = database.prepare(`
      INSERT INTO run_artifact_refs(run_id, artifact_id, workflow_id, node_id, ordinal)
      VALUES (?, ?, ?, ?, ?)
    `)
    const insertEvent = database.prepare(`
      INSERT INTO run_events(
        event_id, workflow_id, node_id, run_id, workflow_sequence, run_sequence,
        type, revision, occurred_at, correlation_id, payload_json, persisted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)

    const totalEvents = RUN_COUNT * EVENTS_PER_RUN
    insertWorkflow.run(WORKFLOW_ID, totalEvents, '2026-07-30T00:00:00.000Z', '2026-07-30T23:59:59.999Z')
    let workflowSequence = 0
    for (let runIndex = 1; runIndex <= RUN_COUNT; runIndex += 1) {
      const suffix = String(runIndex).padStart(5, '0')
      const runId = `run-${suffix}`
      const active = runIndex % 1_000 === 0
      const timestamp = `2026-07-30T00:00:${String(runIndex).padStart(5, '0')}Z`
      insertRun.run(
        runId,
        WORKFLOW_ID,
        NODE_ID,
        'image',
        active ? 'running' : 'succeeded',
        EVENTS_PER_RUN,
        runIndex,
        EVENTS_PER_RUN,
        `command-${suffix}`,
        `fingerprint-${suffix}`,
        `{"prompt":"fixture-${suffix}"}`,
        '{"model":"benchmark-model"}',
        'user',
        0,
        timestamp,
        timestamp,
        active ? null : timestamp,
      )
      for (let artifactIndex = 0; artifactIndex < ARTIFACTS_PER_RUN; artifactIndex += 1) {
        const artifactId = `artifact-${suffix}-${artifactIndex}`
        insertArtifact.run(
          artifactId,
          WORKFLOW_ID,
          runId,
          NODE_ID,
          'image',
          'image',
          artifactIndex,
          artifactIndex === 0 ? 1 : 0,
          'available',
          'controlled_local',
          `hoodmagic-media://image/${artifactId}`,
          `sha256:${suffix}-${artifactIndex}`,
          '{"mimeType":"image/png"}',
          timestamp,
        )
        insertArtifactReference.run(runId, artifactId, WORKFLOW_ID, NODE_ID, artifactIndex)
      }
      for (let runSequence = 1; runSequence <= EVENTS_PER_RUN; runSequence += 1) {
        workflowSequence += 1
        insertEvent.run(
          `event-${String(workflowSequence).padStart(6, '0')}`,
          WORKFLOW_ID,
          NODE_ID,
          runId,
          workflowSequence,
          runSequence,
          'run.progressed',
          runSequence,
          timestamp,
          `correlation-${suffix}`,
          `{"progress":${runSequence * 10}}`,
          timestamp,
        )
      }
    }
    database.exec('COMMIT')
    database.exec('PRAGMA synchronous=FULL; PRAGMA wal_checkpoint(TRUNCATE)')
    return round(performance.now() - startedAt)
  } catch (error) {
    try {
      database.exec('ROLLBACK')
    } catch {
      // The seeding error is authoritative if SQLite already rolled back.
    }
    throw error
  } finally {
    database.close()
  }
}

describe('B13 indexed generation storage performance', () => {
  const directory = mkdtempSync(join(tmpdir(), 'hoodmagic-b13-performance-'))
  const databasePath = join(directory, 'generation.db')
  let repository: SqliteGenerationRepository
  let fixtureBuildMs = 0

  beforeAll(() => {
    fixtureBuildMs = seedLargeFixture(databasePath)
    repository = new SqliteGenerationRepository(databasePath)
  }, 120_000)

  afterAll(async () => {
    await repository.close()
    rmSync(directory, { force: true, recursive: true })
  })

  it('@perf meets indexed history, recovery and replay budgets at the required fixture scale', async () => {
    const counts = await repository.transact(WORKFLOW_ID, async (unitOfWork) => {
      const history = await unitOfWork.listNodeRuns(WORKFLOW_ID, NODE_ID)
      const events = await unitOfWork.readEvents(WORKFLOW_ID, 0, 1_000)
      return { eventPage: events.length, historyPage: history.items.length }
    })
    const active = await repository.listActiveRunReferences()
    expect(counts).toEqual({ eventPage: 1_000, historyPage: 100 })
    expect(active).toHaveLength(RUN_COUNT / 1_000)

    const nodeHistory = await measure(async () => {
      const page = await repository.transact(WORKFLOW_ID, (unitOfWork) => unitOfWork.listNodeRuns(WORKFLOW_ID, NODE_ID))
      expect(page.items).toHaveLength(100)
    })
    const activeRecovery = await measure(async () => {
      expect(await repository.listActiveRunReferences()).toHaveLength(RUN_COUNT / 1_000)
    })
    const rawEventReplay = await measure(async () => {
      const events = await repository.transact(WORKFLOW_ID, (unitOfWork) =>
        unitOfWork.readEvents(WORKFLOW_ID, 0, 1_000),
      )
      expect(events).toHaveLength(1_000)
    })
    const atomicEventReplay = await measure(async () => {
      const slice = await repository.readAtomicEventSlice(WORKFLOW_ID, 0, 1_000)
      expect(slice.events).toHaveLength(1_000)
      expect(slice.watermark).toBe(RUN_COUNT * EVENTS_PER_RUN)
    }, 10)

    const result = {
      fixture: {
        artifacts: RUN_COUNT * ARTIFACTS_PER_RUN,
        buildMs: fixtureBuildMs,
        events: RUN_COUNT * EVENTS_PER_RUN,
        runs: RUN_COUNT,
      },
      measurements: { activeRecovery, atomicEventReplay, nodeHistory, rawEventReplay },
      thresholdsMs: {
        activeRecoveryP95: ACTIVE_RECOVERY_P95_BUDGET_MS,
        eventReplayP95: EVENT_REPLAY_P95_BUDGET_MS,
        nodeHistoryP95: HISTORY_P95_BUDGET_MS,
      },
    }
    console.info(`B13_SQLITE_BENCHMARK ${JSON.stringify(result)}`)

    expect(nodeHistory.p95Ms).toBeLessThan(HISTORY_P95_BUDGET_MS)
    expect(activeRecovery.p95Ms).toBeLessThan(ACTIVE_RECOVERY_P95_BUDGET_MS)
    expect(rawEventReplay.p95Ms).toBeLessThan(EVENT_REPLAY_P95_BUDGET_MS)
    expect(atomicEventReplay.p95Ms).toBeLessThan(EVENT_REPLAY_P95_BUDGET_MS)
  }, 120_000)
})
