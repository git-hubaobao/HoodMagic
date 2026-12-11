import type { DatabaseSync, StatementResultingChanges } from 'node:sqlite'

import {
  canonicalJson,
  projectSafeAudioContainerDiagnostic,
  sanitizeGenerationTextDiagnostic,
  type GenerationArtifact,
  GenerationDomainError,
  type GenerationRun,
  generationArtifactOrigin,
  generationOwnerForExecution,
  generationRunPurpose,
  immutableGenerationRunOutputSummary,
  immutableGenerationRunProgress,
  immutableGenerationTransferSource,
  immutableJsonSnapshot,
  type JsonObject,
  type RemoteAssetLink,
} from '@hoodmagic/generation-core'

import { SqliteChatAudioCatalog } from '../../../workbench/chatAudio/SqliteChatAudioCatalog'
import {
  changedRows,
  decodeLocator,
  decodeRemoteAssetLink,
  jsonObject,
  jsonString,
  locatorColumns,
  type SqliteRow,
} from './SqliteGenerationRepositorySupport'

export abstract class SqliteGenerationRepositoryRecords {
  protected constructor(
    protected readonly database: DatabaseSync,
    protected readonly now: () => string,
  ) {}

  protected ensureWorkflow(workflowId: string): void {
    const now = this.now()
    this.database
      .prepare(`
        INSERT INTO workflows(id, created_at, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(id) DO NOTHING
      `)
      .run(workflowId, now, now)
    this.database
      .prepare(`
        INSERT INTO workflow_event_retention(workflow_id, replay_floor, compacted_at)
        VALUES (?, 0, NULL)
        ON CONFLICT(workflow_id) DO NOTHING
      `)
      .run(workflowId)
  }

  protected touchWorkflow(workflowId: string, updatedAt: string): void {
    this.database.prepare('UPDATE workflows SET updated_at = ? WHERE id = ?').run(updatedAt, workflowId)
  }

  protected readRun(runId: string): GenerationRun | undefined {
    const row = this.database.prepare('SELECT * FROM generation_runs WHERE id = ?').get(runId) as SqliteRow | undefined
    if (!row) return undefined
    const binding = this.database.prepare('SELECT * FROM provider_bindings WHERE run_id = ?').get(runId) as
      | SqliteRow
      | undefined
    const artifactIds = (
      this.database
        .prepare('SELECT artifact_id FROM run_artifact_refs WHERE run_id = ? ORDER BY ordinal')
        .all(runId) as SqliteRow[]
    ).map((reference) => String(reference.artifact_id))
    return Object.freeze({
      id: String(row.id),
      commandId: String(row.command_id),
      commandFingerprint: String(row.command_fingerprint),
      workflowId: String(row.workflow_id),
      nodeId: String(row.node_id),
      mediaKind: String(row.media_kind) as GenerationRun['mediaKind'],
      ...(row.owner_json ? { owner: generationOwnerForExecution(JSON.parse(String(row.owner_json)), { workflowId: String(row.workflow_id), nodeId: String(row.node_id), ...(row.graph_snapshot_json ? { graphSnapshot: JSON.parse(String(row.graph_snapshot_json)) } : {}) }) } : {}),
      purpose: generationRunPurpose(
        row.purpose === undefined || row.purpose === null
          ? {}
          : { purpose: String(row.purpose) as NonNullable<GenerationRun['purpose']> },
      ),
      status: String(row.status) as GenerationRun['status'],
      ...(row.transfer_source_json ? { transferSource: immutableGenerationTransferSource(JSON.parse(String(row.transfer_source_json))) } : {}),
      revision: Number(row.revision),
      submissionSequence: Number(row.submission_sequence),
      inputSnapshot: jsonObject(String(row.input_snapshot_json)) as JsonObject,
      configurationSnapshot: jsonObject(String(row.configuration_snapshot_json)) as JsonObject,
      ...(row.graph_snapshot_json !== null
        ? { graphSnapshot: jsonObject(String(row.graph_snapshot_json)) as JsonObject }
        : {}),
      ...(row.retry_mode !== null
        ? {
            retryMode: String(row.retry_mode) as NonNullable<GenerationRun['retryMode']>,
            retrySourceRunId: String(row.retry_source_run_id),
          }
        : {}),
      submittedBy: String(row.submitted_by) as GenerationRun['submittedBy'],
      expectedNodeRevision: Number(row.expected_node_revision),
      artifactIds: Object.freeze(artifactIds),
      ...(binding
        ? {
            providerBinding: Object.freeze({
              provider: String(binding.provider),
              accountScope: String(binding.account_scope),
              providerTaskId: String(binding.provider_task_id),
              boundAt: String(binding.bound_at),
            }),
          }
        : {}),
      ...(row.error_json !== null
        ? { error: this.readSafeRunError(row.error_json) }
        : {}),
      ...(row.cancellation_reason !== null
        ? { cancellationReason: String(row.cancellation_reason) as NonNullable<GenerationRun['cancellationReason']> }
        : {}),
      ...(row.interruption_reason !== null ? { interruptionReason: String(row.interruption_reason) } : {}),
      ...(row.legacy_source_json !== null
        ? { legacySource: JSON.parse(String(row.legacy_source_json)) as NonNullable<GenerationRun['legacySource']> }
        : {}),
      ...(row.output_summary_json !== null
        ? { outputSummary: immutableGenerationRunOutputSummary(JSON.parse(String(row.output_summary_json))) }
        : {}),
      ...(row.progress_json !== null
        ? { progress: immutableGenerationRunProgress(JSON.parse(String(row.progress_json))) }
        : {}),
      acceptedAt: String(row.accepted_at),
      updatedAt: String(row.updated_at),
      ...(row.completed_at !== null ? { completedAt: String(row.completed_at) } : {}),
    })
  }

