import { generationOwnerIdentity, parseGenerationOwner, sameGenerationOwner } from '@hoodmagic/generation-core'
import type { CanonicalUsageAlias, CanonicalUsageMetric, CanonicalUsageQuery, CanonicalUsageRecord, CanonicalUsageSummary, CanonicalUsageWarning, TokenMeasurementStatus, UsageEstimateBasis, UsageEstimateSource, UsageMetricEvidence, UsageMetricName } from './canonicalUsageTypes'

export class CanonicalUsageError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = 'CanonicalUsageError' }
}
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const fail = (message: string): never => { throw new CanonicalUsageError('usage_invalid', message) }
const names: readonly UsageMetricName[] = ['input_tokens', 'output_tokens', 'total_tokens', 'characters', 'audio_duration_ms', 'image_count', 'video_duration_ms']
const statuses = ['accepted', 'preparing', 'prepared', 'submitting', 'submission_unknown', 'queued', 'running', 'finalizing', 'succeeded', 'failed', 'cancelled', 'interrupted'] as const
const warnings: readonly CanonicalUsageWarning[] = ['total_components_mismatch', 'partial_provider_usage', 'legacy_usage_contract', 'inconsistent_usage_evidence']
const exactKeys = (value: Record<string, unknown>, keys: readonly string[]): void => {
  if (Object.keys(value).some((key) => !keys.includes(key))) fail('Unexpected usage field. Only normalized evidence may be stored.')
}
const text = (value: unknown, label: string, max = 256): string => {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) return fail(`Invalid ${label}.`)
  return value
}
const instant = (value: unknown, label: string): string => {
  const input = text(value, label, 40)
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u.test(input) || !Number.isFinite(Date.parse(input))) return fail(`Invalid ${label} timestamp.`)
  return new Date(input).toISOString()
}
export function usageCount(value: unknown): number {
  if (!Number.isSafeInteger(value) || Number(value) < 0) return fail('Usage counts must be finite, non-negative safe integers.')
  return Number(value)
}
function parseEstimateSource(value: Record<string, unknown>): UsageEstimateSource {
  const sourceUrl = text(value.sourceUrl, 'estimate source', 512)
  const url = new URL(sourceUrl)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return fail('Invalid public estimate source.')
  const sourceSha256 = text(value.sourceSha256, 'source checksum', 64)
  if (!/^[a-f0-9]{64}$/u.test(sourceSha256)) return fail('Invalid source checksum.')
  return Object.freeze({ sourceUrl, sourceVersion: text(value.sourceVersion, 'source version'), sourceSha256, verifiedAt: instant(value.verifiedAt, 'source verification') })
}
function parseEstimateBasis(value: unknown): UsageEstimateBasis {
  if (!object(value) || !object(value.inputs)) return fail('Invalid estimate calculation basis.')
  exactKeys(value, ['sourceUrl', 'sourceVersion', 'sourceSha256', 'verifiedAt', 'inputs', 'modelScopeSource'])
  const source = parseEstimateSource(value)
  let modelScopeSource: UsageEstimateSource | undefined
  if (value.modelScopeSource !== undefined) {
    if (!object(value.modelScopeSource)) return fail('Invalid model scope source.')
    exactKeys(value.modelScopeSource, ['sourceUrl', 'sourceVersion', 'sourceSha256', 'verifiedAt'])
    modelScopeSource = parseEstimateSource(value.modelScopeSource)
  }
  if (value.inputs.kind === 'image-output-area') {
    const raw = value.inputs
    exactKeys(raw, ['kind', 'model', 'adapterId', 'contractVersion', 'returnedCount', 'denominator', 'rounding', 'outputs'])
    if (raw.adapterId !== 'volcengine.ark-images' || raw.contractVersion !== 1 || raw.denominator !== 256 || raw.rounding !== 'exact-integer' || !Array.isArray(raw.outputs) || raw.outputs.length < 1 || raw.outputs.length > 32 || raw.returnedCount !== raw.outputs.length || !modelScopeSource) return fail('Invalid image output calculation scope.')
    const outputs = raw.outputs.map(output => {
      if (!object(output)) return fail('Invalid image output dimensions.')
      exactKeys(output, ['outputIndex', 'width', 'height'])
      const outputIndex = usageCount(output.outputIndex), width = usageCount(output.width), height = usageCount(output.height)
      if (width === 0 || height === 0 || !Number.isSafeInteger(width * height)) return fail('Invalid image output dimensions.')
      return Object.freeze({ outputIndex, width, height })
    })
    if (new Set(outputs.map(output => output.outputIndex)).size !== outputs.length) return fail('Duplicate image output.')
    return Object.freeze({ ...source, modelScopeSource, inputs: Object.freeze({
      kind: 'image-output-area', model: text(raw.model, 'estimate model'), adapterId: 'volcengine.ark-images', contractVersion: 1,
      returnedCount: outputs.length, denominator: 256, rounding: 'exact-integer', outputs: Object.freeze(outputs),
    }) })
  }
  exactKeys(value.inputs, ['model', 'inputDurationSeconds', 'outputDurationSeconds', 'width', 'height', 'framesPerSecond', 'denominator'])
  const inputs = { model: text(value.inputs.model, 'estimate model'), inputDurationSeconds: 0, outputDurationSeconds: 0, width: 0, height: 0, framesPerSecond: 0, denominator: 0 }
  for (const key of ['inputDurationSeconds', 'outputDurationSeconds', 'width', 'height', 'framesPerSecond', 'denominator'] as const) {
    const n = value.inputs[key]
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > Number.MAX_SAFE_INTEGER || (key !== 'inputDurationSeconds' && n === 0)) return fail('Invalid calculation input.')
    inputs[key] = n
  }
  return Object.freeze({ ...source, ...(modelScopeSource ? { modelScopeSource } : {}), inputs: Object.freeze(inputs) })
}

