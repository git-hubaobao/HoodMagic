import { WORKBENCH_READ_METHODS, type AnyWorkbenchStoreRequest, type WorkbenchStoreMethod, type WorkbenchStoreRequest, type WorkbenchStoreResult } from '../../../workbench/WorkbenchStoreContracts'
import { dispatchWorkbench } from '../../../workbench/SqliteWorkbenchDispatcher'
import { CANONICAL_USAGE_READ_METHODS, type AnyCanonicalUsageStoreRequest, type CanonicalUsageStoreMethod, type CanonicalUsageStoreRequest, type CanonicalUsageStoreResult } from '../../../usage/CanonicalUsageStoreContracts'
import { dispatchCanonicalUsage } from '../../../usage/dispatchCanonicalUsage'
import { generationConfigurationTaskReference } from '../../../media/ProviderConfigurationTaskReference'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'

import type {
  GenerationArtifact,
  GenerationRun,
  GenerationRunReference,
  GenerationUnitOfWork,
  PersistedGenerationRunEvent,
  RemoteAssetLink,
} from '@hoodmagic/generation-core'
import { generationArtifactOrigin, generationRunPurpose } from '@hoodmagic/generation-core'
import type {
  AtomicGenerationRuntimeEventSlice,
  AtomicGenerationRuntimeProjection,
  GenerationRuntimeReadModel,
} from '../GenerationRuntimeReadModel'
import type { GenerationStore, PersistedRemoteAssetLinkMatch, PersistedRemoteAssetLinkQuery } from '../GenerationStore'
import { publishPersistedGenerationEvents } from '../GenerationStoreEvents'
import { SqliteGenerationRepositoryMaintenance } from './SqliteGenerationRepositoryMaintenance'
import { SqliteGenerationRepositoryMaintenanceFacade } from './SqliteGenerationRepositoryMaintenanceFacade'
import { isSqliteBusy, type SqliteRow, sleep } from './SqliteGenerationRepositorySupport'
import { GENERATION_DATABASE_BUSY_TIMEOUT_MS, openGenerationDatabase } from './SqliteGenerationSchema'

export type SqliteGenerationRepositoryOptions = Readonly<{
  busyTimeoutMs?: number
  busyRetryAttempts?: number
  busyRetryDelayMs?: number
  maxQueueDepth?: number
  now?: () => string
}>

export type { PersistedRemoteAssetLinkMatch, PersistedRemoteAssetLinkQuery } from '../GenerationStore'

/**
 * V8 added explicit provenance fields.  Read-only projection adoption must
 * continue to accept legacy callers whose otherwise-identical projection does
 * not yet spell out the equivalent default value.
 */
const canonicalProjectionRun = (run: GenerationRun): GenerationRun =>
  Object.freeze({ ...run, purpose: generationRunPurpose(run) })

const canonicalProjectionArtifact = (artifact: GenerationArtifact): GenerationArtifact =>
  Object.freeze({ ...artifact, origin: generationArtifactOrigin(artifact) })

export class SqliteGenerationBusyError extends Error {
  readonly code = 'generation_database_busy'
  readonly attempts: number
  readonly databasePath: string

  constructor(databasePath: string, attempts: number, cause: unknown) {
    super(`Generation database remained busy after ${attempts} attempts.`, { cause })
    this.name = 'SqliteGenerationBusyError'
    this.attempts = attempts
    this.databasePath = databasePath
  }
}

export class SqliteGenerationRepositoryClosedError extends Error {
  readonly code = 'generation_database_closed'

  constructor() {
    super('Generation database repository is closed.')
    this.name = 'SqliteGenerationRepositoryClosedError'
  }
}

export class SqliteGenerationQueueFullError extends Error {
  readonly code = 'generation_database_queue_full'
  readonly maxQueueDepth: number

  constructor(maxQueueDepth: number) {
    super(`Generation database queue reached its limit of ${maxQueueDepth} operations.`)
    this.name = 'SqliteGenerationQueueFullError'
    this.maxQueueDepth = maxQueueDepth
  }
}

