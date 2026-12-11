import { ANIMATION_LIFECYCLE_V25_MIGRATION } from '../../../animation/AnimationLifecycleSchema'
import { CREATIVE_SCHEMA_V24_MIGRATION } from '../../../creative/CreativeSchema'
import { CREATIVE_SESSION_DELETION_V27_MIGRATION } from '../../../creative/CreativeSessionDeletionSchema'
import { NATIVE_EXECUTION_V26_MIGRATION } from '../../../creative/NativeExecutionSchema'
import { LIBRARY_CATEGORIES_V23_MIGRATION } from './SqliteLibraryCategoriesSchema'
import { WORKBENCH_TEMPLATE_SCHEMA_V15_MIGRATION } from '../../../workbench/templates/SqliteTemplateLifecycleSchema'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'

import {
  assertGenerationDatabaseIntegrity,
  GENERATION_DATABASE_APPLICATION_ID,
  GENERATION_DATABASE_BUSY_TIMEOUT_MS,
  GENERATION_DATABASE_SCHEMA_V1_CHECKSUM,
  GENERATION_DATABASE_SCHEMA_V1_SQL,
  GENERATION_DATABASE_SCHEMA_V2_CHECKSUM,
  GENERATION_DATABASE_SCHEMA_V2_SQL,
  GENERATION_DATABASE_SCHEMA_V3_CHECKSUM,
  GENERATION_DATABASE_SCHEMA_V3_SQL,
  GENERATION_DATABASE_SCHEMA_V4_CHECKSUM,
  GENERATION_DATABASE_SCHEMA_V5_CHECKSUM,
  GENERATION_DATABASE_SCHEMA_V6_CHECKSUM,
  GENERATION_DATABASE_SCHEMA_V7_CHECKSUM,
  GENERATION_DATABASE_SCHEMA_V8_CHECKSUM,
  GENERATION_DATABASE_SCHEMA_VERSION,
  openGenerationDatabase,
} from './SqliteGenerationSchema'

import { WORKBENCH_SCHEMA_V9_MIGRATION } from './SqliteWorkbenchSchema'
import { CANONICAL_USAGE_SCHEMA_V10_MIGRATION } from '../../../usage/SqliteCanonicalUsageSchema'

import { IMPORTED_RESULT_SCHEMA_V11_MIGRATION } from '../../../workbench/projects/SqliteImportedResultSchema'
import { WORKBENCH_TEMPLATE_SCHEMA_V12_MIGRATION } from '../../../workbench/templates/SqliteTemplateSchema'
import { CHAT_AUDIO_SCHEMA_V13_MIGRATION } from '../../../workbench/chatAudio/SqliteChatAudioSchema'
import { DIRECTOR_SCHEMA_V14_MIGRATION, DIRECTOR_SCHEMA_V17_MIGRATION } from '../../../workbench/director/SqliteDirectorSchema'
import { GENERATION_DATABASE_SCHEMA_V16_MIGRATION } from './SqliteGenerationResultTransferMigration'
import { PROVIDER_WORKSPACE_SCHEMA_V18_MIGRATION } from './SqliteProviderWorkspaceMigration'
import { STORYBOARD_SCHEMA_V19_MIGRATION } from '../../../workbench/storyboard/SqliteStoryboardSchema'
import { STORYBOARD_UI_COMPATIBILITY_V20_MIGRATION } from '../../../workbench/storyboard/SqliteStoryboardUiCompatibility'
import { STORYBOARD_MOTION_COMPATIBILITY_V21_MIGRATION } from '../../../workbench/storyboard/SqliteStoryboardMotionCompatibility'
import { STORYBOARD_TEXT_EXECUTION_V22_MIGRATION } from '../../../workbench/storyboard/SqliteStoryboardTextExecutionCompatibility'

const workbenchMigrations = [WORKBENCH_SCHEMA_V9_MIGRATION, CANONICAL_USAGE_SCHEMA_V10_MIGRATION, IMPORTED_RESULT_SCHEMA_V11_MIGRATION, WORKBENCH_TEMPLATE_SCHEMA_V12_MIGRATION, CHAT_AUDIO_SCHEMA_V13_MIGRATION, DIRECTOR_SCHEMA_V14_MIGRATION, WORKBENCH_TEMPLATE_SCHEMA_V15_MIGRATION]
const temporaryDirectories: string[] = []

const databaseFixture = (): DatabaseSync => {
  const directory = mkdtempSync(join(tmpdir(), 'hoodmagic-generation-sqlite-'))
  temporaryDirectories.push(directory)
  return new DatabaseSync(join(directory, 'generation.db'))
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true })
  }
})

const pragmaNumber = (database: DatabaseSync, name: string): number => {
  const row = database.prepare(`PRAGMA ${name}`).get()
  return Number(row ? Object.values(row)[0] : undefined)
}

