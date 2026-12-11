import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { createAcceptedGenerationRun, type GenerationArtifact, type GenerationRun } from '@hoodmagic/generation-core'
import { afterEach, describe, expect, it } from 'vitest'

import { SqliteGenerationRepository } from './SqliteGenerationRepository'
import { GENERATION_DATABASE_APPLICATION_ID, GENERATION_DATABASE_SCHEMA_VERSION } from './SqliteGenerationSchema'

const directories: string[] = []
const repositories: SqliteGenerationRepository[] = []

afterEach(async () => {
  await Promise.allSettled(repositories.splice(0).map((repository) => repository.close()))
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const fixture = async (): Promise<{
  directory: string
  databasePath: string
  repository: SqliteGenerationRepository
  run: GenerationRun
  artifact: GenerationArtifact
}> => {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-generation-maintenance-'))
  directories.push(directory)
  const databasePath = join(directory, 'generation.db')
  const repository = new SqliteGenerationRepository(databasePath, {
    now: () => '2026-07-31T00:00:00.000Z',
  })
  repositories.push(repository)
  const run = createAcceptedGenerationRun(
    {
      type: 'start_generation',
      commandId: 'command-maintenance',
      workflowId: 'workflow-maintenance',
      nodeId: 'node-maintenance',
      mediaKind: 'video',
      inputSnapshot: { prompt: 'maintenance' },
      configurationSnapshot: { model: 'video-model' },
      submittedBy: 'user',
      expectedNodeRevision: 1,
    },
    1,
    {
      clock: { now: () => '2026-07-31T00:00:00.000Z' },
      ids: { nextId: () => 'run-maintenance' },
    },
  )
  const artifact: GenerationArtifact = {
    id: 'artifact-maintenance',
    runId: run.id,
    workflowId: run.workflowId,
    nodeId: run.nodeId,
    mediaKind: run.mediaKind,
    role: 'video',
    outputIndex: 0,
    isPrimary: true,
    availability: 'available',
    locator: { kind: 'controlled_local', url: 'hoodmagic-media://video/artifact-maintenance' },
    contentIdentity: 'sha256:maintenance',
    metadata: { mimeType: 'video/mp4' },
    createdAt: '2026-07-31T00:00:01.000Z',
    remoteAssetLinks: [],
  }
  await repository.transact(run.workflowId, async (unitOfWork) => {
    await unitOfWork.insertRun(run)
    await unitOfWork.putArtifacts([artifact])
  })
  return { directory, databasePath, repository, run, artifact }
}

describe('B13 generation storage maintenance', () => {
  it('journals cross-resource materialization with idempotency, CAS and retry recovery', async () => {
    const { repository, run, artifact } = await fixture()
    const started = await repository.recordMaterializationStart({
      operationId: 'materialization-1',
      workflowId: run.workflowId,
      runId: run.id,
      nodeId: run.nodeId,
      operation: 'promote_local_artifact',
      occurredAt: '2026-07-31T00:01:00.000Z',
    })
    expect(started).toMatchObject({ state: 'pending', attempts: 1 })
    await expect(
      repository.recordMaterializationStart({
        operationId: 'materialization-1',
        workflowId: run.workflowId,
        runId: run.id,
        nodeId: run.nodeId,
        operation: 'promote_local_artifact',
        occurredAt: '2026-07-31T00:01:30.000Z',
      }),
    ).resolves.toEqual(started)

    const failed = await repository.transitionMaterialization({
      operationId: started.operationId,
      expectedState: 'pending',
      state: 'failed',
      occurredAt: '2026-07-31T00:02:00.000Z',
      lastErrorCode: 'disk_full',
    })
    expect(failed).toMatchObject({ state: 'failed', attempts: 1, lastErrorCode: 'disk_full' })
    await expect(repository.listIncompleteMaterializations()).resolves.toEqual([failed])

    const retried = await repository.transitionMaterialization({
      operationId: started.operationId,
      expectedState: 'failed',
      state: 'pending',
      occurredAt: '2026-07-31T00:03:00.000Z',
    })
    expect(retried).toMatchObject({ state: 'pending', attempts: 2 })
    expect(retried.lastErrorCode).toBeUndefined()
    const committed = await repository.transitionMaterialization({
      operationId: started.operationId,
      expectedState: 'pending',
      state: 'files_committed',
      artifacts: [artifact],
      occurredAt: '2026-07-31T00:04:00.000Z',
    })
    await expect(repository.readMaintenanceSnapshot()).resolves.toMatchObject({
      counts: { pendingMaterializations: 1 },
    })
    const completed = await repository.transitionMaterialization({
      operationId: started.operationId,
      expectedState: 'files_committed',
      state: 'completed',
      occurredAt: '2026-07-31T00:04:30.000Z',
    })
    expect(completed.artifacts).toEqual([artifact])
    await expect(repository.listIncompleteMaterializations()).resolves.toEqual([])
    await expect(
      repository.transitionMaterialization({
        operationId: started.operationId,
        expectedState: 'files_committed',
        state: 'completed',
        artifacts: committed.artifacts,
        occurredAt: '2026-07-31T00:05:00.000Z',
      }),
    ).resolves.toEqual(completed)

    await expect(repository.readMaintenanceSnapshot()).resolves.toMatchObject({
      applicationId: GENERATION_DATABASE_APPLICATION_ID,
      schemaVersion: GENERATION_DATABASE_SCHEMA_VERSION,
      counts: { workflows: 1, runs: 1, artifacts: 1, events: 0, pendingMaterializations: 0 },
    })
  })

  it('enforces ordered recovery states and monotonic canonical timestamps', async () => {
    const { repository, run, artifact } = await fixture()
    await expect(
      repository.recordMaterializationStart({
        operationId: 'materialization-invalid-time',
        workflowId: run.workflowId,
        runId: run.id,
        nodeId: run.nodeId,
        operation: 'generation_output',
        occurredAt: 'not-an-iso-timestamp',
      }),
    ).rejects.toThrow(/ISO-8601/u)

    const started = await repository.recordMaterializationStart({
      operationId: 'materialization-ordered',
      workflowId: run.workflowId,
      runId: run.id,
      nodeId: run.nodeId,
      operation: 'generation_output',
      occurredAt: '2026-07-31T00:10:00.000Z',
    })
    await expect(
      repository.transitionMaterialization({
        operationId: started.operationId,
        expectedState: 'pending',
        state: 'failed',
        lastErrorCode: 'clock_regression',
        occurredAt: '2026-07-31T00:09:59.999Z',
      }),
    ).rejects.toThrow(/cannot precede/u)

    await repository.transitionMaterialization({
      operationId: started.operationId,
      expectedState: 'pending',
      state: 'files_committed',
      artifacts: [artifact],
      occurredAt: '2026-07-31T00:11:00.000Z',
    })
    await repository.transitionMaterialization({
      operationId: started.operationId,
      expectedState: 'files_committed',
      state: 'failed',
      artifacts: [artifact],
      lastErrorCode: 'database_commit_failed',
      occurredAt: '2026-07-31T00:12:00.000Z',
    })
    await expect(
      repository.transitionMaterialization({
        operationId: started.operationId,
        expectedState: 'failed',
        state: 'completed',
        artifacts: [artifact],
        occurredAt: '2026-07-31T00:13:00.000Z',
      }),
    ).rejects.toThrow(/compare-and-swap/u)
    const recommitted = await repository.transitionMaterialization({
      operationId: started.operationId,
      expectedState: 'failed',
      state: 'files_committed',
      artifacts: [artifact],
      occurredAt: '2026-07-31T00:13:00.000Z',
    })
    expect(recommitted).toMatchObject({ state: 'files_committed', artifacts: [artifact] })
    await expect(
      repository.transitionMaterialization({
        operationId: started.operationId,
        expectedState: 'files_committed',
        state: 'completed',
        occurredAt: '2026-07-31T00:14:00.000Z',
      }),
    ).resolves.toMatchObject({ state: 'completed' })
  })

  it('creates an immutable verified online backup without overwriting evidence', async () => {
    const { directory, databasePath, repository, run } = await fixture()
    const destinationPath = join(directory, 'exports', 'generation-backup.sqlite')
    const evidence = await repository.createBackup(destinationPath, '2026-07-31T00:10:00.000Z')
    expect(evidence).toMatchObject({
      destinationPath,
      applicationId: GENERATION_DATABASE_APPLICATION_ID,
      schemaVersion: GENERATION_DATABASE_SCHEMA_VERSION,
      createdAt: '2026-07-31T00:10:00.000Z',
    })
    expect(evidence.bytes).toBeGreaterThan(0)
    expect(evidence.sha256).toMatch(/^[a-f0-9]{64}$/u)

    const copy = new DatabaseSync(destinationPath, { readOnly: true })
    try {
      expect(copy.prepare('SELECT id FROM generation_runs').all()).toEqual([{ id: run.id }])
      expect(copy.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' })
    } finally {
      copy.close()
    }
    const originalBackupBytes = await readFile(destinationPath)
    await expect(repository.createBackup(destinationPath)).rejects.toThrow(/already exists/u)
    await expect(readFile(destinationPath)).resolves.toEqual(originalBackupBytes)
    await expect(repository.createBackup(databasePath)).rejects.toThrow(/must differ/u)

    const sentinelPath = join(directory, 'exports', 'operator-owned.sqlite')
    const sentinelBytes = Buffer.from('operator-owned-backup-evidence', 'utf8')
    await writeFile(sentinelPath, sentinelBytes, { flag: 'wx' })
    await expect(repository.createBackup(sentinelPath)).rejects.toThrow(/already exists/u)
    await expect(readFile(sentinelPath)).resolves.toEqual(sentinelBytes)

    const invalidTimestampPath = join(directory, 'exports', 'invalid-timestamp.sqlite')
    await expect(repository.createBackup(invalidTimestampPath, 'not-an-iso-timestamp')).rejects.toThrow(/ISO-8601/u)
    await expect(stat(invalidTimestampPath)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('verifies and imports a backup without replacing active or existing databases', async () => {
    const { directory, databasePath, repository } = await fixture()
    const backupPath = join(directory, 'exports', 'verified.sqlite')
    const backup = await repository.createBackup(backupPath, '2026-07-31T01:00:00.000Z')
    await expect(
      repository.verifyDatabaseFile(backupPath, '2026-07-31T01:01:00.000Z', backup.sha256),
    ).resolves.toMatchObject({
      databasePath: backupPath,
      sha256: backup.sha256,
      schemaVersion: GENERATION_DATABASE_SCHEMA_VERSION,
    })

    const importedPath = join(directory, 'imports', 'generation-runtime.sqlite')
    await expect(
      repository.importBackup(
        backupPath,
        importedPath,
        backup.sha256,
        backup.schemaVersion,
        '2026-07-31T01:02:00.000Z',
      ),
    ).resolves.toMatchObject({ sourcePath: backupPath, destinationPath: importedPath, sha256: backup.sha256 })
    await expect(
      repository.importBackup(backupPath, importedPath, backup.sha256, backup.schemaVersion),
    ).rejects.toThrow(/already exists|EEXIST/u)
    await expect(readFile(importedPath)).resolves.toEqual(await readFile(backupPath))

    const sentinelPath = join(directory, 'imports', 'operator-owned.sqlite')
    const sentinelBytes = Buffer.from('operator-owned-import-target', 'utf8')
    await writeFile(sentinelPath, sentinelBytes, { flag: 'wx' })
    await expect(
      repository.importBackup(backupPath, sentinelPath, backup.sha256, backup.schemaVersion),
    ).rejects.toThrow(/already exists|EEXIST/u)
    await expect(readFile(sentinelPath)).resolves.toEqual(sentinelBytes)
    await expect(
      repository.importBackup(backupPath, databasePath, backup.sha256, backup.schemaVersion),
    ).rejects.toThrow(/active database/u)
    await expect(
      repository.importBackup(
        backupPath,
        join(directory, 'imports', 'bad.sqlite'),
        '0'.repeat(64),
        backup.schemaVersion,
      ),
    ).rejects.toThrow(/SHA-256/u)
  })

  it('marks first, enforces grace and identity, then sweeps only unchanged unreferenced files', async () => {
    const { directory, repository, artifact } = await fixture()
    const managedRoot = join(directory, 'managed-artifacts')
    const referencedPath = join(managedRoot, 'referenced.bin')
    const orphanPath = join(managedRoot, 'orphan.bin')
    const changedPath = join(managedRoot, 'changed.bin')
    await mkdir(managedRoot, { recursive: true })
    await writeFile(referencedPath, 'referenced', { encoding: 'utf8', flag: 'wx' })
    await writeFile(orphanPath, 'orphan', { encoding: 'utf8', flag: 'wx' })
    await writeFile(changedPath, 'original', { encoding: 'utf8', flag: 'wx' })
    const planPath = join(directory, 'maintenance', 'orphan-plan.json')
    const plan = await repository.markArtifactOrphans({
      managedRoot,
      reportPath: planPath,
      resolutions: [{ artifactId: artifact.id, filePath: referencedPath }],
      markedAt: '2026-07-31T02:00:00.000Z',
      gracePeriodMs: 60_000,
    })
    expect(plan.candidates.map((candidate) => candidate.relativePath)).toEqual(['changed.bin', 'orphan.bin'])
    expect(plan.unresolvedArtifactIds).toEqual([])
    await expect(
      repository.sweepArtifactOrphans({
        planPath,
        reportPath: join(directory, 'maintenance', 'too-early.json'),
        resolutions: [{ artifactId: artifact.id, filePath: referencedPath }],
        sweptAt: '2026-07-31T02:00:59.999Z',
      }),
    ).rejects.toThrow(/grace period/u)

    await writeFile(changedPath, 'changed-after-mark', 'utf8')
    const evidence = await repository.sweepArtifactOrphans({
      planPath,
      reportPath: join(directory, 'maintenance', 'orphan-sweep.json'),
      resolutions: [{ artifactId: artifact.id, filePath: referencedPath }],
      sweptAt: '2026-07-31T02:01:00.000Z',
    })
    expect(evidence).toMatchObject({
      deleted: ['orphan.bin'],
      changed: ['changed.bin'],
      referenced: [],
      missing: [],
      bytesFreed: 6,
    })
    await expect(stat(referencedPath)).resolves.toBeDefined()
    await expect(stat(changedPath)).resolves.toBeDefined()
    await expect(stat(orphanPath)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(JSON.parse(await readFile(join(directory, 'maintenance', 'orphan-sweep.json'), 'utf8'))).toEqual(evidence)
  })

  it('blocks orphan deletion while a controlled artifact cannot be resolved', async () => {
    const { directory, repository, artifact } = await fixture()
    const managedRoot = join(directory, 'managed-artifacts')
    const orphanPath = join(managedRoot, 'orphan.bin')
    await mkdir(managedRoot, { recursive: true })
    await writeFile(orphanPath, 'orphan', { encoding: 'utf8', flag: 'wx' })
    const planPath = join(directory, 'maintenance', 'blocked-plan.json')
    const plan = await repository.markArtifactOrphans({
      managedRoot,
      reportPath: planPath,
      resolutions: [{ artifactId: artifact.id }],
      markedAt: '2026-07-31T03:00:00.000Z',
      gracePeriodMs: 60_000,
    })
    expect(plan.unresolvedArtifactIds).toEqual([artifact.id])
    await expect(
      repository.sweepArtifactOrphans({
        planPath,
        reportPath: join(directory, 'maintenance', 'blocked-sweep.json'),
        resolutions: [{ artifactId: artifact.id }],
        sweptAt: '2026-07-31T03:01:00.000Z',
      }),
    ).rejects.toThrow(/unresolved/u)
    await expect(stat(orphanPath)).resolves.toBeDefined()
  })

  it('applies bounded completed-journal retention without deleting failed recovery records', async () => {
    const { repository, run, artifact } = await fixture()
    for (const [operationId, state, occurredAt] of [
      ['materialization-old', 'completed', '2026-07-01T00:00:00.000Z'],
      ['materialization-new', 'completed', '2026-07-31T00:00:00.000Z'],
      ['materialization-failed', 'failed', '2026-07-01T00:00:00.000Z'],
    ] as const) {
      await repository.recordMaterializationStart({
        operationId,
        workflowId: run.workflowId,
        runId: run.id,
        nodeId: run.nodeId,
        operation: 'maintenance-retention',
        occurredAt,
      })
      if (state === 'failed') {
        await repository.transitionMaterialization({
          operationId,
          expectedState: 'pending',
          state,
          occurredAt,
          lastErrorCode: 'retry_required',
        })
      } else {
        await repository.transitionMaterialization({
          operationId,
          expectedState: 'pending',
          state: 'files_committed',
          artifacts: [artifact],
          occurredAt,
        })
        await repository.transitionMaterialization({
          operationId,
          expectedState: 'files_committed',
          state,
          occurredAt,
        })
      }
    }
    await expect(
      repository.purgeCompletedMaterializations({ completedBefore: '2026-07-15T00:00:00.000Z', limit: 1 }),
    ).resolves.toBe(1)
    await expect(repository.listIncompleteMaterializations()).resolves.toMatchObject([
      { operationId: 'materialization-failed', state: 'failed' },
    ])
    const snapshot = await repository.readMaintenanceSnapshot()
    expect(snapshot.counts.pendingMaterializations).toBe(1)
  })
})
