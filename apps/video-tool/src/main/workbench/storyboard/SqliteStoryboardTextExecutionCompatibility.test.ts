import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { createGenerationDatabaseMigrationPlan } from '../../features/generation/sqlite/SqliteGenerationMigrationPlan'
import { migrateGenerationDatabaseLifecycle } from '../../features/generation/sqlite/SqliteGenerationDatabaseLifecycle'
import { GENERATION_DATABASE_APPLICATION_ID, GENERATION_DATABASE_SCHEMA_V1_CHECKSUM, GENERATION_DATABASE_SCHEMA_V1_SQL, migrateGenerationDatabase } from '../../features/generation/sqlite/SqliteGenerationSchema'
import { SqliteStoryboardGeneration } from './SqliteStoryboardGeneration'

describe('text execution V22 compatibility', () => {
  it('upgrades a real V21 database without rewriting historical uncertainty or its missing diagnostic', () => {
    const db = new DatabaseSync(':memory:')
    try {
      db.exec('PRAGMA foreign_keys=ON')
      migrateGenerationDatabaseLifecycle(db, createGenerationDatabaseMigrationPlan({ applicationId: GENERATION_DATABASE_APPLICATION_ID, initialChecksum: GENERATION_DATABASE_SCHEMA_V1_CHECKSUM, initialSql: GENERATION_DATABASE_SCHEMA_V1_SQL, version: 21 }), '2026-10-19T00:00:00.000Z')
      const store = new SqliteStoryboardGeneration(db, () => '2026-10-19T00:00:00.000Z')
      const document = store.create({ commandId: 'old-book', title: 'Existing document' })
      const column = document.columns.find(item => item.kind === 'text')!, cell = document.cells.find(item => item.columnId === column.columnId)!
      const target = { bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }
      const request = { commandId: 'old-text-command', target, expectedValueRevision: 0, expectedDraftRevision: 0, expectedContextToken: 'old-context' }
      const prepared = store.prepare({ request, dependencyGuard: {}, frozenInput: { mediaKind: 'text', inputSnapshot: { prompt: 'synthetic' }, configurationSnapshot: {} }, contentIds: [] })
      db.prepare("UPDATE storyboard_generation_requests SET state='submission_unknown',run_id='old-text-run',view_json=json_set(view_json,'$.state','submission_unknown','$.runId','old-text-run') WHERE command_id=?").run(request.commandId)
      const before = db.prepare('SELECT * FROM storyboard_generation_requests WHERE command_id=?').get(request.commandId)
      const oldIndex = db.prepare("SELECT sql FROM sqlite_master WHERE name='storyboard_active_cell_idx'").get()?.sql
      expect(String(oldIndex)).toContain("'submission_unknown'")
      migrateGenerationDatabase(db)
      migrateGenerationDatabase(db)
      expect(db.prepare('SELECT * FROM storyboard_generation_requests WHERE command_id=?').get(request.commandId)).toEqual(before)
      const next = store.prepare({ request: { ...request, commandId: 'new-explicit-command' }, dependencyGuard: {}, frozenInput: prepared.frozenInput, contentIds: [] })
      expect(next.view.commandId).toBe('new-explicit-command')
      expect(store.getRecord({ commandId: request.commandId, target })?.view).toMatchObject({ state: 'submission_unknown', runId: 'old-text-run' })
      expect(store.getRecord({ commandId: request.commandId, target })?.view.errorCode).toBeUndefined()
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    } finally { db.close() }
  })
})