export function parseCanonicalUsageMetric(value: unknown): CanonicalUsageMetric {
  if (!object(value)) return fail('A usage metric must be an object.')
  exactKeys(value, ['name', 'value', 'evidence', 'completeness'])
  if (!names.includes(value.name as UsageMetricName) || !['complete', 'partial', 'unknown'].includes(String(value.completeness)) || !object(value.evidence)) return fail('Invalid metric type or evidence.')
  const raw = value.evidence
  let evidence: UsageMetricEvidence
  if (raw.kind === 'reported') {
    exactKeys(raw, ['kind', 'sourcePath', 'receiptRevision'])
    evidence = { kind: 'reported', sourcePath: text(raw.sourcePath, 'usage source path', 512), receiptRevision: text(raw.receiptRevision, 'receipt revision') }
  } else if (raw.kind === 'estimated') {
    exactKeys(raw, ['kind', 'policyId', 'policyVersion', 'basis'])
    evidence = { kind: 'estimated', policyId: text(raw.policyId, 'estimate policy'), policyVersion: text(raw.policyVersion, 'estimate version'), ...(raw.basis === undefined ? {} : { basis: parseEstimateBasis(raw.basis) }) }
    if (evidence.basis && 'kind' in evidence.basis.inputs && value.name !== 'output_tokens') return fail('Image output estimates cannot impersonate input or total.')
  } else if (raw.kind === 'unavailable') {
    exactKeys(raw, ['kind', 'reason'])
    evidence = { kind: 'unavailable', reason: text(raw.reason, 'missing usage reason', 512) }
  } else return fail('Unknown usage evidence kind.')
  if (value.value === null) {
    if (value.completeness === 'complete' || evidence.kind !== 'unavailable') return fail('Missing usage must have explicit unavailable evidence.')
  } else {
    usageCount(value.value)
    if (evidence.kind === 'unavailable' || value.completeness === 'unknown') return fail('A measured value cannot be marked unavailable.')
  }
  return Object.freeze({ name: value.name as UsageMetricName, value: value.value as number | null, completeness: value.completeness as CanonicalUsageMetric['completeness'], evidence: Object.freeze(evidence) })
}

