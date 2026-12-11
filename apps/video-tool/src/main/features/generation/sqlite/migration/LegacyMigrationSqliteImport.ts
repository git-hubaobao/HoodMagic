import type { DatabaseSync, StatementSync } from 'node:sqlite'
import type {
  GenerationArtifact,
  GenerationExecutionLease,
  GenerationRun,
  GenerationSelection,
  PersistedCommandClaim,
  PersistedGenerationRunEvent,
  RemoteAssetLink,
} from '@hoodmagic/generation-core'
import { generationArtifactOrigin, generationRunPurpose, isTerminalGenerationEvent } from '@hoodmagic/generation-core'

import type { MutableGenerationState } from '../../JsonGenerationState'
import {
  backfillGenerationTerminalEventGuards,
  generationEventIdentitySha256,
  insertGenerationEventIdentity,
} from '../SqliteGenerationRetentionIdentity'
import { type SqliteRow, sha256, stableJson, type WorkflowMigrationCounts } from './LegacyMigrationBackup'

export const sqlJson = (value: unknown): string => stableJson(value)
const optionalJson = (value: unknown): string | null => (value === undefined ? null : sqlJson(value))
const booleanInteger = (value: boolean): number => (value ? 1 : 0)
export const tableColumns = (database: DatabaseSync, table: string): ReadonlySet<string> =>
  new Set((database.prepare(`PRAGMA table_info(${table})`).all() as SqliteRow[]).map((row) => String(row.name)))

const dynamicInsert = (
  database: DatabaseSync,
  table: string,
  values: Readonly<Record<string, string | number | null>>,
): void => {
  const columns = Object.keys(values)
  database
    .prepare(`INSERT INTO ${table}(${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    .run(...columns.map((column) => values[column] ?? null))
}

const insertRun = (
  database: DatabaseSync,
  columns: ReadonlySet<string>,
  run: GenerationRun,
  legacyWorkflowProjection: boolean,
): void => {
  const optionalFields: ReadonlyArray<readonly [string, unknown]> = [
    ['graph_snapshot_json', run.graphSnapshot],
    ['retry_mode', run.retryMode],
    ['retry_source_run_id', run.retrySourceRunId],
    ['output_summary_json', run.outputSummary],
  ]
  const unsupported = optionalFields.find(([column, value]) => value !== undefined && !columns.has(column))
  if (unsupported) throw new Error(`Generation database cannot losslessly import run field ${unsupported[0]}.`)
  if (legacyWorkflowProjection && !columns.has('legacy_workflow_projection')) {
    throw new Error('Generation database cannot import a legacy workflow projection without its safety marker.')
  }
  dynamicInsert(database, 'generation_runs', {
    id: run.id,
    workflow_id: run.workflowId,
    node_id: run.nodeId,
    media_kind: run.mediaKind,
    status: run.status,
    revision: run.revision,
    submission_sequence: run.submissionSequence,
    event_sequence: 0,
    command_id: run.commandId,
    command_fingerprint: run.commandFingerprint,
    input_snapshot_json: sqlJson(run.inputSnapshot),
    configuration_snapshot_json: sqlJson(run.configurationSnapshot),
    ...(columns.has('graph_snapshot_json') ? { graph_snapshot_json: optionalJson(run.graphSnapshot) } : {}),
    ...(columns.has('retry_mode') ? { retry_mode: run.retryMode ?? null } : {}),
    ...(columns.has('retry_source_run_id') ? { retry_source_run_id: run.retrySourceRunId ?? null } : {}),
    submitted_by: run.submittedBy,
    expected_node_revision: run.expectedNodeRevision,
    error_json: optionalJson(run.error),
    cancellation_reason: run.cancellationReason ?? null,
    interruption_reason: run.interruptionReason ?? null,
    legacy_source_json: optionalJson(run.legacySource),
    ...(columns.has('output_summary_json') ? { output_summary_json: optionalJson(run.outputSummary) } : {}),
    ...(columns.has('progress_json') ? { progress_json: optionalJson(run.progress) } : {}),
    ...(columns.has('purpose') ? { purpose: generationRunPurpose(run) } : {}),
    ...(columns.has('legacy_workflow_projection')
      ? { legacy_workflow_projection: booleanInteger(legacyWorkflowProjection) }
      : {}),
    accepted_at: run.acceptedAt,
    updated_at: run.updatedAt,
    completed_at: run.completedAt ?? null,
  })
  if (run.providerBinding) {
    database
      .prepare(
        `INSERT INTO provider_bindings(run_id, workflow_id, provider, account_scope, provider_task_id, bound_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        run.id,
        run.workflowId,
        run.providerBinding.provider,
        run.providerBinding.accountScope,
        run.providerBinding.providerTaskId,
        run.providerBinding.boundAt,
      )
  }
}

