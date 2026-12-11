import {
  decideGenerationExecutionLeaseAcquire,
  decideGenerationExecutionLeaseRelease,
  decideGenerationExecutionLeaseRenew,
  GenerationDomainError,
  type GenerationUnitOfWork,
  type PersistedGenerationRunEvent,
  reduceGenerationRun,
  reduceGenerationSelection,
  upsertArtifactRemoteAssetLink,
} from '@hoodmagic/generation-core'

import { SqliteGenerationRepositoryEvents } from './SqliteGenerationRepositoryEvents'
import { changedRows, jsonString, type SqliteRow } from './SqliteGenerationRepositorySupport'

export abstract class SqliteGenerationRepositoryUnitOfWork extends SqliteGenerationRepositoryEvents {
  protected unitOfWork(
    workflowId: string,
    onEventPersisted: (event: PersistedGenerationRunEvent) => void = () => undefined,
  ): GenerationUnitOfWork {
    return {
      getRun: async (runId) => this.readRunForWorkflow(workflowId, runId),
      insertRun: async (run) => this.insertRun(workflowId, run),
      transitionRun: async (runId, expectedRevision, transition) => {
        const current = this.readRun(runId)
        if (!current) throw new Error(`Generation run not found: ${runId}`)
        if (current.workflowId !== workflowId) throw new Error(`Generation run belongs to another workflow: ${runId}`)
        const next = reduceGenerationRun(current, expectedRevision, transition)
        if (next === current) return current
        const result = this.database
          .prepare(`
            UPDATE generation_runs
            SET status = ?, revision = ?, event_sequence = event_sequence,
                error_json = ?, cancellation_reason = ?, interruption_reason = ?, output_summary_json = ?, progress_json = ?,
                updated_at = ?, completed_at = ?
            WHERE id = ? AND workflow_id = ? AND revision = ?
          `)
          .run(
            next.status,
            next.revision,
            next.error ? jsonString(next.error) : null,
            next.cancellationReason ?? null,
            next.interruptionReason ?? null,
            next.outputSummary ? jsonString(next.outputSummary) : null,
            next.progress ? jsonString(next.progress) : null,
            next.updatedAt,
            next.completedAt ?? null,
            next.id,
            workflowId,
            expectedRevision,
          )
        if (changedRows(result) !== 1) {
          throw new GenerationDomainError('revision_conflict', 'Generation run revision does not match.', {
            expectedRevision,
          })
        }
        this.replaceRunArtifactReferences(next)
        if (next.providerBinding && !current.providerBinding) this.insertProviderBinding(next)
        this.touchWorkflow(workflowId, next.updatedAt)
        return next
      },
      listNodeRuns: async (requestedWorkflowId, nodeId, cursor) => {
        if (requestedWorkflowId !== workflowId) {
          throw new Error(`Generation run query belongs to another workflow: ${requestedWorkflowId}.`)
        }
        const rows = (
          cursor
            ? this.database
                .prepare(`
                  SELECT id
                  FROM generation_runs
                  WHERE workflow_id = ? AND node_id = ?
                    AND (submission_sequence > ? OR (submission_sequence = ? AND id > ?))
                  ORDER BY submission_sequence, id
                  LIMIT 101
                `)
                .all(workflowId, nodeId, cursor.submissionSequence, cursor.submissionSequence, cursor.runId)
            : this.database
                .prepare(`
                  SELECT id
                  FROM generation_runs
                  WHERE workflow_id = ? AND node_id = ?
                  ORDER BY submission_sequence, id
                  LIMIT 101
                `)
                .all(workflowId, nodeId)
        ) as SqliteRow[]
        const pageRows = rows.slice(0, 100)
        const items = Object.freeze(pageRows.map((row) => this.requireRun(String(row.id))))
        const last = items.at(-1)
        return Object.freeze({
          items,
          ...(rows.length > pageRows.length && last
            ? { nextCursor: Object.freeze({ submissionSequence: last.submissionSequence, runId: last.id }) }
            : {}),
        })
      },
      findByProviderBinding: async (binding) => {
        const row = this.database
          .prepare(`
            SELECT run_id
            FROM provider_bindings
            WHERE provider = ? AND account_scope = ? AND provider_task_id = ?
          `)
          .get(binding.provider, binding.accountScope, binding.providerTaskId) as SqliteRow | undefined
        if (!row) return undefined
        return this.readRunForWorkflow(workflowId, String(row.run_id))
      },
      getProviderTaskRoutingSnapshot: async (runId) => this.readProviderTaskRoutingSnapshot(workflowId, runId),
      putProviderTaskRoutingSnapshot: async (runId, snapshot) =>
        this.insertProviderTaskRoutingSnapshot(workflowId, runId, snapshot),
      getArtifact: async (artifactId) => this.readArtifactForWorkflow(workflowId, artifactId),
      getArtifacts: async (runId) =>
        Object.freeze(
          (
            this.database
              .prepare('SELECT id FROM artifacts WHERE workflow_id = ? AND run_id = ? ORDER BY output_index, id')
              .all(workflowId, runId) as SqliteRow[]
          ).map((row) => this.requireArtifact(String(row.id))),
        ),
      putArtifacts: async (artifacts) => {
        for (const artifact of artifacts) this.putArtifact(workflowId, artifact)
      },
      replaceArtifactMetadata: async (artifactId, expectedContentIdentity, input) =>
        this.replaceArtifactMetadata(workflowId, artifactId, expectedContentIdentity, input),
      upsertRemoteAssetLink: async (artifactId, expectedContentIdentity, expectedLinkRevision, link) => {
        const current = this.readArtifact(artifactId)
        if (!current) throw new Error(`Generation artifact not found: ${artifactId}`)
        if (current.workflowId !== workflowId) {
          throw new Error(`Generation artifact belongs to another workflow: ${artifactId}`)
        }
        const next = upsertArtifactRemoteAssetLink(current, expectedContentIdentity, expectedLinkRevision, link)
        const existingOrdinal = this.database
          .prepare('SELECT ordinal FROM artifact_remote_links WHERE artifact_id = ? AND target_key = ?')
          .get(artifactId, link.targetKey) as SqliteRow | undefined
        const ordinal =
          existingOrdinal === undefined
            ? Number(
                (
                  this.database
                    .prepare(
                      'SELECT COALESCE(MAX(ordinal), -1) AS ordinal FROM artifact_remote_links WHERE artifact_id = ?',
                    )
                    .get(artifactId) as SqliteRow
                ).ordinal,
              ) + 1
            : Number(existingOrdinal.ordinal)
        if (expectedLinkRevision === undefined) {
          try {
            this.insertRemoteAssetLink(current, link, ordinal)
          } catch (error) {
            if (String((error as Error).message).includes('UNIQUE constraint failed')) {
              throw new GenerationDomainError('artifact_invariant', 'Remote asset link revision conflict.')
            }
            throw error
          }
        } else {
          const result = this.updateRemoteAssetLink(current, link, ordinal, expectedLinkRevision)
          if (changedRows(result) !== 1) {
            throw new GenerationDomainError('artifact_invariant', 'Remote asset link revision conflict.')
          }
        }
        return next
      },
      appendEvents: async (events) => this.appendEvents(workflowId, events, onEventPersisted),
      readEvents: async (requestedWorkflowId, afterWorkflowSequence, limit) => {
        if (requestedWorkflowId !== workflowId) {
          throw new Error(`Generation event query belongs to another workflow: ${requestedWorkflowId}.`)
        }
        if (!Number.isSafeInteger(afterWorkflowSequence) || afterWorkflowSequence < 0) {
          throw new RangeError('afterWorkflowSequence must be a non-negative safe integer.')
        }
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000) {
          throw new RangeError('limit must be a safe integer between 1 and 1000.')
        }
        return Object.freeze(
          (
            this.database
              .prepare(`
                SELECT *
                FROM run_events
                WHERE workflow_id = ? AND workflow_sequence > ?
                ORDER BY workflow_sequence
                LIMIT ?
              `)
              .all(workflowId, afterWorkflowSequence, limit) as SqliteRow[]
          ).map((row) => this.decodeEvent(row)),
        )
      },
      getEventWatermark: async (requestedWorkflowId) => {
        if (requestedWorkflowId !== workflowId) {
          throw new Error(`Generation event watermark belongs to another workflow: ${requestedWorkflowId}.`)
        }
        const row = this.database.prepare('SELECT runtime_sequence FROM workflows WHERE id = ?').get(workflowId) as
          | SqliteRow
          | undefined
        return row ? Number(row.runtime_sequence) : 0
      },
      claimCommand: async (claim) => this.claimCommand(workflowId, claim),
      getCommandClaim: async (commandId) => this.readCommandClaimForWorkflow(workflowId, commandId),
      getExecutionLease: async (runId) => this.readExecutionLeaseForWorkflow(workflowId, runId),
      acquireExecutionLease: async (input) => {
        if (input.workflowId !== workflowId) {
          throw new Error(`Generation execution lease belongs to another workflow: ${input.workflowId}.`)
        }
        const run = this.readRun(input.runId)
        if (!run || run.workflowId !== workflowId) {
          throw new Error(`Generation execution lease references an unknown run: ${input.runId}.`)
        }
        const current = this.readExecutionLeaseForWorkflow(workflowId, input.runId)
        const decision = decideGenerationExecutionLeaseAcquire(current, input)
        if (decision.kind === 'acquired') this.writeExecutionLease(decision.lease)
        return decision
      },
      renewExecutionLease: async (input) => {
        if (input.workflowId !== workflowId) {
          throw new Error(`Generation execution lease belongs to another workflow: ${input.workflowId}.`)
        }
        const current = this.readExecutionLeaseForWorkflow(workflowId, input.runId)
        const renewed = decideGenerationExecutionLeaseRenew(current, input)
        if (!renewed) return undefined
        const result = this.database
          .prepare(`
            UPDATE execution_leases
            SET renewed_at = ?, expires_at = ?
            WHERE run_id = ? AND workflow_id = ? AND owner_id = ? AND fencing_token = ?
              AND released_at IS NULL AND renewed_at = ? AND expires_at = ?
          `)
          .run(
            renewed.renewedAt,
            renewed.expiresAt,
            renewed.runId,
            renewed.workflowId,
            renewed.ownerId,
            renewed.fencingToken,
            current?.renewedAt ?? '',
            current?.expiresAt ?? '',
          )
        return changedRows(result) === 1 ? renewed : undefined
      },
      releaseExecutionLease: async (input) => {
        if (input.workflowId !== workflowId) {
          throw new Error(`Generation execution lease belongs to another workflow: ${input.workflowId}.`)
        }
        const current = this.readExecutionLeaseForWorkflow(workflowId, input.runId)
        const released = decideGenerationExecutionLeaseRelease(current, input)
        if (!released) return undefined
        const result = this.database
          .prepare(`
            UPDATE execution_leases
            SET released_at = ?
            WHERE run_id = ? AND workflow_id = ? AND owner_id = ? AND fencing_token = ?
              AND released_at IS NULL
          `)
          .run(
            released.releasedAt ?? null,
            released.runId,
            released.workflowId,
            released.ownerId,
            released.fencingToken,
          )
        return changedRows(result) === 1 ? released : undefined
      },
      getSelection: async (requestedWorkflowId, nodeId) => {
        if (requestedWorkflowId !== workflowId) {
          throw new Error(`Generation selection query belongs to another workflow: ${requestedWorkflowId}.`)
        }
        return this.readSelection(workflowId, nodeId)
      },
      insertSelection: async (selection) => this.insertSelection(workflowId, selection),
      updateSelection: async (selectionId, expectedRevision, command) => {
        const current = this.readSelectionById(selectionId)
        if (!current) throw new Error(`Generation selection not found: ${selectionId}`)
        if (current.workflowId !== workflowId) {
          throw new Error(`Generation selection belongs to another workflow: ${selectionId}`)
        }
        const next = reduceGenerationSelection(current, expectedRevision, command)
        if (next === current) return current
        const result = this.database
          .prepare(`
            UPDATE selections
            SET policy = ?, availability = ?, revision = ?, has_newer_version = ?,
                run_id = ?, artifact_id = ?, submission_sequence = ?, accepted_at = ?, updated_at = ?
            WHERE selection_id = ? AND workflow_id = ? AND revision = ?
          `)
          .run(
            next.policy,
            next.availability,
            next.revision,
            next.hasNewerVersion ? 1 : 0,
            next.runId ?? null,
            next.artifactId ?? null,
            next.submissionSequence ?? null,
            next.acceptedAt ?? null,
            next.updatedAt,
            next.id,
            workflowId,
            expectedRevision,
          )
        if (changedRows(result) !== 1) {
          throw new GenerationDomainError('revision_conflict', 'Generation selection revision does not match.', {
            expectedRevision,
          })
        }
        this.touchWorkflow(workflowId, next.updatedAt)
        return next
      },
    }
  }
}
