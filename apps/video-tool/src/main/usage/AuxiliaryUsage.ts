import type { GenerationOwner } from '@hoodmagic/generation-core'
import { createHash } from 'node:crypto'
import { parseCanonicalUsageRecord } from '../../shared/usage/canonicalUsage'
import type { CanonicalUsageMetric, CanonicalUsageRecord } from '../../shared/usage/canonicalUsageTypes'
import type { WorkbenchOperation } from '../workbench/WorkbenchStoreContracts'
import type { CanonicalUsageObservation } from './CanonicalUsageStoreContracts'

type Writer = (observation: CanonicalUsageObservation) => Promise<CanonicalUsageRecord>
let writer: Writer | undefined
/** Main only. The producer persists its operation/journal before publishing. */
export function installAuxiliaryUsageWriter(next: Writer): () => void {
  if (writer) throw new Error('auxiliary_usage_writer_already_installed')
  writer = next
  return () => { if (writer === next) writer = undefined }
}
export async function publishAuxiliaryUsage(observation: CanonicalUsageObservation): Promise<CanonicalUsageRecord> {
  if (!writer) throw new Error('auxiliary_usage_writer_unavailable')
  return writer({ record: parseCanonicalUsageRecord(observation.record), aliases: [] })
}

export function auxiliaryUsage(input: Readonly<{
  id: string; operation: 'chat_audio_lyrics' | 'chat_audio_cover' | 'voice_clone' | 'voice_design' | 'canvas_audio_lyrics' | 'canvas_audio_cover'
  owner?: Extract<GenerationOwner, { kind: 'canvas' }> | null
  workspaceItemId?: string; connectionId: string; modelConfigId: string; model: string
  providerId?: string; providerLabelSnapshot?: string
  acceptedAt: string; observedAt: string; sequence: number; status: CanonicalUsageRecord['status']
  metrics?: readonly CanonicalUsageMetric[]
}>): CanonicalUsageObservation {
  const id = `auxiliary:${createHash('sha256').update(JSON.stringify([input.operation, input.connectionId, input.id])).digest('hex')}`
  return { aliases: [], record: parseCanonicalUsageRecord({
    schemaVersion: 1, attemptId: id, logicalTaskId: id, owner: input.owner ?? null,
    ...(input.workspaceItemId ? { auxiliaryWorkspaceItemId: input.workspaceItemId } : {}),
    // There is no generation message to focus. Preserve the actual workspace/account,
    // but do not offer a misleading jump to a final audio result.
    sourceAvailability: input.owner ? 'available' : 'unresolved', mediaKind: input.operation.endsWith('_lyrics') ? 'text' : 'audio',
    operation: input.operation, providerId: input.providerId ?? 'minimax', connectionId: input.connectionId,
    modelConfigId: input.modelConfigId, providerLabelSnapshot: input.providerLabelSnapshot ?? (input.providerId && input.providerId !== 'minimax' ? input.providerId : 'MiniMax'), modelLabelSnapshot: input.model,
    acceptedAt: input.acceptedAt, observedAt: input.observedAt, observationSequence: input.sequence,
    ...(['succeeded', 'failed', 'cancelled', 'interrupted'].includes(input.status) ? { completedAt: input.observedAt } : {}),
    status: input.status, origin: 'local_generation', warnings: [],
    metrics: input.metrics?.length ? input.metrics : [{ name: 'total_tokens', value: null, completeness: 'unknown', evidence: { kind: 'unavailable', reason: 'provider_usage_not_reported' } }],
  }) }
}

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
/** Whitelist old and current durable helper receipts; private endpoint/reference/result data never escapes. */
export function projectAuxiliaryOperation(operation: WorkbenchOperation): CanonicalUsageObservation | undefined {
  if (operation.kind !== 'chat_audio_lyrics' && operation.kind !== 'chat_audio_cover') return
  const data = operation.privateData
  if (!object(data) || !object(data.request) || !object(data.identity)) return
  const { request, identity } = data
  if (typeof request.workspaceItemId !== 'string' || typeof identity.providerConnectionId !== 'string' || typeof identity.modelConfigId !== 'string' || typeof identity.upstreamModel !== 'string') return
  const confirmed = object(operation.publicResult) && (operation.kind === 'chat_audio_lyrics' ? typeof operation.publicResult.lyrics === 'string' : operation.publicResult.state === 'ready')
  // Old prepared/cancelled-before-submit receipts do not prove a provider action.
  if (typeof data.usageAcceptedAt !== 'string' && !confirmed && !['submitting', 'submission_unknown'].includes(operation.state)) return
  const status = confirmed ? 'succeeded' : operation.state === 'submitting' ? 'submitting' : operation.state === 'cancelled' ? 'cancelled' : operation.state === 'failed' ? 'failed' : 'submission_unknown'
  return auxiliaryUsage({ id: operation.id, operation: operation.kind, workspaceItemId: request.workspaceItemId,
    connectionId: identity.providerConnectionId, modelConfigId: identity.modelConfigId, model: identity.upstreamModel,
    acceptedAt: typeof data.usageAcceptedAt === 'string' ? data.usageAcceptedAt : operation.createdAt,
    observedAt: typeof data.usageCompletedAt === 'string' && confirmed ? data.usageCompletedAt : operation.updatedAt,
    sequence: operation.revision, status, ...(Array.isArray(data.usageMetrics) ? { metrics: data.usageMetrics as CanonicalUsageMetric[] } : {}),
  })
}