  private readSafeRunError(value: unknown): NonNullable<GenerationRun['error']> {
    const { textDiagnostic: raw, ...error } = projectSafeAudioContainerDiagnostic(JSON.parse(String(value)) as NonNullable<GenerationRun['error']>)
    const textDiagnostic = sanitizeGenerationTextDiagnostic(raw)
    return Object.freeze({ ...error, ...(textDiagnostic ? { textDiagnostic } : {}) })
  }

  protected readRunForWorkflow(workflowId: string, runId: string): GenerationRun | undefined {
    const run = this.readRun(runId)
    return run?.workflowId === workflowId ? run : undefined
  }

  protected readProviderTaskRoutingSnapshot(workflowId: string, runId: string): JsonObject | undefined {
    const row = this.database
      .prepare(
        `SELECT snapshot_json
         FROM provider_task_routing_snapshots
         WHERE run_id = ? AND workflow_id = ?`,
      )
      .get(runId, workflowId) as SqliteRow | undefined
    if (!row) return undefined
    return immutableJsonSnapshot(jsonObject(String(row.snapshot_json)))
  }

  protected insertProviderTaskRoutingSnapshot(workflowId: string, runId: string, snapshot: JsonObject): void {
    const run = this.readRunForWorkflow(workflowId, runId)
    if (!run) throw new Error(`Generation run not found: ${runId}`)
    if (!run.providerBinding) throw new Error(`Provider task routing snapshot is unbound: ${runId}`)
    const canonical = immutableJsonSnapshot(snapshot)
    const existing = this.readProviderTaskRoutingSnapshot(workflowId, runId)
    if (existing) {
      if (canonicalJson(existing) !== canonicalJson(canonical)) {
        throw new Error(`Provider task routing snapshot conflicts: ${runId}`)
      }
      return
    }
    this.database
      .prepare(
        `INSERT INTO provider_task_routing_snapshots(run_id, workflow_id, snapshot_json)
         VALUES (?, ?, ?)`,
      )
      .run(runId, workflowId, canonicalJson(canonical))
  }

  protected requireRun(runId: string): GenerationRun {
    const run = this.readRun(runId)
    if (!run) throw new Error(`Generation run not found: ${runId}`)
    return run
  }

