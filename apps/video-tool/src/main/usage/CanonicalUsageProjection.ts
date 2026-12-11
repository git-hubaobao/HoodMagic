import { createHash } from 'node:crypto'
import { type GenerationArtifact, type GenerationOwner, type GenerationRun, type GenerationRunStatus, generationRunPurpose } from '@hoodmagic/generation-core'
import type { ImageTask } from '@hoodmagic/image-core'
import type { UsageRecord, VideoToolData } from '@hoodmagic/storage'
import { estimateReviewedVideoUsage, SEEDANCE_USAGE_RULE, sanitizeVideoTokenEstimateSnapshot } from '@hoodmagic/storage/usage'
import type { VideoTask } from '@hoodmagic/video-core'
import { parseCanonicalUsageRecord } from '../../shared/usage/canonicalUsage'
import type { CanonicalUsageAlias, CanonicalUsageMetric, CanonicalUsageRecord } from '../../shared/usage/canonicalUsageTypes'
import type { CanonicalUsageObservation } from './CanonicalUsageStoreContracts'
import { normalizeProviderUsage } from './CanonicalUsageNormalization'
import type { VideoInputMediaFacts } from '../assets/VideoInputMediaFacts'
import { estimateArkImageOutputUsage } from './ArkImageUsageEstimate'

export type UsageOwnerResolution = Readonly<{ owner: GenerationOwner | null; sourceAvailability: CanonicalUsageRecord['sourceAvailability'] }>
export type UsageCanvasOwnerResolver = (workflowId: string, nodeId: string) => Promise<UsageOwnerResolution>
export const canonicalAttemptId = (kind: string, id: string): string => `usage-${createHash('sha256').update(JSON.stringify([kind, id])).digest('hex')}`
const string = (value: unknown): string | undefined => typeof value === 'string' && value.trim() && value.length <= 256 && !/[\u0000-\u001f\u007f]/u.test(value) ? value.trim() : undefined
const object = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const sequence = (timestamp: string): number => Math.max(0, Date.parse(timestamp))
const legacyStatus = (status: VideoTask['status']): GenerationRunStatus => status === 'expired' ? 'failed' : status === 'unknown' ? 'submission_unknown' : status
const chatOwner = (data: VideoToolData, workspaceItemId: string | undefined, messageId: string): UsageOwnerResolution => workspaceItemId ? {
  owner: { kind: 'chat', workspaceItemId, messageId }, sourceAvailability: data.workspaceItems.some((item) => item.id === workspaceItemId && item.kind === 'chat') ? 'available' : 'deleted',
} : { owner: null, sourceAvailability: 'unresolved' }

export function legacyUsageMetrics(record: UsageRecord | undefined, updatedAt: string): readonly CanonicalUsageMetric[] {
  if (!record) return []
  if (record.mediaKind === 'image') return record.status === 'succeeded' ? [{ name: 'image_count', value: record.successfulImages, completeness: 'complete', evidence: { kind: 'estimated', policyId: 'local-saved-image-count', policyVersion: '1' } }] : []
  const metrics = [...normalizeProviderUsage({ contract: 'legacy-video', payload: { usage: { totalTokens: record.totalTokens, completionTokens: record.completionTokens } }, receiptRevision: updatedAt })]
  return metrics
}

export async function projectImageUsage(task: ImageTask, data: VideoToolData, resolveCanvasOwner: UsageCanvasOwnerResolver, previous?: CanonicalUsageRecord): Promise<CanonicalUsageObservation> {
  const origin = task.request.origin
  const source = origin.kind === 'chat' ? chatOwner(data, origin.workspaceItemId, task.id) : await resolveCanvasOwner(origin.workflowId, origin.nodeId)
  const old = data.usageRecords.find((record) => record.mediaKind === 'image' && record.taskId === task.id)
  const attemptId = canonicalAttemptId('legacy-image', task.id)
  const connectionId = task.request.runtimeBinding?.providerConnectionId
  const metrics = [...legacyUsageMetrics(old, task.updatedAt)]
  if (task.status === 'succeeded' && (task.request.runtimeBinding?.adapterId === 'volcengine.ark-images' || task.parameterEvidence?.frozen.adapterId === 'volcengine.ark-images') &&
    !previous?.metrics.some(metric => metric.name === 'output_tokens' && metric.evidence.kind === 'reported')) {
    metrics.push(estimateArkImageOutputUsage(task, data, previous))
  }
  return { aliases: [{ kind: 'legacy_image_task', id: task.id }], record: parseCanonicalUsageRecord({
    schemaVersion: 1, attemptId, logicalTaskId: attemptId, ...source, mediaKind: 'image', operation: task.request.generationMode === 'video_to_image' ? 'video_to_image' : old?.operation ?? task.type,
    providerId: task.request.providerProfileId, ...(connectionId ? { connectionId } : {}), modelConfigId: task.request.modelConfigId,
    providerLabelSnapshot: old?.providerNameSnapshot ?? task.request.providerProfileId, modelLabelSnapshot: (old?.upstreamModelSnapshot ?? task.request.upstreamModelSnapshot).slice(0, 256),
    acceptedAt: task.createdAt, ...(task.finishedAt ? { completedAt: task.finishedAt } : {}), status: task.status,
    metrics, warnings: ['legacy_usage_contract'], observationSequence: sequence(task.updatedAt), observedAt: previous ? new Date().toISOString() : task.updatedAt, origin: 'local_generation',
  }) }
}

