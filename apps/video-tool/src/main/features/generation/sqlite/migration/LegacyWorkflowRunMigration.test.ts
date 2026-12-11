import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import type { WorkflowImageNodeRun, WorkflowNodeRun, WorkflowVideoNodeRun } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it } from 'vitest'

import { createWorkflowRunEnvelope } from '../../../../workflows/workflowRunPersistence'
import { SqliteGenerationRepository } from '../SqliteGenerationRepository'
import { GENERATION_DATABASE_SCHEMA_VERSION, openGenerationDatabase } from '../SqliteGenerationSchema'
import { migrateLegacyWorkflowRuns } from './LegacyWorkflowRunMigration'

const temporaryDirectories: string[] = []

const fixtureRoot = async (): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), 'hoodmagic-workflow-run-migration-'))
  temporaryDirectories.push(root)
  return root
}

const imageRun = (workflowId: string, id = 'image-run-1', status: WorkflowImageNodeRun['status'] = 'succeeded') =>
  ({
    mediaKind: 'image',
    id,
    commandId: `command-${id}`,
    workflowId,
    nodeId: 'image-1',
    status,
    inputSnapshot: {
      promptNodeId: 'prompt-1',
      prompt: `Image ${id}`,
      references: [],
      providerProfileId: 'image-profile',
      modelConfigId: 'image-model',
      size: '1024x1024',
      quality: 'high',
      outputFormat: 'png',
      count: 1,
    },
    inputFingerprint: `fingerprint-${id}`,
    taskId: `task-${id}`,
    ...(status === 'succeeded'
      ? {
          output: {
            artifacts: [
              {
                source: {
                  kind: 'image_node_run' as const,
                  workflowId,
                  runId: id,
                  outputId: `output-${id}`,
                  artifactId: `artifact-${id}`,
                },
                outputIndex: 0,
                contentHash: `sha256:artifact-${id}`,
                snapshot: {
                  id: `artifact-${id}`,
                  taskId: `task-${id}`,
                  outputId: `output-${id}`,
                  outputIndex: 0,
                  fileUrl: `hoodmagic-image://artifact/${encodeURIComponent(`artifact-${id}`)}`,
                  mimeType: 'image/png',
                  sizeBytes: 128,
                  source: 'provider_base64' as const,
                  contentHash: `sha256:artifact-${id}`,
                  contentIdentity: `sha256:artifact-${id}`,
                  promotions: [],
                  createdAt: '2026-08-01T00:00:00.000Z',
                },
              },
            ],
            outputCount: 1,
            failedOutputCount: 0,
            createdAt: '2026-08-01T00:00:00.000Z',
          },
          completedAt: '2026-08-01T00:00:00.000Z',
        }
      : {}),
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
  }) satisfies WorkflowImageNodeRun

const videoRun = (workflowId: string, id = 'video-run-1') =>
  ({
    mediaKind: 'video',
    id,
    commandId: `command-${id}`,
    workflowId,
    nodeId: 'video-1',
    status: 'succeeded',
    inputSnapshot: {
      promptNodeId: 'prompt-1',
      prompt: `Video ${id}`,
      references: [],
      provider: 'hoodmagic' as const,
      providerProfileFingerprint: 'video-profile',
      routingSnapshot: {
        providerProfileId: 'video-profile',
        providerBaseUrl: 'https://provider.example.test/v1',
        protocol: 'volcengine-seedance' as const,
        upstreamModel: 'doubao-seedance-2-0-260128',
        legacyProvider: 'hoodmagic' as const,
      },
      model: 'doubao-seedance-2-0-260128',
      resolution: '720p' as const,
      ratio: '16:9' as const,
      duration: 5,
      generateAudio: false,
      enableWebSearch: false,
      watermark: false,
      returnLastFrame: false,
    },
    inputFingerprint: `fingerprint-${id}`,
    request: {
      provider: 'hoodmagic' as const,
      model: 'doubao-seedance-2-0-260128',
      prompt: `Video ${id}`,
      mode: 'text_only' as const,
      content: [{ type: 'text' as const, text: `Video ${id}` }],
      resolution: '720p' as const,
      ratio: '16:9' as const,
      duration: 5,
      generateAudio: false,
    },
    taskId: `task-${id}`,
    output: {
      availability: 'available' as const,
      videoUrl: `https://example.test/${id}.mp4`,
      createdAt: '2026-08-01T00:00:00.000Z',
    },
    createdAt: '2026-08-01T00:00:01.000Z',
    updatedAt: '2026-08-01T00:00:01.000Z',
    completedAt: '2026-08-01T00:00:01.000Z',
  }) satisfies WorkflowVideoNodeRun

