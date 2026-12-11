import type { GenerationOwner, GenerationRunStatus, MediaKind } from '@hoodmagic/generation-core'

export type UsageMetricName = 'input_tokens' | 'output_tokens' | 'total_tokens' | 'characters' | 'audio_duration_ms' | 'image_count' | 'video_duration_ms'
export type UsageMetricEvidence = Readonly<
  | { kind: 'reported'; sourcePath: string; receiptRevision: string }
  | { kind: 'estimated'; policyId: string; policyVersion: string; basis?: UsageEstimateBasis }
  | { kind: 'unavailable'; reason: string }
>
export type UsageEstimateSource = Readonly<{
  sourceUrl: string
  sourceVersion: string
  sourceSha256: string
  verifiedAt: string
}>
export type UsageEstimateBasis = UsageEstimateSource & Readonly<{
  modelScopeSource?: UsageEstimateSource
  inputs: Readonly<{
    model: string
    inputDurationSeconds: number
    outputDurationSeconds: number
    width: number
    height: number
    framesPerSecond: number
    denominator: number
  }> | Readonly<{
    kind: 'image-output-area'
    model: string
    adapterId: 'volcengine.ark-images'
    contractVersion: 1
    returnedCount: number
    denominator: 256
    rounding: 'exact-integer'
    outputs: readonly Readonly<{ outputIndex: number; width: number; height: number }>[]
  }>
}>
export type CanonicalUsageMetric = Readonly<{
  name: UsageMetricName
  value: number | null
  evidence: UsageMetricEvidence
  completeness: 'complete' | 'partial' | 'unknown'
}>
export type CanonicalUsageWarning = 'total_components_mismatch' | 'partial_provider_usage' | 'legacy_usage_contract' | 'inconsistent_usage_evidence'
export type CanonicalUsageRecord = Readonly<{
  schemaVersion: 1
  attemptId: string
  logicalTaskId: string
  runId?: string
  parentAttemptId?: string
  /** Null means the legacy source is unresolved; it is not permission to use the current canvas. */
  /** Helper actions belong to a Chat workspace, not a fabricated audio message. */
  auxiliaryWorkspaceItemId?: string
  owner: GenerationOwner | null
  sourceAvailability: 'available' | 'deleted' | 'unresolved'
  mediaKind: MediaKind
  operation: string
  providerId: string
  connectionId?: string
  modelConfigId?: string
  providerLabelSnapshot: string
  modelLabelSnapshot: string
  acceptedAt: string
  completedAt?: string
  status: GenerationRunStatus
  metrics: readonly CanonicalUsageMetric[]
  warnings: readonly CanonicalUsageWarning[]
  observationSequence: number
  observedAt: string
  origin: 'local_generation' | 'external_history'
  /** Read-only Main projection of actual outputs; never request values or metering estimates. */
  outputs?: readonly import('./canonicalTaskDetails').CanonicalTaskOutput[]
}>

/** Provider request identities are only meaningful together with their account scope. */
export type CanonicalUsageAlias = Readonly<
  | { kind: 'run' | 'legacy_image_task' | 'legacy_video_task'; id: string }
  | { kind: 'provider_task'; id: string; providerId: string; accountScope: string }
>
export type TokenMeasurementStatus = 'reported' | 'estimated' | 'partial' | 'unavailable'
export type CanonicalUsageQuery = Readonly<{
  mediaKind?: MediaKind
  status?: GenerationRunStatus
  modelConfigId?: string
  connectionId?: string
  sourceKind?: GenerationOwner['kind']
  workspaceItemId?: string
  bookId?: string
  tokenStatus?: TokenMeasurementStatus
  search?: string
  /** UTC instants, interpreted as a half-open interval using the selected timezone in the UI. */
  acceptedFrom?: string
  acceptedTo?: string
  timezone: string
  cursor?: string
  limit?: number
}>
export type CanonicalUsageSummary = Readonly<{
  totalAttempts: number
  succeededAttempts: number
  failedAttempts: number
  cancelledAttempts: number
  interruptedAttempts: number
  activeAttempts: number
  confirmedTokens: number
  estimatedTokens: number
  reportedAttempts: number
  estimatedAttempts: number
  partialAttempts: number
  unavailableAttempts: number
}>
export type CanonicalUsageProjectionHealth = Readonly<{
  state: 'complete' | 'incomplete'
  skippedRecords: number
  lastSuccessfulAt?: string
  issues: readonly Readonly<{ stage: 'receipts' | 'auxiliary' | 'sources' | 'record'; code: string; diagnosticId: string }>[]
}>
export type CanonicalUsagePage = Readonly<{
  projection?: CanonicalUsageProjectionHealth
  items: readonly CanonicalUsageRecord[]
  nextCursor?: string
  revision: number
  summary: CanonicalUsageSummary
}>
export type CanonicalUsageSource = Readonly<
  | { available: true; owner: GenerationOwner; runId?: string; legacyTaskId?: string }
  | { available: false; reason: 'deleted' | 'unresolved' }
>
export type CanonicalUsageApi = Readonly<{
  readGenerationTaskDetails(target: import('./canonicalTaskDetails').CanonicalTaskTarget): Promise<import('./canonicalTaskDetails').CanonicalTaskDetails>
  queryGenerationHistory(query: CanonicalUsageQuery): Promise<CanonicalUsagePage>
  locateGenerationSource(attemptId: string): Promise<CanonicalUsageSource>
  onCanonicalUsageChanged(listener: () => void): () => void
}>
