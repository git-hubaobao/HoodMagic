import { readFile } from 'node:fs/promises'
import type { DatabaseSync } from 'node:sqlite'

import type { GenerationRun } from '@hoodmagic/generation-core'
import { parseWorkflowRunRecord } from '../../../../workflows/workflowRunPersistence'
import { projectWorkflowLegacyRun } from '../../generationCompatibilityShadow'
import { emptyGenerationState, validateGenerationState } from '../../JsonGenerationState'
import {
  emptyCounts,
  hashFile,
  type QuarantinedLegacyRecord,
  type WorkflowMigrationCounts,
} from './LegacyMigrationBackup'
import { migrationErrorCode, quarantineRecord } from './LegacyMigrationQuarantine'
import { stateInvariantSha256, workflowCounts } from './LegacyMigrationSqliteImport'
import {
  type LegacyWorkflowRunBackupEntry,
  legacyWorkflowRunBackupPath,
  legacyWorkflowRunSourceFingerprint,
  type PreparedLegacyWorkflowRunBackup,
} from './LegacyWorkflowRunBackup'

export type LegacyWorkflowRunEntryGroup = Readonly<{
  workflowId: string
  entries: readonly LegacyWorkflowRunBackupEntry[]
}>

export type PendingLegacyWorkflowRunQuarantine = Readonly<{
  entry: LegacyWorkflowRunBackupEntry
  record: QuarantinedLegacyRecord
}>

export type PreparedLegacyWorkflowRunImport = Readonly<{
  state: ReturnType<typeof emptyGenerationState>
  counts: WorkflowMigrationCounts
  invariantSha256: string
  quarantines: readonly PendingLegacyWorkflowRunQuarantine[]
}>

export type MaterializedLegacyWorkflowRunQuarantine = Readonly<{
  entry: LegacyWorkflowRunBackupEntry
  record: QuarantinedLegacyRecord
  relativePath: string
  sha256: string
}>

type ParsedWorkflowRun = Readonly<{
  entry: LegacyWorkflowRunBackupEntry
  run: ReturnType<typeof parseWorkflowRunRecord>['envelope']['run']
}>

export const groupLegacyWorkflowRunEntries = (
  entries: readonly LegacyWorkflowRunBackupEntry[],
): readonly LegacyWorkflowRunEntryGroup[] => {
  const byWorkflow = new Map<string, LegacyWorkflowRunBackupEntry[]>()
  for (const entry of entries) {
    const group = byWorkflow.get(entry.workflowId) ?? []
    group.push(entry)
    byWorkflow.set(entry.workflowId, group)
  }
  return Object.freeze(
    [...byWorkflow.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([workflowId, groupedEntries]) =>
        Object.freeze({
          workflowId,
          entries: Object.freeze(
            groupedEntries.sort((left, right) => left.relativePath.localeCompare(right.relativePath)),
          ),
        }),
      ),
  )
}

export const legacyWorkflowRunJournalSource = (group: LegacyWorkflowRunEntryGroup) =>
  Object.freeze({
    relativePath: `${encodeURIComponent(group.workflowId)}/`,
    sha256: legacyWorkflowRunSourceFingerprint(group.entries),
    bytes: group.entries.reduce((total, entry) => total + entry.bytes, 0),
  })

const quarantineFor = (
  entry: LegacyWorkflowRunBackupEntry,
  diagnosticCode: string,
  recordId = `workflow_run:${entry.runId}:source:${entry.sha256.slice(0, 16)}`,
): PendingLegacyWorkflowRunQuarantine =>
  Object.freeze({
    entry,
    record: Object.freeze({
      entityKind: 'run',
      recordId,
      ordinal: 0,
      sourceRecordSha256: entry.sha256,
      diagnosticCode,
    }),
  })

const parseBackupRecord = async (
  backup: PreparedLegacyWorkflowRunBackup,
  entry: LegacyWorkflowRunBackupEntry,
): Promise<ParsedWorkflowRun | PendingLegacyWorkflowRunQuarantine> => {
  try {
    const path = legacyWorkflowRunBackupPath(backup, entry)
    const actual = await hashFile(path)
    if (actual.sha256 !== entry.sha256 || actual.bytes !== entry.bytes) {
      return quarantineFor(entry, 'legacy_backup_hash_mismatch')
    }
    const parsed = parseWorkflowRunRecord(JSON.parse(await readFile(path, 'utf8')) as unknown)
    const run = parsed.envelope.run
    if (run.workflowId !== entry.workflowId || run.id !== entry.runId) {
      return quarantineFor(entry, 'workflow_run_identity_mismatch')
    }
    if (run.mediaKind !== 'image' && run.mediaKind !== 'video') {
      return quarantineFor(entry, 'unsupported_workflow_run_media_kind')
    }
    return Object.freeze({ entry, run })
  } catch (error) {
    return quarantineFor(entry, migrationErrorCode(error))
  }
}