const writeLegacyRun = async (sourceRoot: string, run: WorkflowNodeRun): Promise<string> => {
  const directory = join(sourceRoot, encodeURIComponent(run.workflowId))
  const path = join(directory, `${encodeURIComponent(run.id)}.json`)
  await mkdir(directory, { recursive: true })
  await writeFile(path, `${JSON.stringify(createWorkflowRunEnvelope(run), null, 2)}\n`, 'utf8')
  return path
}

const migrationInput = (root: string, database: DatabaseSync) => ({
  database,
  sourceRoot: join(root, 'workflow-runs'),
  backupParent: join(root, 'backups'),
  migrationRoot: join(root, 'migration'),
  targetSchemaVersion: GENERATION_DATABASE_SCHEMA_VERSION,
})

const databaseFixture = (root: string): DatabaseSync => {
  const database = new DatabaseSync(join(root, 'generation.db'))
  openGenerationDatabase(database, '2026-08-01T00:00:00.000Z')
  return database
}

const insertCommandConflict = (database: DatabaseSync, commandId: string): void => {
  database
    .prepare('INSERT INTO workflows(id, runtime_sequence, created_at, updated_at) VALUES (?, 0, ?, ?)')
    .run('existing-workflow', '2026-08-01T00:00:00.000Z', '2026-08-01T00:00:00.000Z')
  database
    .prepare(
      `INSERT INTO generation_runs(
        id, workflow_id, node_id, media_kind, status, revision, submission_sequence,
        command_id, command_fingerprint, input_snapshot_json, configuration_snapshot_json,
        submitted_by, expected_node_revision, accepted_at, updated_at, completed_at
      ) VALUES (?, ?, ?, 'image', 'succeeded', 0, 0, ?, ?, '{}', '{}', 'recovery', 0, ?, ?, ?)`,
    )
    .run(
      'existing-run',
      'existing-workflow',
      'existing-node',
      commandId,
      'existing-command-fingerprint',
      '2026-08-01T00:00:00.000Z',
      '2026-08-01T00:00:00.000Z',
      '2026-08-01T00:00:00.000Z',
    )
}

