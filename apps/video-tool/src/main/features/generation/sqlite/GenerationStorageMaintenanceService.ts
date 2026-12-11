import { withContentPublication } from '../../../persistence/ContentPublicationGate'
import { collectWorkspaceRetentionRoots } from '../../../persistence/WorkspaceRetentionRoots'
import { randomBytes } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

import {
  type CreateGenerationStorageBackupRequest,
  GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS,
  type GenerationStorageMaintenanceBackup,
  type GenerationStorageMaintenanceImport,
  type GenerationStorageMaintenanceIntegrity,
  type GenerationStorageMaintenanceOrphanPlan,
  type GenerationStorageMaintenanceOrphanSweep,
  type GenerationStorageMaintenancePublicSnapshot,
  type GenerationStorageMaintenanceRoot,
  type ImportGenerationStorageBackupRequest,
  type MarkGenerationStorageOrphansRequest,
  type SweepGenerationStorageOrphansRequest,
} from '../../../../shared/ipc/generationStorageMaintenance'
import {
  resolveGenerationStorageControlledArtifacts,
  resolveGenerationStorageManagedRoot,
} from './GenerationStorageMaintenanceArtifacts'
import { generationStoragePaths } from './GenerationStoragePaths'
import type { GenerationStorageMaintenancePort, GenerationStorageRuntime } from './GenerationStorageRuntime'
import type {
  GenerationDatabaseBackupEvidence,
  GenerationDatabaseImportEvidence,
  GenerationDatabaseIntegrityEvidence,
  GenerationOrphanSweepEvidence,
  GenerationOrphanSweepPlan,
} from './SqliteGenerationMaintenanceContracts'

type BackupRecord = Readonly<{
  format: 'hoodmagic-generation-maintenance-backup-v1'
  backupId: string
  backupPath: string
  evidence: GenerationDatabaseBackupEvidence
}>
type OrphanPlanRecord = Readonly<{
  format: 'hoodmagic-generation-maintenance-orphan-plan-v1'
  root: GenerationStorageMaintenanceRoot
  planPath: string
  plan: GenerationStorageMaintenanceOrphanPlan
}>
const BACKUP_ID = /^backup-\d{8}T\d{6}Z-[a-f0-9]{12}$/u
const PLAN_ID = /^orphan-[a-f0-9]{24}$/u
const ROOTS = Object.freeze(['generated_results', 'legacy_image_artifacts', 'local_assets', 'text_content'] as const)
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const safeInteger = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value)
const isoTimestamp = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
const sha256 = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value)
const backupId = (value: unknown): value is string => typeof value === 'string' && BACKUP_ID.test(value)
const planId = (value: unknown): value is string => typeof value === 'string' && PLAN_ID.test(value)
const root = (value: unknown): value is GenerationStorageMaintenanceRoot =>
  typeof value === 'string' && ROOTS.includes(value as GenerationStorageMaintenanceRoot)

const publicBackup = (
  backupIdValue: string,
  evidence: GenerationDatabaseBackupEvidence,
): GenerationStorageMaintenanceBackup =>
  Object.freeze({
    backupId: backupIdValue,
    bytes: evidence.bytes,
    sha256: evidence.sha256,
    applicationId: evidence.applicationId,
    schemaVersion: evidence.schemaVersion,
    createdAt: evidence.createdAt,
  })

const publicIntegrity = (
  evidenceId: string,
  evidence: GenerationDatabaseIntegrityEvidence,
): GenerationStorageMaintenanceIntegrity =>
  Object.freeze({
    evidenceId,
    bytes: evidence.bytes,
    sha256: evidence.sha256,
    applicationId: evidence.applicationId,
    schemaVersion: evidence.schemaVersion,
    verifiedAt: evidence.verifiedAt,
  })

