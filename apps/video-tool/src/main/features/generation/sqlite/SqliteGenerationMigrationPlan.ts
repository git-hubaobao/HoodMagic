import { CREATIVE_SESSION_DELETION_V27_MIGRATION } from '../../../creative/CreativeSessionDeletionSchema'
import { NATIVE_EXECUTION_V26_MIGRATION } from '../../../creative/NativeExecutionSchema'
import { STORYBOARD_SCHEMA_V19_MIGRATION } from '../../../workbench/storyboard/SqliteStoryboardSchema'
import { CREATIVE_SCHEMA_V24_MIGRATION } from '../../../creative/CreativeSchema'
import { ANIMATION_LIFECYCLE_V25_MIGRATION } from '../../../animation/AnimationLifecycleSchema'
import { STORYBOARD_UI_COMPATIBILITY_V20_MIGRATION } from '../../../workbench/storyboard/SqliteStoryboardUiCompatibility'
import { STORYBOARD_MOTION_COMPATIBILITY_V21_MIGRATION } from '../../../workbench/storyboard/SqliteStoryboardMotionCompatibility'
import { STORYBOARD_TEXT_EXECUTION_V22_MIGRATION } from '../../../workbench/storyboard/SqliteStoryboardTextExecutionCompatibility'
import { PROVIDER_WORKSPACE_SCHEMA_V18_MIGRATION } from './SqliteProviderWorkspaceMigration'
import { WORKBENCH_TEMPLATE_SCHEMA_V15_MIGRATION } from '../../../workbench/templates/SqliteTemplateLifecycleSchema'
import { DIRECTOR_SCHEMA_V14_MIGRATION, DIRECTOR_SCHEMA_V17_MIGRATION } from '../../../workbench/director/SqliteDirectorSchema'
import { CHAT_AUDIO_SCHEMA_V13_MIGRATION } from '../../../workbench/chatAudio/SqliteChatAudioSchema'
import { WORKBENCH_SCHEMA_V9_MIGRATION } from './SqliteWorkbenchSchema'
import { LIBRARY_CATEGORIES_V23_MIGRATION } from './SqliteLibraryCategoriesSchema'
import { WORKBENCH_TEMPLATE_SCHEMA_V12_MIGRATION } from '../../../workbench/templates/SqliteTemplateSchema'
import { IMPORTED_RESULT_SCHEMA_V11_MIGRATION } from '../../../workbench/projects/SqliteImportedResultSchema'
import { CANONICAL_USAGE_SCHEMA_V10_MIGRATION } from '../../../usage/SqliteCanonicalUsageSchema'
import type { GenerationDatabaseSchemaDefinition } from './SqliteGenerationDatabaseLifecycle'
import { backfillGenerationEventRetentionRecords } from './SqliteGenerationRetentionIdentity'
import { GENERATION_DATABASE_SCHEMA_V16_MIGRATION } from './SqliteGenerationResultTransferMigration'
import {
  GENERATION_EVENT_RETENTION_SCHEMA_CHECKSUM,
  GENERATION_EVENT_RETENTION_SCHEMA_SQL,
} from './SqliteGenerationRetentionSchema'
import {
  GENERATION_DATABASE_SCHEMA_V2_CHECKSUM,
  GENERATION_DATABASE_SCHEMA_V2_SQL,
  GENERATION_DATABASE_SCHEMA_V3_CHECKSUM,
  GENERATION_DATABASE_SCHEMA_V3_SQL,
  GENERATION_DATABASE_SCHEMA_V5_CHECKSUM,
  GENERATION_DATABASE_SCHEMA_V5_SQL,
  GENERATION_DATABASE_SCHEMA_V6_CHECKSUM,
  GENERATION_DATABASE_SCHEMA_V6_SQL,
  GENERATION_DATABASE_SCHEMA_V7_CHECKSUM,
  GENERATION_DATABASE_SCHEMA_V7_SQL,
  GENERATION_DATABASE_SCHEMA_V8_CHECKSUM,
  GENERATION_DATABASE_SCHEMA_V8_SQL,
} from './SqliteGenerationSchemaMigrations'

