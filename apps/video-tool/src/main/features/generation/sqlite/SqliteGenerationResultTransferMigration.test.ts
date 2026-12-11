import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { migrateGenerationDatabaseLifecycle } from './SqliteGenerationDatabaseLifecycle'
import { createGenerationDatabaseMigrationPlan } from './SqliteGenerationMigrationPlan'
import { GENERATION_DATABASE_SCHEMA_V16_MIGRATION } from './SqliteGenerationResultTransferMigration'
import {
  GENERATION_DATABASE_APPLICATION_ID,
  GENERATION_DATABASE_SCHEMA_V1_CHECKSUM,
  GENERATION_DATABASE_SCHEMA_V1_SQL,
  migrateGenerationDatabase,
} from './SqliteGenerationSchema'

const now = '2026-10-05T08:00:00.000Z'
const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})
const plan = createGenerationDatabaseMigrationPlan({
  applicationId: GENERATION_DATABASE_APPLICATION_ID,
  initialChecksum: GENERATION_DATABASE_SCHEMA_V1_CHECKSUM,
  initialSql: GENERATION_DATABASE_SCHEMA_V1_SQL,
  version: 16,
})
const fixture = (foreignKeys: boolean) => {
  const root = resolve(process.cwd(), '..', '..', 'tmp')
  mkdirSync(root, { recursive: true })
  const directory = mkdtempSync(join(root, 'generation-v15-upgrade-'))
  directories.push(directory)
  const databasePath = join(directory, 'generation.db')
  const db = new DatabaseSync(databasePath)
  migrateGenerationDatabaseLifecycle(
    db,
    { ...plan, version: 15, migrations: plan.migrations.filter((m) => m.version <= 15) },
    now,
  )
  db.exec(`PRAGMA foreign_keys=${foreignKeys ? 'ON' : 'OFF'}`)
  db.exec(`
    INSERT INTO workflows VALUES ('workflow', 2, '${now}', '${now}');
    INSERT INTO generation_runs (id,workflow_id,node_id,media_kind,status,revision,submission_sequence,event_sequence,
      command_id,command_fingerprint,input_snapshot_json,configuration_snapshot_json,submitted_by,expected_node_revision,
      accepted_at,updated_at,completed_at,purpose)
      VALUES ('generation','workflow','generated-node','image','succeeded',6,0,2,'generation-command','fingerprint',
        '{"prompt":"original","count":4}','{"seed":-1,"enabled":false}','user',0,'${now}','${now}','${now}','generation'),
      ('adoption','workflow','uploaded-node','image','succeeded',6,0,0,'adoption-command','adoption-fingerprint',
        '{"assetId":"asset"}','{}','user',0,'${now}','${now}','${now}','asset_adoption');
    INSERT INTO artifacts (id,workflow_id,run_id,node_id,media_kind,role,output_index,is_primary,availability,locator_kind,
      locator_value,content_identity,metadata_json,created_at,origin)
      VALUES ('generated-output','workflow','generation','generated-node','image','image',0,1,'available','controlled_local',
        'hoodmagic-image://artifact/generated-output','sha256:${'a'.repeat(64)}','{"width":320}','${now}','provider_generation'),
      ('uploaded-output','workflow','adoption','uploaded-node','image','uploaded_asset',0,1,'available','controlled_local',
        'hoodmagic-image://asset/asset','sha256:${'b'.repeat(64)}','{"assetId":"asset"}','${now}','uploaded_asset');
    INSERT INTO run_artifact_refs VALUES ('generation','generated-output','workflow','generated-node',0),
      ('adoption','uploaded-output','workflow','uploaded-node',0);
    INSERT INTO command_claims VALUES ('generation-command','workflow','fingerprint','generation','${now}'),
      ('adoption-command','workflow','adoption-fingerprint','adoption','${now}');
    INSERT INTO selections VALUES ('workflow','generated-node','selection','auto_latest_success','available',1,0,
      'generation','generated-output',0,'${now}','${now}');
    INSERT INTO provider_bindings VALUES ('generation','workflow','provider','account','provider-task','${now}');
    INSERT INTO provider_task_routing_snapshots VALUES ('generation','workflow','{"version":1}');
    INSERT INTO run_events VALUES ('accepted','workflow','generated-node','generation',1,1,'run.accepted',0,'${now}','correlation','{}','${now}'),
      ('terminal','workflow','generated-node','generation',2,2,'run.succeeded',6,'${now}','correlation','{"artifactCount":1}','${now}');
    CREATE INDEX transfer_fixture_custom_idx ON generation_runs(node_id,purpose);
    CREATE TRIGGER transfer_fixture_custom_trigger AFTER UPDATE OF metadata_json ON artifacts
      BEGIN UPDATE workflows SET updated_at=NEW.created_at WHERE id=NEW.workflow_id; END;
    CREATE VIEW transfer_fixture_custom_view AS SELECT r.id,a.id AS artifact_id
      FROM generation_runs r JOIN artifacts a ON a.run_id=r.id;
  `)
  return { db, databasePath }
}

const durableTables = [
  'generation_runs',
  'artifacts',
  'run_artifact_refs',
  'command_claims',
  'selections',
  'provider_bindings',
  'provider_task_routing_snapshots',
  'run_events',
]
const snapshot = (db: DatabaseSync) =>
  Object.fromEntries(
    durableTables.map((table) => [
      table,
      db
        .prepare(`SELECT * FROM ${table}`)
        .all()
        .map(({ transfer_source_json: _transfer, ...row }) =>
          table === 'artifacts' ? { associated_artifacts_json: null, ...row } : row,
        ),
    ]),
  )
