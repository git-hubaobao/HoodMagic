import type { DiagnosticRuntimeMetrics } from '../../shared/ipc/diagnostics'
import { redactSensitiveText } from './ObservabilityRedaction'

export type LocalMetricMediaKind = 'audio' | 'image' | 'text' | 'video'
export type LocalMetricRunOutcome = 'cancelled' | 'failed' | 'interrupted' | 'succeeded'
export type LocalMetricLatencyKind = 'database_query' | 'materialization' | 'provider' | 'queue_wait' | 'submit'

export type RuntimeRegistryMetrics = Readonly<{
  activeCount: number
  queuedCount: number
  runningCount: number
  orphanCount: number
  oldestAgeMs: number
  oldestQueuedWaitMs: number
  maximumObservedQueueWaitMs: number
}>

export type RuntimeMetricsSnapshot = DiagnosticRuntimeMetrics

export type LocalMetricLatencySummary = Readonly<{
  count: number
  totalMs: number
  minMs: number
  maxMs: number
  averageMs: number
}>

export type RuntimeMetricsOptions = Readonly<{
  clock?: () => string
  getMemoryUsage?: () => Readonly<{ heapUsed: number; rss: number }>
  getRegistryMetrics?: () => RuntimeRegistryMetrics | undefined
}>

type LatencyAccumulator = {
  count: number
  totalMs: number
  minMs: number
  maxMs: number
}

const MEDIA_KINDS = new Set<LocalMetricMediaKind>(['audio', 'image', 'text', 'video'])
const RUN_OUTCOMES = new Set<LocalMetricRunOutcome>(['cancelled', 'failed', 'interrupted', 'succeeded'])
const SAFE_DIMENSION = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/u
const MAX_TERMINAL_BUCKETS = 256

const zeroLatency = (): LatencyAccumulator => ({ count: 0, totalMs: 0, minMs: 0, maxMs: 0 })

const emptyRegistryMetrics = (): RuntimeRegistryMetrics =>
  Object.freeze({
    activeCount: 0,
    queuedCount: 0,
    runningCount: 0,
    orphanCount: 0,
    oldestAgeMs: 0,
    oldestQueuedWaitMs: 0,
    maximumObservedQueueWaitMs: 0,
  })

const safeDimension = (value: string | undefined): string => {
  if (!value) return 'other'
  const redacted = redactSensitiveText(value)
  return redacted === value && SAFE_DIMENSION.test(value) ? value : 'other'
}