const publicImport = (
  importId: string,
  backupIdValue: string,
  evidence: GenerationDatabaseImportEvidence,
): GenerationStorageMaintenanceImport =>
  Object.freeze({
    importId,
    backupId: backupIdValue,
    bytes: evidence.bytes,
    sha256: evidence.sha256,
    applicationId: evidence.applicationId,
    schemaVersion: evidence.schemaVersion,
    importedAt: evidence.importedAt,
  })

const publicPlan = (
  rootValue: GenerationStorageMaintenanceRoot,
  plan: GenerationOrphanSweepPlan,
): GenerationStorageMaintenanceOrphanPlan =>
  Object.freeze({
    planId: plan.planId,
    root: rootValue,
    markedAt: plan.markedAt,
    deleteAfter: plan.deleteAfter,
    candidateCount: plan.candidates.length,
    candidateBytes: plan.candidates.reduce((total, candidate) => total + candidate.bytes, 0),
    unresolvedArtifactCount: plan.unresolvedArtifactIds.length,
  })

const publicSweep = (
  evidenceId: string,
  evidence: GenerationOrphanSweepEvidence,
): GenerationStorageMaintenanceOrphanSweep =>
  Object.freeze({
    evidenceId,
    planId: evidence.planId,
    sweptAt: evidence.sweptAt,
    deletedCount: evidence.deleted.length,
    missingCount: evidence.missing.length,
    changedCount: evidence.changed.length,
    referencedCount: evidence.referenced.length,
    bytesFreed: evidence.bytesFreed,
  })