export async function projectVideoUsage(task: VideoTask, data: VideoToolData, resolveCanvasOwner: UsageCanvasOwnerResolver, outputFacts?: VideoInputMediaFacts): Promise<CanonicalUsageObservation> {
  const source = task.origin?.kind === 'workflow' ? await resolveCanvasOwner(task.origin.workflowId, task.origin.nodeId) : chatOwner(data, task.conversationId ?? (task.origin?.kind === 'quick_generate' ? task.origin.conversationId : undefined), task.id)
  const old = data.usageRecords.find((record) => record.mediaKind === 'video' && record.taskId === task.id)
  const attemptId = canonicalAttemptId('legacy-video', task.id)
  const metrics = [...normalizeProviderUsage({ contract: 'legacy-video', payload: { usage: task.usage }, receiptRevision: task.updatedAt })]
  for (const metric of legacyUsageMetrics(old, task.updatedAt)) if (!metrics.some(existing => existing.name === metric.name && existing.evidence.kind === metric.evidence.kind)) metrics.push(metric)
  if (!metrics.some(metric => metric.name === 'total_tokens' && metric.evidence.kind === 'reported') && task.status === 'succeeded') {
    const persistedSnapshot = task.tokenEstimateSnapshot ?? (old?.mediaKind === 'video' ? old.tokenEstimateSnapshot : undefined)
    const snapshot = sanitizeVideoTokenEstimateSnapshot({
      ...(persistedSnapshot ?? { draftMode: 'off', minimumFloorRequired: false }),
      ...(outputFacts?.width && outputFacts.height ? { outputWidth: outputFacts.displayWidth ?? outputFacts.width, outputHeight: outputFacts.displayHeight ?? outputFacts.height } : {}),
      ...(outputFacts?.durationSeconds ? { outputVideoDurationSeconds: outputFacts.durationSeconds } : {}),
      ...(outputFacts?.framesPerSecond ? { framesPerSecond: outputFacts.framesPerSecond } : {}),
    })
    const estimate = snapshot ? estimateReviewedVideoUsage(task, snapshot) : { accuracy: 'unavailable' as const, reason: 'policy_missing' }
    metrics.push(estimate.accuracy === 'estimated' ? {
      name: 'total_tokens', value: estimate.tokens, completeness: 'complete', evidence: {
        kind: 'estimated', policyId: SEEDANCE_USAGE_RULE.policyId, policyVersion: SEEDANCE_USAGE_RULE.policyVersion,
        basis: { sourceUrl: SEEDANCE_USAGE_RULE.sourceUrl, sourceVersion: SEEDANCE_USAGE_RULE.sourceVersion, sourceSha256: SEEDANCE_USAGE_RULE.sourceSha256, verifiedAt: SEEDANCE_USAGE_RULE.verifiedAt, inputs: estimate.inputs },
      },
    } : { name: 'total_tokens', value: null, completeness: 'unknown', evidence: { kind: 'unavailable', reason: estimate.reason } })
  }
  const durationSeconds = outputFacts?.durationSeconds ?? task.outputDurationSeconds
  if (durationSeconds !== undefined && Number.isSafeInteger(Math.round(durationSeconds * 1000)) && durationSeconds > 0) metrics.push({
    name: 'video_duration_ms', value: Math.round(durationSeconds * 1000), completeness: 'complete',
    evidence: { kind: 'estimated', policyId: 'local-video-track-duration-ms', policyVersion: '1' },
  })
  return { aliases: [{ kind: 'legacy_video_task', id: task.id }], record: parseCanonicalUsageRecord({
    schemaVersion: 1, attemptId, logicalTaskId: attemptId, ...source, mediaKind: 'video', operation: old?.operation ?? task.mode ?? 'video_generation',
    providerId: task.providerProfileId ?? old?.providerProfileId ?? task.provider, ...(task.providerConnectionId ? { connectionId: task.providerConnectionId } : {}),
    ...(task.modelConfigId ?? old?.modelConfigId ? { modelConfigId: task.modelConfigId ?? old?.modelConfigId } : {}),
    providerLabelSnapshot: old?.providerNameSnapshot ?? task.providerProfileId ?? task.provider, modelLabelSnapshot: (task.upstreamModel ?? (old?.upstreamModelSnapshot === task.modelConfigId ? undefined : old?.upstreamModelSnapshot) ?? (task.model === task.modelConfigId ? undefined : task.model) ?? 'Unknown model').slice(0, 256),
    acceptedAt: task.createdAt, ...(task.completedAt ? { completedAt: task.completedAt } : {}), status: legacyStatus(task.status), metrics,
    warnings: ['legacy_usage_contract'], observationSequence: sequence(task.updatedAt), observedAt: task.updatedAt, origin: 'local_generation',
  }) }
}

