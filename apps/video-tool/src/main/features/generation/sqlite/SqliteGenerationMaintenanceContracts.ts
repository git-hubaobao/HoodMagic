export type WorkspaceFileRetentionRoot = Readonly<{ rootId: string; filePath?: string }>

export type {
  GenerationMaterializationJournalEntry,
  GenerationMaterializationState,
  StartGenerationMaterializationInput,
  TransitionGenerationMaterializationInput,
} from '@hoodmagic/generation-core'

export type GenerationStorageMaintenanceSnapshot = Readonly<{
  applicationId: number
  schemaVersion: number
  pageSize: number
  pageCount: number
  freePageCount: number
  databaseBytes: number
  counts: Readonly<{
    workflows: number
    runs: number
    artifacts: number
    events: number
    pendingMaterializations: number
  }>
}>
export type GenerationDatabaseBackupEvidence = Readonly<{
  destinationPath: string
  bytes: number
  sha256: string
  applicationId: number
  schemaVersion: number
  createdAt: string
}>
export type GenerationDatabaseIntegrityEvidence = Readonly<{
  databasePath: string
  bytes: number
  sha256: string
  applicationId: number
  schemaVersion: number
  verifiedAt: string
}>
export type GenerationDatabaseImportEvidence = Readonly<{
  sourcePath: string
  destinationPath: string
  bytes: number
  sha256: string
  applicationId: number
  schemaVersion: number
  importedAt: string
}>
export type GenerationArtifactPathResolution = Readonly<{
  artifactId: string
  filePath?: string
}>
export type GenerationOrphanCandidate = Readonly<{
  relativePath: string
  bytes: number
  modifiedAtMs: number
  sha256: string
}>
export type GenerationOrphanSweepPlan = Readonly<{
  format: 'hoodmagic-generation-orphan-plan-v1'
  planId: string
  managedRoot: string
  markedAt: string
  deleteAfter: string
  gracePeriodMs: number
  databaseArtifactCount: number
  unresolvedArtifactIds: readonly string[]
  candidates: readonly GenerationOrphanCandidate[]
  planSha256: string
}>
export type MarkGenerationOrphansInput = Readonly<{
  /** Main-only controlled profile root for durable transferred native inputs. */
  dataDirectory?: string
  workspaceRetentionRoots?: readonly WorkspaceFileRetentionRoot[]
  managedRoot: string
  reportPath: string
  resolutions: readonly GenerationArtifactPathResolution[]
  markedAt: string
  gracePeriodMs: number
  maximumCandidates?: number
}>
export type GenerationOrphanSweepEvidence = Readonly<{
  format: 'hoodmagic-generation-orphan-sweep-v1'
  planId: string
  sweptAt: string
  deleted: readonly string[]
  missing: readonly string[]
  changed: readonly string[]
  referenced: readonly string[]
  bytesFreed: number
}>
export type SweepGenerationOrphansInput = Readonly<{
  /** Must match the controlled profile used to mark orphans. */
  dataDirectory?: string
  workspaceRetentionRoots?: readonly WorkspaceFileRetentionRoot[]
  planPath: string
  reportPath: string
  resolutions: readonly GenerationArtifactPathResolution[]
  sweptAt: string
}>
export type GenerationMaterializationRetentionInput = Readonly<{
  completedBefore: string
  limit?: number
}>

export type {
  ExecuteGenerationEventCompactionInput,
  GenerationEventCompactionEvidence,
  GenerationEventCompactionPlan,
  GenerationRetentionPolicy,
  GenerationRunRetentionPlan,
  PlanGenerationEventCompactionInput,
  PlanGenerationRunRetentionInput,
  UpdateGenerationRetentionPolicyInput,
} from './SqliteGenerationRetentionContracts'
