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
  StartGenerationMaterializationInput,
  SweepGenerationOrphansInput,
  TransitionGenerationMaterializationInput,
  UpdateGenerationRetentionPolicyInput,
} from './SqliteGenerationMaintenanceContracts'
import type { GenerationWorkerDirectMethod } from './SqliteGenerationWorkerProtocol'

export abstract class SqliteGenerationWorkerStoreMaintenance {
  protected abstract call(
    method: GenerationWorkerDirectMethod,
    args: readonly unknown[],
    allowClosing?: boolean,
  ): Promise<unknown>

  recordMaterializationStart(
    input: StartGenerationMaterializationInput,
  ): Promise<GenerationMaterializationJournalEntry> {
    return this.call('recordMaterializationStart', [input]) as Promise<GenerationMaterializationJournalEntry>
  }

  transitionMaterialization(
    input: TransitionGenerationMaterializationInput,
  ): Promise<GenerationMaterializationJournalEntry> {
    return this.call('transitionMaterialization', [input]) as Promise<GenerationMaterializationJournalEntry>
  }

  listIncompleteMaterializations(limit = 100): Promise<readonly GenerationMaterializationJournalEntry[]> {
    return this.call('listIncompleteMaterializations', [limit]) as Promise<
      readonly GenerationMaterializationJournalEntry[]
    >
  }

  readMaintenanceSnapshot(): Promise<GenerationStorageMaintenanceSnapshot> {
    return this.call('readMaintenanceSnapshot', []) as Promise<GenerationStorageMaintenanceSnapshot>
  }

  readRetentionPolicy(): Promise<GenerationRetentionPolicy> {
    return this.call('readRetentionPolicy', []) as Promise<GenerationRetentionPolicy>
  }

  updateRetentionPolicy(input: UpdateGenerationRetentionPolicyInput): Promise<GenerationRetentionPolicy> {
    return this.call('updateRetentionPolicy', [input]) as Promise<GenerationRetentionPolicy>
  }

  planEventCompaction(input: PlanGenerationEventCompactionInput): Promise<GenerationEventCompactionPlan> {
    return this.call('planEventCompaction', [input]) as Promise<GenerationEventCompactionPlan>
  }

  executeEventCompaction(input: ExecuteGenerationEventCompactionInput): Promise<GenerationEventCompactionEvidence> {
    return this.call('executeEventCompaction', [input]) as Promise<GenerationEventCompactionEvidence>
  }

  planRunRetention(input: PlanGenerationRunRetentionInput): Promise<GenerationRunRetentionPlan> {
    return this.call('planRunRetention', [input]) as Promise<GenerationRunRetentionPlan>
  }

  createBackup(
    destinationPath: string,
    createdAt = new Date().toISOString(),
  ): Promise<GenerationDatabaseBackupEvidence> {
    return this.call('createBackup', [destinationPath, createdAt]) as Promise<GenerationDatabaseBackupEvidence>
  }

  verifyDatabaseFile(
    databasePath: string,
    verifiedAt = new Date().toISOString(),
    expectedSha256?: string,
  ): Promise<GenerationDatabaseIntegrityEvidence> {
    return this.call('verifyDatabaseFile', [
      databasePath,
      verifiedAt,
      expectedSha256,
    ]) as Promise<GenerationDatabaseIntegrityEvidence>
  }

  verifyActiveDatabase(verifiedAt = new Date().toISOString()): Promise<GenerationDatabaseIntegrityEvidence> {
    return this.call('verifyDatabaseFile', [undefined, verifiedAt]) as Promise<GenerationDatabaseIntegrityEvidence>
  }

  importBackup(
    sourcePath: string,
    destinationPath: string,
    expectedSha256: string,
    expectedSchemaVersion: number,
    importedAt = new Date().toISOString(),
  ): Promise<GenerationDatabaseImportEvidence> {
    return this.call('importBackup', [
      sourcePath,
      destinationPath,
      expectedSha256,
      expectedSchemaVersion,
      importedAt,
    ]) as Promise<GenerationDatabaseImportEvidence>
  }

  markArtifactOrphans(input: MarkGenerationOrphansInput): Promise<GenerationOrphanSweepPlan> {
    return this.call('markArtifactOrphans', [input]) as Promise<GenerationOrphanSweepPlan>
  }

  sweepArtifactOrphans(input: SweepGenerationOrphansInput): Promise<GenerationOrphanSweepEvidence> {
    return this.call('sweepArtifactOrphans', [input]) as Promise<GenerationOrphanSweepEvidence>
  }

  purgeCompletedMaterializations(input: GenerationMaterializationRetentionInput): Promise<number> {
    return this.call('purgeCompletedMaterializations', [input]) as Promise<number>
  }

  async checkpoint(mode: 'PASSIVE' | 'RESTART' | 'TRUNCATE' = 'PASSIVE'): Promise<void> {
    await this.call('checkpoint', [mode])
  }

  async assertIntegrity(): Promise<void> {
    await this.call('assertIntegrity', [])
  }
}