export function parseCanonicalUsageRecord(value: unknown): CanonicalUsageRecord {
  if (!object(value)) return fail('A usage record is required.')
  exactKeys(value, ['schemaVersion', 'attemptId', 'logicalTaskId', 'runId', 'parentAttemptId', 'auxiliaryWorkspaceItemId', 'owner', 'sourceAvailability', 'mediaKind', 'operation', 'providerId', 'connectionId', 'modelConfigId', 'providerLabelSnapshot', 'modelLabelSnapshot', 'acceptedAt', 'completedAt', 'status', 'metrics', 'warnings', 'observationSequence', 'observedAt', 'origin'])
  if (value.schemaVersion !== 1 || !['text', 'image', 'video', 'audio'].includes(String(value.mediaKind)) || !statuses.includes(value.status as typeof statuses[number]) || !['local_generation', 'external_history'].includes(String(value.origin))) return fail('Unsupported usage schema, media kind, status or origin.')
  const owner = value.owner === null ? null : parseGenerationOwner(value.owner)
  if (['voice_clone', 'voice_design'].includes(String(value.operation)) && (owner !== null || value.runId !== undefined || value.auxiliaryWorkspaceItemId !== undefined || value.mediaKind !== 'audio' || typeof value.connectionId !== 'string')) return fail('A voice resource action belongs to its connection, not a final generation run or workspace message.')
  if (['canvas_audio_lyrics', 'canvas_audio_cover'].includes(String(value.operation)) && (value.runId !== undefined || (owner !== null && owner.kind !== 'canvas'))) return fail('A Canvas helper cannot impersonate a final generation run or Chat message.')
  if (value.auxiliaryWorkspaceItemId !== undefined && (owner !== null || value.runId !== undefined || !['chat_audio_lyrics', 'chat_audio_cover'].includes(String(value.operation)))) return fail('An auxiliary workspace belongs only to an independent helper action.')
  if (!['available', 'deleted', 'unresolved'].includes(String(value.sourceAvailability)) || (!owner && value.sourceAvailability === 'available')) return fail('An available usage source requires its original owner.')
  if (!Array.isArray(value.metrics) || value.metrics.length > 21 || !Array.isArray(value.warnings) || value.warnings.some((warning) => !warnings.includes(warning)) || new Set(value.warnings).size !== value.warnings.length) return fail('Invalid usage metrics or warnings.')
  const metrics = value.metrics.map(parseCanonicalUsageMetric).sort((a, b) => `${a.name}:${a.evidence.kind}`.localeCompare(`${b.name}:${b.evidence.kind}`))
  if (new Set(metrics.map((metric) => `${metric.name}:${metric.evidence.kind}`)).size !== metrics.length) return fail('Duplicate metric evidence cannot be summed.')
  const acceptedAt = instant(value.acceptedAt, 'acceptedAt')
  const completedAt = value.completedAt === undefined ? undefined : instant(value.completedAt, 'completedAt')
  if (completedAt && completedAt < acceptedAt) return fail('Completion cannot precede acceptance.')
  return Object.freeze({
    schemaVersion: 1,
    attemptId: generationOwnerIdentity(value.attemptId, 'attemptId'), logicalTaskId: generationOwnerIdentity(value.logicalTaskId, 'logicalTaskId'),
    ...(value.runId === undefined ? {} : { runId: generationOwnerIdentity(value.runId, 'runId') }),
    ...(value.parentAttemptId === undefined ? {} : { parentAttemptId: generationOwnerIdentity(value.parentAttemptId, 'parentAttemptId') }),
    ...(value.auxiliaryWorkspaceItemId === undefined ? {} : { auxiliaryWorkspaceItemId: generationOwnerIdentity(value.auxiliaryWorkspaceItemId, 'auxiliaryWorkspaceItemId') }),
    owner, sourceAvailability: value.sourceAvailability as CanonicalUsageRecord['sourceAvailability'], mediaKind: value.mediaKind as CanonicalUsageRecord['mediaKind'],
    operation: text(value.operation, 'operation'), providerId: generationOwnerIdentity(value.providerId, 'providerId'),
    ...(value.connectionId === undefined ? {} : { connectionId: generationOwnerIdentity(value.connectionId, 'connectionId') }),
    ...(value.modelConfigId === undefined ? {} : { modelConfigId: generationOwnerIdentity(value.modelConfigId, 'modelConfigId') }),
    providerLabelSnapshot: text(value.providerLabelSnapshot, 'provider label'), modelLabelSnapshot: text(value.modelLabelSnapshot, 'model label'),
    acceptedAt, ...(completedAt ? { completedAt } : {}), status: value.status as CanonicalUsageRecord['status'],
    metrics: Object.freeze(metrics), warnings: Object.freeze([...value.warnings].sort()) as readonly CanonicalUsageWarning[],
    observationSequence: usageCount(value.observationSequence), observedAt: instant(value.observedAt, 'observedAt'), origin: value.origin as CanonicalUsageRecord['origin'],
  })
}

