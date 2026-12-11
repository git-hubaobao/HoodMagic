import { createHash } from 'node:crypto'
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'

import type { MutableGenerationState } from '../../JsonGenerationState'
import { GENERATION_DATABASE_SCHEMA_VERSION, openGenerationDatabase } from '../SqliteGenerationSchema'
import {
  activateSqliteGenerationCutover,
  assertLegacyBackupReadOnly,
  compareLegacyBackupWithSqlite,
  migrateLegacyGenerationBackup,
  prepareLegacyGenerationBackup,
  reactivateSqliteGenerationCutover,
  recoverGenerationStorePointer,
  rollbackSqliteGenerationCutover,
  scrubMigrationSecrets,
} from './LegacyGenerationMigration'
import { insertWorkflowState, verifyImportedWorkflow, workflowCounts } from './LegacyMigrationSqliteImport'

const temporaryDirectories: string[] = []
const artifactBytes = Buffer.from('hoodmagic-migration-artifact')
const artifactSha256 = createHash('sha256').update(artifactBytes).digest('hex')
const testTemporaryRoot = resolve(process.cwd(), '..', '..', 'tmp')

const fixtureRoot = async (): Promise<string> => {
  await mkdir(testTemporaryRoot, { recursive: true })
  const directory = await mkdtemp(join(testTemporaryRoot, 'hoodmagic-generation-migration-'))
  temporaryDirectories.push(directory)
  await writeFile(join(directory, 'artifact.bin'), artifactBytes)
  return directory
}

const artifactResolver =
  (root: string): (() => string) =>
  () =>
    join(root, 'artifact.bin')

const databaseFixture = (directory: string): { database: DatabaseSync; path: string } => {
  const path = join(directory, 'generation.db')
  const database = new DatabaseSync(path)
  openGenerationDatabase(database, '2026-07-30T00:00:00.000Z')
  return { database, path }
}

const generationState = (
  workflowId = 'workflow-1',
  overrides: Partial<MutableGenerationState> = {},
): MutableGenerationState => ({
  version: 3,
  runs: [
    {
      id: 'run-1',
      commandId: 'command-1',
      commandFingerprint: '{"command":"one"}',
      workflowId,
      nodeId: 'node-1',
      mediaKind: 'image',
      status: 'accepted',
      revision: 0,
      submissionSequence: 1,
      inputSnapshot: { prompt: 'draw a moon' },
      configurationSnapshot: { model: 'image-model-1' },
      submittedBy: 'user',
      expectedNodeRevision: 2,
      artifactIds: [],
      providerBinding: {
        provider: 'provider-a',
        accountScope: 'account-a',
        providerTaskId: 'task-a',
        boundAt: '2026-07-30T00:00:01.000Z',
      },
      acceptedAt: '2026-07-30T00:00:00.000Z',
      updatedAt: '2026-07-30T00:00:01.000Z',
    },
  ],
  artifacts: [
    {
      id: 'artifact-1',
      runId: 'run-1',
      workflowId,
      nodeId: 'node-1',
      mediaKind: 'image',
      role: 'preview',
      outputIndex: 0,
      isPrimary: true,
      availability: 'available',
      locator: { kind: 'controlled_local', url: 'hoodmagic-media://image/artifact-1' },
      contentIdentity: `sha256:${artifactSha256}`,
      metadata: { width: 1024, height: 1024, sizeBytes: artifactBytes.byteLength },
      createdAt: '2026-07-30T00:00:01.000Z',
      remoteAssetLinks: [
        {
          targetKey: 'public-preview',
          targetKind: 'public_url',
          contentHash: 'a'.repeat(64),
          status: 'pending',
          createState: 'not_started',
          revision: 0,
          storage: {
            vendor: 'oss',
            accountScope: 'account-a',
            bucket: 'media',
            objectKey: 'artifact-1.png',
          },
          updatedAt: '2026-07-30T00:00:01.000Z',
        },
      ],
    },
  ],
  selections: [
    {
      id: 'selection-1',
      workflowId,
      nodeId: 'node-2',
      policy: 'auto_latest_success',
      availability: 'none',
      revision: 0,
      hasNewerVersion: false,
      updatedAt: '2026-07-30T00:00:01.000Z',
    },
  ],
  events: [
    {
      eventId: 'event-1',
      workflowId,
      nodeId: 'node-1',
      runId: 'run-1',
      type: 'run.accepted',
      revision: 0,
      occurredAt: '2026-07-30T00:00:00.000Z',
      correlationId: 'command-1',
      payload: {},
      workflowSequence: 1,
      runSequence: 1,
      persistedAt: '2026-07-30T00:00:00.000Z',
    },
  ],
  claims: [
    {
      commandId: 'command-1',
      fingerprint: '{"command":"one"}',
      runId: 'run-1',
      claimedAt: '2026-07-30T00:00:00.000Z',
    },
  ],
  leases: [
    {
      runId: 'run-1',
      workflowId,
      ownerId: 'runtime-a',
      acquiredAt: '2026-07-30T00:00:01.000Z',
      renewedAt: '2026-07-30T00:00:01.000Z',
      expiresAt: '2026-07-30T00:05:01.000Z',
      fencingToken: 1,
    },
  ],
  providerTaskRoutingSnapshots: [],
  ...overrides,
})