const insertProviderBindingConflict = (database: DatabaseSync, providerTaskId: string): void => {
  insertCommandConflict(database, 'unrelated-command')
  database
    .prepare(
      `INSERT INTO provider_bindings(
        run_id, workflow_id, provider, account_scope, provider_task_id, bound_at
      ) VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run('existing-run', 'existing-workflow', 'hoodmagic', 'video-profile', providerTaskId, '2026-08-01T00:00:00.000Z')
}

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex')

afterEach(async () => {
  for (const directory of temporaryDirectories.splice(0)) {
    await rm(directory, { force: true, recursive: true })
  }
})

describe('legacy workflow-runs SQLite migration', () => {
  it('imports image and video snapshots with artifacts and command claims, without fabricating events', async () => {
    const root = await fixtureRoot()
    const sourceRoot = join(root, 'workflow-runs')
    const imagePath = await writeLegacyRun(sourceRoot, imageRun('workflow-a'))
    await writeLegacyRun(sourceRoot, videoRun('workflow-a'))
    const imageSource = await readFile(imagePath, 'utf8')
    const database = databaseFixture(root)
    try {
      const migration = await migrateLegacyWorkflowRuns(migrationInput(root, database))

      expect(migration?.report).toMatchObject({
        quarantinedWorkflows: 0,
        failedWorkflows: 0,
        totals: { runs: 2, artifacts: 2, events: 0, claims: 2 },
      })
      expect(await readFile(imagePath, 'utf8')).toBe(imageSource)
      expect(
        database
          .prepare('SELECT id, legacy_workflow_projection FROM generation_runs WHERE workflow_id = ? ORDER BY id')
          .all('workflow-a'),
      ).toEqual([
        { id: 'image-run-1', legacy_workflow_projection: 1 },
        { id: 'video-run-1', legacy_workflow_projection: 1 },
      ])
      expect(
        database.prepare('SELECT COUNT(*) AS count FROM artifacts WHERE workflow_id = ?').get('workflow-a'),
      ).toEqual({
        count: 2,
      })
      expect(
        database.prepare('SELECT COUNT(*) AS count FROM command_claims WHERE workflow_id = ?').get('workflow-a'),
      ).toEqual({
        count: 2,
      })
      expect(
        database.prepare('SELECT COUNT(*) AS count FROM run_events WHERE workflow_id = ?').get('workflow-a'),
      ).toEqual({
        count: 0,
      })
      expect(database.prepare('SELECT state FROM migration_workflow_journal').get()).toEqual({ state: 'verified' })
    } finally {
      database.close()
    }
  })

  it('is idempotent with a stable backup, journal, and report', async () => {
    const root = await fixtureRoot()
    const database = databaseFixture(root)
    try {
      await writeLegacyRun(join(root, 'workflow-runs'), imageRun('workflow-idempotent'))
      const first = await migrateLegacyWorkflowRuns(migrationInput(root, database))
      if (!first) throw new Error('Expected a legacy workflow-run migration.')
      const reportBefore = await readFile(first.reportPath, 'utf8')

      const repeated = await migrateLegacyWorkflowRuns(migrationInput(root, database))

      expect(repeated).toEqual(first)
      expect(await readFile(first.reportPath, 'utf8')).toBe(reportBefore)
      expect(database.prepare('SELECT COUNT(*) AS count FROM generation_runs').get()).toEqual({ count: 1 })
      expect(database.prepare('SELECT COUNT(*) AS count FROM migration_runs').get()).toEqual({ count: 1 })
    } finally {
      database.close()
    }
  })

  it('quarantines malformed records without leaving a partial workflow projection', async () => {
    const root = await fixtureRoot()
    const sourceRoot = join(root, 'workflow-runs')
    await writeLegacyRun(sourceRoot, imageRun('workflow-malformed', 'valid-run'))
    const malformedDirectory = join(sourceRoot, encodeURIComponent('workflow-malformed'))
    await writeFile(join(malformedDirectory, `${encodeURIComponent('bad-run')}.json`), '{ malformed', 'utf8')
    const database = databaseFixture(root)
    try {
      const migration = await migrateLegacyWorkflowRuns(migrationInput(root, database))

      expect(migration?.report).toMatchObject({ quarantinedWorkflows: 1, failedWorkflows: 0 })
      expect(
        database
          .prepare('SELECT COUNT(*) AS count FROM generation_runs WHERE workflow_id = ?')
          .get('workflow-malformed'),
      ).toEqual({
        count: 0,
      })
      expect(
        database
          .prepare('SELECT COUNT(*) AS count FROM command_claims WHERE workflow_id = ?')
          .get('workflow-malformed'),
      ).toEqual({
        count: 0,
      })
      expect(database.prepare('SELECT state FROM migration_workflow_journal').get()).toEqual({ state: 'quarantined' })
      expect(database.prepare('SELECT COUNT(*) AS count FROM migration_quarantine').get()).toEqual({ count: 1 })
    } finally {
      database.close()
    }
  })

  it('quarantines command conflicts rather than overwriting a present projection', async () => {
    const root = await fixtureRoot()
    const run = imageRun('workflow-conflict')
    await writeLegacyRun(join(root, 'workflow-runs'), run)
    const database = databaseFixture(root)
    try {
      insertCommandConflict(database, run.commandId)

      const migration = await migrateLegacyWorkflowRuns(migrationInput(root, database))

      expect(migration?.report.workflows).toEqual([
        expect.objectContaining({ state: 'quarantined', diagnosticCode: 'workflow_run_command_conflict' }),
      ])
      expect(
        database
          .prepare('SELECT COUNT(*) AS count FROM generation_runs WHERE workflow_id = ?')
          .get('workflow-conflict'),
      ).toEqual({
        count: 0,
      })
      expect(database.prepare('SELECT COUNT(*) AS count FROM migration_quarantine').get()).toEqual({ count: 1 })
    } finally {
      database.close()
    }
  })

  it('quarantines provider-binding conflicts discovered through the persisted routing snapshot', async () => {
    const root = await fixtureRoot()
    const run = videoRun('workflow-provider-conflict')
    await writeLegacyRun(join(root, 'workflow-runs'), run)
    const database = databaseFixture(root)
    try {
      insertProviderBindingConflict(database, run.taskId)

      const migration = await migrateLegacyWorkflowRuns(migrationInput(root, database))

      expect(migration?.report.workflows).toEqual([
        expect.objectContaining({ state: 'quarantined', diagnosticCode: 'workflow_run_provider_binding_conflict' }),
      ])
      expect(
        database
          .prepare('SELECT COUNT(*) AS count FROM generation_runs WHERE workflow_id = ?')
          .get('workflow-provider-conflict'),
      ).toEqual({
        count: 0,
      })
      expect(database.prepare('SELECT COUNT(*) AS count FROM migration_quarantine').get()).toEqual({ count: 1 })
    } finally {
      database.close()
    }
  })

  it('rejects completed migration report reuse outside its report root or with altered identity evidence', async () => {
    const root = await fixtureRoot()
    await writeLegacyRun(join(root, 'workflow-runs'), imageRun('workflow-report-proof'))
    const database = databaseFixture(root)
    try {
      const first = await migrateLegacyWorkflowRuns(migrationInput(root, database))
      if (!first) throw new Error('Expected a legacy workflow-run migration.')
      const report = JSON.parse(await readFile(first.reportPath, 'utf8')) as Record<string, unknown>
      const outsideReportPath = join(root, 'outside-report.json')
      const outsideContents = JSON.stringify(report)
      await writeFile(outsideReportPath, outsideContents, 'utf8')
      database
        .prepare('UPDATE migration_runs SET report_path = ?, report_sha256 = ? WHERE migration_id = ?')
        .run(outsideReportPath, sha256(outsideContents), first.report.migrationId)

      await expect(migrateLegacyWorkflowRuns(migrationInput(root, database))).rejects.toThrow(
        /migration root|identity/u,
      )

      const alteredContents = JSON.stringify({
        ...report,
        targetSchemaVersion: GENERATION_DATABASE_SCHEMA_VERSION + 1,
        sourceRootFingerprint: 'a'.repeat(64),
      })
      await writeFile(first.reportPath, alteredContents, 'utf8')
      database
        .prepare('UPDATE migration_runs SET report_path = ?, report_sha256 = ? WHERE migration_id = ?')
        .run(first.reportPath, sha256(alteredContents), first.report.migrationId)

      await expect(migrateLegacyWorkflowRuns(migrationInput(root, database))).rejects.toThrow(/identity/u)
    } finally {
      database.close()
    }
  })

  it('keeps snapshot-only active legacy projections out of durable recovery', async () => {
    const root = await fixtureRoot()
    await writeLegacyRun(join(root, 'workflow-runs'), imageRun('workflow-active', 'active-run', 'queued'))
    const database = databaseFixture(root)
    try {
      await migrateLegacyWorkflowRuns(migrationInput(root, database))
    } finally {
      database.close()
    }
    const repository = new SqliteGenerationRepository(join(root, 'generation.db'))
    try {
      expect(await repository.listActiveRunReferences()).toEqual([])
    } finally {
      await repository.close()
    }
  })
})