const safeCount = (value: number, label: string): number => {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${label} must be a non-negative safe integer.`)
  return value
}

const safeDuration = (value: number): number => {
  if (!Number.isFinite(value) || value < 0)
    throw new RangeError('Metric duration must be a finite, non-negative number.')
  return value
}

const latencySummary = (accumulator: LatencyAccumulator): LocalMetricLatencySummary =>
  Object.freeze({
    count: accumulator.count,
    totalMs: accumulator.totalMs,
    minMs: accumulator.minMs,
    maxMs: accumulator.maxMs,
    averageMs: accumulator.count === 0 ? 0 : accumulator.totalMs / accumulator.count,
  })

const cloneRegistryMetrics = (value: RuntimeRegistryMetrics | undefined): RuntimeRegistryMetrics => {
  const source = value ?? emptyRegistryMetrics()
  return Object.freeze({
    activeCount: safeCount(source.activeCount, 'Registry active count'),
    queuedCount: safeCount(source.queuedCount, 'Registry queued count'),
    runningCount: safeCount(source.runningCount, 'Registry running count'),
    orphanCount: safeCount(source.orphanCount, 'Registry orphan count'),
    oldestAgeMs: safeDuration(source.oldestAgeMs),
    oldestQueuedWaitMs: safeDuration(source.oldestQueuedWaitMs),
    maximumObservedQueueWaitMs: safeDuration(source.maximumObservedQueueWaitMs),
  })
}

/**
 * Bounded, process-local metric aggregation. It intentionally accepts only
 * structured counters and timing values; payloads, prompts, media and URLs
 * have no representation in this API.
 */
export class RuntimeMetrics {
  readonly #clock: () => string
  readonly #getMemoryUsage: () => Readonly<{ heapUsed: number; rss: number }>
  readonly #getRegistryMetrics: (() => RuntimeRegistryMetrics | undefined) | undefined
  readonly #startedAt: string
  readonly #terminalRuns = new Map<string, number>()
  readonly #latency: Record<LocalMetricLatencyKind, LatencyAccumulator> = {
    database_query: zeroLatency(),
    materialization: zeroLatency(),
    provider: zeroLatency(),
    queue_wait: zeroLatency(),
    submit: zeroLatency(),
  }
  #retryCount = 0
  #rateLimitCount = 0
  #circuitOpenCount = 0
  #recoveryScannedCount = 0
  #recoveryResumedCount = 0
  #recoveryUnknownOutcomeCount = 0
  #eventGapCount = 0
  #eventResyncCount = 0
  #previewFailureCount = 0
  #localMissingCount = 0
  #registryHighWater = { activeCount: 0, queuedCount: 0, runningCount: 0, orphanCount: 0 }

  constructor(options: RuntimeMetricsOptions = {}) {
    this.#clock = options.clock ?? (() => new Date().toISOString())
    this.#getMemoryUsage = options.getMemoryUsage ?? (() => process.memoryUsage())
    this.#getRegistryMetrics = options.getRegistryMetrics
    this.#startedAt = new Date(this.#clock()).toISOString()
  }

  recordRunTerminal(
    input: Readonly<{
      mediaKind: LocalMetricMediaKind
      provider?: string
      outcome: LocalMetricRunOutcome
      errorCode?: string
    }>,
  ): void {
    if (!MEDIA_KINDS.has(input.mediaKind)) throw new TypeError('Metric media kind is invalid.')
    if (!RUN_OUTCOMES.has(input.outcome)) throw new TypeError('Metric run outcome is invalid.')
    const provider = input.provider === undefined ? 'none' : safeDimension(input.provider)
    const errorCode = input.errorCode === undefined ? 'none' : safeDimension(input.errorCode)
    const key = JSON.stringify([input.mediaKind, provider, input.outcome, errorCode])
    if (!this.#terminalRuns.has(key) && this.#terminalRuns.size >= MAX_TERMINAL_BUCKETS) {
      const overflowKey = JSON.stringify([input.mediaKind, 'other', input.outcome, 'other'])
      this.#terminalRuns.set(overflowKey, (this.#terminalRuns.get(overflowKey) ?? 0) + 1)
      return
    }
    this.#terminalRuns.set(key, (this.#terminalRuns.get(key) ?? 0) + 1)
  }

  recordLatency(kind: LocalMetricLatencyKind, durationMs: number): void {
    const duration = safeDuration(durationMs)
    const accumulator = this.#latency[kind]
    if (!accumulator) throw new TypeError('Metric latency kind is invalid.')
    accumulator.count += 1
    accumulator.totalMs += duration
    accumulator.minMs = accumulator.count === 1 ? duration : Math.min(accumulator.minMs, duration)
    accumulator.maxMs = Math.max(accumulator.maxMs, duration)
  }

  recordDatabaseQueryLatency(durationMs: number): void {
    this.recordLatency('database_query', durationMs)
  }

  recordRetry(): void {
    this.#retryCount += 1
  }

  recordRateLimit(): void {
    this.#rateLimitCount += 1
  }

  recordCircuitOpened(): void {
    this.#circuitOpenCount += 1
  }

  recordRecovery(input: Readonly<{ scanned?: number; resumed?: number; unknownOutcome?: number }>): void {
    this.#recoveryScannedCount += safeCount(input.scanned ?? 0, 'Recovery scanned count')
    this.#recoveryResumedCount += safeCount(input.resumed ?? 0, 'Recovery resumed count')
    this.#recoveryUnknownOutcomeCount += safeCount(input.unknownOutcome ?? 0, 'Recovery unknown outcome count')
  }

  recordEventGap(): void {
    this.#eventGapCount += 1
  }

  recordEventResync(): void {
    this.#eventResyncCount += 1
  }

  recordPreviewFailure(): void {
    this.#previewFailureCount += 1
  }

  recordLocalArtifactMissing(): void {
    this.#localMissingCount += 1
  }

  snapshot(): RuntimeMetricsSnapshot {
    const registry = cloneRegistryMetrics(this.#getRegistryMetrics?.())
    this.#registryHighWater = {
      activeCount: Math.max(this.#registryHighWater.activeCount, registry.activeCount),
      queuedCount: Math.max(this.#registryHighWater.queuedCount, registry.queuedCount),
      runningCount: Math.max(this.#registryHighWater.runningCount, registry.runningCount),
      orphanCount: Math.max(this.#registryHighWater.orphanCount, registry.orphanCount),
    }
    const memory = this.#getMemoryUsage()
    const heapUsedBytes = safeDuration(memory.heapUsed)
    const rssBytes = safeDuration(memory.rss)
    const terminalRuns = [...this.#terminalRuns.entries()]
      .map(([key, count]) => {
        const [mediaKind, provider, outcome, errorCode] = JSON.parse(key) as [
          LocalMetricMediaKind,
          string,
          LocalMetricRunOutcome,
          string,
        ]
        return Object.freeze({ mediaKind, provider, outcome, errorCode, count })
      })
      .sort(
        (left, right) =>
          left.mediaKind.localeCompare(right.mediaKind) ||
          left.provider.localeCompare(right.provider) ||
          left.outcome.localeCompare(right.outcome) ||
          left.errorCode.localeCompare(right.errorCode),
      )
    return Object.freeze({
      scope: 'local_only' as const,
      startedAt: this.#startedAt,
      terminalRuns: Object.freeze(terminalRuns),
      latency: Object.freeze({
        queueWait: latencySummary(this.#latency.queue_wait),
        submit: latencySummary(this.#latency.submit),
        provider: latencySummary(this.#latency.provider),
        materialization: latencySummary(this.#latency.materialization),
        databaseQuery: latencySummary(this.#latency.database_query),
      }),
      reliability: Object.freeze({
        retryCount: this.#retryCount,
        rateLimitCount: this.#rateLimitCount,
        circuitOpenCount: this.#circuitOpenCount,
      }),
      recovery: Object.freeze({
        scannedCount: this.#recoveryScannedCount,
        resumedCount: this.#recoveryResumedCount,
        unknownOutcomeCount: this.#recoveryUnknownOutcomeCount,
      }),
      events: Object.freeze({ gapCount: this.#eventGapCount, resyncCount: this.#eventResyncCount }),
      artifacts: Object.freeze({
        previewFailureCount: this.#previewFailureCount,
        localMissingCount: this.#localMissingCount,
      }),
      registry: Object.freeze({
        current: registry,
        highWater: Object.freeze({ ...this.#registryHighWater }),
      }),
      process: Object.freeze({ heapUsedBytes, rssBytes }),
    })
  }
}
