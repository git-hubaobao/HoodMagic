import type { JsonObject } from '../json'

/**
 * Main-private provider routing state.
 *
 * The snapshot is deliberately generic: provider adapters own its shape, while
 * the durable generation boundary only guarantees a canonical, secret-safe
 * JSON object. It must never be copied onto GenerationRun or a run event.
 */
export interface ProviderTaskRoutingSnapshotRepository {
  getProviderTaskRoutingSnapshot(runId: string): Promise<JsonObject | undefined>
  putProviderTaskRoutingSnapshot(runId: string, snapshot: JsonObject): Promise<void>
}
