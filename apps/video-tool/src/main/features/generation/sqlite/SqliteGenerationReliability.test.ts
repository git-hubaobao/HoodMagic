import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { createAcceptedGenerationRun } from '@hoodmagic/generation-core'
import { afterEach, describe, expect, it } from 'vitest'

import { type SqliteGenerationBusyError, SqliteGenerationRepository } from './SqliteGenerationRepository'
import { assertGenerationDatabaseIntegrity, openGenerationDatabase } from './SqliteGenerationSchema'

const directories: string[] = []
const repositories: SqliteGenerationRepository[] = []

const databasePathFixture = (): string => {
  const directory = mkdtempSync(join(tmpdir(), 'hoodmagic-b13-reliability-'))
  directories.push(directory)
  return join(directory, 'generation.db')
}

const acceptedRun = (id: string, payload = 'small') =>
  createAcceptedGenerationRun(
    {
      type: 'start_generation',
      commandId: `command-${id}`,
      workflowId: 'workflow-reliability',
      nodeId: 'node-reliability',
      mediaKind: 'image',
      inputSnapshot: { payload },
      configurationSnapshot: { model: 'reliability-model' },
      submittedBy: 'user',
      expectedNodeRevision: 0,
    },
    1,
    {
      clock: { now: () => '2026-07-30T00:00:00.000Z' },
      ids: { nextId: () => id },
    },
  )

const initializeWorkflow = (databasePath: string): void => {
  const database = new DatabaseSync(databasePath)
  try {
    openGenerationDatabase(database, '2026-07-30T00:00:00.000Z')
    database
      .prepare('INSERT INTO workflows(id, created_at, updated_at) VALUES (?, ?, ?)')
      .run('workflow-reliability', '2026-07-30T00:00:00.000Z', '2026-07-30T00:00:00.000Z')
  } finally {
    database.close()
  }
}

afterEach(async () => {
  await Promise.all(repositories.splice(0).map((repository) => repository.close()))
  for (const directory of directories.splice(0)) {
    rmSync(directory, { force: true, recursive: true })
  }
})