const writeLegacyState = async (sourceRoot: string, workflowId: string, state: unknown): Promise<string> => {
  await mkdir(sourceRoot, { recursive: true })
  const path = join(sourceRoot, `${encodeURIComponent(workflowId)}.json`)
  await writeFile(path, JSON.stringify(state, null, 2), 'utf8')
  return path
}

const fixedClock = (): (() => string) => {
  let sequence = 0
  return () => `2026-07-30T00:00:${String(sequence++).padStart(2, '0')}.000Z`
}

afterEach(async () => {
  for (const directory of temporaryDirectories.splice(0)) {
    await rm(directory, { force: true, recursive: true })
  }
})

describe('legacy JSON generation migration', () => {
  it('creates and verifies a content-addressed read-only backup without modifying the legacy source', async () => {
    const root = await fixtureRoot()
    const sourceRoot = join(root, 'legacy', 'generation-v2')
    const sourcePath = await writeLegacyState(sourceRoot, 'workflow/one', generationState('workflow/one'))
    const sourceBefore = await readFile(sourcePath, 'utf8')

    const backup = await prepareLegacyGenerationBackup({
      sourceRoot,
      backupParent: join(root, 'backups'),
      targetSchemaVersion: GENERATION_DATABASE_SCHEMA_VERSION,
      now: fixedClock(),
    })
    const repeated = await prepareLegacyGenerationBackup({
      sourceRoot,
      backupParent: join(root, 'backups'),
      targetSchemaVersion: GENERATION_DATABASE_SCHEMA_VERSION,
      now: fixedClock(),
    })

    expect(repeated.migrationId).toBe(backup.migrationId)
    expect(repeated.manifestSha256).toBe(backup.manifestSha256)
    expect(backup.manifest.entries).toHaveLength(1)
    expect(backup.manifest.entries[0]?.sha256).toMatch(/^[a-f0-9]{64}$/u)
    await expect(assertLegacyBackupReadOnly(backup)).resolves.toBeUndefined()
    expect(await readFile(sourcePath, 'utf8')).toBe(sourceBefore)
  })

  it('concurrently publishes one immutable empty backup without fabricating legacy workflows', async () => {
    const root = await fixtureRoot()
    const sourceRoot = join(root, 'legacy', 'generation-v2')
    const backupParent = join(root, 'backups')
    await mkdir(sourceRoot, { recursive: true })

    const backups = await Promise.all(
      Array.from({ length: 8 }, () =>
        prepareLegacyGenerationBackup({
          sourceRoot,
          backupParent,
          targetSchemaVersion: GENERATION_DATABASE_SCHEMA_VERSION,
          now: () => '2026-07-30T00:00:00.000Z',
        }),
      ),
    )

    const first = backups[0]
    if (!first) throw new Error('Concurrent legacy backup preparation returned no result.')
    expect(new Set(backups.map((backup) => backup.migrationId))).toEqual(new Set([first.migrationId]))
    expect(backups.every((backup) => backup.manifestSha256 === first.manifestSha256)).toBe(true)
    expect(first.manifest.entries).toEqual([])
    await Promise.all(backups.map((backup) => expect(assertLegacyBackupReadOnly(backup)).resolves.toBeUndefined()))
    expect(await readdir(sourceRoot)).toEqual([])
    expect(await readdir(join(first.backupRoot, 'generation-v2'))).toEqual([])
    expect(await readdir(backupParent)).toEqual([first.migrationId])
  })

  it('publishes an empty backup when a Windows-safe final path leaves no room for a descriptive staging name', async () => {
    const root = await fixtureRoot()
    const sourceRoot = join(root, 'legacy', 'generation-v2')
    const targetBackupParentLength = 188
    const suffixLength = targetBackupParentLength - root.length - 1
    if (suffixLength < 1) throw new Error('Legacy backup path-length fixture root is unexpectedly long.')
    const backupParent = join(root, 'x'.repeat(suffixLength))
    await mkdir(sourceRoot, { recursive: true })

    const backup = await prepareLegacyGenerationBackup({
      sourceRoot,
      backupParent,
      targetSchemaVersion: GENERATION_DATABASE_SCHEMA_VERSION,
      now: () => '2026-07-30T00:00:00.000Z',
    })

    expect(backupParent.length).toBe(targetBackupParentLength)
    expect(backup.manifest.entries).toEqual([])
    expect(await readdir(backupParent)).toEqual([backup.migrationId])
    await expect(assertLegacyBackupReadOnly(backup)).resolves.toBeUndefined()
  })

  it('imports each workflow transactionally, verifies invariants, shadow-compares, and activates cutover', async () => {
    const root = await fixtureRoot()
    const sourceRoot = join(root, 'legacy', 'generation-v2')
    await writeLegacyState(sourceRoot, 'workflow-1', generationState())
    const backup = await prepareLegacyGenerationBackup({
      sourceRoot,
      backupParent: join(root, 'backups'),
      targetSchemaVersion: GENERATION_DATABASE_SCHEMA_VERSION,
      now: fixedClock(),
    })
    const { database, path: databasePath } = databaseFixture(root)
    try {
      const migration = await migrateLegacyGenerationBackup({
        database,
        backup,
        migrationRoot: join(root, 'migration'),
        resolveControlledArtifactPath: artifactResolver(root),
        now: fixedClock(),
      })
      expect(migration.report).toMatchObject({
        quarantinedWorkflows: 0,
        failedWorkflows: 0,
        totals: {
          runs: 1,
          artifacts: 1,
          selections: 1,
          events: 1,
          claims: 1,
          bindings: 1,
          links: 1,
          leases: 1,
        },
      })
      expect(database.prepare('SELECT state FROM migration_workflow_journal').get()).toEqual({ state: 'verified' })

      const comparisons = await compareLegacyBackupWithSqlite({
        database,
        backup,
        legacySourceRoot: sourceRoot,
        resolveControlledArtifactPath: artifactResolver(root),
      })
      expect(comparisons).toEqual([expect.objectContaining({ workflowId: 'workflow-1', matches: true })])
      const pointerPath = join(root, 'generation-store.json')
      const changed = generationState()
      await writeLegacyState(sourceRoot, 'workflow-1', {
        ...changed,
        runs: changed.runs.map((run) => ({ ...run, updatedAt: '2026-07-30T00:09:00.000Z' })),
      })
      await expect(
        activateSqliteGenerationCutover({
          database,
          databasePath,
          pointerPath,
          legacySourceRoot: sourceRoot,
          backup,
          migration,
          comparisons,
          resolveControlledArtifactPath: artifactResolver(root),
          withLegacyWriteBarrier: async (operation) => operation(),
          now: () => '2026-07-30T00:10:00.000Z',
        }),
      ).rejects.toThrow(/legacy_changed_after_backup/u)
      await writeLegacyState(sourceRoot, 'workflow-1', generationState())
      const pointer = await activateSqliteGenerationCutover({
        database,
        databasePath,
        pointerPath,
        legacySourceRoot: sourceRoot,
        backup,
        migration,
        comparisons,
        resolveControlledArtifactPath: artifactResolver(root),
        withLegacyWriteBarrier: async (operation) => operation(),
        now: () => '2026-07-30T00:10:00.000Z',
      })
      expect(pointer.store).toBe('sqlite')
      expect(JSON.parse(await readFile(pointerPath, 'utf8'))).toEqual(pointer)
      expect(database.prepare('SELECT state, cutover_pointer FROM migration_runs').get()).toEqual({
        state: 'ready',
        cutover_pointer: pointerPath,
      })

      const repeated = await migrateLegacyGenerationBackup({
        database,
        backup,
        migrationRoot: join(root, 'migration'),
        resolveControlledArtifactPath: artifactResolver(root),
        now: fixedClock(),
      })
      expect(repeated.report.failedWorkflows).toBe(0)
      expect(database.prepare('SELECT COUNT(*) AS count FROM generation_runs').get()).toEqual({ count: 1 })
      expect(database.prepare('SELECT state FROM migration_runs').get()).toEqual({ state: 'ready' })
    } finally {
      database.close()
    }
  })

  it('imports historical multiple terminal events with one latest terminal guard', async () => {
    const root = await fixtureRoot()
    const { database } = databaseFixture(root)
    try {
      const initial = generationState('workflow-terminal-history')
      const initialEvent = initial.events[0]
      if (!initialEvent) throw new Error('Expected the default generation state fixture to include an event.')
      const state = generationState('workflow-terminal-history', {
        events: [
          {
            ...initialEvent,
            eventId: 'event-accepted',
            workflowSequence: 1,
            runSequence: 1,
            type: 'run.accepted',
            occurredAt: '2026-07-30T00:00:00.000Z',
            persistedAt: '2026-07-30T00:00:00.000Z',
          },
          {
            ...initialEvent,
            eventId: 'event-failed',
            workflowSequence: 2,
            runSequence: 2,
            type: 'run.failed',
            occurredAt: '2026-07-30T00:00:01.000Z',
            persistedAt: '2026-07-30T00:00:01.000Z',
          },
          {
            ...initialEvent,
            eventId: 'event-succeeded',
            workflowSequence: 3,
            runSequence: 3,
            type: 'run.succeeded',
            occurredAt: '2026-07-30T00:00:02.000Z',
            persistedAt: '2026-07-30T00:00:02.000Z',
          },
        ],
      })

      expect(() => insertWorkflowState(database, 'workflow-terminal-history', state)).not.toThrow()
      expect(database.prepare('SELECT COUNT(*) AS count FROM run_events').get()).toEqual({ count: 2 })
      expect(database.prepare('SELECT event_id FROM run_event_archive').all()).toEqual([{ event_id: 'event-failed' }])
      expect(database.prepare('SELECT COUNT(*) AS count FROM run_event_identities').get()).toEqual({ count: 3 })
      expect(database.prepare('SELECT run_id, event_id, type FROM run_terminal_event_guards').all()).toEqual([
        { run_id: 'run-1', event_id: 'event-succeeded', type: 'run.succeeded' },
      ])
      expect(() => verifyImportedWorkflow(database, 'workflow-terminal-history', workflowCounts(state))).not.toThrow()
    } finally {
      database.close()
    }
  })

  it('quarantines an invalid workflow using a secret-scrubbed restricted copy and blocks cutover', async () => {
    const root = await fixtureRoot()
    const sourceRoot = join(root, 'legacy', 'generation-v2')
    await writeLegacyState(sourceRoot, 'broken', {
      version: 2,
      apiKey: 'should-not-survive',
      authorization: 'Bearer top-secret',
      sourceUrl: 'https://user:password@example.test/file?signature=secret#fragment',
      runs: 'invalid',
    })
    const backup = await prepareLegacyGenerationBackup({
      sourceRoot,
      backupParent: join(root, 'backups'),
      targetSchemaVersion: GENERATION_DATABASE_SCHEMA_VERSION,
      now: fixedClock(),
    })
    const { database } = databaseFixture(root)
    try {
      const migration = await migrateLegacyGenerationBackup({
        database,
        backup,
        migrationRoot: join(root, 'migration'),
        resolveControlledArtifactPath: artifactResolver(root),
        now: fixedClock(),
      })
      expect(migration.report).toMatchObject({ quarantinedWorkflows: 1, failedWorkflows: 0 })
      const result = migration.report.workflows[0]
      expect(result?.state).toBe('quarantined')
      const quarantinePath = join(
        root,
        'migration',
        'quarantine',
        backup.migrationId,
        result?.quarantineRelativePath ?? '',
      )
      const quarantine = await readFile(quarantinePath, 'utf8')
      expect(quarantine).not.toContain('should-not-survive')
      expect(quarantine).not.toContain('top-secret')
      expect(quarantine).not.toContain('signature=secret')
      expect(quarantine).not.toContain('user:password')
      expect(quarantine).not.toContain('apiKey')
      expect(quarantine).not.toContain('authorization')
      expect(quarantine).not.toContain('sourceUrl')
      expect(JSON.parse(quarantine)).toMatchObject({
        format: 'hoodmagic-generation-quarantine-v1',
        entityKind: 'workflow_state',
      })

      await expect(
        compareLegacyBackupWithSqlite({
          database,
          backup,
          legacySourceRoot: sourceRoot,
          resolveControlledArtifactPath: artifactResolver(root),
        }),
      ).rejects.toThrow(/failed, quarantined/u)
    } finally {
      database.close()
    }
  })

  it('rolls back a failed workflow import, records failure, and does not hard-code success', async () => {
    const root = await fixtureRoot()
    const sourceRoot = join(root, 'legacy', 'generation-v2')
    const first = generationState()
    const firstRun = first.runs[0]
    if (!firstRun) throw new Error('Expected a run fixture.')
    const conflicting = {
      ...firstRun,
      id: 'run-2',
      commandId: 'command-2',
      commandFingerprint: '{"command":"two"}',
      submissionSequence: 2,
    }
    await writeLegacyState(
      sourceRoot,
      'workflow-1',
      generationState('workflow-1', {
        runs: [firstRun, conflicting],
        artifacts: [],
        selections: [],
        events: [],
        claims: [],
        leases: [],
      }),
    )
    const backup = await prepareLegacyGenerationBackup({
      sourceRoot,
      backupParent: join(root, 'backups'),
      targetSchemaVersion: GENERATION_DATABASE_SCHEMA_VERSION,
      now: fixedClock(),
    })
    const { database } = databaseFixture(root)
    try {
      const migration = await migrateLegacyGenerationBackup({
        database,
        backup,
        migrationRoot: join(root, 'migration'),
        resolveControlledArtifactPath: artifactResolver(root),
        now: fixedClock(),
      })
      expect(migration.report.failedWorkflows).toBe(1)
      expect(database.prepare('SELECT COUNT(*) AS count FROM workflows').get()).toEqual({ count: 0 })
      expect(database.prepare('SELECT COUNT(*) AS count FROM generation_runs').get()).toEqual({ count: 0 })
      expect(database.prepare('SELECT state FROM migration_workflow_journal').get()).toEqual({ state: 'failed' })
      expect(database.prepare('SELECT state FROM migration_runs').get()).toEqual({ state: 'failed' })
    } finally {
      database.close()
    }
  })

  it('preserves additive graph and retry snapshot fields through shadow comparison', async () => {
    const root = await fixtureRoot()
    const sourceRoot = join(root, 'legacy', 'generation-v2')
    const state = generationState()
    const run = state.runs[0]
    if (!run) throw new Error('Expected a run fixture.')
    await writeLegacyState(sourceRoot, 'workflow-1', {
      ...state,
      runs: [
        {
          ...run,
          graphSnapshot: { workflowRevision: 9 },
          retryMode: 'same_snapshot',
          retrySourceRunId: 'run-source',
        },
      ],
    })
    const backup = await prepareLegacyGenerationBackup({
      sourceRoot,
      backupParent: join(root, 'backups'),
      targetSchemaVersion: GENERATION_DATABASE_SCHEMA_VERSION,
      now: fixedClock(),
    })
    const { database } = databaseFixture(root)
    try {
      const migration = await migrateLegacyGenerationBackup({
        database,
        backup,
        migrationRoot: join(root, 'migration'),
        resolveControlledArtifactPath: artifactResolver(root),
        now: fixedClock(),
      })
      expect(migration.report.failedWorkflows).toBe(0)
      expect(
        database.prepare('SELECT graph_snapshot_json, retry_mode, retry_source_run_id FROM generation_runs').get(),
      ).toEqual({
        graph_snapshot_json: '{"workflowRevision":9}',
        retry_mode: 'same_snapshot',
        retry_source_run_id: 'run-source',
      })
      await expect(
        compareLegacyBackupWithSqlite({
          database,
          backup,
          legacySourceRoot: sourceRoot,
          resolveControlledArtifactPath: artifactResolver(root),
        }),
      ).resolves.toEqual([expect.objectContaining({ workflowId: 'workflow-1', matches: true })])
    } finally {
      database.close()
    }
  })

  it('never promotes a failed migration even when a pre-existing workflow has an identical projection', async () => {
    const root = await fixtureRoot()
    const sourceRoot = join(root, 'legacy', 'generation-v2')
    const sourcePath = await writeLegacyState(sourceRoot, 'workflow-1', generationState())
    const firstBackup = await prepareLegacyGenerationBackup({
      sourceRoot,
      backupParent: join(root, 'backups'),
      targetSchemaVersion: GENERATION_DATABASE_SCHEMA_VERSION,
      now: fixedClock(),
    })
    const { database } = databaseFixture(root)
    try {
      await migrateLegacyGenerationBackup({
        database,
        backup: firstBackup,
        migrationRoot: join(root, 'migration'),
        resolveControlledArtifactPath: artifactResolver(root),
        now: fixedClock(),
      })
      database.exec('DELETE FROM migration_workflow_journal; DELETE FROM migration_runs;')
      await writeFile(sourcePath, JSON.stringify(generationState()), 'utf8')
      const secondBackup = await prepareLegacyGenerationBackup({
        sourceRoot,
        backupParent: join(root, 'backups'),
        targetSchemaVersion: GENERATION_DATABASE_SCHEMA_VERSION,
        now: fixedClock(),
      })
      const failed = await migrateLegacyGenerationBackup({
        database,
        backup: secondBackup,
        migrationRoot: join(root, 'migration'),
        resolveControlledArtifactPath: artifactResolver(root),
        now: fixedClock(),
      })
      expect(failed.report.failedWorkflows).toBe(1)
      await expect(
        compareLegacyBackupWithSqlite({
          database,
          backup: secondBackup,
          legacySourceRoot: sourceRoot,
          resolveControlledArtifactPath: artifactResolver(root),
        }),
      ).rejects.toThrow(/not eligible|failed, quarantined|not all verified/u)
      expect(database.prepare('SELECT state FROM migration_runs').get()).toEqual({ state: 'failed' })
    } finally {
      database.close()
    }
  })

  it('imports unaffected records while quarantining one malformed selection without leaking its contents', async () => {
    const root = await fixtureRoot()
    const sourceRoot = join(root, 'legacy', 'generation-v2')
    const state = generationState()
    await writeLegacyState(sourceRoot, 'workflow-1', {
      ...state,
      selections: [
        ...state.selections,
        {
          id: 'selection-secret-value',
          workflowId: 'workflow-1',
          nodeId: 'node-malformed',
          policy: 'auto_latest_success',
          availability: 'none',
          revision: -1,
          hasNewerVersion: false,
          updatedAt: '2026-07-30T00:00:01.000Z',
          providerDebug: 'Authorization: Basic dXNlcjpwYXNz',
        },
      ],
    })
    const backup = await prepareLegacyGenerationBackup({
      sourceRoot,
      backupParent: join(root, 'backups'),
      targetSchemaVersion: GENERATION_DATABASE_SCHEMA_VERSION,
      now: fixedClock(),
    })
    const { database } = databaseFixture(root)
    try {
      const migration = await migrateLegacyGenerationBackup({
        database,
        backup,
        migrationRoot: join(root, 'migration'),
        resolveControlledArtifactPath: artifactResolver(root),
        now: fixedClock(),
      })
      expect(migration.report).toMatchObject({
        quarantinedWorkflows: 1,
        failedWorkflows: 0,
        totals: { runs: 1, artifacts: 1, selections: 1, events: 1 },
      })
      expect(database.prepare('SELECT state FROM migration_workflow_journal').get()).toEqual({
        state: 'quarantined',
      })
      expect(database.prepare('SELECT COUNT(*) AS count FROM generation_runs').get()).toEqual({ count: 1 })
      const quarantinePath = join(
        root,
        'migration',
        'quarantine',
        backup.migrationId,
        migration.report.workflows[0]?.quarantineRelativePath ?? '',
      )
      const quarantine = await readFile(quarantinePath, 'utf8')
      expect(quarantine).not.toContain('selection-secret-value')
      expect(quarantine).not.toContain('dXNlcjpwYXNz')
    } finally {
      database.close()
    }
  })

  it('quarantines an unverifiable local artifact and removes its active selection instead of inventing identity', async () => {
    const root = await fixtureRoot()
    const sourceRoot = join(root, 'legacy', 'generation-v2')
    const state = generationState()
    await writeLegacyState(sourceRoot, 'workflow-1', {
      ...state,
      artifacts: state.artifacts.map((artifact) => ({ ...artifact, contentIdentity: `sha256:${'0'.repeat(64)}` })),
      selections: state.selections.map((selection) => ({
        ...selection,
        availability: 'available',
        runId: 'run-1',
        artifactId: 'artifact-1',
        submissionSequence: 1,
        acceptedAt: '2026-07-30T00:00:00.000Z',
      })),
    })
    const backup = await prepareLegacyGenerationBackup({
      sourceRoot,
      backupParent: join(root, 'backups'),
      targetSchemaVersion: GENERATION_DATABASE_SCHEMA_VERSION,
      now: fixedClock(),
    })
    const { database } = databaseFixture(root)
    try {
      const migration = await migrateLegacyGenerationBackup({
        database,
        backup,
        migrationRoot: join(root, 'migration'),
        resolveControlledArtifactPath: artifactResolver(root),
        now: fixedClock(),
      })
      expect(migration.report.quarantinedWorkflows).toBe(1)
      expect(database.prepare('SELECT COUNT(*) AS count FROM generation_runs').get()).toEqual({ count: 0 })
      expect(database.prepare('SELECT COUNT(*) AS count FROM artifacts').get()).toEqual({ count: 0 })
      expect(database.prepare('SELECT COUNT(*) AS count FROM selections').get()).toEqual({ count: 0 })
    } finally {
      database.close()
    }
  })

  it('rejects a forged manifest migration identity and a target schema that differs from the database', async () => {
    const root = await fixtureRoot()
    const sourceRoot = join(root, 'legacy', 'generation-v2')
    await writeLegacyState(sourceRoot, 'workflow-1', generationState())
    const backup = await prepareLegacyGenerationBackup({
      sourceRoot,
      backupParent: join(root, 'backups'),
      targetSchemaVersion: GENERATION_DATABASE_SCHEMA_VERSION,
      now: fixedClock(),
    })
    const manifest = JSON.parse(await readFile(backup.manifestPath, 'utf8')) as Record<string, unknown>
    await chmod(backup.manifestPath, 0o600)
    await writeFile(backup.manifestPath, JSON.stringify({ ...manifest, migrationId: '../../outside' }), 'utf8')
    await chmod(backup.manifestPath, 0o400)
    await expect(
      prepareLegacyGenerationBackup({
        sourceRoot,
        backupParent: join(root, 'backups'),
        targetSchemaVersion: GENERATION_DATABASE_SCHEMA_VERSION,
      }),
    ).rejects.toThrow(/identity|conflicts/u)

    const schemaTwoBackup = await prepareLegacyGenerationBackup({
      sourceRoot,
      backupParent: join(root, 'schema-two-backups'),
      targetSchemaVersion: GENERATION_DATABASE_SCHEMA_VERSION + 1,
      now: fixedClock(),
    })
    const { database } = databaseFixture(root)
    try {
      await expect(
        migrateLegacyGenerationBackup({
          database,
          backup: schemaTwoBackup,
          migrationRoot: join(root, 'schema-two-migration'),
          resolveControlledArtifactPath: artifactResolver(root),
        }),
      ).rejects.toThrow(/does not match database schema/u)
    } finally {
      database.close()
    }
  })

  it('recovers a failed pointer publication and rolls back to the immutable backup without deleting SQLite data', async () => {
    const root = await fixtureRoot()
    const sourceRoot = join(root, 'legacy', 'generation-v2')
    await writeLegacyState(sourceRoot, 'workflow-1', generationState())
    const backup = await prepareLegacyGenerationBackup({
      sourceRoot,
      backupParent: join(root, 'backups'),
      targetSchemaVersion: GENERATION_DATABASE_SCHEMA_VERSION,
      now: fixedClock(),
    })
    const { database, path: databasePath } = databaseFixture(root)
    const pointerPath = join(root, 'generation-store.json')
    try {
      const migration = await migrateLegacyGenerationBackup({
        database,
        backup,
        migrationRoot: join(root, 'migration'),
        resolveControlledArtifactPath: artifactResolver(root),
        now: fixedClock(),
      })
      const comparisons = await compareLegacyBackupWithSqlite({
        database,
        backup,
        legacySourceRoot: sourceRoot,
        resolveControlledArtifactPath: artifactResolver(root),
      })
      let publicationFaultArmed = true
      await expect(
        activateSqliteGenerationCutover({
          database,
          databasePath,
          pointerPath,
          legacySourceRoot: sourceRoot,
          backup,
          migration,
          comparisons,
          resolveControlledArtifactPath: async () => {
            if (publicationFaultArmed) {
              publicationFaultArmed = false
              await mkdir(pointerPath)
            }
            return join(root, 'artifact.bin')
          },
          withLegacyWriteBarrier: async (operation) => operation(),
        }),
      ).rejects.toThrow()
      expect(database.prepare('SELECT state FROM migration_runs').get()).toEqual({ state: 'ready' })
      await rm(pointerPath, { recursive: true })
      const recovered = await recoverGenerationStorePointer({
        database,
        pointerPath,
        migrationId: backup.migrationId,
      })
      expect(recovered?.store).toBe('sqlite')

      await expect(
        rollbackSqliteGenerationCutover({
          database,
          databasePath,
          pointerPath,
          backup,
          migration: {
            ...migration,
            reportSha256: 'f'.repeat(64),
          },
          withSqliteWriteBarrier: async (operation) => operation(),
        }),
      ).rejects.toThrow(/report hash/u)
      expect(database.prepare('SELECT state FROM migration_runs').get()).toEqual({ state: 'ready' })

      const rollback = await rollbackSqliteGenerationCutover({
        database,
        databasePath,
        pointerPath,
        backup,
        migration,
        withSqliteWriteBarrier: async (operation) => operation(),
      })
      expect(rollback).toMatchObject({
        store: 'legacy_with_sqlite_projection',
        sqliteProjection: { readOnly: true },
      })
      expect(database.prepare('SELECT state FROM migration_runs').get()).toEqual({ state: 'rolled_back' })
      expect(database.prepare('SELECT COUNT(*) AS count FROM generation_runs').get()).toEqual({ count: 1 })
      expect(JSON.parse(await readFile(pointerPath, 'utf8'))).toEqual(rollback)

      const reactivated = await reactivateSqliteGenerationCutover({
        database,
        pointerPath,
        migrationId: backup.migrationId,
        withLegacyWriteBarrier: async (operation) => operation(),
      })
      expect(reactivated).toMatchObject({
        store: 'sqlite',
        databasePath,
      })
      expect(database.prepare('SELECT state FROM migration_runs').get()).toEqual({ state: 'ready' })
      expect(database.prepare('SELECT COUNT(*) AS count FROM generation_runs').get()).toEqual({ count: 1 })
      expect(JSON.parse(await readFile(pointerPath, 'utf8'))).toEqual(reactivated)
    } finally {
      database.close()
    }
  })
})

describe('migration secret scrubber', () => {
  it('redacts secret-shaped keys, bearer values, URL credentials, query, and fragment data', () => {
    expect(
      scrubMigrationSecrets({
        apiToken: 'token-value',
        nested: {
          authorization: 'Bearer secret',
          url: 'https://user:pass@example.test/path?signature=secret#fragment',
          note: 'provider returned sk-abcdefghijklmnop',
        },
      }),
    ).toEqual({
      apiToken: '[REDACTED]',
      nested: {
        authorization: '[REDACTED]',
        url: 'https://example.test/path',
        note: 'provider returned [REDACTED]',
      },
    })
  })

  it('redacts embedded signed URLs and Basic authorization values in diagnostic text', () => {
    expect(
      scrubMigrationSecrets({
        note: 'failed at https://user:pass@example.test/file?signature=secret#fragment',
        auth: 'Authorization: Basic dXNlcjpwYXNz',
      }),
    ).toEqual({
      note: 'failed at https://example.test/file',
      auth: 'Authorization: Basic [REDACTED]',
    })
  })
})