/** Exact persisted workflow/node/run relationships only; IDs shared across accounts are not an alias. */
export function legacyAliasesForRun(run: GenerationRun, data: VideoToolData): readonly CanonicalUsageAlias[] {
  const matches = (origin: { workflowId: string; nodeId: string; runId: string }): boolean => origin.workflowId === run.workflowId && origin.nodeId === run.nodeId && (origin.runId === run.id || origin.runId === run.legacySource?.legacyRunId)
  const aliases: CanonicalUsageAlias[] = []
  if (run.mediaKind === 'image') for (const task of data.imageTasks) if (task.request.origin.kind === 'workflow' && matches(task.request.origin)) aliases.push({ kind: 'legacy_image_task', id: task.id })
  if (run.mediaKind === 'video') for (const task of data.tasks) if (task.origin?.kind === 'workflow' && matches(task.origin)) aliases.push({ kind: 'legacy_video_task', id: task.id })
  if (aliases.length > 1) throw new Error('usage_ambiguous_legacy_run_alias')
  return aliases
}

export function projectDurableUsage(input: Readonly<{
  run: GenerationRun
  source: UsageOwnerResolution
  artifacts?: readonly GenerationArtifact[]
  aliases?: readonly CanonicalUsageAlias[]
  logicalTaskId?: string
  modelLabelFallback?: string
  providerLabelFallback?: string
}>): CanonicalUsageObservation {
  const { run } = input
  if (run.purpose === 'asset_adoption') throw new Error('usage_asset_adoption_is_not_generation')
  if (generationRunPurpose(run) !== 'generation') throw new Error('usage_result_transfer_is_not_generation')
  const configuration = run.configurationSnapshot
  const binding = object(configuration.runtimeBinding)
  const providerId = string(configuration.providerProfileId) ?? string(configuration.providerId) ?? string(binding.providerProfileId) ?? 'legacy-unresolved-provider'
  const modelConfigId = string(configuration.modelConfigId) ?? string(binding.modelConfigId)
  const connectionId = string(configuration.providerConnectionId) ?? string(binding.providerConnectionId)
  const attemptId = canonicalAttemptId('run', run.id)
  const metrics: CanonicalUsageMetric[] = []
  const primaryArtifact = input.artifacts?.find(item => item.runId === run.id && item.isPrimary && item.mediaKind === run.mediaKind)
  // Each text response has one usage snapshot. Do not sum duplicated output artifact metadata.
  if (run.mediaKind === 'text') {
    const artifact = primaryArtifact
    const usage = artifact?.metadata.usage
    const normalized = normalizeProviderUsage({ contract: 'chat-completions', payload: { usage }, receiptRevision: `run-${run.revision}`, completeness: artifact?.metadata.usageCompleteness === 'partial' ? 'partial' : 'complete' })
    metrics.push(...normalized)
  }
  if (run.mediaKind === 'audio' || run.mediaKind === 'video') {
    const seconds = primaryArtifact?.metadata.durationSeconds
    if (typeof seconds === 'number' && seconds >= 0 && Number.isSafeInteger(Math.round(seconds * 1000))) metrics.push({
      name: run.mediaKind === 'audio' ? 'audio_duration_ms' : 'video_duration_ms', value: Math.round(seconds * 1000), completeness: 'complete',
      evidence: { kind: 'estimated', policyId: 'local-media-duration-ms', policyVersion: '1' },
    })
  }
  const aliases: CanonicalUsageAlias[] = [{ kind: 'run', id: run.id }, ...(input.aliases ?? [])]
  if (run.providerBinding) aliases.push({ kind: 'provider_task', id: run.providerBinding.providerTaskId, providerId: run.providerBinding.provider, accountScope: run.providerBinding.accountScope })
  return { aliases, record: parseCanonicalUsageRecord({
    schemaVersion: 1, attemptId, logicalTaskId: input.logicalTaskId ?? attemptId, runId: run.id,
    ...(run.retrySourceRunId ? { parentAttemptId: canonicalAttemptId('run', run.retrySourceRunId) } : {}),
    ...input.source, mediaKind: run.mediaKind, operation: run.mediaKind === 'image' && object(run.inputSnapshot.mode).type === 'video_to_image' ? 'video_to_image' : string(configuration.operation) ?? `${run.mediaKind}_generation`, providerId,
    ...(modelConfigId ? { modelConfigId } : {}), ...(connectionId ? { connectionId } : {}),
    providerLabelSnapshot: string(configuration.providerLabel) ?? string(input.providerLabelFallback) ?? providerId,
    modelLabelSnapshot: string(configuration.modelLabel) ?? string(configuration.upstreamModel) ?? (configuration.model === modelConfigId ? undefined : string(configuration.model)) ?? string(binding.upstreamModel) ?? string(primaryArtifact?.metadata.model) ?? string(input.modelLabelFallback) ?? 'Unknown model',
    acceptedAt: run.acceptedAt, ...(run.completedAt ? { completedAt: run.completedAt } : {}), status: run.status,
    metrics, warnings: run.legacySource ? ['legacy_usage_contract'] : [], observationSequence: run.revision, observedAt: run.updatedAt, origin: 'local_generation',
  }) }
}
