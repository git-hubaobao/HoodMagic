import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { ANIMATION_LIFECYCLE_V25_MIGRATION } from '../animation/AnimationLifecycleSchema'
import { migrateGenerationDatabaseLifecycle } from '../features/generation/sqlite/SqliteGenerationDatabaseLifecycle'
import { createGenerationDatabaseMigrationPlan } from '../features/generation/sqlite/SqliteGenerationMigrationPlan'
import { GENERATION_DATABASE_APPLICATION_ID, GENERATION_DATABASE_SCHEMA_V1_CHECKSUM, GENERATION_DATABASE_SCHEMA_V1_SQL, GENERATION_DATABASE_SCHEMA_VERSION } from '../features/generation/sqlite/SqliteGenerationSchema'
import { CREATIVE_SCHEMA_V24_MIGRATION } from './CreativeSchema'
import { CREATIVE_SESSION_DELETION_V27_MIGRATION } from './CreativeSessionDeletionSchema'
import { NATIVE_EXECUTION_V26_MIGRATION } from './NativeExecutionSchema'

describe('V26 native continuation and observation migration', () => {
  it('incrementally retains V25 unknown operation identities and manual gates, preserves prior checksums and enforces unique continuation steps', async () => {
    const parent = resolve('../../tmp/native-tools-migration'); await mkdir(parent, { recursive: true })
    const directory = await mkdtemp(join(parent, 'case-')), path = join(directory, 'generation.sqlite')
    const plan = (version: number) => createGenerationDatabaseMigrationPlan({ applicationId: GENERATION_DATABASE_APPLICATION_ID, initialChecksum: GENERATION_DATABASE_SCHEMA_V1_CHECKSUM, initialSql: GENERATION_DATABASE_SCHEMA_V1_SQL, version })
    const original = new DatabaseSync(path)
    const at = '2026-11-12T00:00:00.000Z', unknown = { state: 'outcome_unknown', operationId: 'original-operation', tool: 'animation_render', fingerprint: 'frozen-request', sessionId: 'session-A' }, gate = { kind: 'unknown_side_effect', operationId: 'original-operation', requiresExplicitReconciliation: true }
    try {
      original.exec('PRAGMA foreign_keys=ON')
      migrateGenerationDatabaseLifecycle(original, plan(25), at)
      original.prepare('INSERT INTO creative_operation VALUES(?,?,?,?,?,?)').run('original-operation', 'project-A', 2, JSON.stringify(unknown), at, at)
    } catch (error) { original.close(); throw error }
    // Every native creative record has six columns, and legacy state is left intact.
    original.close()
    const db = new DatabaseSync(path)
    try {
      db.prepare('INSERT INTO creative_lease VALUES(?,?,?,?,?,?)').run('unknown-gate', 'project-A', 1, JSON.stringify(gate), at, at)
      migrateGenerationDatabaseLifecycle(db, plan(GENERATION_DATABASE_SCHEMA_VERSION), '2026-11-13T00:00:00.000Z')
      expect(db.prepare('SELECT value_json FROM creative_operation WHERE id=?').get('original-operation')).toEqual({ value_json: JSON.stringify(unknown) })
      expect(db.prepare('SELECT value_json FROM creative_lease WHERE id=?').get('unknown-gate')).toEqual({ value_json: JSON.stringify(gate) })
      expect(db.prepare('SELECT version,checksum_sha256 FROM schema_migrations WHERE version>=24 ORDER BY version').all()).toEqual([
        { version: 24, checksum_sha256: CREATIVE_SCHEMA_V24_MIGRATION.checksum },
        { version: 25, checksum_sha256: ANIMATION_LIFECYCLE_V25_MIGRATION.checksum },
        { version: 26, checksum_sha256: NATIVE_EXECUTION_V26_MIGRATION.checksum },
        { version: 27, checksum_sha256: CREATIVE_SESSION_DELETION_V27_MIGRATION.checksum },
      ])
      const put = db.prepare('INSERT INTO creative_continuation VALUES(?,?,?,?,?,?)'), value = { sessionId: 'session-A', sourceOperationId: 'original-operation', stepId: 'adopt', state: 'waiting' }
      put.run('continuation-A', 'project-A', 1, JSON.stringify(value), at, at)
      expect(() => put.run('different-id', 'project-A', 1, JSON.stringify(value), at, at)).toThrow('UNIQUE constraint')
      put.run('another-session', 'project-A', 1, JSON.stringify({ ...value, sessionId: 'session-B' }), at, at)
      db.prepare('INSERT INTO creative_observation VALUES(?,?,?,?,?,?)').run('observation-A', 'project-A', 1, JSON.stringify({ contentId: 'managed-original', revision: 7 }), at, at)
      migrateGenerationDatabaseLifecycle(db, plan(GENERATION_DATABASE_SCHEMA_VERSION), '2026-11-13T01:00:00.000Z')
      expect(db.prepare('SELECT count(*) AS total FROM creative_continuation').get()).toEqual({ total: 2 })
      expect(db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' })
    } finally { db.close() }
  })
})
