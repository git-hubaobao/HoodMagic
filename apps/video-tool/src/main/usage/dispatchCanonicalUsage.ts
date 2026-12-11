import { projectAuxiliaryOperation } from './AuxiliaryUsage'
import { operationFromRow } from '../workbench/SqliteWorkbenchRecords'
import { generationOwnerIdentity, type GenerationRun } from '@hoodmagic/generation-core'
import type { DatabaseSync } from 'node:sqlite'
import { CanonicalUsageError, usageCount } from '../../shared/usage/canonicalUsage'
import type { AnyCanonicalUsageStoreRequest } from './CanonicalUsageStoreContracts'
import type { CanonicalUsageAlias } from '../../shared/usage/canonicalUsageTypes'
import { SqliteCanonicalUsageLedger } from './SqliteCanonicalUsageLedger'

/** No renderer write API is registered for this private worker dispatcher. */
export function dispatchCanonicalUsage(database: DatabaseSync, readRun: (runId: string) => GenerationRun, request: AnyCanonicalUsageStoreRequest): unknown {
  if (!request || typeof request !== 'object' || !request.input || typeof request.input !== 'object' || Array.isArray(request.input)) throw new CanonicalUsageError('usage_request_invalid', 'Invalid usage storage request.')
  const ledger = new SqliteCanonicalUsageLedger(database)
  switch (request.type) {
    case 'observe': return ledger.observe(request.input)
    case 'observeBatch': return ledger.observeBatch(request.input.observations)
    case 'query': return ledger.query(request.input)
    case 'summary': return ledger.summary(request.input)
    case 'get': return ledger.get(request.input.attemptId)
    case 'findAlias': return ledger.findAlias(request.input.alias)
    case 'tombstoneSource': return ledger.tombstoneSource(request.input.workspaceItemId)
    case 'scanAuxiliary': {
      const after = request.input.afterId === undefined ? '' : generationOwnerIdentity(request.input.afterId, 'afterId')
      const rows = database.prepare("SELECT * FROM workbench_operations WHERE kind IN ('chat_audio_lyrics','chat_audio_cover') AND id>? ORDER BY id LIMIT 101").all(after)
      const observations = rows.slice(0, 100).flatMap(row => {
        const observation = projectAuxiliaryOperation(operationFromRow(row))
        return observation ? [observation] : []
      })
      return { observations, ...(rows.length > 100 ? { nextCursor: String(rows[99]!.id) } : {}) }
    }
    case 'scanRuns': {
      const limit = request.input.limit === undefined ? 100 : usageCount(request.input.limit)
      if (limit < 1 || limit > 200) throw new CanonicalUsageError('usage_page_limit', 'Read at most 200 source runs per projection page.')
      const after = request.input.afterRunId === undefined ? '' : generationOwnerIdentity(request.input.afterRunId, 'afterRunId')
      if (request.input.changedOnly !== undefined && typeof request.input.changedOnly !== 'boolean') throw new CanonicalUsageError('usage_query_invalid', 'Invalid changed-only projection flag.')
      const rows = database.prepare(`SELECT r.id FROM generation_runs r LEFT JOIN canonical_usage_records u ON u.run_id=r.id WHERE r.purpose='generation' AND r.submitted_by<>'recovery' AND r.id>? ${request.input.changedOnly ? 'AND (u.run_id IS NULL OR r.revision>u.observation_sequence)' : ''} ORDER BY r.id LIMIT ?`).all(after, limit + 1)
      const runs = rows.slice(0, limit).map((row) => readRun(String(row.id)))
      const last = runs.at(-1)
      return { runs, ...(rows.length > limit && last ? { nextCursor: last.id } : {}) }
    }
    case 'sourceWorkspaces': {
      const limit = request.input.limit === undefined ? 100 : usageCount(request.input.limit)
      if (limit < 1 || limit > 200) throw new CanonicalUsageError('usage_page_limit', 'Read at most 200 source owners per page.')
      const after = request.input.afterId === undefined ? '' : generationOwnerIdentity(request.input.afterId, 'afterId')
      const rows = database.prepare("SELECT DISTINCT workspace_item_id FROM canonical_usage_records WHERE workspace_item_id>? AND source_availability='available' ORDER BY workspace_item_id LIMIT ?").all(after, limit + 1)
      const ids = rows.slice(0, limit).map((row) => String(row.workspace_item_id))
      return { ids, ...(rows.length > limit ? { nextCursor: ids.at(-1)! } : {}) }
    }
    case 'getAliases': {
      const record = ledger.get(request.input.attemptId)
      if (!record) return []
      const rows = database.prepare('SELECT alias_key FROM canonical_usage_aliases WHERE attempt_id=? ORDER BY alias_key LIMIT 64').all(record.attemptId)
      return rows.flatMap((row): CanonicalUsageAlias[] => {
        const fields = JSON.parse(String(row.alias_key)) as string[]
        if (fields[0] === 'provider_task' && fields.length === 4) return [{ kind: 'provider_task', providerId: fields[1]!, accountScope: fields[2]!, id: fields[3]! }]
        if ((fields[0] === 'run' || fields[0] === 'legacy_image_task' || fields[0] === 'legacy_video_task') && fields.length === 2) return [{ kind: fields[0], id: fields[1]! }]
        return []
      })
    }
    case 'getRun': {
      const id = generationOwnerIdentity(request.input.runId, 'runId')
      return database.prepare("SELECT id FROM generation_runs WHERE id=? AND purpose='generation'").get(id) ? readRun(id) : undefined
    }
    default: throw new CanonicalUsageError('usage_request_unknown', 'Unknown usage storage operation.')
  }
}