const legacySourceMatches = (value: unknown, run: ParsedWorkflowRun['run']): boolean => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const source = value as Record<string, unknown>
  return source.kind === run.mediaKind && source.legacyRunId === run.id
}

const existingRunRepresentsLegacy = (database: DatabaseSync, run: ParsedWorkflowRun['run']): boolean => {
  const row = database
    .prepare('SELECT workflow_id, legacy_source_json, legacy_workflow_projection FROM generation_runs WHERE id = ?')
    .get(run.id) as Record<string, string | number | bigint | null> | undefined
  if (!row || row.workflow_id !== run.workflowId || Number(row.legacy_workflow_projection) !== 1) {
    return false
  }
  try {
    return legacySourceMatches(row.legacy_source_json ? JSON.parse(String(row.legacy_source_json)) : undefined, run)
  } catch {
    return false
  }
}

const hasExternalConflict = (
  database: DatabaseSync,
  run: GenerationRun,
  artifactIds: readonly string[],
  persistedBinding?: Readonly<{ provider: string; accountScope: string; providerTaskId: string }>,
): string | undefined => {
  const runRow = database.prepare('SELECT id FROM generation_runs WHERE id = ?').get(run.id)
  if (runRow) return 'workflow_run_id_conflict'
  const commandRun = database.prepare('SELECT id FROM generation_runs WHERE command_id = ?').get(run.commandId) as
    | Record<string, string | number | bigint | null>
    | undefined
  if (commandRun && String(commandRun.id) !== run.id) return 'workflow_run_command_conflict'
  const commandClaim = database.prepare('SELECT run_id FROM command_claims WHERE command_id = ?').get(run.commandId) as
    | Record<string, string | number | bigint | null>
    | undefined
  if (commandClaim && String(commandClaim.run_id) !== run.id) return 'workflow_run_command_claim_conflict'
  const bindingIdentity = run.providerBinding ?? persistedBinding
  if (bindingIdentity) {
    const binding = database
      .prepare(
        `SELECT run_id FROM provider_bindings
         WHERE provider = ? AND account_scope = ? AND provider_task_id = ?`,
      )
      .get(bindingIdentity.provider, bindingIdentity.accountScope, bindingIdentity.providerTaskId) as
      | Record<string, string | number | bigint | null>
      | undefined
    if (binding && String(binding.run_id) !== run.id) return 'workflow_run_provider_binding_conflict'
  }

  for (const artifactId of artifactIds) {
    const artifact = database.prepare('SELECT run_id FROM artifacts WHERE id = ?').get(artifactId) as
      | Record<string, string | number | bigint | null>
      | undefined
    if (artifact && String(artifact.run_id) !== run.id) return 'workflow_run_artifact_id_conflict'
  }
  return undefined
}

const persistedProviderBinding = (
  run: GenerationRun,
): Readonly<{ provider: string; accountScope: string; providerTaskId: string }> | undefined => {
  if (run.providerBinding) return run.providerBinding
  const snapshot = (run.inputSnapshot as Record<string, unknown>).routingSnapshot
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return undefined
  const routing = snapshot as Record<string, unknown>
  if (
    typeof routing.legacyProvider !== 'string' ||
    typeof routing.providerProfileId !== 'string' ||
    typeof routing.providerTaskId !== 'string'
  ) {
    return undefined
  }
  return {
    provider: routing.legacyProvider,
    accountScope: routing.providerProfileId,
    providerTaskId: routing.providerTaskId,
  }
}