export const createGenerationDatabaseMigrationPlan = (
  input: Readonly<{
    applicationId: number
    initialChecksum: string
    initialSql: string
    version: number
  }>,
): GenerationDatabaseSchemaDefinition => ({
  applicationId: input.applicationId,
  migrations: Object.freeze([
    Object.freeze({
      version: 1,
      name: 'initial_indexed_generation_runtime',
      checksum: input.initialChecksum,
      sql: input.initialSql,
    }),
    Object.freeze({
      version: 2,
      name: 'materialization_journal_write_ahead',
      checksum: GENERATION_DATABASE_SCHEMA_V2_CHECKSUM,
      sql: GENERATION_DATABASE_SCHEMA_V2_SQL,
    }),
    Object.freeze({
      version: 3,
      name: 'provider_task_routing_sidecar',
      checksum: GENERATION_DATABASE_SCHEMA_V3_CHECKSUM,
      sql: GENERATION_DATABASE_SCHEMA_V3_SQL,
    }),
    Object.freeze({
      version: 4,
      name: 'event_retention_compaction',
      checksum: GENERATION_EVENT_RETENTION_SCHEMA_CHECKSUM,
      sql: GENERATION_EVENT_RETENTION_SCHEMA_SQL,
      apply: backfillGenerationEventRetentionRecords,
    }),
    Object.freeze({
      version: 5,
      name: 'run_output_summary',
      checksum: GENERATION_DATABASE_SCHEMA_V5_CHECKSUM,
      sql: GENERATION_DATABASE_SCHEMA_V5_SQL,
    }),
    Object.freeze({
      version: 6,
      name: 'legacy_workflow_run_snapshot_projection',
      checksum: GENERATION_DATABASE_SCHEMA_V6_CHECKSUM,
      sql: GENERATION_DATABASE_SCHEMA_V6_SQL,
    }),
    Object.freeze({
      version: 7,
      name: 'run_lifecycle_progress',
      checksum: GENERATION_DATABASE_SCHEMA_V7_CHECKSUM,
      sql: GENERATION_DATABASE_SCHEMA_V7_SQL,
    }),
    Object.freeze({
      version: 8,
      name: 'asset_adoption_identity',
      checksum: GENERATION_DATABASE_SCHEMA_V8_CHECKSUM,
      sql: GENERATION_DATABASE_SCHEMA_V8_SQL,
    }),
    WORKBENCH_SCHEMA_V9_MIGRATION,
    CANONICAL_USAGE_SCHEMA_V10_MIGRATION,
    IMPORTED_RESULT_SCHEMA_V11_MIGRATION,
    WORKBENCH_TEMPLATE_SCHEMA_V12_MIGRATION,
    CHAT_AUDIO_SCHEMA_V13_MIGRATION,
    DIRECTOR_SCHEMA_V14_MIGRATION,
    WORKBENCH_TEMPLATE_SCHEMA_V15_MIGRATION,
    GENERATION_DATABASE_SCHEMA_V16_MIGRATION,
    DIRECTOR_SCHEMA_V17_MIGRATION,
    PROVIDER_WORKSPACE_SCHEMA_V18_MIGRATION,
    STORYBOARD_SCHEMA_V19_MIGRATION,
    STORYBOARD_UI_COMPATIBILITY_V20_MIGRATION,
    STORYBOARD_MOTION_COMPATIBILITY_V21_MIGRATION,
    STORYBOARD_TEXT_EXECUTION_V22_MIGRATION,
    LIBRARY_CATEGORIES_V23_MIGRATION,
    CREATIVE_SCHEMA_V24_MIGRATION,
    ANIMATION_LIFECYCLE_V25_MIGRATION,
    NATIVE_EXECUTION_V26_MIGRATION,
    CREATIVE_SESSION_DELETION_V27_MIGRATION,
  ]),
  version: input.version,
})