export class SqliteGenerationRepository
  extends SqliteGenerationRepositoryMaintenanceFacade
  implements GenerationRuntimeReadModel, GenerationStore
{
  readonly databasePath: string
  private readonly busyRetryAttempts: number
  private readonly busyRetryDelayMs: number
  private readonly maxQueueDepth: number
  private readonly maintenance: SqliteGenerationRepositoryMaintenance
  private queue: Promise<void> = Promise.resolve()
  private queuedOperations = 0
  private lifecycle: 'closed' | 'closing' | 'open' = 'open'
  private closePromise: Promise<void> | undefined

  constructor(databasePath: string, options: SqliteGenerationRepositoryOptions = {}) {
    const resolvedPath = resolve(databasePath)
    const busyRetryAttempts = options.busyRetryAttempts ?? 3
    const busyRetryDelayMs = options.busyRetryDelayMs ?? 25
    const maxQueueDepth = options.maxQueueDepth ?? 256
    const now = options.now ?? (() => new Date().toISOString())
    if (!Number.isSafeInteger(busyRetryAttempts) || busyRetryAttempts < 1 || busyRetryAttempts > 20) {
      throw new RangeError('SQLite busy retry attempts must be a safe integer between 1 and 20.')
    }
    if (!Number.isSafeInteger(busyRetryDelayMs) || busyRetryDelayMs < 0 || busyRetryDelayMs > 5_000) {
      throw new RangeError('SQLite busy retry delay must be a safe integer between 0 and 5000 milliseconds.')
    }
    if (!Number.isSafeInteger(maxQueueDepth) || maxQueueDepth < 1 || maxQueueDepth > 10_000) {
      throw new RangeError('SQLite queue depth must be a safe integer between 1 and 10000.')
    }
    mkdirSync(dirname(resolvedPath), { recursive: true })
    const database = new DatabaseSync(resolvedPath)
    try {
      openGenerationDatabase(database, now(), options.busyTimeoutMs ?? GENERATION_DATABASE_BUSY_TIMEOUT_MS)
    } catch (error) {
      database.close()
      throw error
    }
    super(database, now)
    this.databasePath = resolvedPath
    this.busyRetryAttempts = busyRetryAttempts
    this.busyRetryDelayMs = busyRetryDelayMs
    this.maxQueueDepth = maxQueueDepth
    this.maintenance = new SqliteGenerationRepositoryMaintenance(
      database,
      resolvedPath,
      now,
      (operation) => this.exclusive(operation),
      (operation) => this.maintenanceWrite(operation),
    )
  }

  protected maintenanceFacade(): SqliteGenerationRepositoryMaintenance {
    return this.maintenance
  }

  async workbench<K extends WorkbenchStoreMethod>(request: WorkbenchStoreRequest<K>): Promise<WorkbenchStoreResult<K>> {
    const execute = () => dispatchWorkbench(this.database, this.now, request as AnyWorkbenchStoreRequest) as WorkbenchStoreResult<K>
    // maintenanceWrite already owns the serialized queue; do not nest exclusive calls.
    return WORKBENCH_READ_METHODS.includes(request.type) ? this.exclusive(execute) : this.maintenanceWrite(execute)
  }

  canonicalUsage<K extends CanonicalUsageStoreMethod>(request: CanonicalUsageStoreRequest<K>): Promise<CanonicalUsageStoreResult<K>> {
    const execute = () => dispatchCanonicalUsage(this.database, (runId) => this.requireRun(runId), request as AnyCanonicalUsageStoreRequest) as CanonicalUsageStoreResult<K>
    return CANONICAL_USAGE_READ_METHODS.includes(request.type) ? this.exclusive(execute) : this.maintenanceWrite(execute)
  }

  async transact<T>(workflowId: string, operation: (unitOfWork: GenerationUnitOfWork) => Promise<T>): Promise<T> {
    const committed = await this.transactWithCommittedEvents(workflowId, operation)
    publishPersistedGenerationEvents(committed.events)
    return committed.result
  }

  async transactWithCommittedEvents<T>(
    workflowId: string,
    operation: (unitOfWork: GenerationUnitOfWork) => Promise<T>,
  ): Promise<Readonly<{ events: readonly PersistedGenerationRunEvent[]; result: T }>> {
    if (!workflowId.trim()) throw new Error('Generation workflow id is required.')
    return this.exclusive(async () => {
      const events: PersistedGenerationRunEvent[] = []
      await this.beginImmediate()
      try {
        this.ensureWorkflow(workflowId)
        const result = await operation(this.unitOfWork(workflowId, (event) => events.push(event)))
        this.database.exec('COMMIT')
        return Object.freeze({ events: Object.freeze(events), result })
      } catch (error) {
        try {
          this.database.exec('ROLLBACK')
        } catch {
          // The original failure is authoritative when SQLite has already aborted the transaction.
        }
        throw error
      }
    })
  }

  async findWorkflowId(runId: string): Promise<string | undefined> {
    return this.exclusive(() => {
      const row = this.database.prepare('SELECT workflow_id FROM generation_runs WHERE id = ?').get(runId) as
        | SqliteRow
        | undefined
      return row ? String(row.workflow_id) : undefined
    })
  }

  async listProviderConfigurationTaskReferences(includeRunIds: readonly string[] = []) {
    return this.exclusive(() => {
      const active = new Set(includeRunIds)
      const select = `SELECT r.id, r.status, r.configuration_snapshot_json, b.account_scope
        FROM generation_runs r LEFT JOIN provider_bindings b ON b.run_id = r.id`
      const rows = this.database.prepare(`${select} WHERE r.legacy_workflow_projection = 0
        AND r.status NOT IN ('cancelled', 'failed', 'interrupted', 'succeeded')`).all() as SqliteRow[]
      const byId = new Map(rows.map(row => [String(row.id), row]))
      for (const id of active) {
        if (byId.has(id)) continue
        const row = this.database.prepare(`${select} WHERE r.id = ?`).get(id) as SqliteRow | undefined
        if (!row) throw new Error('Active generation identity is unavailable.')
        byId.set(id, row)
      }
      return [...byId.values()].map(row => generationConfigurationTaskReference({
        id: String(row.id), status: String(row.status) as GenerationRun['status'],
        configurationSnapshot: JSON.parse(String(row.configuration_snapshot_json)),
        ...(typeof row.account_scope === 'string' ? {providerBinding: {accountScope: row.account_scope} as GenerationRun['providerBinding']} : {}),
      } as GenerationRun, active.has(String(row.id))))
    })
  }

  async listActiveRunReferences(): Promise<readonly GenerationRunReference[]> {
    return this.exclusive(() =>
      Object.freeze(
        (
          this.database
            .prepare(`
              SELECT workflow_id, id
              FROM generation_runs
              WHERE legacy_workflow_projection = 0
                AND status NOT IN ('cancelled', 'failed', 'interrupted', 'succeeded')
              ORDER BY updated_at, workflow_id, id
            `)
            .all() as SqliteRow[]
        ).map((row) => Object.freeze({ workflowId: String(row.workflow_id), runId: String(row.id) })),
      ),
    )
  }

  /** Main-process maintenance only. This must never cross the Renderer IPC boundary. */
  async listControlledArtifacts(): Promise<readonly GenerationArtifact[]> {
    return this.exclusive(() =>
      Object.freeze(
        (
          this.database
            .prepare("SELECT id FROM artifacts WHERE locator_kind = 'controlled_local' ORDER BY id")
            .all() as SqliteRow[]
        ).map((row) => this.requireArtifact(String(row.id))),
      ),
    )
  }

  async readAtomicProjection(workflowId: string): Promise<AtomicGenerationRuntimeProjection> {
    if (!workflowId.trim()) throw new Error('workflowId is required.')
    return this.exclusive(() => {
      const runIds = (
        this.database
          .prepare(
            `SELECT id FROM generation_runs
             WHERE workflow_id = ?
             ORDER BY accepted_at, submission_sequence, id`,
          )
          .all(workflowId) as SqliteRow[]
      ).map((row) => String(row.id))
      const artifactIds = (
        this.database
          .prepare(
            `SELECT id FROM artifacts
             WHERE workflow_id = ?
             ORDER BY created_at, output_index, id`,
          )
          .all(workflowId) as SqliteRow[]
      ).map((row) => String(row.id))
      const selectionRows = this.database
        .prepare('SELECT * FROM selections WHERE workflow_id = ? ORDER BY node_id')
        .all(workflowId) as SqliteRow[]
      const watermarkRow = this.database
        .prepare('SELECT runtime_sequence AS watermark FROM workflows WHERE id = ?')
        .get(workflowId) as SqliteRow | undefined
      return Object.freeze({
        runs: Object.freeze(runIds.map((runId) => this.requireRun(runId))),
        artifacts: Object.freeze(artifactIds.map((artifactId) => this.requireArtifact(artifactId))),
        selections: Object.freeze(selectionRows.map((row) => this.decodeSelection(row))),
        watermark: watermarkRow ? Number(watermarkRow.watermark) : 0,
      })
    })
  }

  async readAtomicEventSlice(
    workflowId: string,
    afterSequence: number,
    limit: number,
  ): Promise<AtomicGenerationRuntimeEventSlice> {
    if (!workflowId.trim()) throw new Error('workflowId is required.')
    if (!Number.isSafeInteger(afterSequence) || afterSequence < 0) {
      throw new RangeError('afterSequence must be a non-negative safe integer.')
    }
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000) {
      throw new RangeError('limit must be a safe integer between 1 and 1000.')
    }
    return this.exclusive(() => {
      const rows = this.database
        .prepare(
          `SELECT * FROM run_events
           WHERE workflow_id = ? AND workflow_sequence > ?
           ORDER BY workflow_sequence
           LIMIT ?`,
        )
        .all(workflowId, afterSequence, limit) as SqliteRow[]
      const watermarkRow = this.database
        .prepare('SELECT runtime_sequence AS watermark FROM workflows WHERE id = ?')
        .get(workflowId) as SqliteRow | undefined
      const events = rows.map((row) => this.decodeEvent(row))
      return Object.freeze({
        events: this.enrichProjectionEvents(events),
        watermark: watermarkRow ? Number(watermarkRow.watermark) : 0,
      })
    })
  }

  async getArtifact(workflowId: string, runId: string, artifactId: string): Promise<GenerationArtifact | undefined> {
    return this.transact(workflowId, async (unitOfWork) => {
      const artifact = await unitOfWork.getArtifact(artifactId)
      return artifact?.workflowId === workflowId && artifact.runId === runId ? artifact : undefined
    })
  }

  adoptReadOnlyProjection(
    run: GenerationRun,
    artifacts: readonly GenerationArtifact[],
  ): Promise<readonly GenerationArtifact[]> {
    return this.transact(run.workflowId, async (unitOfWork) => {
      const existingRun = await unitOfWork.getRun(run.id)
      if (existingRun && !isDeepStrictEqual(canonicalProjectionRun(existingRun), canonicalProjectionRun(run))) {
        throw new Error(`Generation run projection conflicts: ${run.id}`)
      }
      if (!existingRun) await unitOfWork.insertRun(run)
      for (const artifact of artifacts) {
        const existing = await unitOfWork.getArtifact(artifact.id)
        if (existing) {
          const { remoteAssetLinks: _existingLinks, ...existingBase } = existing
          const { remoteAssetLinks: _projectedLinks, ...projectedBase } = artifact
          if (
            !isDeepStrictEqual(canonicalProjectionArtifact(existingBase), canonicalProjectionArtifact(projectedBase))
          ) {
            throw new Error(`Generation artifact projection conflicts: ${artifact.id}`)
          }
        } else {
          await unitOfWork.putArtifacts([artifact])
        }
      }
      return Object.freeze(
        await Promise.all(
          artifacts.map(async (artifact) => {
            const persisted = await unitOfWork.getArtifact(artifact.id)
            if (!persisted) throw new Error(`Generation artifact projection is missing: ${artifact.id}`)
            return persisted
          }),
        ),
      )
    })
  }

  async upsertRemoteAssetLink(
    workflowId: string,
    runId: string,
    artifactId: string,
    expectedContentIdentity: string,
    expectedLinkRevision: number | undefined,
    link: RemoteAssetLink,
  ): Promise<GenerationArtifact> {
    return this.transact(workflowId, async (unitOfWork) => {
      const artifact = await unitOfWork.getArtifact(artifactId)
      if (!artifact || artifact.workflowId !== workflowId || artifact.runId !== runId) {
        throw new Error('Generation artifact identity does not match the persisted owner.')
      }
      return unitOfWork.upsertRemoteAssetLink(artifactId, expectedContentIdentity, expectedLinkRevision, link)
    })
  }

  async findRemoteAssetLink(query: PersistedRemoteAssetLinkQuery): Promise<PersistedRemoteAssetLinkMatch | undefined> {
    return this.exclusive(() => {
      const row = this.database
        .prepare(`
          SELECT artifact_id, workflow_id, run_id, target_key
          FROM artifact_remote_links
          WHERE content_hash = ? AND target_key = ? AND target_kind = ?
          ORDER BY CASE status WHEN 'ready' THEN 1 ELSE 0 END DESC, updated_at DESC, artifact_id
          LIMIT 1
        `)
        .get(query.contentHash, query.targetKey, query.targetKind) as SqliteRow | undefined
      if (!row) return undefined
      const artifact = this.readArtifact(String(row.artifact_id))
      if (!artifact) throw new Error(`Generation artifact is missing: ${String(row.artifact_id)}`)
      const link = artifact.remoteAssetLinks?.find((candidate) => candidate.targetKey === String(row.target_key))
      if (!link) throw new Error(`Generation remote asset link is missing: ${String(row.target_key)}`)
      return Object.freeze({ artifact, link })
    })
  }

  async listRecoverableRemoteAssetLinks(): Promise<readonly PersistedRemoteAssetLinkMatch[]> {
    return this.exclusive(() => {
      const rows = this.database
        .prepare(`
          SELECT artifact_id, target_key
          FROM artifact_remote_links
          WHERE status IN ('pending', 'uploading', 'submitting', 'processing')
             OR (
               status = 'ready'
               AND cleanup_policy = 'delete_after_remote_active'
               AND cleanup_status IN ('pending', 'failed')
             )
          ORDER BY updated_at, workflow_id, artifact_id, target_key
        `)
        .all() as SqliteRow[]
      return Object.freeze(
        rows.map((row) => {
          const artifact = this.readArtifact(String(row.artifact_id))
          if (!artifact) throw new Error(`Generation artifact is missing: ${String(row.artifact_id)}`)
          const link = artifact.remoteAssetLinks?.find((candidate) => candidate.targetKey === String(row.target_key))
          if (!link) throw new Error(`Generation remote asset link is missing: ${String(row.target_key)}`)
          return Object.freeze({ artifact, link })
        }),
      )
    })
  }

  async close(): Promise<void> {
    if (this.closePromise) return this.closePromise
    this.lifecycle = 'closing'
    this.closePromise = this.exclusive(() => {
      try {
        this.database.close()
      } finally {
        this.lifecycle = 'closed'
      }
    }, true)
    return this.closePromise
  }

  private async exclusive<T>(operation: () => T | Promise<T>, allowClosing = false): Promise<T> {
    if (!allowClosing && this.lifecycle !== 'open') throw new SqliteGenerationRepositoryClosedError()
    if (!allowClosing && this.queuedOperations >= this.maxQueueDepth) {
      throw new SqliteGenerationQueueFullError(this.maxQueueDepth)
    }
    this.queuedOperations += 1
    let release: (() => void) | undefined
    const predecessor = this.queue
    this.queue = new Promise<void>((resolvePromise) => {
      release = resolvePromise
    })
    await predecessor
    try {
      return await operation()
    } finally {
      this.queuedOperations -= 1
      release?.()
    }
  }

  private maintenanceWrite<T>(operation: () => T): Promise<T> {
    return this.exclusive(async () => {
      await this.beginImmediate()
      try {
        const result = operation()
        this.database.exec('COMMIT')
        return result
      } catch (error) {
        this.database.exec('ROLLBACK')
        throw error
      }
    })
  }

  private async beginImmediate(): Promise<void> {
    let lastError: unknown
    for (let attempt = 1; attempt <= this.busyRetryAttempts; attempt += 1) {
      try {
        this.database.exec('BEGIN IMMEDIATE')
        return
      } catch (error) {
        if (!isSqliteBusy(error)) throw error
        lastError = error
        if (attempt < this.busyRetryAttempts) await sleep(this.busyRetryDelayMs * attempt)
      }
    }
    throw new SqliteGenerationBusyError(this.databasePath, this.busyRetryAttempts, lastError)
  }
}
