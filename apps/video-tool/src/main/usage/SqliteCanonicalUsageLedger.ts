import { createHash } from 'node:crypto'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import { generationOwnerIdentity } from '@hoodmagic/generation-core'
import { CanonicalUsageError, canonicalUsageAliasKey, emptyCanonicalUsageSummary, mergeCanonicalUsageRecord, parseCanonicalUsageQuery, parseCanonicalUsageRecord, tokenMeasurement, usageCount } from '../../shared/usage/canonicalUsage'
import type { CanonicalUsageAlias, CanonicalUsagePage, CanonicalUsageQuery, CanonicalUsageRecord, CanonicalUsageSummary } from '../../shared/usage/canonicalUsageTypes'
import type { CanonicalUsageObservation } from './CanonicalUsageStoreContracts'

const attemptAlias = (id: string): string => JSON.stringify(['attempt', id])
const fingerprint = (query: CanonicalUsageQuery): string => {
  const { cursor: _cursor, ...filters } = query
  return createHash('sha256').update(JSON.stringify(filters)).digest('hex')
}
const normalizedSearch = (value: string): string => value.normalize('NFKC').toLocaleLowerCase('en-US')
const columns = ['attempt_id', 'logical_task_id', 'run_id', 'parent_attempt_id', 'source_kind', 'workspace_item_id', 'source_availability', 'media_kind', 'operation', 'provider_id', 'connection_id', 'model_config_id', 'status', 'accepted_at', 'completed_at', 'token_status', 'confirmed_tokens', 'estimated_tokens', 'origin', 'observation_sequence', 'search_text', 'record_json'] as const

/** Called only inside the generation repository's serialized queue and write transaction. */
export class SqliteCanonicalUsageLedger {
  constructor(private readonly database: DatabaseSync) {}
  private revision(): number { return Number(this.database.prepare('SELECT revision FROM canonical_usage_state WHERE singleton=1').get()!.revision) }
  private changed(): void { this.database.prepare('UPDATE canonical_usage_state SET revision=revision+1 WHERE singleton=1').run() }
  private direct(id: string): CanonicalUsageRecord | undefined {
    const row = this.database.prepare('SELECT record_json FROM canonical_usage_records WHERE attempt_id=?').get(id)
    return row ? parseCanonicalUsageRecord(JSON.parse(String(row.record_json))) : undefined
  }
  private byKey(key: string): CanonicalUsageRecord | undefined {
    const row = this.database.prepare('SELECT attempt_id FROM canonical_usage_aliases WHERE alias_key=?').get(key)
    return row ? this.direct(String(row.attempt_id)) : undefined
  }
  get(attemptId: string): CanonicalUsageRecord | undefined {
    const id = generationOwnerIdentity(attemptId, 'attemptId')
    return this.direct(id) ?? this.byKey(attemptAlias(id))
  }
  findAlias(alias: CanonicalUsageAlias): CanonicalUsageRecord | undefined { return this.byKey(canonicalUsageAliasKey(alias)) }