export function canonicalUsageAliasKey(alias: CanonicalUsageAlias): string {
  const id = generationOwnerIdentity(alias.id, 'usage alias')
  if (alias.kind === 'provider_task') return JSON.stringify([alias.kind, generationOwnerIdentity(alias.providerId, 'providerId'), generationOwnerIdentity(alias.accountScope, 'accountScope'), id])
  if (!['run', 'legacy_image_task', 'legacy_video_task'].includes(alias.kind)) return fail('Unknown usage alias kind.')
  return JSON.stringify([alias.kind, id])
}

export function tokenMeasurement(record: Pick<CanonicalUsageRecord, 'metrics'>): Readonly<{ status: TokenMeasurementStatus; total: number | null }> {
  const confirmed = record.metrics.find((metric) => metric.name === 'total_tokens' && metric.evidence.kind === 'reported' && metric.completeness === 'complete' && metric.value !== null)
  if (confirmed) return { status: 'reported', total: confirmed.value }
  // Even a partial API total supersedes a complete prediction for that same metric.
  if (record.metrics.some(metric => metric.name.endsWith('_tokens') && metric.evidence.kind === 'reported' && metric.value !== null)) return { status: 'partial', total: null }
  const estimated = record.metrics.find((metric) => metric.name === 'total_tokens' && metric.evidence.kind === 'estimated' && metric.completeness === 'complete' && metric.value !== null)
  if (estimated) return { status: 'estimated', total: estimated.value }
  if (record.metrics.some((metric) => metric.name.endsWith('_tokens') && metric.value !== null && metric.evidence.kind !== 'unavailable')) return { status: 'partial', total: null }
  return { status: 'unavailable', total: null }
}