describe('B13 indexed generation storage fault injection', () => {
  it('serializes concurrent transitions so exactly one compare-and-swap succeeds', async () => {
    const databasePath = databasePathFixture()
    const repository = new SqliteGenerationRepository(databasePath)
    repositories.push(repository)
    const run = acceptedRun('run-concurrent-cas')
    await repository.transact(run.workflowId, (unitOfWork) => unitOfWork.insertRun(run))

    const results = await Promise.allSettled([
      repository.transact(run.workflowId, (unitOfWork) =>
        unitOfWork.transitionRun(run.id, 0, {
          type: 'advance',
          status: 'preparing',
          at: '2026-07-30T00:00:01.000Z',
        }),
      ),
      repository.transact(run.workflowId, (unitOfWork) =>
        unitOfWork.transitionRun(run.id, 0, {
          type: 'advance',
          status: 'preparing',
          at: '2026-07-30T00:00:02.000Z',
        }),
      ),
    ])
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((result) => result.status === 'rejected')).toEqual([
      expect.objectContaining({
        reason: expect.objectContaining({ code: 'revision_conflict' }),
        status: 'rejected',
      }),
    ])
    await expect(repository.transact(run.workflowId, (unitOfWork) => unitOfWork.getRun(run.id))).resolves.toMatchObject(
      { revision: 1, status: 'preparing' },
    )
  })

  it('exhausts a finite busy retry budget without mutating the locked database', async () => {
    const databasePath = databasePathFixture()
    const repository = new SqliteGenerationRepository(databasePath, {
      busyRetryAttempts: 3,
      busyRetryDelayMs: 1,
      busyTimeoutMs: 0,
    })
    repositories.push(repository)
    const blocker = new DatabaseSync(databasePath)
    blocker.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE')
    try {
      await expect(
        repository.transact('workflow-reliability', (unitOfWork) => unitOfWork.insertRun(acceptedRun('run-locked'))),
      ).rejects.toEqual(
        expect.objectContaining<Partial<SqliteGenerationBusyError>>({
          attempts: 3,
          code: 'generation_database_busy',
          databasePath,
        }),
      )
    } finally {
      blocker.exec('ROLLBACK')
      blocker.close()
    }
    await expect(
      repository.transact('workflow-reliability', (unitOfWork) => unitOfWork.getRun('run-locked')),
    ).resolves.toBeUndefined()
    await expect(repository.assertIntegrity()).resolves.toBeUndefined()
  })

  it('rolls back a simulated SQLITE_FULL write and remains queryable and integral', async () => {
    const databasePath = databasePathFixture()
    const repository = new SqliteGenerationRepository(databasePath)
    repositories.push(repository)
    await repository.transact('workflow-reliability', (unitOfWork) =>
      unitOfWork.insertRun(acceptedRun('run-before-full')),
    )
    await repository.close()
    repositories.splice(repositories.indexOf(repository), 1)

    const database = new DatabaseSync(databasePath)
    try {
      database.exec('PRAGMA wal_checkpoint(TRUNCATE)')
      const pageCount = Number(Object.values(database.prepare('PRAGMA page_count').get() ?? {})[0])
      database.exec(`PRAGMA max_page_count=${pageCount}; BEGIN IMMEDIATE`)
      expect(() =>
        database
          .prepare(`
            INSERT INTO generation_runs(
              id, workflow_id, node_id, media_kind, status, revision, submission_sequence,
              command_id, command_fingerprint, input_snapshot_json, configuration_snapshot_json,
              submitted_by, expected_node_revision, accepted_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `)
          .run(
            'run-disk-full',
            'workflow-reliability',
            'node-reliability',
            'image',
            'accepted',
            0,
            2,
            'command-run-disk-full',
            'fingerprint-run-disk-full',
            JSON.stringify({ payload: 'x'.repeat(2 * 1024 * 1024) }),
            '{"model":"reliability-model"}',
            'user',
            0,
            '2026-07-30T00:00:01.000Z',
            '2026-07-30T00:00:01.000Z',
          ),
      ).toThrow(/full|database or disk is full/iu)
      expect(database.prepare('SELECT id FROM generation_runs WHERE id = ?').get('run-before-full')).toEqual({
        id: 'run-before-full',
      })
      expect(database.prepare('SELECT id FROM generation_runs WHERE id = ?').get('run-disk-full')).toBeUndefined()
      expect(() => assertGenerationDatabaseIntegrity(database)).not.toThrow()
    } finally {
      try {
        database.exec('ROLLBACK')
      } catch {
        // The expected SQLITE_FULL path already rolled the explicit transaction back.
      }
      database.close()
    }
  })

  it('supports integrity reads in read-only mode and rejects writes', () => {
    const databasePath = databasePathFixture()
    initializeWorkflow(databasePath)
    const readOnly = new DatabaseSync(databasePath, { readOnly: true })
    try {
      expect(() => assertGenerationDatabaseIntegrity(readOnly)).not.toThrow()
      expect(readOnly.prepare('SELECT id FROM workflows').all()).toEqual([{ id: 'workflow-reliability' }])
      expect(() =>
        readOnly
          .prepare('UPDATE workflows SET updated_at = ? WHERE id = ?')
          .run('2026-07-30T00:00:01.000Z', 'workflow-reliability'),
      ).toThrow(/read.?only/iu)
    } finally {
      readOnly.close()
    }
  })

  it('recovers an integral database after a process is killed inside an uncommitted transaction', async () => {
    const databasePath = databasePathFixture()
    initializeWorkflow(databasePath)
    const childProgram = `
      const { DatabaseSync } = require('node:sqlite')
      const database = new DatabaseSync(process.argv[1])
      database.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; BEGIN IMMEDIATE')
      database.prepare('UPDATE workflows SET updated_at = ? WHERE id = ?')
        .run('UNCOMMITTED-KILL-MARKER', 'workflow-reliability')
      process.stdout.write('transaction-open\\n', () => process.kill(process.pid, 'SIGKILL'))
    `
    const child = spawn(process.execPath, ['-e', childProgram, databasePath], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk)
    })
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk)
    })
    const [exitCode, signal] = (await once(child, 'exit')) as [number | null, NodeJS.Signals | null]
    expect(stdout).toContain('transaction-open')
    expect(exitCode === 0 && signal === null, stderr).toBe(false)

    const recovered = new DatabaseSync(databasePath)
    try {
      openGenerationDatabase(recovered)
      expect(recovered.prepare('SELECT updated_at FROM workflows WHERE id = ?').get('workflow-reliability')).toEqual({
        updated_at: '2026-07-30T00:00:00.000Z',
      })
      expect(() => assertGenerationDatabaseIntegrity(recovered)).not.toThrow()
    } finally {
      recovered.close()
    }
  })

  it('detects referential corruption during the explicit integrity gate', () => {
    const databasePath = databasePathFixture()
    const database = new DatabaseSync(databasePath)
    try {
      openGenerationDatabase(database)
      database.exec('PRAGMA foreign_keys=OFF')
      database
        .prepare(`
          INSERT INTO generation_runs(
            id, workflow_id, node_id, media_kind, status, revision, submission_sequence,
            command_id, command_fingerprint, input_snapshot_json, configuration_snapshot_json,
            submitted_by, expected_node_revision, accepted_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          'run-orphan',
          'workflow-missing',
          'node-orphan',
          'image',
          'accepted',
          0,
          1,
          'command-orphan',
          'fingerprint-orphan',
          '{}',
          '{}',
          'user',
          0,
          '2026-07-30T00:00:00.000Z',
          '2026-07-30T00:00:00.000Z',
        )
      database.exec('PRAGMA foreign_keys=ON')
      expect(() => assertGenerationDatabaseIntegrity(database)).toThrow(/foreign key violation/u)
    } finally {
      database.close()
    }
  })
})