type ForeignKeyRow = {
  id: number
  seq: number
  table: string
  from: string
  to: string
  on_update: string
  on_delete: string
  match: string
}
// SQLite assigns FK ids by declaration order; V19 adds a book FK before the
// existing workflow FK. Compare complete composite definitions, not their ids.
const normalizedForeignKeys = (rows: ForeignKeyRow[]) => {
  const groups = new Map<number, Omit<ForeignKeyRow, 'id'>[]>()
  for (const { id, ...definition } of rows) {
    groups.set(id, [...(groups.get(id) ?? []), definition])
  }
  return [...groups.values()]
    .map((group) => group.sort((a, b) => a.seq - b.seq))
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
}
const foreignKeysOf = (db: DatabaseSync): Record<string, ForeignKeyRow[]> =>
  Object.fromEntries(
    db
      .prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all()
      .map(({ name }) => [
        String(name),
        db.prepare(`PRAGMA foreign_key_list("${name}")`).all() as ForeignKeyRow[],
      ]),
  )

describe('supported V15 transferred result CHECK migration', () => {
  it.each([true, false])(
    'retains legacy history, all FK definitions and custom schema objects, restoring FK=%s through restart',
    (enabled) => {
      const f = fixture(enabled)
      try {
        const before = snapshot(f.db),
          fks = foreignKeysOf(f.db)
        const objects = f.db
          .prepare("SELECT type,name,sql FROM sqlite_schema WHERE name LIKE 'transfer_fixture_%' ORDER BY name")
          .all()
        migrateGenerationDatabase(f.db, now)
        expect(snapshot(f.db)).toEqual(before)
        const afterFks = foreignKeysOf(f.db)
        for (const [table, definitions] of Object.entries(fks)) {
          const expected = table === 'generation_execution_scopes'
            ? [...definitions, {
                id: -1, seq: 0, table: 'storyboard_books', from: 'book_id', to: 'id',
                on_update: 'NO ACTION', on_delete: 'RESTRICT', match: 'NONE',
              }]
            : definitions
          const actual = afterFks[table]
          if (!actual) throw new Error(`Missing foreign key definitions for ${table}`)
          expect(normalizedForeignKeys(actual)).toEqual(normalizedForeignKeys(expected))
        }
        expect(f.db.prepare('SELECT transfer_source_json FROM generation_runs ORDER BY id').all()).toEqual([
          { transfer_source_json: null }, { transfer_source_json: null },
        ])
        expect(
          f.db
            .prepare("SELECT type,name,sql FROM sqlite_schema WHERE name LIKE 'transfer_fixture_%' ORDER BY name")
            .all(),
        ).toEqual(objects)
        expect(f.db.prepare('SELECT COUNT(*) AS count FROM transfer_fixture_custom_view').get()).toEqual({ count: 2 })
        expect(f.db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: enabled ? 1 : 0 })
        expect(f.db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
        f.db.exec("UPDATE generation_runs SET purpose='result_transfer' WHERE id='generation'")
        f.db.exec("UPDATE artifacts SET origin='transferred_generation' WHERE id='generated-output'")
        expect(() => f.db.exec("UPDATE generation_runs SET purpose='unknown' WHERE id='generation'")).toThrow(/CHECK/)
        expect(() => f.db.exec("UPDATE artifacts SET origin='unknown' WHERE id='generated-output'")).toThrow(/CHECK/)
        f.db.close()
        const reopened = new DatabaseSync(f.databasePath)
        try {
          migrateGenerationDatabase(reopened, now)
          expect(reopened.prepare("SELECT purpose FROM generation_runs WHERE id='generation'").get()).toEqual({
            purpose: 'result_transfer',
          })
          expect(reopened.prepare('PRAGMA foreign_key_check').all()).toEqual([])
        } finally {
          reopened.close()
        }
      } finally {
        if (f.db.isOpen) f.db.close()
      }
    },
  )

  it.each([true, false])(
    'rolls back both table rebuilds and restores the original FK=%s on a migration failure',
    (enabled) => {
      const f = fixture(enabled)
      try {
        const before = snapshot(f.db)
        const schema = f.db.prepare('SELECT type,name,sql FROM sqlite_schema ORDER BY name').all()
        const failed = {
          ...plan,
          migrations: plan.migrations.map((m) =>
            m.version === 16
              ? {
                  ...m,
                  apply: (db: DatabaseSync) => {
                    GENERATION_DATABASE_SCHEMA_V16_MIGRATION.apply(db)
                    throw new Error('injected migration failure')
                  },
                }
              : m,
          ),
        }
        expect(() => migrateGenerationDatabaseLifecycle(f.db, failed, now)).toThrow('injected migration failure')
        expect(f.db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 15 })
        expect(f.db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: enabled ? 1 : 0 })
        expect(snapshot(f.db)).toEqual(before)
        expect(f.db.prepare('SELECT type,name,sql FROM sqlite_schema ORDER BY name').all()).toEqual(schema)
        migrateGenerationDatabase(f.db, now)
        expect(f.db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
      } finally {
        f.db.close()
      }
    },
  )

  it('refuses to commit a dangling legacy reference even when the caller entered with FK disabled', () => {
    const f = fixture(false)
    try {
      f.db.exec("UPDATE command_claims SET run_id='missing' WHERE command_id='generation-command'")
      expect(() => migrateGenerationDatabase(f.db, now)).toThrow(/foreign key violation/)
      expect(f.db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 15 })
      expect(f.db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 0 })
    } finally {
      f.db.close()
    }
  })
})