const completenessRank = (metric: CanonicalUsageMetric): number => metric.completeness === 'complete' ? 2 : metric.completeness === 'partial' ? 1 : 0
/** Observations replace cumulative snapshots. They never add usage to earlier observations. */
export function mergeCanonicalUsageRecord(previous: CanonicalUsageRecord, incoming: CanonicalUsageRecord): CanonicalUsageRecord {
  const before = parseCanonicalUsageRecord(previous), next = parseCanonicalUsageRecord(incoming)
  if ((before.auxiliaryWorkspaceItemId || before.operation === 'voice_clone' || before.operation === 'voice_design' || before.operation === 'canvas_audio_lyrics' || before.operation === 'canvas_audio_cover') && (before.operation !== next.operation || before.providerId !== next.providerId || before.connectionId !== next.connectionId || before.modelConfigId !== next.modelConfigId || before.acceptedAt !== next.acceptedAt)) throw new CanonicalUsageError('usage_identity_conflict', 'An auxiliary task cannot change its accepted action or connection.')
  if (before.auxiliaryWorkspaceItemId !== next.auxiliaryWorkspaceItemId) throw new CanonicalUsageError('usage_identity_conflict', 'An auxiliary task cannot change its captured Chat owner.')
  if (before.attemptId !== next.attemptId || before.mediaKind !== next.mediaKind || before.origin !== next.origin || (before.runId && next.runId && before.runId !== next.runId) || (before.owner && next.owner && !sameGenerationOwner(before.owner, next.owner))) {
    throw new CanonicalUsageError('usage_identity_conflict', 'A usage update cannot change the original execution identity.')
  }
  if (before.runId && next.runId && (before.acceptedAt !== next.acceptedAt || before.providerId !== next.providerId || before.logicalTaskId !== next.logicalTaskId || (before.connectionId && next.connectionId && before.connectionId !== next.connectionId))) {
    throw new CanonicalUsageError('usage_snapshot_conflict', 'A persisted run cannot change its acceptance or provider snapshot.')
  }
  const promoted = !before.runId && Boolean(next.runId)
  const sameProjectionKind = Boolean(before.runId) === Boolean(next.runId)
  const newer = promoted || (sameProjectionKind && (next.observationSequence > before.observationSequence || (next.observationSequence === before.observationSequence && next.observedAt >= before.observedAt)))
  const metrics = new Map(before.metrics.map((metric) => [`${metric.name}:${metric.evidence.kind}`, metric]))
  for (const metric of next.metrics) {
    const key = `${metric.name}:${metric.evidence.kind}`
    const current = metrics.get(key)
    // Re-probed local facts can change without a provider/run revision. Their
    // observation time governs predictions only; reported snapshots retain the sequence rules.
    const refreshedEstimate = metric.evidence.kind !== 'reported' && next.observedAt >= before.observedAt
    if (metric.evidence.kind === 'estimated' && metrics.has(`${metric.name}:unavailable`) && !newer && !refreshedEstimate) continue
    if (!current || completenessRank(metric) > completenessRank(current) || ((newer || refreshedEstimate) && completenessRank(metric) === completenessRank(current))) metrics.set(key, metric)
    if ((newer || refreshedEstimate) && metric.evidence.kind === 'unavailable' && metric.name.endsWith('_tokens')) metrics.delete(`${metric.name}:estimated`)
    if ((newer || refreshedEstimate) && metric.evidence.kind === 'estimated') metrics.delete(`${metric.name}:unavailable`)
  }
  for (const metric of metrics.values()) if (metric.evidence.kind === 'reported' && metric.value !== null) {
    metrics.delete(`${metric.name}:estimated`)
    metrics.delete(`${metric.name}:unavailable`)
  }
  const terminal = (status: CanonicalUsageRecord['status']) => ['succeeded', 'failed', 'cancelled', 'interrupted'].includes(status)
  const header = newer ? next : before
  const status = terminal(before.status) && !terminal(header.status) ? before.status : header.status
  const completion = header.completedAt ?? before.completedAt ?? next.completedAt
  const metricList = [...metrics.values()].sort((a, b) => `${a.name}:${a.evidence.kind}`.localeCompare(`${b.name}:${b.evidence.kind}`))
  const reconciledWarnings = new Set<CanonicalUsageWarning>([...before.warnings, ...next.warnings])
  if (metricList.some(metric => metric.evidence.kind === 'reported' && metric.completeness === 'partial')) reconciledWarnings.add('partial_provider_usage')
  const known = (name: UsageMetricName) => metricList.find((metric) => metric.name === name && metric.evidence.kind === 'reported' && metric.completeness === 'complete')?.value
  const input = known('input_tokens'), output = known('output_tokens'), total = known('total_tokens')
  if (input !== undefined && input !== null && output !== undefined && output !== null && total !== undefined && total !== null && input + output !== total) reconciledWarnings.add('total_components_mismatch')
  const frozenLabel = (old: string, replacement: string, id: string | undefined) => old === id || old === 'Unknown model' || old === 'legacy-unresolved-provider' ? replacement : old
  return parseCanonicalUsageRecord({ ...header, status, ...(completion ? { completedAt: completion } : {}), owner: before.owner ?? next.owner,
    modelLabelSnapshot: frozenLabel(before.modelLabelSnapshot, next.modelLabelSnapshot, before.modelConfigId),
    providerLabelSnapshot: frozenLabel(before.providerLabelSnapshot, next.providerLabelSnapshot, before.providerId),
    sourceAvailability: before.sourceAvailability === 'deleted' || next.sourceAvailability === 'deleted' ? 'deleted' : (before.owner ?? next.owner) ? 'available' : 'unresolved',
    ...(before.runId ?? next.runId ? { runId: before.runId ?? next.runId } : {}),
    metrics: metricList, warnings: [...reconciledWarnings], observationSequence: sameProjectionKind ? Math.max(before.observationSequence, next.observationSequence) : header.observationSequence,
  })
}

export function emptyCanonicalUsageSummary(): CanonicalUsageSummary {
  return { totalAttempts: 0, succeededAttempts: 0, failedAttempts: 0, cancelledAttempts: 0, interruptedAttempts: 0, activeAttempts: 0, confirmedTokens: 0, estimatedTokens: 0, reportedAttempts: 0, estimatedAttempts: 0, partialAttempts: 0, unavailableAttempts: 0 }
}
const safeSum = (a: number, b: number): number => {
  const result = a + b
  if (!Number.isSafeInteger(result)) throw new CanonicalUsageError('usage_overflow', 'Usage exceeds the supported exact integer range.')
  return result
}

