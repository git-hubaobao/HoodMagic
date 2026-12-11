import { resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

import {
  createVerifiedGenerationDatabaseBackup,
  type ExecuteGenerationEventCompactionInput,
  executeGenerationEventCompaction,
  type GenerationDatabaseBackupEvidence,
  type GenerationDatabaseImportEvidence,
  type GenerationDatabaseIntegrityEvidence,
  type GenerationEventCompactionEvidence,
  type GenerationEventCompactionPlan,
  type GenerationMaterializationJournalEntry,
  type GenerationMaterializationRetentionInput,
  type GenerationOrphanSweepEvidence,
  type GenerationOrphanSweepPlan,
  type GenerationRetentionPolicy,
  type GenerationRunRetentionPlan,
  type GenerationStorageMaintenanceSnapshot,
  importVerifiedGenerationDatabaseBackup,
  listIncompleteGenerationMaterializations,
  type MarkGenerationOrphansInput,
  markGenerationArtifactOrphans,
  type PlanGenerationEventCompactionInput,
  type PlanGenerationRunRetentionInput,
  planGenerationEventCompaction,
  planGenerationRunRetention,
  purgeCompletedGenerationMaterializations,
  readGenerationRetentionPolicy,
  readGenerationStorageMaintenanceSnapshot,
  type StartGenerationMaterializationInput,
  type SweepGenerationOrphansInput,
  startGenerationMaterialization,
  sweepGenerationArtifactOrphans,
  type TransitionGenerationMaterializationInput,
  transitionGenerationMaterialization,
  type UpdateGenerationRetentionPolicyInput,
  updateGenerationRetentionPolicy,
  verifyGenerationDatabaseFile,
} from './SqliteGenerationMaintenance'
import { assertGenerationDatabaseIntegrity } from './SqliteGenerationSchema'

type ExclusiveOperation = <T>(operation: () => T | Promise<T>) => Promise<T>
type MaintenanceWrite = <T>(operation: () => T) => Promise<T>

export type {
  GenerationDatabaseBackupEvidence,
  GenerationDatabaseImportEvidence,
  GenerationDatabaseIntegrityEvidence,
  GenerationMaterializationJournalEntry,
  GenerationMaterializationRetentionInput,
  ExecuteGenerationEventCompactionInput,
  GenerationEventCompactionEvidence,
  GenerationEventCompactionPlan,
  GenerationOrphanSweepEvidence,
  GenerationOrphanSweepPlan,
  GenerationStorageMaintenanceSnapshot,
  GenerationRetentionPolicy,
  GenerationRunRetentionPlan,
  MarkGenerationOrphansInput,
  PlanGenerationEventCompactionInput,
  PlanGenerationRunRetentionInput,
  StartGenerationMaterializationInput,
  SweepGenerationOrphansInput,
  TransitionGenerationMaterializationInput,
  UpdateGenerationRetentionPolicyInput,
}

export class SqliteGenerationRepositoryMaintenance {
  constructor(
    private readonly database: DatabaseSync,
    private readonly databasePath: string,
    private readonly now: () => string,
    private readonly exclusive: ExclusiveOperation,
    private readonly maintenanceWrite: MaintenanceWrite,
  ) {}

  recordMaterializationStart(
    input: StartGenerationMaterializationInput,
  ): Promise<GenerationMaterializationJournalEntry> {
    return this.maintenanceWrite(() => startGenerationMaterialization(this.database, input))
  }

  transitionMaterialization(
    input: TransitionGenerationMaterializationInput,
  ): Promise<GenerationMaterializationJournalEntry> {
    return this.maintenanceWrite(() => transitionGenerationMaterialization(this.database, input))
  }

  listIncompleteMaterializations(limit = 100): Promise<readonly GenerationMaterializationJournalEntry[]> {
    return this.exclusive(() => listIncompleteGenerationMaterializations(this.database, limit))
  }

  readMaintenanceSnapshot(): Promise<GenerationStorageMaintenanceSnapshot> {
    return this.exclusive(() => readGenerationStorageMaintenanceSnapshot(this.database))
  }

  createBackup(destinationPath: string, createdAt = this.now()): Promise<GenerationDatabaseBackupEvidence> {
    return this.exclusive(() =>
      createVerifiedGenerationDatabaseBackup(this.database, this.databasePath, destinationPath, createdAt),
    )
  }

  verifyDatabaseFile(
    databasePath = this.databasePath,
    verifiedAt = this.now(),
    expectedSha256?: string,
  ): Promise<GenerationDatabaseIntegrityEvidence> {
    return this.exclusive(() => verifyGenerationDatabaseFile(databasePath, verifiedAt, expectedSha256))
  }

  importBackup(
    sourcePath: string,
    destinationPath: string,
    expectedSha256: string,
    expectedSchemaVersion: number,
    importedAt = this.now(),
  ): Promise<GenerationDatabaseImportEvidence> {
    if (resolve(destinationPath) === this.databasePath) {
      return Promise.reject(new Error('Generation database import cannot overwrite the active database.'))
    }
    return this.exclusive(() =>
      importVerifiedGenerationDatabaseBackup(
        sourcePath,
        destinationPath,
        expectedSha256,
        expectedSchemaVersion,
        importedAt,
      ),
    )
  }

  markArtifactOrphans(input: MarkGenerationOrphansInput): Promise<GenerationOrphanSweepPlan> {
    return this.exclusive(() => markGenerationArtifactOrphans(this.database, input))
  }

  sweepArtifactOrphans(input: SweepGenerationOrphansInput): Promise<GenerationOrphanSweepEvidence> {
    return this.exclusive(() => sweepGenerationArtifactOrphans(this.database, input))
  }

  purgeCompletedMaterializations(input: GenerationMaterializationRetentionInput): Promise<number> {
    return this.maintenanceWrite(() => purgeCompletedGenerationMaterializations(this.database, input))
  }

  readRetentionPolicy(): Promise<GenerationRetentionPolicy> {
    return this.exclusive(() => readGenerationRetentionPolicy(this.database))
  }

  updateRetentionPolicy(input: UpdateGenerationRetentionPolicyInput): Promise<GenerationRetentionPolicy> {
    return this.maintenanceWrite(() => updateGenerationRetentionPolicy(this.database, input))
  }

  planEventCompaction(input: PlanGenerationEventCompactionInput): Promise<GenerationEventCompactionPlan> {
    return this.exclusive(() => planGenerationEventCompaction(this.database, input))
  }

  executeEventCompaction(input: ExecuteGenerationEventCompactionInput): Promise<GenerationEventCompactionEvidence> {
    return this.maintenanceWrite(() => executeGenerationEventCompaction(this.database, input))
  }

  planRunRetention(input: PlanGenerationRunRetentionInput): Promise<GenerationRunRetentionPlan> {
    return this.exclusive(() => planGenerationRunRetention(this.database, input))
  }

  async checkpoint(mode: 'PASSIVE' | 'RESTART' | 'TRUNCATE' = 'PASSIVE'): Promise<void> {
    await this.exclusive(() => {
      this.database.exec(`PRAGMA wal_checkpoint(${mode})`)
    })
  }

  async assertIntegrity(): Promise<void> {
    await this.exclusive(() => assertGenerationDatabaseIntegrity(this.database))
  }
}
