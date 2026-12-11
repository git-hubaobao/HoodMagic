export type {
  ControlledArtifactPathResolver,
  GenerationStoreCutoverPointer,
  GenerationStorePointer,
  GenerationStoreRollbackPointer,
  LegacyBackupEntry,
  LegacyBackupManifest,
  LegacyMigrationReport,
  LegacyMigrationResult,
  PreparedLegacyBackup,
  ShadowReadComparison,
  WorkflowMigrationCounts,
  WorkflowMigrationResult,
} from './LegacyMigrationBackup'
export {
  assertLegacyBackupReadOnly,
  prepareLegacyGenerationBackup,
} from './LegacyMigrationBackup'
export {
  activateSqliteGenerationCutover,
  reactivateSqliteGenerationCutover,
  recoverGenerationStorePointer,
  rollbackSqliteGenerationCutover,
} from './LegacyMigrationCutover'
export {
  loadLegacyMigrationResult,
  loadPreparedLegacyBackup,
} from './LegacyMigrationEvidence'
export { scrubMigrationSecrets } from './LegacyMigrationQuarantine'
export { migrateLegacyGenerationBackup } from './LegacyMigrationRunner'
export { compareLegacyBackupWithSqlite } from './LegacyMigrationShadow'
