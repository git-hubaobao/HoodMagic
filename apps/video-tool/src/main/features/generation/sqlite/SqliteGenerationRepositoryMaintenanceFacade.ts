import type {
  ExecuteGenerationEventCompactionInput,
  GenerationDatabaseBackupEvidence,
  GenerationDatabaseImportEvidence,
  GenerationDatabaseIntegrityEvidence,
  GenerationEventCompactionEvidence,
  GenerationEventCompactionPlan,
  GenerationMaterializationJournalEntry,
  GenerationMaterializationRetentionInput,
  GenerationOrphanSweepEvidence,
  GenerationOrphanSweepPlan,
  GenerationRetentionPolicy,
  GenerationRunRetentionPlan,
  GenerationStorageMaintenanceSnapshot,
  MarkGenerationOrphansInput,
  PlanGenerationEventCompactionInput,
  PlanGenerationRunRetentionInput,
  SqliteGenerationRepositoryMaintenance,
  StartGenerationMaterializationInput,
  SweepGenerationOrphansInput,
  TransitionGenerationMaterializationInput,
  UpdateGenerationRetentionPolicyInput,
} from './SqliteGenerationRepositoryMaintenance'
import { SqliteGenerationRepositoryUnitOfWork } from './SqliteGenerationRepositoryUnitOfWork'

export abstract class SqliteGenerationRepositoryMaintenanceFacade extends SqliteGenerationRepositoryUnitOfWork {
  abstract readonly databasePath: string

  protected abstract maintenanceFacade(): SqliteGenerationRepositoryMaintenance

  recordMaterializationStart(
    input: StartGenerationMaterializationInput,
  ): Promise<GenerationMaterializationJournalEntry> {
    return this.maintenanceFacade().recordMaterializationStart(input)
  }

  transitionMaterialization(
    input: TransitionGenerationMaterializationInput,
  ): Promise<GenerationMaterializationJournalEntry> {
    return this.maintenanceFacade().transitionMaterialization(input)
  }

  listIncompleteMaterializations(limit = 100): Promise<readonly GenerationMaterializationJournalEntry[]> {
    return this.maintenanceFacade().listIncompleteMaterializations(limit)
  }

  readMaintenanceSnapshot(): Promise<GenerationStorageMaintenanceSnapshot> {
    return this.maintenanceFacade().readMaintenanceSnapshot()
  }

  createBackup(destinationPath: string, createdAt = this.now()): Promise<GenerationDatabaseBackupEvidence> {
    return this.maintenanceFacade().createBackup(destinationPath, createdAt)
  }

  verifyDatabaseFile(
    databasePath = this.databasePath,
    verifiedAt = this.now(),
    expectedSha256?: string,
  ): Promise<GenerationDatabaseIntegrityEvidence> {
    return this.maintenanceFacade().verifyDatabaseFile(databasePath, verifiedAt, expectedSha256)
  }

  importBackup(
    sourcePath: string,
    destinationPath: string,
    expectedSha256: string,
    expectedSchemaVersion: number,
    importedAt = this.now(),
  ): Promise<GenerationDatabaseImportEvidence> {
    return this.maintenanceFacade().importBackup(
      sourcePath,
      destinationPath,
      expectedSha256,
      expectedSchemaVersion,
      importedAt,
    )
  }

  markArtifactOrphans(input: MarkGenerationOrphansInput): Promise<GenerationOrphanSweepPlan> {
    return this.maintenanceFacade().markArtifactOrphans(input)
  }

  sweepArtifactOrphans(input: SweepGenerationOrphansInput): Promise<GenerationOrphanSweepEvidence> {
    return this.maintenanceFacade().sweepArtifactOrphans(input)
  }

  purgeCompletedMaterializations(input: GenerationMaterializationRetentionInput): Promise<number> {
    return this.maintenanceFacade().purgeCompletedMaterializations(input)
  }

  readRetentionPolicy(): Promise<GenerationRetentionPolicy> {
    return this.maintenanceFacade().readRetentionPolicy()
  }

  updateRetentionPolicy(input: UpdateGenerationRetentionPolicyInput): Promise<GenerationRetentionPolicy> {
    return this.maintenanceFacade().updateRetentionPolicy(input)
  }

  planEventCompaction(input: PlanGenerationEventCompactionInput): Promise<GenerationEventCompactionPlan> {
    return this.maintenanceFacade().planEventCompaction(input)
  }

  executeEventCompaction(input: ExecuteGenerationEventCompactionInput): Promise<GenerationEventCompactionEvidence> {
    return this.maintenanceFacade().executeEventCompaction(input)
  }

  planRunRetention(input: PlanGenerationRunRetentionInput): Promise<GenerationRunRetentionPlan> {
    return this.maintenanceFacade().planRunRetention(input)
  }

  async checkpoint(mode: 'PASSIVE' | 'RESTART' | 'TRUNCATE' = 'PASSIVE'): Promise<void> {
    await this.maintenanceFacade().checkpoint(mode)
  }

  async assertIntegrity(): Promise<void> {
    await this.maintenanceFacade().assertIntegrity()
  }
}