const maintenanceFailure = (): Error => new Error('Generation storage maintenance operation failed.')
const maintenanceUnavailable = (): Error => new Error('Generation storage maintenance is unavailable for this runtime.')
export class GenerationStorageMaintenanceService {
  private readonly paths: Readonly<{
    backups: string
    imports: string
    orphanPlans: string
    orphanSweeps: string
    evidence: string
  }>
  constructor(
    private readonly dataDirectory: string,
    private readonly getRuntime: () => GenerationStorageRuntime,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {
    const storage = generationStoragePaths(dataDirectory)
    const maintenanceRoot = join(storage.storageRoot, 'maintenance')
    this.paths = Object.freeze({
      backups: join(maintenanceRoot, 'backups'),
      imports: join(maintenanceRoot, 'imports'),
      orphanPlans: join(maintenanceRoot, 'orphan-plans'),
      orphanSweeps: join(maintenanceRoot, 'orphan-sweeps'),
      evidence: join(maintenanceRoot, 'evidence'),
    })
  }
  async getSnapshot(): Promise<GenerationStorageMaintenancePublicSnapshot> {
    const runtime = this.getRuntime()
    if (runtime.mode !== 'sqlite' || !runtime.writable || !runtime.maintenance) {
      return Object.freeze({
        mode: runtime.mode,
        writable: runtime.writable,
        available: false,
        backups: Object.freeze([]),
        orphanPlans: Object.freeze([]),
      })
    }
    try {
      const [storage, backups, orphanPlans] = await Promise.all([
        runtime.maintenance.readMaintenanceSnapshot(),
        this.listBackups(),
        this.listOrphanPlans(),
      ])
      return Object.freeze({
        mode: runtime.mode,
        writable: runtime.writable,
        available: true,
        storage: Object.freeze({ ...storage, counts: Object.freeze({ ...storage.counts }) }),
        backups,
        orphanPlans,
      })
    } catch {
      throw maintenanceFailure()
    }
  }

  async createBackup(request: CreateGenerationStorageBackupRequest): Promise<GenerationStorageMaintenanceBackup> {
    if (request.confirmation !== GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.createBackup) throw maintenanceFailure()
    try {
      const maintenance = this.requireMaintenance()
      const id = this.createId('backup')
      const createdAt = this.now()
      const destinationPath = join(this.paths.backups, `${id}.sqlite`)
      await this.ensureDirectory(this.paths.backups)
      const evidence = await maintenance.createBackup(destinationPath, createdAt)
      const record = Object.freeze({
        format: 'hoodmagic-generation-maintenance-backup-v1' as const,
        backupId: id,
        backupPath: destinationPath,
        evidence,
      })
      await this.writeImmutable(join(this.paths.evidence, `backup-${id}.json`), record)
      return publicBackup(id, evidence)
    } catch {
      throw maintenanceFailure()
    }
  }

  async verifyActiveDatabase(): Promise<GenerationStorageMaintenanceIntegrity> {
    try {
      const evidenceId = this.createId('integrity')
      const evidence = await this.requireMaintenance().verifyActiveDatabase(this.now())
      await this.writeImmutable(join(this.paths.evidence, `integrity-${evidenceId}.json`), {
        format: 'hoodmagic-generation-maintenance-integrity-v1',
        evidenceId,
        evidence,
      })
      return publicIntegrity(evidenceId, evidence)
    } catch {
      throw maintenanceFailure()
    }
  }

  async importBackup(request: ImportGenerationStorageBackupRequest): Promise<GenerationStorageMaintenanceImport> {
    if (
      request.confirmation !== GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.importBackup ||
      !backupId(request.backupId)
    ) {
      throw maintenanceFailure()
    }
    try {
      const maintenance = this.requireMaintenance()
      const backup = await this.readBackup(request.backupId)
      const expectedSource = join(this.paths.backups, `${request.backupId}.sqlite`)
      if (resolve(backup.backupPath) !== resolve(expectedSource)) throw maintenanceFailure()
      await this.ensureDirectory(this.paths.imports)
      const importId = this.createId('import')
      const importedAt = this.now()
      const destinationPath = join(this.paths.imports, `${importId}.sqlite`)
      await maintenance.verifyDatabaseFile(expectedSource, importedAt, backup.evidence.sha256)
      const evidence = await maintenance.importBackup(
        expectedSource,
        destinationPath,
        backup.evidence.sha256,
        backup.evidence.schemaVersion,
        importedAt,
      )
      await this.writeImmutable(join(this.paths.evidence, `import-${importId}.json`), {
        format: 'hoodmagic-generation-maintenance-import-v1',
        importId,
        backupId: request.backupId,
        sourcePath: expectedSource,
        destinationPath,
        evidence,
      })
      return publicImport(importId, request.backupId, evidence)
    } catch {
      throw maintenanceFailure()
    }
  }

  async markOrphans(request: MarkGenerationStorageOrphansRequest): Promise<GenerationStorageMaintenanceOrphanPlan> {
    return withContentPublication(this.dataDirectory, async () => {
    if (request.confirmation !== GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.markOrphans || !root(request.root)) {
      throw maintenanceFailure()
    }
    try {
      const maintenance = this.requireMaintenance()
      const managedRoot = await resolveGenerationStorageManagedRoot(this.dataDirectory, request.root)
      const reportPath = join(this.paths.orphanPlans, `pending-${this.createId('mark')}.json`)
      await this.ensureDirectory(this.paths.orphanPlans)
      const plan = await maintenance.markArtifactOrphans({
        dataDirectory: this.dataDirectory,
        managedRoot,
        reportPath,
        resolutions: await resolveGenerationStorageControlledArtifacts(this.dataDirectory, maintenance),
        workspaceRetentionRoots: await collectWorkspaceRetentionRoots(this.dataDirectory, await maintenance.listControlledArtifacts()),
        markedAt: this.now(),
        gracePeriodMs: 24 * 60 * 60 * 1_000,
      })
      const result = publicPlan(request.root, plan)
      await this.writeImmutable(join(this.paths.evidence, `orphan-mark-${plan.planId}.json`), {
        format: 'hoodmagic-generation-maintenance-orphan-plan-v1',
        root: request.root,
        planPath: reportPath,
        plan: result,
      } satisfies OrphanPlanRecord)
      return result
    } catch {
      throw maintenanceFailure()
    }
  
    })
  }

  async sweepOrphans(request: SweepGenerationStorageOrphansRequest): Promise<GenerationStorageMaintenanceOrphanSweep> {
    return withContentPublication(this.dataDirectory, async () => {
    if (request.confirmation !== GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.sweepOrphans || !planId(request.planId)) {
      throw maintenanceFailure()
    }
    try {
      const maintenance = this.requireMaintenance()
      const plan = await this.readOrphanPlan(request.planId)
      const evidenceId = this.createId('sweep')
      await this.ensureDirectory(this.paths.orphanSweeps)
      const evidence = await maintenance.sweepArtifactOrphans({
        dataDirectory: this.dataDirectory,
        planPath: plan.planPath,
        reportPath: join(this.paths.orphanSweeps, `${evidenceId}.json`),
        resolutions: await resolveGenerationStorageControlledArtifacts(this.dataDirectory, maintenance),
        workspaceRetentionRoots: await collectWorkspaceRetentionRoots(this.dataDirectory, await maintenance.listControlledArtifacts()),
        sweptAt: this.now(),
      })
      await this.writeImmutable(join(this.paths.evidence, `orphan-sweep-${evidenceId}.json`), {
        format: 'hoodmagic-generation-maintenance-orphan-sweep-v1',
        evidenceId,
        root: plan.root,
        planId: request.planId,
        evidence,
      })
      return publicSweep(evidenceId, evidence)
    } catch {
      throw maintenanceFailure()
    }
  
    })
  }

  async listOrphanPlans(): Promise<readonly GenerationStorageMaintenanceOrphanPlan[]> {
    try {
      this.requireMaintenance()
      const records = await this.listEvidenceRecords('orphan-mark-', (path) => this.readOrphanPlanRecord(path))
      return Object.freeze(
        records.map((record) => record.plan).sort((left, right) => right.markedAt.localeCompare(left.markedAt)),
      )
    } catch {
      throw maintenanceFailure()
    }
  }

  private requireMaintenance(): GenerationStorageMaintenancePort {
    const runtime = this.getRuntime()
    if (runtime.mode !== 'sqlite' || !runtime.writable || !runtime.maintenance) throw maintenanceUnavailable()
    return runtime.maintenance
  }

  private createId(prefix: 'backup' | 'import' | 'integrity' | 'mark' | 'sweep'): string {
    const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.\d{3}Z$/u.exec(this.now())
    if (!parts) throw maintenanceFailure()
    const timestamp = `${parts[1]}${parts[2]}${parts[3]}T${parts[4]}${parts[5]}${parts[6]}Z`
    const random = randomBytes(6).toString('hex')
    return `${prefix}-${timestamp}-${random}`
  }

  private async listBackups(): Promise<readonly GenerationStorageMaintenanceBackup[]> {
    const records = await this.listEvidenceRecords('backup-backup-', (path) => this.readBackupRecord(path))
    return Object.freeze(
      records
        .map((record) => publicBackup(record.backupId, record.evidence))
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt)),
    )
  }

  private async listEvidenceRecords<T>(
    prefix: string,
    readRecord: (path: string) => Promise<T | undefined>,
  ): Promise<readonly T[]> {
    try {
      await this.ensureDirectory(this.paths.evidence)
      const entries = await readdir(this.paths.evidence, { withFileTypes: true })
      const records: T[] = []
      for (const entry of entries
        .filter((entry) => entry.isFile() && !entry.isSymbolicLink() && entry.name.startsWith(prefix))
        .sort((left, right) => left.name.localeCompare(right.name))) {
        const record = await readRecord(join(this.paths.evidence, entry.name))
        if (record !== undefined) records.push(record)
      }
      return Object.freeze(records)
    } catch {
      throw maintenanceFailure()
    }
  }

  private async readBackup(backupIdValue: string): Promise<BackupRecord> {
    const record = await this.readBackupRecord(join(this.paths.evidence, `backup-${backupIdValue}.json`))
    if (!record) throw maintenanceFailure()
    return record
  }

  private async readBackupRecord(path: string): Promise<BackupRecord | undefined> {
    const value = await this.readJson(path)
    if (
      !isRecord(value) ||
      value.format !== 'hoodmagic-generation-maintenance-backup-v1' ||
      !backupId(value.backupId)
    ) {
      return undefined
    }
    const evidence = value.evidence
    if (
      typeof value.backupPath !== 'string' ||
      !isRecord(evidence) ||
      evidence.destinationPath !== value.backupPath ||
      !safeInteger(evidence.bytes) ||
      evidence.bytes < 0 ||
      !sha256(evidence.sha256) ||
      !safeInteger(evidence.applicationId) ||
      !safeInteger(evidence.schemaVersion) ||
      evidence.schemaVersion < 1 ||
      !isoTimestamp(evidence.createdAt)
    ) {
      return undefined
    }
    return Object.freeze({
      format: value.format,
      backupId: value.backupId,
      backupPath: value.backupPath,
      evidence: Object.freeze({
        destinationPath: value.backupPath,
        bytes: evidence.bytes,
        sha256: evidence.sha256,
        applicationId: evidence.applicationId,
        schemaVersion: evidence.schemaVersion,
        createdAt: evidence.createdAt,
      }),
    })
  }

  private async readOrphanPlan(planIdValue: string): Promise<OrphanPlanRecord> {
    const record = await this.readOrphanPlanRecord(join(this.paths.evidence, `orphan-mark-${planIdValue}.json`))
    if (!record || record.plan.planId !== planIdValue) throw maintenanceFailure()
    return record
  }

  private async readOrphanPlanRecord(path: string): Promise<OrphanPlanRecord | undefined> {
    const value = await this.readJson(path)
    if (
      !isRecord(value) ||
      value.format !== 'hoodmagic-generation-maintenance-orphan-plan-v1' ||
      !root(value.root) ||
      typeof value.planPath !== 'string' ||
      !isRecord(value.plan) ||
      !planId(value.plan.planId) ||
      !isoTimestamp(value.plan.markedAt) ||
      !isoTimestamp(value.plan.deleteAfter) ||
      !safeInteger(value.plan.candidateCount) ||
      !safeInteger(value.plan.candidateBytes) ||
      !safeInteger(value.plan.unresolvedArtifactCount)
    ) {
      return undefined
    }
    const expectedPlanRoot = resolve(this.paths.orphanPlans)
    const planPath = resolve(value.planPath)
    const pathFromRoot = relative(expectedPlanRoot, planPath)
    if (
      !pathFromRoot ||
      isAbsolute(pathFromRoot) ||
      pathFromRoot === '..' ||
      pathFromRoot.startsWith(`..${sep}`) ||
      !pathFromRoot.startsWith('pending-') ||
      !pathFromRoot.endsWith('.json')
    ) {
      return undefined
    }
    return Object.freeze({
      format: value.format,
      root: value.root,
      planPath,
      plan: Object.freeze({
        planId: value.plan.planId,
        root: value.root,
        markedAt: value.plan.markedAt,
        deleteAfter: value.plan.deleteAfter,
        candidateCount: value.plan.candidateCount,
        candidateBytes: value.plan.candidateBytes,
        unresolvedArtifactCount: value.plan.unresolvedArtifactCount,
      }),
    })
  }

  private async ensureDirectory(path: string): Promise<void> {
    await mkdir(path, { recursive: true, mode: 0o700 })
  }

  private async writeImmutable(path: string, value: unknown): Promise<void> {
    await this.ensureDirectory(this.paths.evidence)
    await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
  }

  private async readJson(path: string): Promise<unknown | undefined> {
    try {
      const info = await lstat(path)
      if (!info.isFile() || info.isSymbolicLink() || info.size > 1024 * 1024) return undefined
      return JSON.parse(await readFile(path, 'utf8')) as unknown
    } catch {
      return undefined
    }
  }
}