export const prepareLegacyWorkflowRunImport = async (input: {
  database: DatabaseSync
  backup: PreparedLegacyWorkflowRunBackup
  group: LegacyWorkflowRunEntryGroup
}): Promise<PreparedLegacyWorkflowRunImport> => {
  const decoded = await Promise.all(input.group.entries.map((entry) => parseBackupRecord(input.backup, entry)))
  const parsed: ParsedWorkflowRun[] = []
  const quarantines: PendingLegacyWorkflowRunQuarantine[] = []
  for (const record of decoded) {
    if ('record' in record) quarantines.push(record)
    else parsed.push(record)
  }

  const state = emptyGenerationState()
  const runIds = new Set<string>()
  const commandIds = new Set<string>()
  const providerBindings = new Set<string>()
  const artifactIds = new Set<string>()
  const ordered = parsed.sort(
    (left, right) => left.run.createdAt.localeCompare(right.run.createdAt) || left.run.id.localeCompare(right.run.id),
  )
  for (const [submissionSequence, candidate] of ordered.entries()) {
    try {
      const projection = projectWorkflowLegacyRun(candidate.run, submissionSequence)
      const run = projection.run
      if (existingRunRepresentsLegacy(input.database, candidate.run)) continue
      const projectedArtifactIds = projection.artifacts.map((artifact) => artifact.id)
      const persistedBinding = persistedProviderBinding(run)
      const duplicate =
        runIds.has(run.id) ||
        commandIds.has(run.commandId) ||
        projectedArtifactIds.some((artifactId) => artifactIds.has(artifactId)) ||
        (persistedBinding &&
          providerBindings.has(
            `${persistedBinding.provider}\0${persistedBinding.accountScope}\0${persistedBinding.providerTaskId}`,
          ))
      const conflict = duplicate
        ? 'workflow_run_duplicate_legacy_identity'
        : hasExternalConflict(input.database, run, projectedArtifactIds, persistedBinding)
      if (conflict) {
        quarantines.push(quarantineFor(candidate.entry, conflict))
        continue
      }
      runIds.add(run.id)
      commandIds.add(run.commandId)
      for (const artifactId of projectedArtifactIds) artifactIds.add(artifactId)
      if (persistedBinding) {
        providerBindings.add(
          `${persistedBinding.provider}\0${persistedBinding.accountScope}\0${persistedBinding.providerTaskId}`,
        )
      }
      state.runs.push(run)
      state.artifacts.push(...projection.artifacts)
      state.claims.push({
        commandId: run.commandId,
        fingerprint: run.commandFingerprint,
        runId: run.id,
        claimedAt: run.acceptedAt,
      })
    } catch (error) {
      quarantines.push(quarantineFor(candidate.entry, migrationErrorCode(error)))
    }
  }

  try {
    validateGenerationState(state)
  } catch (error) {
    const entry = input.group.entries[0]
    if (entry) quarantines.push(quarantineFor(entry, migrationErrorCode(error), 'workflow_run:state:validation'))
  }
  if (quarantines.length > 0) {
    const empty = emptyGenerationState()
    return Object.freeze({
      state: empty,
      counts: emptyCounts(),
      invariantSha256: stateInvariantSha256(empty),
      quarantines: Object.freeze(quarantines),
    })
  }
  return Object.freeze({
    state,
    counts: workflowCounts(state),
    invariantSha256: stateInvariantSha256(state),
    quarantines: Object.freeze([]),
  })
}

export const materializeLegacyWorkflowRunQuarantines = async (input: {
  workflowId: string
  quarantineRoot: string
  quarantines: readonly PendingLegacyWorkflowRunQuarantine[]
  now: () => string
}): Promise<readonly MaterializedLegacyWorkflowRunQuarantine[]> =>
  Promise.all(
    input.quarantines.map(async ({ entry, record }) =>
      Object.freeze({
        entry,
        record,
        ...(await quarantineRecord({
          workflowId: input.workflowId,
          sourceRelativePath: entry.relativePath,
          sourceSha256: entry.sha256,
          quarantineRoot: input.quarantineRoot,
          record,
          now: input.now(),
        })),
      }),
    ),
  )

export const verifyImportedLegacyWorkflowRunSnapshot = (
  database: DatabaseSync,
  workflowId: string,
  state: ReturnType<typeof emptyGenerationState>,
): void => {
  for (const run of state.runs) {
    const row = database
      .prepare('SELECT workflow_id, legacy_workflow_projection FROM generation_runs WHERE id = ?')
      .get(run.id) as Record<string, string | number | bigint | null> | undefined
    if (!row || row.workflow_id !== workflowId || Number(row.legacy_workflow_projection) !== 1) {
      throw new Error(`Legacy workflow-runs snapshot projection was not persisted: ${run.id}.`)
    }
    const events = database.prepare('SELECT COUNT(*) AS count FROM run_events WHERE run_id = ?').get(run.id) as {
      count: number
    }
    if (Number(events.count) !== 0) throw new Error(`Legacy workflow-runs import fabricated an event: ${run.id}.`)
  }
  for (const artifact of state.artifacts) {
    const row = database.prepare('SELECT run_id FROM artifacts WHERE id = ?').get(artifact.id) as
      | Record<string, string | number | bigint | null>
      | undefined
    if (!row || String(row.run_id) !== artifact.runId) {
      throw new Error(`Legacy workflow-runs artifact was not persisted: ${artifact.id}.`)
    }
  }
  for (const claim of state.claims) {
    const row = database.prepare('SELECT run_id FROM command_claims WHERE command_id = ?').get(claim.commandId) as
      | Record<string, string | number | bigint | null>
      | undefined
    if (!row || String(row.run_id) !== claim.runId) {
      throw new Error(`Legacy workflow-runs command claim was not persisted: ${claim.commandId}.`)
    }
  }
  if (database.prepare('PRAGMA foreign_key_check').get()) {
    throw new Error(`Legacy workflow-runs import foreign key invariant failed: ${workflowId}.`)
  }
}
