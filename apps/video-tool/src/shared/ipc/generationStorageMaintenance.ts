export const GENERATION_STORAGE_MAINTENANCE_IPC_CHANNELS = Object.freeze({
  getSnapshot: 'video-tool:generation-storage-maintenance:get-snapshot',
  createBackup: 'video-tool:generation-storage-maintenance:create-backup',
  verifyActive: 'video-tool:generation-storage-maintenance:verify-active',
  importBackup: 'video-tool:generation-storage-maintenance:import-backup',
  listOrphanPlans: 'video-tool:generation-storage-maintenance:list-orphan-plans',
  markOrphans: 'video-tool:generation-storage-maintenance:mark-orphans',
  sweepOrphans: 'video-tool:generation-storage-maintenance:sweep-orphans',
} as const)

export const GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS = Object.freeze({
  createBackup: 'create_generation_backup',
  importBackup: 'import_verified_generation_backup',
  markOrphans: 'mark_generation_orphans',
  sweepOrphans: 'sweep_generation_orphans',
} as const)

export type GenerationStorageMaintenanceRoot =
  | 'generated_results'
  | 'legacy_image_artifacts'
  | 'local_assets'
  | 'text_content'

export type GenerationStorageMaintenancePublicSnapshot = Readonly<{
  mode: 'legacy' | 'rollback_read_only' | 'sqlite'
  writable: boolean
  available: boolean
  storage?: Readonly<{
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
  backups: readonly GenerationStorageMaintenanceBackup[]
  orphanPlans: readonly GenerationStorageMaintenanceOrphanPlan[]
}>

export type GenerationStorageMaintenanceBackup = Readonly<{
  backupId: string
  bytes: number
  sha256: string
  applicationId: number
  schemaVersion: number
  createdAt: string
}>

export type GenerationStorageMaintenanceIntegrity = Readonly<{
  evidenceId: string
  bytes: number
  sha256: string
  applicationId: number
  schemaVersion: number
  verifiedAt: string
}>

export type GenerationStorageMaintenanceImport = Readonly<{
  importId: string
  backupId: string
  bytes: number
  sha256: string
  applicationId: number
  schemaVersion: number
  importedAt: string
}>

export type GenerationStorageMaintenanceOrphanPlan = Readonly<{
  planId: string
  root: GenerationStorageMaintenanceRoot
  markedAt: string
  deleteAfter: string
  candidateCount: number
  candidateBytes: number
  unresolvedArtifactCount: number
}>

export type GenerationStorageMaintenanceOrphanSweep = Readonly<{
  evidenceId: string
  planId: string
  sweptAt: string
  deletedCount: number
  missingCount: number
  changedCount: number
  referencedCount: number
  bytesFreed: number
}>

export type CreateGenerationStorageBackupRequest = Readonly<{
  confirmation: typeof GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.createBackup
}>

export type ImportGenerationStorageBackupRequest = Readonly<{
  backupId: string
  confirmation: typeof GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.importBackup
}>

export type MarkGenerationStorageOrphansRequest = Readonly<{
  root: GenerationStorageMaintenanceRoot
  confirmation: typeof GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.markOrphans
}>

export type SweepGenerationStorageOrphansRequest = Readonly<{
  planId: string
  confirmation: typeof GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.sweepOrphans
}>

export type GenerationStorageMaintenanceIpcApi = Readonly<{
  getGenerationStorageMaintenanceSnapshot: () => Promise<GenerationStorageMaintenancePublicSnapshot>
  createGenerationStorageBackup: (
    request: CreateGenerationStorageBackupRequest,
  ) => Promise<GenerationStorageMaintenanceBackup>
  verifyActiveGenerationStorage: () => Promise<GenerationStorageMaintenanceIntegrity>
  importGenerationStorageBackup: (
    request: ImportGenerationStorageBackupRequest,
  ) => Promise<GenerationStorageMaintenanceImport>
  listGenerationStorageOrphanPlans: () => Promise<readonly GenerationStorageMaintenanceOrphanPlan[]>
  markGenerationStorageOrphans: (
    request: MarkGenerationStorageOrphansRequest,
  ) => Promise<GenerationStorageMaintenanceOrphanPlan>
  sweepGenerationStorageOrphans: (
    request: SweepGenerationStorageOrphansRequest,
  ) => Promise<GenerationStorageMaintenanceOrphanSweep>
}>

const BACKUP_ID = /^backup-\d{8}T\d{6}Z-[a-f0-9]{12}$/u
const PLAN_ID = /^orphan-[a-f0-9]{24}$/u
const ROOTS = new Set<GenerationStorageMaintenanceRoot>([
  'generated_results',
  'legacy_image_artifacts',
  'local_assets',
  'text_content',
])

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const exactRecord = (value: unknown, keys: readonly string[], label: string): Record<string, unknown> => {
  if (!isRecord(value)) throw new TypeError(`${label} must be an object.`)
  const actual = Object.keys(value).sort()
  const expected = [...keys].sort()
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new TypeError(`${label} contains unknown or missing fields.`)
  }
  return value
}

const confirmation = <T extends string>(value: unknown, expected: T, label: string): T => {
  if (value !== expected) throw new TypeError(`${label} confirmation is invalid.`)
  return expected
}

export const parseCreateGenerationStorageBackupRequest = (value: unknown): CreateGenerationStorageBackupRequest => {
  const request = exactRecord(value, ['confirmation'], 'Generation storage backup request')
  return Object.freeze({
    confirmation: confirmation(
      request.confirmation,
      GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.createBackup,
      'Generation storage backup',
    ),
  })
}

export const parseImportGenerationStorageBackupRequest = (value: unknown): ImportGenerationStorageBackupRequest => {
  const request = exactRecord(value, ['backupId', 'confirmation'], 'Generation storage import request')
  if (typeof request.backupId !== 'string' || !BACKUP_ID.test(request.backupId)) {
    throw new TypeError('Generation storage backup id is invalid.')
  }
  return Object.freeze({
    backupId: request.backupId,
    confirmation: confirmation(
      request.confirmation,
      GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.importBackup,
      'Generation storage import',
    ),
  })
}

export const parseMarkGenerationStorageOrphansRequest = (value: unknown): MarkGenerationStorageOrphansRequest => {
  const request = exactRecord(value, ['confirmation', 'root'], 'Generation storage orphan mark request')
  if (typeof request.root !== 'string' || !ROOTS.has(request.root as GenerationStorageMaintenanceRoot)) {
    throw new TypeError('Generation storage orphan root is invalid.')
  }
  return Object.freeze({
    root: request.root as GenerationStorageMaintenanceRoot,
    confirmation: confirmation(
      request.confirmation,
      GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.markOrphans,
      'Generation storage orphan mark',
    ),
  })
}

export const parseSweepGenerationStorageOrphansRequest = (value: unknown): SweepGenerationStorageOrphansRequest => {
  const request = exactRecord(value, ['confirmation', 'planId'], 'Generation storage orphan sweep request')
  if (typeof request.planId !== 'string' || !PLAN_ID.test(request.planId)) {
    throw new TypeError('Generation storage orphan plan id is invalid.')
  }
  return Object.freeze({
    planId: request.planId,
    confirmation: confirmation(
      request.confirmation,
      GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.sweepOrphans,
      'Generation storage orphan sweep',
    ),
  })
}