  protected insertRun(workflowId: string, run: GenerationRun): void {
    if (run.workflowId !== workflowId) throw new Error(`Generation run belongs to another workflow: ${run.workflowId}`)
    this.database
      .prepare(`
        INSERT INTO generation_runs(
          id, workflow_id, node_id, media_kind, status, revision, submission_sequence,
          command_id, command_fingerprint, input_snapshot_json, configuration_snapshot_json,
          graph_snapshot_json, retry_mode, retry_source_run_id, submitted_by, expected_node_revision,
          error_json, cancellation_reason, interruption_reason, legacy_source_json, output_summary_json, progress_json, purpose,
          accepted_at, updated_at, completed_at, owner_json, transfer_source_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        run.id,
        run.workflowId,
        run.nodeId,
        run.mediaKind,
        run.status,
        run.revision,
        run.submissionSequence,
        run.commandId,
        run.commandFingerprint,
        jsonString(run.inputSnapshot),
        jsonString(run.configurationSnapshot),
        run.graphSnapshot ? jsonString(run.graphSnapshot) : null,
        run.retryMode ?? null,
        run.retrySourceRunId ?? null,
        run.submittedBy,
        run.expectedNodeRevision,
        run.error ? jsonString(run.error) : null,
        run.cancellationReason ?? null,
        run.interruptionReason ?? null,
        run.legacySource ? jsonString(run.legacySource) : null,
        run.outputSummary ? jsonString(run.outputSummary) : null,
        run.progress ? jsonString(run.progress) : null,
        run.purpose ?? 'generation',
        run.acceptedAt,
        run.updatedAt,
        run.completedAt ?? null,
        run.owner ? jsonString(generationOwnerForExecution(run.owner, run)) : null,
        run.transferSource ? jsonString(immutableGenerationTransferSource(run.transferSource)) : null,
      )
    // Source ownership, Chat message publication and frozen reference retention are
    // committed with this run, its command claim and initial events, or rolled back together.
    new SqliteChatAudioCatalog(this.database, this.now).attachAcceptedRun(run)
    this.replaceRunArtifactReferences(run)
    if (run.providerBinding) this.insertProviderBinding(run)
    this.touchWorkflow(workflowId, run.updatedAt)
  }

  protected replaceRunArtifactReferences(run: GenerationRun): void {
    this.database.prepare('DELETE FROM run_artifact_refs WHERE run_id = ?').run(run.id)
    const insert = this.database.prepare(`
      INSERT INTO run_artifact_refs(run_id, artifact_id, workflow_id, node_id, ordinal)
      VALUES (?, ?, ?, ?, ?)
    `)
    run.artifactIds.forEach((artifactId, ordinal) => {
      insert.run(run.id, artifactId, run.workflowId, run.nodeId, ordinal)
    })
  }

  protected insertProviderBinding(run: GenerationRun): void {
    const binding = run.providerBinding
    if (!binding) return
    try {
      this.database
        .prepare(`
          INSERT INTO provider_bindings(
            run_id, workflow_id, provider, account_scope, provider_task_id, bound_at
          ) VALUES (?, ?, ?, ?, ?, ?)
        `)
        .run(run.id, run.workflowId, binding.provider, binding.accountScope, binding.providerTaskId, binding.boundAt)
    } catch (error) {
      if (String((error as Error).message).includes('UNIQUE constraint failed')) {
        throw new GenerationDomainError(
          'provider_binding_conflict',
          `Provider task ${binding.providerTaskId} is already bound.`,
        )
      }
      throw error
    }
  }

  protected readArtifact(artifactId: string): GenerationArtifact | undefined {
    const row = this.database.prepare('SELECT * FROM artifacts WHERE id = ?').get(artifactId) as SqliteRow | undefined
    if (!row) return undefined
    const links = (
      this.database
        .prepare('SELECT * FROM artifact_remote_links WHERE artifact_id = ? ORDER BY ordinal')
        .all(artifactId) as SqliteRow[]
    ).map(decodeRemoteAssetLink)
    return Object.freeze({
      id: String(row.id),
      runId: String(row.run_id),
      workflowId: String(row.workflow_id),
      nodeId: String(row.node_id),
      mediaKind: String(row.media_kind) as GenerationArtifact['mediaKind'],
      origin: generationArtifactOrigin(
        row.origin === undefined || row.origin === null
          ? {}
          : { origin: String(row.origin) as NonNullable<GenerationArtifact['origin']> },
      ),
      role: String(row.role),
      outputIndex: Number(row.output_index),
      isPrimary: Number(row.is_primary) === 1,
      availability: String(row.availability) as GenerationArtifact['availability'],
      locator: decodeLocator(
        String(row.locator_kind) as GenerationArtifact['locator']['kind'],
        String(row.locator_value),
        row.locator_expires_at === null ? null : String(row.locator_expires_at),
      ),
      contentIdentity: String(row.content_identity),
      metadata: jsonObject(String(row.metadata_json)) as JsonObject,
      createdAt: String(row.created_at),
      remoteAssetLinks: Object.freeze(links),
      ...(row.associated_artifacts_json == null ? {} : { associatedArtifacts: Object.freeze(JSON.parse(String(row.associated_artifacts_json))) as NonNullable<GenerationArtifact['associatedArtifacts']> }),
      ...(Number(row.legacy_projection) === 1 ? { legacyProjection: true } : {}),
    })
  }

  protected readArtifactForWorkflow(workflowId: string, artifactId: string): GenerationArtifact | undefined {
    const artifact = this.readArtifact(artifactId)
    return artifact?.workflowId === workflowId ? artifact : undefined
  }

  protected requireArtifact(artifactId: string): GenerationArtifact {
    const artifact = this.readArtifact(artifactId)
    if (!artifact) throw new Error(`Generation artifact not found: ${artifactId}`)
    return artifact
  }

  protected putArtifact(workflowId: string, artifact: GenerationArtifact): void {
    if (artifact.workflowId !== workflowId) {
      throw new Error(`Generation artifact belongs to another workflow: ${artifact.workflowId}`)
    }
    const existing = this.readArtifact(artifact.id)
    if (existing) {
      const canonicalExisting = { ...existing, origin: generationArtifactOrigin(existing) }
      const canonicalArtifact = {
        ...artifact,
        origin: generationArtifactOrigin(artifact),
        remoteAssetLinks: artifact.remoteAssetLinks ?? [],
      }
      if (jsonString(canonicalExisting) !== jsonString(canonicalArtifact)) {
        throw new Error(`Generation artifact conflicts: ${artifact.id}`)
      }
      return
    }
    const locator = locatorColumns(artifact.locator)
    this.database
      .prepare(`
        INSERT INTO artifacts(
          id, workflow_id, run_id, node_id, media_kind, role, output_index,
          is_primary, availability, locator_kind, locator_value, locator_expires_at,
          content_identity, metadata_json, created_at, legacy_projection, origin, associated_artifacts_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        artifact.id,
        artifact.workflowId,
        artifact.runId,
        artifact.nodeId,
        artifact.mediaKind,
        artifact.role,
        artifact.outputIndex,
        artifact.isPrimary ? 1 : 0,
        artifact.availability,
        locator.kind,
        locator.value,
        locator.expiresAt,
        artifact.contentIdentity,
        jsonString(artifact.metadata),
        artifact.createdAt,
        artifact.legacyProjection ? 1 : 0,
        artifact.origin ?? 'provider_generation',
        artifact.associatedArtifacts === undefined ? null : jsonString(artifact.associatedArtifacts),
      )
    for (const [ordinal, link] of (artifact.remoteAssetLinks ?? []).entries()) {
      this.insertRemoteAssetLink(artifact, link, ordinal)
    }
    this.touchWorkflow(workflowId, artifact.createdAt)
  }

  /**
   * Legacy material normalization may only change derived metadata and
   * availability. All artifact IDs, owner scope, locator, content identity,
   * output ordinal and remote links remain immutable.
   */
  protected replaceArtifactMetadata(
    workflowId: string,
    artifactId: string,
    expectedContentIdentity: string,
    input: Readonly<{ availability: GenerationArtifact['availability']; metadata: JsonObject }>,
  ): GenerationArtifact {
    const current = this.readArtifactForWorkflow(workflowId, artifactId)
    if (!current) throw new Error(`Generation artifact not found: ${artifactId}`)
    if (current.contentIdentity !== expectedContentIdentity) {
      throw new GenerationDomainError('artifact_invariant', 'Generation artifact content identity does not match.')
    }
    const metadata = immutableJsonSnapshot(input.metadata)
    const result = this.database
      .prepare(`
        UPDATE artifacts
        SET availability = ?, metadata_json = ?
        WHERE id = ? AND workflow_id = ? AND content_identity = ?
      `)
      .run(input.availability, jsonString(metadata), artifactId, workflowId, expectedContentIdentity)
    if (changedRows(result) !== 1) {
      throw new GenerationDomainError('artifact_invariant', 'Generation artifact metadata update conflicted.')
    }
    return this.requireArtifact(artifactId)
  }

  protected remoteAssetLinkValues(
    artifact: GenerationArtifact,
    link: RemoteAssetLink,
    ordinal: number,
  ): readonly (string | number | null)[] {
    return [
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
      link.retryable === undefined ? null : link.retryable ? 1 : 0,
      link.updatedAt,
    ]
  }

  protected insertRemoteAssetLink(artifact: GenerationArtifact, link: RemoteAssetLink, ordinal: number): void {
    this.database
      .prepare(`
        INSERT INTO artifact_remote_links(
          artifact_id, run_id, workflow_id, node_id, target_key, ordinal, target_kind,
          content_hash, status, create_state, revision,
          storage_vendor, storage_account_scope, storage_bucket, storage_object_key,
          remote_provider, remote_account_scope, remote_group_id, remote_asset_id,
          public_url, lease_owner, lease_expires_at,
          cleanup_policy, cleanup_status, cleanup_error_code, error_code, retryable, updated_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        )
      `)
      .run(...this.remoteAssetLinkValues(artifact, link, ordinal))
  }

  protected updateRemoteAssetLink(
    artifact: GenerationArtifact,
    link: RemoteAssetLink,
    ordinal: number,
    expectedRevision: number,
  ): StatementResultingChanges {
    const values = this.remoteAssetLinkValues(artifact, link, ordinal)
    return this.database
      .prepare(`
        UPDATE artifact_remote_links
        SET ordinal = ?, target_kind = ?, content_hash = ?, status = ?, create_state = ?, revision = ?,
            storage_vendor = ?, storage_account_scope = ?, storage_bucket = ?, storage_object_key = ?,
            remote_provider = ?, remote_account_scope = ?, remote_group_id = ?, remote_asset_id = ?,
            public_url = ?, lease_owner = ?, lease_expires_at = ?,
            cleanup_policy = ?, cleanup_status = ?, cleanup_error_code = ?,
            error_code = ?, retryable = ?, updated_at = ?
        WHERE artifact_id = ? AND target_key = ? AND revision = ?
      `)
      .run(...values.slice(5), artifact.id, link.targetKey, expectedRevision)
  }
}