  observe(input: CanonicalUsageObservation): CanonicalUsageRecord {
    const record = parseCanonicalUsageRecord(input.record)
    if (!Array.isArray(input.aliases) || input.aliases.length > 32) throw new CanonicalUsageError('usage_alias_limit', 'A usage observation may contain at most 32 exact aliases.')
    const aliases = [...input.aliases]
    if (record.runId && !aliases.some((alias) => alias.kind === 'run' && alias.id === record.runId)) aliases.push({ kind: 'run', id: record.runId })
    for (const alias of aliases) if (alias.kind === 'run' && alias.id !== record.runId) throw new CanonicalUsageError('usage_alias_conflict', 'A run alias must match the observed run.')
    const keys = [...new Set([attemptAlias(record.attemptId), ...aliases.map(canonicalUsageAliasKey)])]
    const matches = new Map<string, CanonicalUsageRecord>()
    const self = this.get(record.attemptId)
    if (self) matches.set(self.attemptId, self)
    for (const key of keys) { const match = this.byKey(key); if (match) matches.set(match.attemptId, match) }
    const existing = [...matches.values()].sort((a, b) => Number(Boolean(b.runId)) - Number(Boolean(a.runId)) || a.attemptId.localeCompare(b.attemptId))
    const canonicalId = existing[0]?.attemptId ?? record.attemptId
    let merged = existing[0] ?? record
    merged = { ...merged, attemptId: canonicalId }
    // An explicit alias relation may collapse previously indexed legacy and durable views.
    // Any conflicting real owner/run is rejected before rows or evidence are removed.
    for (const previous of existing.slice(1)) merged = mergeCanonicalUsageRecord(merged, { ...previous, attemptId: canonicalId })
    merged = mergeCanonicalUsageRecord(merged, { ...record, attemptId: canonicalId })
    let changed = false
    for (const previous of existing.slice(1)) {
      this.database.prepare('UPDATE canonical_usage_aliases SET attempt_id=? WHERE attempt_id=?').run(canonicalId, previous.attemptId)
      this.database.prepare('DELETE FROM canonical_usage_records WHERE attempt_id=?').run(previous.attemptId)
      changed = true
    }
    const serialized = JSON.stringify(merged)
    if (!existing[0] || JSON.stringify(existing[0]) !== serialized) {
      const measurement = tokenMeasurement(merged)
      const searchText = normalizedSearch([merged.attemptId, merged.logicalTaskId, merged.operation, merged.providerLabelSnapshot, merged.modelLabelSnapshot, merged.connectionId ?? '', merged.modelConfigId ?? ''].join(' '))
      const values: SQLInputValue[] = [merged.attemptId, merged.logicalTaskId, merged.runId ?? null, merged.parentAttemptId ?? null, merged.owner?.kind ?? (merged.auxiliaryWorkspaceItemId ? 'chat' : null), (merged.owner?.kind === 'storyboard' ? null : merged.owner?.workspaceItemId) ?? merged.auxiliaryWorkspaceItemId ?? null, merged.sourceAvailability, merged.mediaKind, merged.operation, merged.providerId, merged.connectionId ?? null, merged.modelConfigId ?? null, merged.status, merged.acceptedAt, merged.completedAt ?? null, measurement.status, measurement.status === 'reported' ? measurement.total : null, measurement.status === 'estimated' ? measurement.total : null, merged.origin, merged.observationSequence, searchText, serialized]
      this.database.prepare(`INSERT INTO canonical_usage_records(${columns.join(',')}) VALUES(${columns.map(() => '?').join(',')}) ON CONFLICT(attempt_id) DO UPDATE SET ${columns.slice(1).map((column) => `${column}=excluded.${column}`).join(',')}`).run(...values)
      changed = true
    }
    for (const key of [...keys, ...existing.map((item) => attemptAlias(item.attemptId))]) {
      const result = this.database.prepare('INSERT INTO canonical_usage_aliases(alias_key,attempt_id) VALUES(?,?) ON CONFLICT(alias_key) DO NOTHING').run(key, canonicalId)
      if (Number(result.changes) > 0) changed = true
      const matched = this.database.prepare('SELECT attempt_id FROM canonical_usage_aliases WHERE alias_key=?').get(key)
      if (matched?.attempt_id !== canonicalId) throw new CanonicalUsageError('usage_alias_conflict', 'The usage alias belongs to another execution.')
    }
    if (changed) this.changed()
    return merged
  }

  observeBatch(observations: readonly CanonicalUsageObservation[]): readonly CanonicalUsageRecord[] {
    if (!Array.isArray(observations) || observations.length > 200) throw new CanonicalUsageError('usage_batch_limit', 'Project at most 200 usage observations in one transaction.')
    return observations.map((observation) => this.observe(observation))
  }

  tombstoneSource(workspaceItemId: string): number {
    const id = generationOwnerIdentity(workspaceItemId, 'workspaceItemId')
    const result = this.database.prepare("UPDATE canonical_usage_records SET source_availability='deleted', record_json=json_set(record_json,'$.sourceAvailability','deleted') WHERE workspace_item_id=? AND source_availability<>'deleted'").run(id)
    const count = Number(result.changes)
    if (count) this.changed()
    return count
  }

