import type { GenerationRun } from '@hoodmagic/generation-core'
import type { CanonicalUsageAlias, CanonicalUsagePage, CanonicalUsageQuery, CanonicalUsageRecord, CanonicalUsageSummary } from '../../shared/usage/canonicalUsageTypes'

export type CanonicalUsageObservation = Readonly<{ record: CanonicalUsageRecord; aliases: readonly CanonicalUsageAlias[] }>
export type CanonicalUsageStoreCalls = {
  observe: { input: CanonicalUsageObservation; result: CanonicalUsageRecord }
  observeBatch: { input: { observations: readonly CanonicalUsageObservation[] }; result: readonly CanonicalUsageRecord[] }
  query: { input: CanonicalUsageQuery; result: CanonicalUsagePage }
  summary: { input: CanonicalUsageQuery; result: CanonicalUsageSummary }
  get: { input: { attemptId: string }; result: CanonicalUsageRecord | undefined }
  findAlias: { input: { alias: CanonicalUsageAlias }; result: CanonicalUsageRecord | undefined }
  tombstoneSource: { input: { workspaceItemId: string }; result: number }
  scanAuxiliary: { input: { afterId?: string }; result: { observations: readonly CanonicalUsageObservation[]; nextCursor?: string } }
  scanRuns: { input: { afterRunId?: string; limit?: number; changedOnly?: boolean }; result: { runs: readonly GenerationRun[]; nextCursor?: string } }
  sourceWorkspaces: { input: { afterId?: string; limit?: number }; result: { ids: readonly string[]; nextCursor?: string } }
  getAliases: { input: { attemptId: string }; result: readonly CanonicalUsageAlias[] }
  getRun: { input: { runId: string }; result: GenerationRun | undefined }
}
export type CanonicalUsageStoreMethod = keyof CanonicalUsageStoreCalls
export type CanonicalUsageStoreRequest<K extends CanonicalUsageStoreMethod = CanonicalUsageStoreMethod> = Readonly<{ type: K; input: CanonicalUsageStoreCalls[K]['input'] }>
export type AnyCanonicalUsageStoreRequest = { [K in CanonicalUsageStoreMethod]: CanonicalUsageStoreRequest<K> }[CanonicalUsageStoreMethod]
export type CanonicalUsageStoreResult<K extends CanonicalUsageStoreMethod> = CanonicalUsageStoreCalls[K]['result']
export interface CanonicalUsageStorePort {
  /** Main/SQLite-worker only. No renderer can submit its own usage or change a provider receipt. */
  canonicalUsage<K extends CanonicalUsageStoreMethod>(request: CanonicalUsageStoreRequest<K>): Promise<CanonicalUsageStoreResult<K>>
}
export const CANONICAL_USAGE_READ_METHODS: readonly CanonicalUsageStoreMethod[] = ['scanAuxiliary', 'query', 'summary', 'get', 'findAlias', 'scanRuns', 'getRun', 'sourceWorkspaces', 'getAliases']
