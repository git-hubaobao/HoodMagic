import {
  type CommandClaimDecision,
  decideCommandClaim,
  decideGenerationEventAppend,
  GenerationDomainError,
  type GenerationExecutionLease,
  type GenerationSelection,
  isTerminalGenerationEvent,
  type JsonObject,
  type NewGenerationRunEvent,
  type PersistedCommandClaim,
  type PersistedGenerationRunEvent,
} from '@hoodmagic/generation-core'

import { SqliteGenerationRepositoryRecords } from './SqliteGenerationRepositoryRecords'
import { jsonObject, jsonString, type SqliteRow } from './SqliteGenerationRepositorySupport'
import {
  generationEventIdentityMatches,
  generationEventIdentitySha256,
  hasGenerationTerminalEventGuard,
  insertGenerationEventIdentity,
  insertGenerationTerminalEventGuard,
  readGenerationEventIdentity,
  reconstructCompactedGenerationEvent,
} from './SqliteGenerationRetentionIdentity'

export abstract class SqliteGenerationRepositoryEvents extends SqliteGenerationRepositoryRecords {
  protected appendEvents(
    workflowId: string,
    events: readonly NewGenerationRunEvent[],
    onEventPersisted: (event: PersistedGenerationRunEvent) => void,
  ): readonly PersistedGenerationRunEvent[] {
    const appended: PersistedGenerationRunEvent[] = []
    for (const event of events) {
      if (event.workflowId !== workflowId) {
        throw new Error(`Generation event belongs to another workflow: ${event.workflowId}.`)
      }
      decideGenerationEventAppend([], event)
      const identitySha256 = generationEventIdentitySha256(event)
      const existingRow = this.database.prepare('SELECT * FROM run_events WHERE event_id = ?').get(event.eventId) as
        | SqliteRow
        | undefined
      if (existingRow) {
        const existing = this.decodeEvent(existingRow)
        const identity = readGenerationEventIdentity(this.database, event.eventId)
        if (!identity || !generationEventIdentityMatches(identity, event, identitySha256)) {
          throw new GenerationDomainError('event_conflict', `Event id ${event.eventId} has conflicting content.`)
        }
        const decision = decideGenerationEventAppend([existing], event)
        if (decision.kind === 'duplicate') {
          appended.push(existing)
          continue
        }
      }
      const compactedIdentity = readGenerationEventIdentity(this.database, event.eventId)
      if (compactedIdentity) {
        if (!generationEventIdentityMatches(compactedIdentity, event, identitySha256)) {
          throw new GenerationDomainError('event_conflict', `Event id ${event.eventId} has conflicting content.`)
        }
        appended.push(reconstructCompactedGenerationEvent(compactedIdentity, event))
        continue
      }
      if (isTerminalGenerationEvent(event)) {
        if (hasGenerationTerminalEventGuard(this.database, event.runId)) {
          throw new GenerationDomainError('terminal_event_conflict', `Run ${event.runId} already has a terminal event.`)
        }
      }
      const run = this.requireRun(event.runId)
      if (run.workflowId !== workflowId || run.nodeId !== event.nodeId) {
        throw new Error(`Generation event owner identity is invalid: ${event.eventId}.`)
      }
      const workflowSequenceRow = this.database
        .prepare(`
          UPDATE workflows
          SET runtime_sequence = runtime_sequence + 1, updated_at = ?
          WHERE id = ?
          RETURNING runtime_sequence
        `)
        .get(event.occurredAt, workflowId) as SqliteRow | undefined
      const runSequenceRow = this.database
        .prepare(`
          UPDATE generation_runs
          SET event_sequence = event_sequence + 1
          WHERE id = ? AND workflow_id = ?
          RETURNING event_sequence
        `)
        .get(event.runId, workflowId) as SqliteRow | undefined
      if (!workflowSequenceRow || !runSequenceRow) {
        throw new Error(`Generation event sequence owner is missing: ${event.eventId}.`)
      }
      const persisted: PersistedGenerationRunEvent = Object.freeze({
        ...structuredClone(event),
        workflowSequence: Number(workflowSequenceRow.runtime_sequence),
        runSequence: Number(runSequenceRow.event_sequence),
        persistedAt: this.now(),
      })
      this.database
        .prepare(`
          INSERT INTO run_events(
            event_id, workflow_id, node_id, run_id, workflow_sequence, run_sequence,
            type, revision, occurred_at, correlation_id, payload_json, persisted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          persisted.eventId,
          persisted.workflowId,
          persisted.nodeId,
          persisted.runId,
          persisted.workflowSequence,
          persisted.runSequence,
          persisted.type,
          persisted.revision,
          persisted.occurredAt,
          persisted.correlationId,
          jsonString(persisted.payload),
          persisted.persistedAt,
        )
      insertGenerationEventIdentity(this.database, persisted, identitySha256)
      insertGenerationTerminalEventGuard(this.database, persisted, identitySha256)
      onEventPersisted(persisted)
      appended.push(persisted)
    }
    return Object.freeze(appended)
  }

  protected decodeEvent(row: SqliteRow): PersistedGenerationRunEvent {
    return Object.freeze({
      eventId: String(row.event_id),
      workflowId: String(row.workflow_id),
      nodeId: String(row.node_id),
      runId: String(row.run_id),
      workflowSequence: Number(row.workflow_sequence),
      runSequence: Number(row.run_sequence),
      type: String(row.type) as PersistedGenerationRunEvent['type'],
      revision: Number(row.revision),
      occurredAt: String(row.occurred_at),
      correlationId: String(row.correlation_id),
      payload: jsonObject(String(row.payload_json)) as JsonObject,
      persistedAt: String(row.persisted_at),
    })
  }

  protected enrichProjectionEvent(event: PersistedGenerationRunEvent): PersistedGenerationRunEvent {
    const run = this.readRunForWorkflow(event.workflowId, event.runId)
    const artifactId =
      typeof event.payload.artifactId === 'string' && event.payload.artifactId.trim()
        ? event.payload.artifactId
        : undefined
    const artifact = artifactId ? this.readArtifactForWorkflow(event.workflowId, artifactId) : undefined
    const selection = this.readSelection(event.workflowId, event.nodeId)
    return Object.freeze({
      ...event,
      payload: Object.freeze({
        ...event.payload,
        ...(run ? { run: structuredClone(run) as unknown as JsonObject } : {}),
        ...(artifact && artifact.runId === event.runId && artifact.nodeId === event.nodeId
          ? { artifact: structuredClone(artifact) as unknown as JsonObject }
          : {}),
        ...(selection ? { selection: structuredClone(selection) as unknown as JsonObject } : {}),
      }),
    })
  }

  protected enrichProjectionEvents(
    events: readonly PersistedGenerationRunEvent[],
  ): readonly PersistedGenerationRunEvent[] {
    const runs = new Map<string, ReturnType<typeof this.readRunForWorkflow>>()
    const artifacts = new Map<string, ReturnType<typeof this.readArtifactForWorkflow>>()
    const selections = new Map<string, ReturnType<typeof this.readSelection>>()
    return Object.freeze(
      events.map((event) => {
        const runKey = `${event.workflowId}\u0000${event.runId}`
        if (!runs.has(runKey)) runs.set(runKey, this.readRunForWorkflow(event.workflowId, event.runId))
        const artifactId =
          typeof event.payload.artifactId === 'string' && event.payload.artifactId.trim()
            ? event.payload.artifactId
            : undefined
        const artifactKey = artifactId ? `${event.workflowId}\u0000${artifactId}` : undefined
        if (artifactId && artifactKey && !artifacts.has(artifactKey)) {
          artifacts.set(artifactKey, this.readArtifactForWorkflow(event.workflowId, artifactId))
        }
        const selectionKey = `${event.workflowId}\u0000${event.nodeId}`
        if (!selections.has(selectionKey))
          selections.set(selectionKey, this.readSelection(event.workflowId, event.nodeId))
        const run = runs.get(runKey)
        const artifact = artifactKey ? artifacts.get(artifactKey) : undefined
        const selection = selections.get(selectionKey)
        return Object.freeze({
          ...event,
          payload: Object.freeze({
            ...event.payload,
            ...(run ? { run: structuredClone(run) as unknown as JsonObject } : {}),
            ...(artifact && artifact.runId === event.runId && artifact.nodeId === event.nodeId
              ? { artifact: structuredClone(artifact) as unknown as JsonObject }
              : {}),
            ...(selection ? { selection: structuredClone(selection) as unknown as JsonObject } : {}),
          }),
        })
      }),
    )
  }

  protected readCommandClaim(commandId: string): PersistedCommandClaim | undefined {
    const row = this.database.prepare('SELECT * FROM command_claims WHERE command_id = ?').get(commandId) as
      | SqliteRow
      | undefined
    return row
      ? Object.freeze({
          commandId: String(row.command_id),
          fingerprint: String(row.fingerprint),
          runId: String(row.run_id),
          claimedAt: String(row.claimed_at),
        })
      : undefined
  }

  protected readCommandClaimForWorkflow(workflowId: string, commandId: string): PersistedCommandClaim | undefined {
    const row = this.database
      .prepare('SELECT command_id FROM command_claims WHERE command_id = ? AND workflow_id = ?')
      .get(commandId, workflowId) as SqliteRow | undefined
    return row ? this.readCommandClaim(String(row.command_id)) : undefined
  }

  protected claimCommand(workflowId: string, claim: PersistedCommandClaim): CommandClaimDecision {
    const owner = this.database
      .prepare('SELECT workflow_id FROM command_claims WHERE command_id = ?')
      .get(claim.commandId) as SqliteRow | undefined
    if (owner && String(owner.workflow_id) !== workflowId) {
      return {
        kind: 'conflict',
        error: new GenerationDomainError(
          'command_conflict',
          'Generation command id is already claimed by another workflow.',
        ),
      }
    }
    const decision = decideCommandClaim(this.readCommandClaim(claim.commandId), claim.commandId, claim.fingerprint)
    if (decision.kind === 'claim') {
      this.database
        .prepare(`
          INSERT INTO command_claims(command_id, workflow_id, fingerprint, run_id, claimed_at)
          VALUES (?, ?, ?, ?, ?)
        `)
        .run(claim.commandId, workflowId, claim.fingerprint, claim.runId, claim.claimedAt)
    }
    return decision
  }

  protected readExecutionLease(runId: string): GenerationExecutionLease | undefined {
    const row = this.database.prepare('SELECT * FROM execution_leases WHERE run_id = ?').get(runId) as
      | SqliteRow
      | undefined
    return row
      ? Object.freeze({
          workflowId: String(row.workflow_id),
          runId: String(row.run_id),
          ownerId: String(row.owner_id),
          acquiredAt: String(row.acquired_at),
          renewedAt: String(row.renewed_at),
          expiresAt: String(row.expires_at),
          fencingToken: Number(row.fencing_token),
          ...(row.released_at !== null ? { releasedAt: String(row.released_at) } : {}),
        })
      : undefined
  }

  protected readExecutionLeaseForWorkflow(workflowId: string, runId: string): GenerationExecutionLease | undefined {
    const lease = this.readExecutionLease(runId)
    return lease?.workflowId === workflowId ? lease : undefined
  }

  protected writeExecutionLease(lease: GenerationExecutionLease): void {
    this.database
      .prepare(`
        INSERT INTO execution_leases(
          run_id, workflow_id, owner_id, acquired_at, renewed_at, expires_at, fencing_token, released_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(run_id) DO UPDATE SET
          workflow_id = excluded.workflow_id,
          owner_id = excluded.owner_id,
          acquired_at = excluded.acquired_at,
          renewed_at = excluded.renewed_at,
          expires_at = excluded.expires_at,
          fencing_token = excluded.fencing_token,
          released_at = excluded.released_at
      `)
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

  protected readSelection(workflowId: string, nodeId: string): GenerationSelection | undefined {
    const row = this.database
      .prepare('SELECT * FROM selections WHERE workflow_id = ? AND node_id = ?')
      .get(workflowId, nodeId) as SqliteRow | undefined
    return row ? this.decodeSelection(row) : undefined
  }

  protected readSelectionById(selectionId: string): GenerationSelection | undefined {
    const row = this.database.prepare('SELECT * FROM selections WHERE selection_id = ?').get(selectionId) as
      | SqliteRow
      | undefined
    return row ? this.decodeSelection(row) : undefined
  }

  protected decodeSelection(row: SqliteRow): GenerationSelection {
    return Object.freeze({
      id: String(row.selection_id),
      workflowId: String(row.workflow_id),
      nodeId: String(row.node_id),
      policy: String(row.policy) as GenerationSelection['policy'],
      availability: String(row.availability) as GenerationSelection['availability'],
      revision: Number(row.revision),
      hasNewerVersion: Number(row.has_newer_version) === 1,
      ...(row.run_id !== null ? { runId: String(row.run_id) } : {}),
      ...(row.artifact_id !== null ? { artifactId: String(row.artifact_id) } : {}),
      ...(row.submission_sequence !== null ? { submissionSequence: Number(row.submission_sequence) } : {}),
      ...(row.accepted_at !== null ? { acceptedAt: String(row.accepted_at) } : {}),
      updatedAt: String(row.updated_at),
    })
  }

  protected insertSelection(workflowId: string, selection: GenerationSelection): void {
    if (selection.workflowId !== workflowId) {
      throw new Error(`Generation selection belongs to another workflow: ${selection.workflowId}`)
    }
    this.database
      .prepare(`
        INSERT INTO selections(
          workflow_id, node_id, selection_id, policy, availability, revision,
          has_newer_version, run_id, artifact_id, submission_sequence, accepted_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        selection.workflowId,
        selection.nodeId,
        selection.id,
        selection.policy,
        selection.availability,
        selection.revision,
        selection.hasNewerVersion ? 1 : 0,
        selection.runId ?? null,
        selection.artifactId ?? null,
        selection.submissionSequence ?? null,
        selection.acceptedAt ?? null,
        selection.updatedAt,
      )
    this.touchWorkflow(workflowId, selection.updatedAt)
  }
}