/** Used by fixtures and bounded Main projections; the history API aggregates indexed columns in SQLite. */
export function summarizeCanonicalUsage(records: readonly CanonicalUsageRecord[]): CanonicalUsageSummary {
  const unique = new Map<string, CanonicalUsageRecord>()
  for (const candidate of records) {
    const record = parseCanonicalUsageRecord(candidate)
    if (record.origin !== 'local_generation') continue
    const previous = unique.get(record.attemptId)
    unique.set(record.attemptId, previous ? mergeCanonicalUsageRecord(previous, record) : record)
  }
  const result = { ...emptyCanonicalUsageSummary() }
  for (const record of unique.values()) {
    result.totalAttempts += 1
    if (record.status === 'succeeded') result.succeededAttempts += 1
    else if (record.status === 'failed') result.failedAttempts += 1
    else if (record.status === 'cancelled') result.cancelledAttempts += 1
    else if (record.status === 'interrupted') result.interruptedAttempts += 1
    else result.activeAttempts += 1
    const measurement = tokenMeasurement(record)
    if (measurement.status === 'reported') { result.reportedAttempts += 1; result.confirmedTokens = safeSum(result.confirmedTokens, measurement.total!) }
    else if (measurement.status === 'estimated') { result.estimatedAttempts += 1; result.estimatedTokens = safeSum(result.estimatedTokens, measurement.total!) }
    else if (measurement.status === 'partial') result.partialAttempts += 1
    else result.unavailableAttempts += 1
  }
  return Object.freeze(result)
}

export function parseCanonicalUsageQuery(value: unknown): CanonicalUsageQuery {
  if (!object(value)) return fail('A history query is required.')
  exactKeys(value, ['mediaKind', 'status', 'modelConfigId', 'connectionId', 'sourceKind', 'workspaceItemId', 'bookId', 'tokenStatus', 'search', 'acceptedFrom', 'acceptedTo', 'timezone', 'cursor', 'limit'])
  const timezone = text(value.timezone, 'timezone', 100)
  try { new Intl.DateTimeFormat('en', { timeZone: timezone }).format(0) } catch { return fail('Invalid history timezone.') }
  if (value.mediaKind !== undefined && !['text', 'image', 'video', 'audio'].includes(String(value.mediaKind))) return fail('Invalid history media filter.')
  if (value.status !== undefined && !statuses.includes(value.status as typeof statuses[number])) return fail('Invalid history status filter.')
  if (value.sourceKind !== undefined && !['chat', 'canvas', 'storyboard'].includes(String(value.sourceKind))) return fail('Invalid history source filter.')
  if (value.tokenStatus !== undefined && !['reported', 'estimated', 'partial', 'unavailable'].includes(String(value.tokenStatus))) return fail('Invalid token evidence filter.')
  const from = value.acceptedFrom === undefined ? undefined : instant(value.acceptedFrom, 'acceptedFrom')
  const to = value.acceptedTo === undefined ? undefined : instant(value.acceptedTo, 'acceptedTo')
  if (from && to && from >= to) return fail('History end date must be after its start date.')
  const limit = value.limit === undefined ? 50 : usageCount(value.limit)
  if (limit < 1 || limit > 100) return fail('History page size must be between 1 and 100.')
  return Object.freeze({ timezone, limit,
    ...(value.mediaKind === undefined ? {} : { mediaKind: value.mediaKind as CanonicalUsageQuery['mediaKind'] & string }),
    ...(value.status === undefined ? {} : { status: value.status as CanonicalUsageQuery['status'] & string }),
    ...(value.sourceKind === undefined ? {} : { sourceKind: value.sourceKind as 'chat' | 'canvas' | 'storyboard' }),
    ...(value.tokenStatus === undefined ? {} : { tokenStatus: value.tokenStatus as TokenMeasurementStatus }),
    ...(value.modelConfigId === undefined ? {} : { modelConfigId: generationOwnerIdentity(value.modelConfigId, 'modelConfigId') }),
    ...(value.connectionId === undefined ? {} : { connectionId: generationOwnerIdentity(value.connectionId, 'connectionId') }),
    ...(value.workspaceItemId === undefined ? {} : { workspaceItemId: generationOwnerIdentity(value.workspaceItemId, 'workspaceItemId') }),
    ...(value.bookId === undefined ? {} : { bookId: generationOwnerIdentity(value.bookId, 'bookId') }),
    ...(value.search === undefined || value.search === '' ? {} : { search: text(value.search, 'search', 300).trim() }),
    ...(from ? { acceptedFrom: from } : {}), ...(to ? { acceptedTo: to } : {}),
    ...(value.cursor === undefined ? {} : { cursor: text(value.cursor, 'cursor', 3000) }),
  })
}