const locatorValues = (artifact: GenerationArtifact): { kind: string; value: string; expiresAt: string | null } => {
  if (artifact.locator.kind === 'inline_text')
    return { kind: artifact.locator.kind, value: artifact.locator.text, expiresAt: null }
  if (artifact.locator.kind === 'provider_asset')
    return { kind: artifact.locator.kind, value: artifact.locator.assetId, expiresAt: null }
  return {
    kind: artifact.locator.kind,
    value: artifact.locator.url,
    expiresAt: artifact.locator.kind === 'remote_reference' ? (artifact.locator.expiresAt ?? null) : null,
  }
}
const insertLink = (
  statement: StatementSync,
  artifact: GenerationArtifact,
  link: RemoteAssetLink,
  ordinal: number,
): void => {
  statement.run(
    artifact.id,
    artifact.runId,
    artifact.workflowId,
    artifact.nodeId,
    link.targetKey,
    ordinal,
    link.targetKind,
    link.contentHash,
    link.status,
    link.createState,
    link.revision,
    link.storage.vendor,
    link.storage.accountScope,
    link.storage.bucket,
    link.storage.objectKey,
    link.remoteAsset?.provider ?? null,
    link.remoteAsset?.accountScope ?? null,
    link.remoteAsset?.groupId ?? null,
    link.remoteAsset?.assetId ?? null,
    link.publicUrl ?? null,
    link.lease?.owner ?? null,
    link.lease?.expiresAt ?? null,
    link.cleanup?.policy ?? null,
    link.cleanup?.status ?? null,
    link.cleanup?.errorCode ?? null,
    link.errorCode ?? null,
    link.retryable === undefined ? null : booleanInteger(link.retryable),
    link.updatedAt,
  )
}
const insertArtifact = (database: DatabaseSync, columns: ReadonlySet<string>, artifact: GenerationArtifact): void => {
  const locator = locatorValues(artifact)
  dynamicInsert(database, 'artifacts', {
    id: artifact.id,
    workflow_id: artifact.workflowId,
    run_id: artifact.runId,
    node_id: artifact.nodeId,
    media_kind: artifact.mediaKind,
    role: artifact.role,
    output_index: artifact.outputIndex,
    is_primary: booleanInteger(artifact.isPrimary),
    availability: artifact.availability,
    locator_kind: locator.kind,
    locator_value: locator.value,
    locator_expires_at: locator.expiresAt,
    content_identity: artifact.contentIdentity,
    metadata_json: sqlJson(artifact.metadata),
    created_at: artifact.createdAt,
    legacy_projection: booleanInteger(artifact.legacyProjection ?? false),
    ...(columns.has('origin') ? { origin: generationArtifactOrigin(artifact) } : {}),
  })
  const statement = database.prepare(
    `INSERT INTO artifact_remote_links(
      artifact_id, run_id, workflow_id, node_id, target_key, ordinal, target_kind, content_hash,
      status, create_state, revision, storage_vendor, storage_account_scope, storage_bucket,
      storage_object_key, remote_provider, remote_account_scope, remote_group_id, remote_asset_id,
      public_url, lease_owner, lease_expires_at, cleanup_policy, cleanup_status,
      cleanup_error_code, error_code, retryable, updated_at
    ) VALUES (${Array.from({ length: 28 }, () => '?').join(', ')})`,
  )
  for (const [ordinal, link] of (artifact.remoteAssetLinks ?? []).entries())
    insertLink(statement, artifact, link, ordinal)
}
const insertSelection = (database: DatabaseSync, selection: GenerationSelection): void => {
  database
    .prepare(
      `INSERT INTO selections(
        workflow_id, node_id, selection_id, policy, availability, revision, has_newer_version,
        run_id, artifact_id, submission_sequence, accepted_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      selection.workflowId,
      selection.nodeId,
      selection.id,
      selection.policy,
      selection.availability,
      selection.revision,
      booleanInteger(selection.hasNewerVersion),
      selection.runId ?? null,
      selection.artifactId ?? null,
      selection.submissionSequence ?? null,
      selection.acceptedAt ?? null,
      selection.updatedAt,
    )
}
const insertEvent = (database: DatabaseSync, event: PersistedGenerationRunEvent): void => {
  database
    .prepare(
      `INSERT INTO run_events(
        event_id, workflow_id, node_id, run_id, workflow_sequence, run_sequence,
        type, revision, occurred_at, correlation_id, payload_json, persisted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      event.eventId,
      event.workflowId,
      event.nodeId,
      event.runId,
      event.workflowSequence,
      event.runSequence,
      event.type,
      event.revision,
      event.occurredAt,
      event.correlationId,
      sqlJson(event.payload),
      event.persistedAt,
    )
  const identitySha256 = generationEventIdentitySha256(event)
  insertGenerationEventIdentity(database, event, identitySha256)
}

const insertArchivedEvent = (database: DatabaseSync, event: PersistedGenerationRunEvent): void => {
  database
    .prepare(
      `INSERT INTO run_event_archive(
        event_id, workflow_id, node_id, run_id, workflow_sequence, run_sequence,
        type, revision, occurred_at, correlation_id, payload_json, persisted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      event.eventId,
      event.workflowId,
      event.nodeId,
      event.runId,
      event.workflowSequence,
      event.runSequence,
      event.type,
      event.revision,
      event.occurredAt,
      event.correlationId,
      sqlJson(event.payload),
      event.persistedAt,
    )
  insertGenerationEventIdentity(database, event, generationEventIdentitySha256(event))
}

const compareTerminalEventRecency = (left: PersistedGenerationRunEvent, right: PersistedGenerationRunEvent): number =>
  left.workflowSequence - right.workflowSequence ||
  left.runSequence - right.runSequence ||
  left.persistedAt.localeCompare(right.persistedAt) ||
  left.eventId.localeCompare(right.eventId)

const latestTerminalEventIds = (events: readonly PersistedGenerationRunEvent[]): ReadonlySet<string> => {
  const latestByRun = new Map<string, PersistedGenerationRunEvent>()
  for (const event of events) {
    if (!isTerminalGenerationEvent(event)) continue
    const previous = latestByRun.get(event.runId)
    if (!previous || compareTerminalEventRecency(previous, event) < 0) latestByRun.set(event.runId, event)
  }
  return new Set([...latestByRun.values()].map((event) => event.eventId))
}
const insertClaim = (database: DatabaseSync, workflowId: string, claim: PersistedCommandClaim): void => {
  database
    .prepare(
      'INSERT INTO command_claims(command_id, workflow_id, fingerprint, run_id, claimed_at) VALUES (?, ?, ?, ?, ?)',
    )
    .run(claim.commandId, workflowId, claim.fingerprint, claim.runId, claim.claimedAt)
}
const insertLease = (database: DatabaseSync, lease: GenerationExecutionLease): void => {
  database
    .prepare(
      `INSERT INTO execution_leases(
        run_id, workflow_id, owner_id, acquired_at, renewed_at, expires_at, fencing_token, released_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      lease.runId,
      lease.workflowId,
      lease.ownerId,
      lease.acquiredAt,
      lease.renewedAt,
      lease.expiresAt,
      lease.fencingToken,
      lease.releasedAt ?? null,
    )
}

const insertProviderTaskRoutingSnapshot = (
  database: DatabaseSync,
  state: MutableGenerationState,
  routing: MutableGenerationState['providerTaskRoutingSnapshots'][number],
): void => {
  const run = state.runs.find((candidate) => candidate.id === routing.runId)
  if (!run?.providerBinding) throw new Error(`Provider task routing snapshot is unbound: ${routing.runId}.`)
  database
    .prepare(
      `INSERT INTO provider_task_routing_snapshots(run_id, workflow_id, snapshot_json)
       VALUES (?, ?, ?)`,
    )
    .run(routing.runId, run.workflowId, sqlJson(routing.snapshot))
}

export const workflowCounts = (state: MutableGenerationState): WorkflowMigrationCounts => ({
  runs: state.runs.length,
  artifacts: state.artifacts.length,
  selections: state.selections.length,
  events: state.events.length,
  claims: state.claims.length,
  bindings: state.runs.filter((run) => run.providerBinding !== undefined).length,
  links: state.artifacts.reduce((total, artifact) => total + (artifact.remoteAssetLinks?.length ?? 0), 0),
  leases: state.leases.length,
})
const invariantProjection = (state: MutableGenerationState): unknown => ({
  version: state.version,
  runs: [...state.runs]
    .map((run) => ({ ...run, purpose: generationRunPurpose(run) }))
    .sort((left, right) => left.id.localeCompare(right.id)),
  artifacts: [...state.artifacts]
    .map((artifact) => ({ ...artifact, origin: generationArtifactOrigin(artifact) }))
    .sort((left, right) => left.id.localeCompare(right.id)),
  selections: [...state.selections].sort((left, right) => left.id.localeCompare(right.id)),
  events: [...state.events].sort((left, right) => left.workflowSequence - right.workflowSequence),
  claims: [...state.claims].sort((left, right) => left.commandId.localeCompare(right.commandId)),
  leases: [...state.leases].sort((left, right) => left.runId.localeCompare(right.runId)),
  providerTaskRoutingSnapshots: [...state.providerTaskRoutingSnapshots].sort((left, right) =>
    left.runId.localeCompare(right.runId),
  ),
})
export const stateInvariantSha256 = (state: MutableGenerationState): string =>
  sha256(stableJson(invariantProjection(state)))

const sqlCount = (database: DatabaseSync, table: string, workflowId: string): number => {
  const row = database.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE workflow_id = ?`).get(workflowId) as
    | SqliteRow
    | undefined
  return Number(row?.count ?? -1)
}
export const verifyImportedWorkflow = (
  database: DatabaseSync,
  workflowId: string,
  expected: WorkflowMigrationCounts,
): void => {
  const actual: WorkflowMigrationCounts = {
    runs: sqlCount(database, 'generation_runs', workflowId),
    artifacts: sqlCount(database, 'artifacts', workflowId),
    selections: sqlCount(database, 'selections', workflowId),
    events: sqlCount(database, 'run_events', workflowId) + sqlCount(database, 'run_event_archive', workflowId),
    claims: sqlCount(database, 'command_claims', workflowId),
    bindings: sqlCount(database, 'provider_bindings', workflowId),
    links: sqlCount(database, 'artifact_remote_links', workflowId),
    leases: sqlCount(database, 'execution_leases', workflowId),
  }
  if (stableJson(actual) !== stableJson(expected))
    throw new Error(`Imported workflow count invariant failed: ${workflowId}.`)
  if (database.prepare('PRAGMA foreign_key_check').get())
    throw new Error(`Imported workflow foreign key invariant failed: ${workflowId}.`)
  const sequence = database
    .prepare(
      `SELECT COUNT(*) AS count, COALESCE(MIN(workflow_sequence), 0) AS minimum,
       COALESCE(MAX(workflow_sequence), 0) AS maximum
       FROM (
         SELECT workflow_sequence FROM run_events WHERE workflow_id = ?
         UNION ALL
         SELECT workflow_sequence FROM run_event_archive WHERE workflow_id = ?
       )`,
    )
    .get(workflowId, workflowId) as SqliteRow
  if (
    Number(sequence.count) !== expected.events ||
    (expected.events > 0 && (Number(sequence.minimum) !== 1 || Number(sequence.maximum) !== expected.events))
  ) {
    throw new Error(`Imported workflow event sequence invariant failed: ${workflowId}.`)
  }
}

export const insertWorkflowState = (
  database: DatabaseSync,
  workflowId: string,
  state: MutableGenerationState,
  options: Readonly<{
    /** Companion imports may share an already-migrated workflow namespace. */
    allowExistingWorkflow?: boolean
    /** Snapshot-only workflow-runs must never be scheduled for durable recovery. */
    legacyWorkflowProjection?: boolean
  }> = {},
): void => {
  if (
    state.runs.some((run) => run.workflowId !== workflowId) ||
    state.artifacts.some((artifact) => artifact.workflowId !== workflowId) ||
    state.selections.some((selection) => selection.workflowId !== workflowId) ||
    state.events.some((event) => event.workflowId !== workflowId) ||
    state.leases.some((lease) => lease.workflowId !== workflowId)
  ) {
    throw new Error(`Legacy workflow file contains cross-workflow identities: ${workflowId}.`)
  }
  const timestamp =
    state.runs
      .map((run) => run.updatedAt)
      .sort()
      .at(-1) ??
    state.events
      .map((event) => event.persistedAt)
      .sort()
      .at(-1) ??
    '1970-01-01T00:00:00.000Z'
  const existingWorkflow = database.prepare('SELECT id FROM workflows WHERE id = ?').get(workflowId)
  if (existingWorkflow && !options.allowExistingWorkflow) {
    throw new Error(`Generation workflow already exists: ${workflowId}.`)
  }
  if (!existingWorkflow) {
    database
      .prepare('INSERT INTO workflows(id, runtime_sequence, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run(workflowId, state.events.at(-1)?.workflowSequence ?? 0, timestamp, timestamp)
    database
      .prepare('INSERT INTO workflow_event_retention(workflow_id, replay_floor, compacted_at) VALUES (?, 0, NULL)')
      .run(workflowId)
  }
  const runColumns = tableColumns(database, 'generation_runs')
  const artifactColumns = tableColumns(database, 'artifacts')
  for (const run of state.runs) insertRun(database, runColumns, run, options.legacyWorkflowProjection ?? false)
  for (const artifact of state.artifacts) insertArtifact(database, artifactColumns, artifact)
  const artifactById = new Map(state.artifacts.map((artifact) => [artifact.id, artifact]))
  for (const run of state.runs) {
    run.artifactIds.forEach((artifactId, ordinal) => {
      if (!artifactById.has(artifactId)) throw new Error(`Run ${run.id} references missing artifact ${artifactId}.`)
      database
        .prepare(
          'INSERT INTO run_artifact_refs(run_id, artifact_id, workflow_id, node_id, ordinal) VALUES (?, ?, ?, ?, ?)',
        )
        .run(run.id, artifactId, workflowId, run.nodeId, ordinal)
    })
  }
  for (const selection of state.selections) insertSelection(database, selection)
  const canonicalTerminalIds = latestTerminalEventIds(state.events)
  for (const event of state.events) {
    if (isTerminalGenerationEvent(event) && !canonicalTerminalIds.has(event.eventId)) {
      insertArchivedEvent(database, event)
    } else {
      insertEvent(database, event)
    }
  }
  backfillGenerationTerminalEventGuards(database)
  const workflowByRun = new Map(state.runs.map((run) => [run.id, run.workflowId]))
  for (const claim of state.claims) {
    if (workflowByRun.get(claim.runId) !== workflowId)
      throw new Error(`Command claim owner is invalid: ${claim.commandId}.`)
    insertClaim(database, workflowId, claim)
  }
  for (const lease of state.leases) insertLease(database, lease)
  for (const routing of state.providerTaskRoutingSnapshots) insertProviderTaskRoutingSnapshot(database, state, routing)
  for (const run of state.runs) {
    const eventSequence = state.events.filter((event) => event.runId === run.id).at(-1)?.runSequence ?? 0
    database.prepare('UPDATE generation_runs SET event_sequence = ? WHERE id = ?').run(eventSequence, run.id)
  }
}