const insertWorkflow = (database: DatabaseSync, id = 'workflow-1'): void => {
  database
    .prepare('INSERT INTO workflows(id, created_at, updated_at) VALUES (?, ?, ?)')
    .run(id, '2026-07-29T00:00:00.000Z', '2026-07-29T00:00:00.000Z')
}

const insertRun = (
  database: DatabaseSync,
  overrides: Partial<{
    id: string
    workflowId: string
    nodeId: string
    commandId: string
    commandFingerprint: string
    sequence: number
    status: string
    completedAt: string | null
    errorJson: string | null
  }> = {},
): void => {
  const id = overrides.id ?? 'run-1'
  database
    .prepare(`
      INSERT INTO generation_runs(
        id, workflow_id, node_id, media_kind, status, revision, submission_sequence,
        command_id, command_fingerprint, input_snapshot_json, configuration_snapshot_json,
        submitted_by, expected_node_revision, error_json, accepted_at, updated_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      id,
      overrides.workflowId ?? 'workflow-1',
      overrides.nodeId ?? 'node-1',
      'image',
      overrides.status ?? 'accepted',
      0,
      overrides.sequence ?? 1,
      overrides.commandId ?? `command-${id}`,
      overrides.commandFingerprint ?? `fingerprint-${id}`,
      '{}',
      '{}',
      'user',
      0,
      overrides.errorJson ?? null,
      '2026-07-29T00:00:00.000Z',
      '2026-07-29T00:00:00.000Z',
      overrides.completedAt ?? null,
    )
}

const transaction = (database: DatabaseSync, operation: () => void): void => {
  database.exec('BEGIN IMMEDIATE')
  try {
    operation()
    database.exec('COMMIT')
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}

describe('indexed generation database schema', () => {
  it('configures the owned forward-only schema and migration checksum', () => {
    const database = databaseFixture()
    try {
      openGenerationDatabase(database, '2026-07-29T00:00:00.000Z')

      expect(database.prepare('PRAGMA journal_mode').get()).toEqual({ journal_mode: 'wal' })
      expect(pragmaNumber(database, 'foreign_keys')).toBe(1)
      expect(pragmaNumber(database, 'busy_timeout')).toBe(GENERATION_DATABASE_BUSY_TIMEOUT_MS)
      expect(pragmaNumber(database, 'application_id')).toBe(GENERATION_DATABASE_APPLICATION_ID)
      expect(pragmaNumber(database, 'user_version')).toBe(GENERATION_DATABASE_SCHEMA_VERSION)
      expect(database.prepare('SELECT * FROM schema_migrations').all()).toEqual([
        {
          version: 1,
          name: 'initial_indexed_generation_runtime',
          checksum_sha256: GENERATION_DATABASE_SCHEMA_V1_CHECKSUM,
          app_version: 'hoodmagic-desktop/1.0.0',
          applied_at: '2026-07-29T00:00:00.000Z',
        },
        {
          version: 2,
          name: 'materialization_journal_write_ahead',
          checksum_sha256: GENERATION_DATABASE_SCHEMA_V2_CHECKSUM,
          app_version: 'hoodmagic-desktop/1.0.0',
          applied_at: '2026-07-29T00:00:00.000Z',
        },
        {
          version: 3,
          name: 'provider_task_routing_sidecar',
          checksum_sha256: GENERATION_DATABASE_SCHEMA_V3_CHECKSUM,
          app_version: 'hoodmagic-desktop/1.0.0',
          applied_at: '2026-07-29T00:00:00.000Z',
        },
        {
          version: 4,
          name: 'event_retention_compaction',
          checksum_sha256: GENERATION_DATABASE_SCHEMA_V4_CHECKSUM,
          app_version: 'hoodmagic-desktop/1.0.0',
          applied_at: '2026-07-29T00:00:00.000Z',
        },
        {
          version: 5,
          name: 'run_output_summary',
          checksum_sha256: GENERATION_DATABASE_SCHEMA_V5_CHECKSUM,
          app_version: 'hoodmagic-desktop/1.0.0',
          applied_at: '2026-07-29T00:00:00.000Z',
        },
        {
          version: 6,
          name: 'legacy_workflow_run_snapshot_projection',
          checksum_sha256: GENERATION_DATABASE_SCHEMA_V6_CHECKSUM,
          app_version: 'hoodmagic-desktop/1.0.0',
          applied_at: '2026-07-29T00:00:00.000Z',
        },
        {
          version: 7,
          name: 'run_lifecycle_progress',
          checksum_sha256: GENERATION_DATABASE_SCHEMA_V7_CHECKSUM,
          app_version: 'hoodmagic-desktop/1.0.0',
          applied_at: '2026-07-29T00:00:00.000Z',
        },
        {
          version: 8,
          name: 'asset_adoption_identity',
          checksum_sha256: GENERATION_DATABASE_SCHEMA_V8_CHECKSUM,
          app_version: 'hoodmagic-desktop/1.0.0',
          applied_at: '2026-07-29T00:00:00.000Z',
        },
        ...workbenchMigrations.map(({ version, name, checksum }) => ({ version, name, checksum_sha256: checksum, app_version: 'hoodmagic-desktop/1.0.0', applied_at: '2026-07-29T00:00:00.000Z' })),
        { version: 16, name: GENERATION_DATABASE_SCHEMA_V16_MIGRATION.name, checksum_sha256: GENERATION_DATABASE_SCHEMA_V16_MIGRATION.checksum, app_version: 'hoodmagic-desktop/1.0.0', applied_at: '2026-07-29T00:00:00.000Z' },
        { version: 17, name: DIRECTOR_SCHEMA_V17_MIGRATION.name, checksum_sha256: DIRECTOR_SCHEMA_V17_MIGRATION.checksum, app_version: 'hoodmagic-desktop/1.0.0', applied_at: '2026-07-29T00:00:00.000Z' },
        { version: 18, name: PROVIDER_WORKSPACE_SCHEMA_V18_MIGRATION.name, checksum_sha256: PROVIDER_WORKSPACE_SCHEMA_V18_MIGRATION.checksum, app_version: 'hoodmagic-desktop/1.0.0', applied_at: '2026-07-29T00:00:00.000Z' },
        { version: 19, name: STORYBOARD_SCHEMA_V19_MIGRATION.name, checksum_sha256: STORYBOARD_SCHEMA_V19_MIGRATION.checksum, app_version: 'hoodmagic-desktop/1.0.0', applied_at: '2026-07-29T00:00:00.000Z' },
        { version: 20, name: STORYBOARD_UI_COMPATIBILITY_V20_MIGRATION.name, checksum_sha256: STORYBOARD_UI_COMPATIBILITY_V20_MIGRATION.checksum, app_version: 'hoodmagic-desktop/1.0.0', applied_at: '2026-07-29T00:00:00.000Z' },
        { version: 21, name: STORYBOARD_MOTION_COMPATIBILITY_V21_MIGRATION.name, checksum_sha256: STORYBOARD_MOTION_COMPATIBILITY_V21_MIGRATION.checksum, app_version: 'hoodmagic-desktop/1.0.0', applied_at: '2026-07-29T00:00:00.000Z' },
        { version: 22, name: STORYBOARD_TEXT_EXECUTION_V22_MIGRATION.name, checksum_sha256: STORYBOARD_TEXT_EXECUTION_V22_MIGRATION.checksum, app_version: 'hoodmagic-desktop/1.0.0', applied_at: '2026-07-29T00:00:00.000Z' },
        { version: 23, name: LIBRARY_CATEGORIES_V23_MIGRATION.name, checksum_sha256: LIBRARY_CATEGORIES_V23_MIGRATION.checksum, app_version: 'hoodmagic-desktop/1.0.0', applied_at: '2026-07-29T00:00:00.000Z' },
        { version: 24, name: CREATIVE_SCHEMA_V24_MIGRATION.name, checksum_sha256: CREATIVE_SCHEMA_V24_MIGRATION.checksum, app_version: 'hoodmagic-desktop/1.0.0', applied_at: '2026-07-29T00:00:00.000Z' },
        { version: 25, name: ANIMATION_LIFECYCLE_V25_MIGRATION.name, checksum_sha256: ANIMATION_LIFECYCLE_V25_MIGRATION.checksum, app_version: 'hoodmagic-desktop/1.0.0', applied_at: '2026-07-29T00:00:00.000Z' },
        { version: 26, name: NATIVE_EXECUTION_V26_MIGRATION.name, checksum_sha256: NATIVE_EXECUTION_V26_MIGRATION.checksum, app_version: 'hoodmagic-desktop/1.0.0', applied_at: '2026-07-29T00:00:00.000Z' },
        { version: 27, name: CREATIVE_SESSION_DELETION_V27_MIGRATION.name, checksum_sha256: CREATIVE_SESSION_DELETION_V27_MIGRATION.checksum, app_version: 'hoodmagic-desktop/1.0.0', applied_at: '2026-07-29T00:00:00.000Z' },
      ])
      expect(
        (database.prepare('PRAGMA table_info(generation_runs)').all() as Array<{ name: string }>).map(
          ({ name }) => name,
        ),
      ).toContain('output_summary_json')
      expect(
        (database.prepare('PRAGMA table_info(generation_runs)').all() as Array<{ name: string }>).map(
          ({ name }) => name,
        ),
      ).toContain('legacy_workflow_projection')
      expect(
        (database.prepare('PRAGMA table_info(generation_runs)').all() as Array<{ name: string }>).map(
          ({ name }) => name,
        ),
      ).toContain('progress_json')
      expect(
        (database.prepare('PRAGMA table_info(generation_runs)').all() as Array<{ name: string }>).map(
          ({ name }) => name,
        ),
      ).toContain('purpose')
      expect(
        (database.prepare('PRAGMA table_info(artifacts)').all() as Array<{ name: string }>).map(({ name }) => name),
      ).toEqual(expect.arrayContaining(['origin', 'associated_artifacts_json']))
      expect(
        (database.prepare('PRAGMA table_info(generation_execution_scopes)').all() as Array<{ name: string }>)
          .map(({ name }) => name),
      ).toContain('book_id')

      const tables = database
        .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .all()
        .map(({ name }) => name)
      expect(tables).toEqual([
        'animation_documents',
        'animation_editor_leases',
        'animation_receipts',
        'animation_render_archives',
        'animation_renders',
        'animation_source_tombstones',
        'animation_versions',
        'artifact_remote_links',
        'artifacts',
        'canonical_usage_aliases',
        'canonical_usage_projection_cursors',
        'canonical_usage_records',
        'canonical_usage_state',
        'chat_audio_drafts',
        'chat_audio_messages',
        'chat_text_drafts',
        'chat_text_generation_outputs',
        'chat_text_generation_owners',
        'chat_text_messages',
        'chat_text_receipts',
        'chat_text_versions',
        'command_claims',
        'creative_continuation',
        'creative_document',
        'creative_events',
        'creative_extension',
        'creative_lease',
        'creative_link',
        'creative_observation',
        'creative_operation',
        'creative_project',
        'creative_receipts',
        'creative_session',
        'creative_session_tombstones',
        'creative_settings',
        'creative_task',
        'creative_work',
        'creative_workspace',

        'director_output_sources',
        'director_receipts',
        'director_recoveries',
        'director_scene_previews',
        'director_scene_versions',
        'director_scenes',
        'director_state',
        'execution_leases',
        'generation_execution_scopes',
        'generation_retention_policy',
        'generation_runs',
        'materialization_journal',
        'migration_quarantine',
        'migration_runs',
        'migration_workflow_journal',
        'provider_bindings',
        'provider_task_routing_snapshots',
        'run_artifact_refs',
        'run_event_archive',
        'run_event_identities',
        'run_events',
        'run_terminal_event_guards',
        'schema_migrations',
        'selections',
        'storyboard_books',
        'storyboard_cell_versions',
        'storyboard_cells',
        'storyboard_checkpoints',
        'storyboard_columns',
        'storyboard_commands',
        'storyboard_generation_requests',
        'storyboard_output_links',
        'storyboard_rows',
        'storyboard_shot_snapshots',
        'storyboard_view_preferences',
        'workbench_content_roots',
        'workbench_imported_outputs',
        'workbench_imported_snapshots',
        'workbench_legacy_source_mappings',
        'workbench_library_categories',
        'workbench_library_entries',
        'workbench_library_folders',
        'workbench_library_placements',
        'workbench_library_state',
        'workbench_managed_content',
        'workbench_mutation_receipts',
        'workbench_operations',
        'workbench_portrait_migrations',
        'workbench_public_upload_consents',
        'workbench_template_edit_contexts',
        'workbench_template_folders',
        'workbench_template_legacy_mappings',
        'workbench_template_state',
        'workbench_template_tombstones',
        'workbench_template_versions',
        'workbench_templates',
        'workflow_event_retention',
        'workflows',
      ])
    } finally {
      database.close()
    }
  })

  it('upgrades a real V1 journal through the current schema and permits write-ahead pending rows before artifacts exist', () => {
    const database = databaseFixture()
    try {
      database.exec(GENERATION_DATABASE_SCHEMA_V1_SQL)
      database
        .prepare(
          'INSERT INTO schema_migrations(version, name, checksum_sha256, app_version, applied_at) VALUES (?, ?, ?, ?, ?)',
        )
        .run(
          1,
          'initial_indexed_generation_runtime',
          GENERATION_DATABASE_SCHEMA_V1_CHECKSUM,
          'hoodmagic-desktop/1.0.0',
          '2026-07-29T00:00:00.000Z',
        )
      database.exec(`PRAGMA application_id=${GENERATION_DATABASE_APPLICATION_ID}; PRAGMA user_version=1;`)
      insertWorkflow(database)
      insertRun(database)
      database
        .prepare(`
          INSERT INTO artifacts(
            id, workflow_id, run_id, node_id, media_kind, role, output_index,
            is_primary, availability, locator_kind, locator_value,
            content_identity, metadata_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          'artifact-v1',
          'workflow-1',
          'run-1',
          'node-1',
          'image',
          'primary',
          0,
          1,
          'available',
          'controlled_local',
          'hoodmagic-media://image/artifact-v1',
          'sha256:artifact-v1',
          '{}',
          '2026-07-29T00:00:01.000Z',
        )
      database
        .prepare(`
          INSERT INTO materialization_journal(
            operation_id, workflow_id, run_id, artifact_id, node_id, operation, state,
            source_locator_redacted, target_locator_redacted, attempts, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          'legacy-operation',
          'workflow-1',
          'run-1',
          'artifact-v1',
          'node-1',
          'generation_output',
          'committed',
          null,
          null,
          1,
          '2026-07-29T00:00:01.000Z',
          '2026-07-29T00:00:02.000Z',
        )

      openGenerationDatabase(database, '2026-07-31T00:00:00.000Z')

      expect(pragmaNumber(database, 'user_version')).toBe(GENERATION_DATABASE_SCHEMA_VERSION)
      expect(database.prepare('SELECT version, checksum_sha256 FROM schema_migrations ORDER BY version').all()).toEqual(
        [
          { version: 1, checksum_sha256: GENERATION_DATABASE_SCHEMA_V1_CHECKSUM },
          { version: 2, checksum_sha256: GENERATION_DATABASE_SCHEMA_V2_CHECKSUM },
          { version: 3, checksum_sha256: GENERATION_DATABASE_SCHEMA_V3_CHECKSUM },
          { version: 4, checksum_sha256: GENERATION_DATABASE_SCHEMA_V4_CHECKSUM },
          { version: 5, checksum_sha256: GENERATION_DATABASE_SCHEMA_V5_CHECKSUM },
          { version: 6, checksum_sha256: GENERATION_DATABASE_SCHEMA_V6_CHECKSUM },
          { version: 7, checksum_sha256: GENERATION_DATABASE_SCHEMA_V7_CHECKSUM },
          { version: 8, checksum_sha256: GENERATION_DATABASE_SCHEMA_V8_CHECKSUM },
          ...workbenchMigrations.map(({ version, checksum }) => ({ version, checksum_sha256: checksum })),
          { version: 16, checksum_sha256: GENERATION_DATABASE_SCHEMA_V16_MIGRATION.checksum },
          { version: 17, checksum_sha256: DIRECTOR_SCHEMA_V17_MIGRATION.checksum },
          { version: 18, checksum_sha256: PROVIDER_WORKSPACE_SCHEMA_V18_MIGRATION.checksum },
          { version: 19, checksum_sha256: STORYBOARD_SCHEMA_V19_MIGRATION.checksum },
          { version: 20, checksum_sha256: STORYBOARD_UI_COMPATIBILITY_V20_MIGRATION.checksum },
          { version: 21, checksum_sha256: STORYBOARD_MOTION_COMPATIBILITY_V21_MIGRATION.checksum },
          { version: 22, checksum_sha256: STORYBOARD_TEXT_EXECUTION_V22_MIGRATION.checksum },
          { version: 23, checksum_sha256: LIBRARY_CATEGORIES_V23_MIGRATION.checksum },
          { version: 24, checksum_sha256: CREATIVE_SCHEMA_V24_MIGRATION.checksum },
          { version: 25, checksum_sha256: ANIMATION_LIFECYCLE_V25_MIGRATION.checksum },
          { version: 26, checksum_sha256: NATIVE_EXECUTION_V26_MIGRATION.checksum },
          { version: 27, checksum_sha256: CREATIVE_SESSION_DELETION_V27_MIGRATION.checksum },
        ],
      )
      expect(
        database
          .prepare(
            'SELECT operation_id, state, artifacts_json, attempts FROM materialization_journal WHERE operation_id = ?',
          )
          .get('legacy-operation'),
      ).toEqual({ operation_id: 'legacy-operation', state: 'completed', artifacts_json: '[]', attempts: 1 })

      database
        .prepare(`
          INSERT INTO materialization_journal(
            operation_id, workflow_id, run_id, node_id, operation, state,
            artifacts_json, attempts, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          'generation-output:run-before-artifact',
          'workflow-1',
          'run-before-artifact',
          'node-before-artifact',
          'generation_output',
          'pending',
          '[]',
          0,
          '2026-07-31T00:00:01.000Z',
          '2026-07-31T00:00:01.000Z',
        )
      expect(
        database
          .prepare('SELECT state FROM materialization_journal WHERE operation_id = ?')
          .get('generation-output:run-before-artifact'),
      ).toEqual({ state: 'pending' })
      assertGenerationDatabaseIntegrity(database)
    } finally {
      database.close()
    }
  })

  it('backfills event identities, terminal guards, replay floors, and policy from a real V2 database', () => {
    const database = databaseFixture()
    try {
      database.exec(GENERATION_DATABASE_SCHEMA_V1_SQL)
      database.exec(GENERATION_DATABASE_SCHEMA_V2_SQL)
      for (const [version, name, checksum] of [
        [1, 'initial_indexed_generation_runtime', GENERATION_DATABASE_SCHEMA_V1_CHECKSUM],
        [2, 'materialization_journal_write_ahead', GENERATION_DATABASE_SCHEMA_V2_CHECKSUM],
      ] as const) {
        database
          .prepare(
            'INSERT INTO schema_migrations(version, name, checksum_sha256, app_version, applied_at) VALUES (?, ?, ?, ?, ?)',
          )
          .run(version, name, checksum, 'hoodmagic-desktop/1.0.0', '2026-07-29T00:00:00.000Z')
      }
      database.exec(`PRAGMA application_id=${GENERATION_DATABASE_APPLICATION_ID}; PRAGMA user_version=2;`)
      insertWorkflow(database)
      insertRun(database)
      database
        .prepare(`
          INSERT INTO run_events(
            event_id, workflow_id, node_id, run_id, workflow_sequence, run_sequence,
            type, revision, occurred_at, correlation_id, payload_json, persisted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          'event-v2-terminal',
          'workflow-1',
          'node-1',
          'run-1',
          1,
          1,
          'run.succeeded',
          1,
          '2026-07-29T00:00:01.000Z',
          'command-1',
          '{"artifactIds":["artifact-1"]}',
          '2026-07-29T00:00:01.000Z',
        )

      openGenerationDatabase(database, '2026-07-31T00:00:00.000Z')

      expect(pragmaNumber(database, 'user_version')).toBe(GENERATION_DATABASE_SCHEMA_VERSION)
      expect(database.prepare('SELECT version, checksum_sha256 FROM schema_migrations ORDER BY version').all()).toEqual(
        [
          { version: 1, checksum_sha256: GENERATION_DATABASE_SCHEMA_V1_CHECKSUM },
          { version: 2, checksum_sha256: GENERATION_DATABASE_SCHEMA_V2_CHECKSUM },
          { version: 3, checksum_sha256: GENERATION_DATABASE_SCHEMA_V3_CHECKSUM },
          { version: 4, checksum_sha256: GENERATION_DATABASE_SCHEMA_V4_CHECKSUM },
          { version: 5, checksum_sha256: GENERATION_DATABASE_SCHEMA_V5_CHECKSUM },
          { version: 6, checksum_sha256: GENERATION_DATABASE_SCHEMA_V6_CHECKSUM },
          { version: 7, checksum_sha256: GENERATION_DATABASE_SCHEMA_V7_CHECKSUM },
          { version: 8, checksum_sha256: GENERATION_DATABASE_SCHEMA_V8_CHECKSUM },
          ...workbenchMigrations.map(({ version, checksum }) => ({ version, checksum_sha256: checksum })),
          { version: 16, checksum_sha256: GENERATION_DATABASE_SCHEMA_V16_MIGRATION.checksum },
          { version: 17, checksum_sha256: DIRECTOR_SCHEMA_V17_MIGRATION.checksum },
          { version: 18, checksum_sha256: PROVIDER_WORKSPACE_SCHEMA_V18_MIGRATION.checksum },
          { version: 19, checksum_sha256: STORYBOARD_SCHEMA_V19_MIGRATION.checksum },
          { version: 20, checksum_sha256: STORYBOARD_UI_COMPATIBILITY_V20_MIGRATION.checksum },
          { version: 21, checksum_sha256: STORYBOARD_MOTION_COMPATIBILITY_V21_MIGRATION.checksum },
          { version: 22, checksum_sha256: STORYBOARD_TEXT_EXECUTION_V22_MIGRATION.checksum },
          { version: 23, checksum_sha256: LIBRARY_CATEGORIES_V23_MIGRATION.checksum },
          { version: 24, checksum_sha256: CREATIVE_SCHEMA_V24_MIGRATION.checksum },
          { version: 25, checksum_sha256: ANIMATION_LIFECYCLE_V25_MIGRATION.checksum },
          { version: 26, checksum_sha256: NATIVE_EXECUTION_V26_MIGRATION.checksum },
          { version: 27, checksum_sha256: CREATIVE_SESSION_DELETION_V27_MIGRATION.checksum },
        ],
      )
      expect(
        database
          .prepare(`
            SELECT event_id, workflow_id, run_id, workflow_sequence, run_sequence, identity_sha256
            FROM run_event_identities
          `)
          .all(),
      ).toEqual([
        {
          event_id: 'event-v2-terminal',
          workflow_id: 'workflow-1',
          run_id: 'run-1',
          workflow_sequence: 1,
          run_sequence: 1,
          identity_sha256: expect.stringMatching(/^[a-f0-9]{64}$/u),
        },
      ])
      expect(database.prepare('SELECT run_id, event_id, type FROM run_terminal_event_guards').all()).toEqual([
        { run_id: 'run-1', event_id: 'event-v2-terminal', type: 'run.succeeded' },
      ])
      expect(database.prepare('SELECT * FROM workflow_event_retention').all()).toEqual([
        { workflow_id: 'workflow-1', replay_floor: 0, compacted_at: null },
      ])
      expect(database.prepare('SELECT * FROM generation_retention_policy').all()).toEqual([
        { singleton_id: 1, event_replay_days: null, terminal_run_days: null, max_events_per_pass: 1000 },
      ])
    } finally {
      database.close()
    }
  })

  it('upgrades V3 history with multiple terminal events without losing identities or failing the guard constraint', () => {
    const database = databaseFixture()
    try {
      database.exec(GENERATION_DATABASE_SCHEMA_V1_SQL)
      database.exec(GENERATION_DATABASE_SCHEMA_V2_SQL)
      database.exec(GENERATION_DATABASE_SCHEMA_V3_SQL)
      database.exec('DROP INDEX run_events_one_terminal_idx')
      for (const [version, name, checksum] of [
        [1, 'initial_indexed_generation_runtime', GENERATION_DATABASE_SCHEMA_V1_CHECKSUM],
        [2, 'materialization_journal_write_ahead', GENERATION_DATABASE_SCHEMA_V2_CHECKSUM],
        [3, 'provider_task_routing_sidecar', GENERATION_DATABASE_SCHEMA_V3_CHECKSUM],
      ] as const) {
        database
          .prepare(
            'INSERT INTO schema_migrations(version, name, checksum_sha256, app_version, applied_at) VALUES (?, ?, ?, ?, ?)',
          )
          .run(version, name, checksum, 'hoodmagic-desktop/1.0.0', '2026-07-29T00:00:00.000Z')
      }
      database.exec(`PRAGMA application_id=${GENERATION_DATABASE_APPLICATION_ID}; PRAGMA user_version=3;`)
      insertWorkflow(database)
      insertRun(database)
      const insertEvent = database.prepare(`
        INSERT INTO run_events(
          event_id, workflow_id, node_id, run_id, workflow_sequence, run_sequence,
          type, revision, occurred_at, correlation_id, payload_json, persisted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      insertEvent.run(
        'event-v3-failed',
        'workflow-1',
        'node-1',
        'run-1',
        1,
        1,
        'run.failed',
        1,
        '2026-07-29T00:00:01.000Z',
        'command-1',
        '{"code":"transient"}',
        '2026-07-29T00:00:01.000Z',
      )
      insertEvent.run(
        'event-v3-succeeded',
        'workflow-1',
        'node-1',
        'run-1',
        2,
        2,
        'run.succeeded',
        2,
        '2026-07-29T00:00:02.000Z',
        'command-1',
        '{"artifactIds":["artifact-1"]}',
        '2026-07-29T00:00:02.000Z',
      )

      expect(() => openGenerationDatabase(database, '2026-07-31T00:00:00.000Z')).not.toThrow()
      expect(pragmaNumber(database, 'user_version')).toBe(GENERATION_DATABASE_SCHEMA_VERSION)
      expect(
        database
          .prepare(
            'SELECT event_id, workflow_sequence, run_sequence FROM run_event_identities ORDER BY workflow_sequence',
          )
          .all(),
      ).toEqual([
        { event_id: 'event-v3-failed', workflow_sequence: 1, run_sequence: 1 },
        { event_id: 'event-v3-succeeded', workflow_sequence: 2, run_sequence: 2 },
      ])
      expect(database.prepare('SELECT run_id, event_id, type FROM run_terminal_event_guards').all()).toEqual([
        { run_id: 'run-1', event_id: 'event-v3-succeeded', type: 'run.succeeded' },
      ])
    } finally {
      database.close()
    }
  })

  it('is idempotent and refuses a changed migration checksum', () => {
    const database = databaseFixture()
    try {
      openGenerationDatabase(database, '2026-07-29T00:00:00.000Z')
      openGenerationDatabase(database, '2026-07-30T00:00:00.000Z')
      expect(database.prepare('SELECT applied_at FROM schema_migrations').get()).toEqual({
        applied_at: '2026-07-29T00:00:00.000Z',
      })

      database.prepare('UPDATE schema_migrations SET checksum_sha256 = ? WHERE version = 1').run('0'.repeat(64))
      expect(() => openGenerationDatabase(database)).toThrow(/checksum does not match/u)
    } finally {
      database.close()
    }
  })

  it('refuses databases owned by another application or a newer schema', () => {
    const foreign = databaseFixture()
    try {
      foreign.exec('PRAGMA application_id=1234')
      expect(() => openGenerationDatabase(foreign)).toThrow(/owned by application id 1234/u)
    } finally {
      foreign.close()
    }

    const future = databaseFixture()
    try {
      future.exec(`PRAGMA application_id=${GENERATION_DATABASE_APPLICATION_ID}`)
      future.exec(`PRAGMA user_version=${GENERATION_DATABASE_SCHEMA_VERSION + 1}`)
      expect(() => openGenerationDatabase(future)).toThrow(/newer than supported/u)
    } finally {
      future.close()
    }
  })

  it('supports deferred claim-before-run and rejects an orphan at commit', () => {
    const database = databaseFixture()
    try {
      openGenerationDatabase(database)
      insertWorkflow(database)
      transaction(database, () => {
        database
          .prepare(`
            INSERT INTO command_claims(command_id, workflow_id, fingerprint, run_id, claimed_at)
            VALUES (?, ?, ?, ?, ?)
          `)
          .run('command-run-1', 'workflow-1', 'fingerprint-run-1', 'run-1', '2026-07-29T00:00:00.000Z')
        insertRun(database)
      })

      expect(() =>
        transaction(database, () => {
          database
            .prepare(`
              INSERT INTO command_claims(command_id, workflow_id, fingerprint, run_id, claimed_at)
              VALUES (?, ?, ?, ?, ?)
            `)
            .run('orphan-command', 'workflow-1', 'orphan-fingerprint', 'orphan-run', '2026-07-29T00:00:00.000Z')
        }),
      ).toThrow(/FOREIGN KEY constraint failed/u)
      expect(
        database.prepare('SELECT command_id FROM command_claims WHERE command_id = ?').get('orphan-command'),
      ).toBeUndefined()
    } finally {
      database.close()
    }
  })

  it('enforces normalized provider identity and compound artifact ownership', () => {
    const database = databaseFixture()
    try {
      openGenerationDatabase(database)
      insertWorkflow(database)
      insertRun(database)
      insertRun(database, {
        id: 'run-2',
        commandId: 'command-run-2',
        commandFingerprint: 'fingerprint-run-2',
        sequence: 2,
      })
      database
        .prepare(`
          INSERT INTO provider_bindings(
            run_id, workflow_id, provider, account_scope, provider_task_id, bound_at
          ) VALUES (?, ?, ?, ?, ?, ?)
        `)
        .run('run-1', 'workflow-1', 'provider-a', 'account-a', 'task-a', '2026-07-29T00:00:01.000Z')
      expect(() =>
        database
          .prepare(`
            INSERT INTO provider_bindings(
              run_id, workflow_id, provider, account_scope, provider_task_id, bound_at
            ) VALUES (?, ?, ?, ?, ?, ?)
          `)
          .run('run-2', 'workflow-1', 'provider-a', 'account-a', 'task-a', '2026-07-29T00:00:02.000Z'),
      ).toThrow(/UNIQUE constraint failed: provider_bindings.provider/u)

      expect(() =>
        database
          .prepare(`
            INSERT INTO artifacts(
              id, workflow_id, run_id, node_id, media_kind, role, output_index,
              is_primary, availability, locator_kind, locator_value,
              content_identity, metadata_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `)
          .run(
            'artifact-wrong-owner',
            'workflow-1',
            'run-1',
            'another-node',
            'image',
            'primary',
            0,
            1,
            'available',
            'controlled_local',
            'hoodmagic-media://image/artifact-wrong-owner',
            'sha256:artifact',
            '{}',
            '2026-07-29T00:00:01.000Z',
          ),
      ).toThrow(/FOREIGN KEY constraint failed/u)
      assertGenerationDatabaseIntegrity(database)
    } finally {
      database.close()
    }
  })

  it('enforces terminal, event, link and selection invariants', () => {
    const database = databaseFixture()
    try {
      openGenerationDatabase(database)
      insertWorkflow(database)
      expect(() =>
        insertRun(database, {
          id: 'run-invalid-terminal',
          commandId: 'command-invalid-terminal',
          commandFingerprint: 'fingerprint-invalid-terminal',
          status: 'succeeded',
        }),
      ).toThrow(/CHECK constraint failed/u)
      insertRun(database)

      expect(() =>
        database
          .prepare(`
            INSERT INTO selections(
              workflow_id, node_id, selection_id, policy, availability, revision,
              has_newer_version, run_id, artifact_id, submission_sequence, accepted_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `)
          .run(
            'workflow-1',
            'node-1',
            'selection-invalid',
            'pinned',
            'available',
            0,
            0,
            null,
            null,
            null,
            null,
            '2026-07-29T00:00:01.000Z',
          ),
      ).toThrow(/CHECK constraint failed/u)
    } finally {
      database.close()
    }
  })

  it('uses the exact production indices for keyset history and active recovery', () => {
    const database = databaseFixture()
    try {
      openGenerationDatabase(database)
      insertWorkflow(database)
      insertRun(database)

      const nodePlan = database
        .prepare(`
          EXPLAIN QUERY PLAN
          SELECT id
          FROM generation_runs
          WHERE workflow_id = ? AND node_id = ?
            AND (submission_sequence > ? OR (submission_sequence = ? AND id > ?))
          ORDER BY submission_sequence, id
          LIMIT 101
        `)
        .all('workflow-1', 'node-1', 0, 0, '')
        .map((row) => String(row.detail))
        .join('\n')
      const recoveryPlan = database
        .prepare(`
          EXPLAIN QUERY PLAN
          SELECT workflow_id, id
          FROM generation_runs
          WHERE legacy_workflow_projection = 0
            AND status NOT IN ('cancelled', 'failed', 'interrupted', 'succeeded')
          ORDER BY updated_at, workflow_id, id
        `)
        .all()
        .map((row) => String(row.detail))
        .join('\n')

      expect(nodePlan).toContain('generation_runs_node_cursor_idx')
      expect(recoveryPlan).toContain('generation_runs_legacy_workflow_active_recovery_idx')
    } finally {
      database.close()
    }
  })
})