  private where(query: CanonicalUsageQuery): { sql: string; values: SQLInputValue[] } {
    const clauses = ["origin='local_generation'", "NOT EXISTS (SELECT 1 FROM generation_runs r WHERE r.id=canonical_usage_records.run_id AND (r.submitted_by='recovery' OR r.purpose<>'generation'))"]
    const values: SQLInputValue[] = []
    const exact: readonly [keyof CanonicalUsageQuery, string][] = [['mediaKind', 'media_kind'], ['status', 'status'], ['modelConfigId', 'model_config_id'], ['connectionId', 'connection_id'], ['sourceKind', 'source_kind'], ['workspaceItemId', 'workspace_item_id'], ['tokenStatus', 'token_status']]
    for (const [key, column] of exact) if (query[key] !== undefined) { clauses.push(`${column}=?`); values.push(String(query[key])) }
    if (query.bookId !== undefined) { clauses.push("source_kind='storyboard' AND json_extract(record_json,'$.owner.bookId')=?"); values.push(query.bookId) }
    if (query.acceptedFrom) { clauses.push('accepted_at>=?'); values.push(query.acceptedFrom) }
    if (query.acceptedTo) { clauses.push('accepted_at<?'); values.push(query.acceptedTo) }
    if (query.search) { clauses.push("search_text LIKE ? ESCAPE '\\'"); values.push(`%${normalizedSearch(query.search).replace(/[\\%_]/gu, '\\$&')}%`) }
    return { sql: clauses.join(' AND '), values }
  }

  summary(input: CanonicalUsageQuery): CanonicalUsageSummary {
    const query = parseCanonicalUsageQuery(input)
    const where = this.where(query)
    const statement = this.database.prepare(`SELECT COUNT(*) AS totalAttempts,
      COALESCE(SUM(status='succeeded'),0) AS succeededAttempts, COALESCE(SUM(status='failed'),0) AS failedAttempts,
      COALESCE(SUM(status='cancelled'),0) AS cancelledAttempts, COALESCE(SUM(status='interrupted'),0) AS interruptedAttempts,
      COALESCE(SUM(status NOT IN ('succeeded','failed','cancelled','interrupted')),0) AS activeAttempts,
      COALESCE(SUM(confirmed_tokens),0) AS confirmedTokens, COALESCE(SUM(estimated_tokens),0) AS estimatedTokens,
      COALESCE(SUM(token_status='reported'),0) AS reportedAttempts, COALESCE(SUM(token_status='estimated'),0) AS estimatedAttempts,
      COALESCE(SUM(token_status='partial'),0) AS partialAttempts, COALESCE(SUM(token_status='unavailable'),0) AS unavailableAttempts
      FROM canonical_usage_records WHERE ${where.sql}`)
    statement.setReadBigInts(true)
    const row = statement.get(...where.values)!
    const result = { ...emptyCanonicalUsageSummary() }
    for (const key of Object.keys(result) as (keyof CanonicalUsageSummary)[]) {
      const value = row[key]
      if (typeof value !== 'bigint' || value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) throw new CanonicalUsageError('usage_overflow', 'Usage exceeds the supported exact integer range.')
      result[key] = Number(value)
    }
    return Object.freeze(result)
  }

  query(input: CanonicalUsageQuery): CanonicalUsagePage {
    const query = parseCanonicalUsageQuery(input)
    const revision = this.revision(), scope = fingerprint(query)
    const where = this.where(query)
    let cursorFilter = ''
    if (query.cursor) {
      let cursor: { revision?: unknown; scope?: unknown; acceptedAt?: unknown; attemptId?: unknown }
      try { cursor = JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8')) as typeof cursor } catch { throw new CanonicalUsageError('usage_cursor_invalid', 'Invalid history cursor.') }
      if (!cursor || typeof cursor !== 'object' || cursor.revision !== revision || cursor.scope !== scope) throw new CanonicalUsageError('usage_page_changed', 'History changed. Refresh before loading the next page.')
      const id = generationOwnerIdentity(cursor.attemptId, 'cursor attemptId')
      if (typeof cursor.acceptedAt !== 'string' || !Number.isFinite(Date.parse(cursor.acceptedAt))) throw new CanonicalUsageError('usage_cursor_invalid', 'Invalid history cursor time.')
      cursorFilter = ' AND (accepted_at<? OR (accepted_at=? AND attempt_id<?))'
      where.values.push(cursor.acceptedAt, cursor.acceptedAt, id)
    }
    const rows = this.database.prepare(`SELECT record_json FROM canonical_usage_records WHERE ${where.sql}${cursorFilter} ORDER BY accepted_at DESC,attempt_id DESC LIMIT ?`).all(...where.values, query.limit! + 1)
    const hasMore = rows.length > query.limit!
    const items = rows.slice(0, query.limit!).map((row) => parseCanonicalUsageRecord(JSON.parse(String(row.record_json))))
    const last = items.at(-1)
    return { items, revision, summary: this.summary(query), ...(hasMore && last ? { nextCursor: Buffer.from(JSON.stringify({ revision, scope, acceptedAt: last.acceptedAt, attemptId: last.attemptId })).toString('base64url') } : {}) }
  }
}
