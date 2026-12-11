import { describe, expect, it } from 'vitest'

import { RuntimeMetrics } from './RuntimeMetrics'

describe('RuntimeMetrics', () => {
  it('exposes bounded local aggregates for every B15 metric category', () => {
    const metrics = new RuntimeMetrics({
      clock: () => '2026-08-03T08:00:00.000Z',
      getMemoryUsage: () => ({ heapUsed: 101, rss: 202 }),
      getRegistryMetrics: () => ({
        activeCount: 3,
        queuedCount: 1,
        runningCount: 2,
        orphanCount: 0,
        oldestAgeMs: 70,
        oldestQueuedWaitMs: 25,
        maximumObservedQueueWaitMs: 50,
      }),
    })

    metrics.recordRunTerminal({ mediaKind: 'image', provider: 'provider-42', outcome: 'succeeded' })
    metrics.recordRunTerminal({
      mediaKind: 'video',
      provider: 'provider-42',
      outcome: 'failed',
      errorCode: 'PROVIDER_UNAVAILABLE',
    })
    metrics.recordRunTerminal({ mediaKind: 'audio', outcome: 'cancelled' })
    metrics.recordRunTerminal({ mediaKind: 'text', outcome: 'interrupted' })
    metrics.recordLatency('queue_wait', 10)
    metrics.recordLatency('queue_wait', 30)
    metrics.recordLatency('submit', 20)
    metrics.recordLatency('provider', 40)
    metrics.recordLatency('materialization', 50)
    metrics.recordDatabaseQueryLatency(5)
    metrics.recordRetry()
    metrics.recordRateLimit()
    metrics.recordCircuitOpened()
    metrics.recordRecovery({ scanned: 4, resumed: 2, unknownOutcome: 1 })
    metrics.recordEventGap()
    metrics.recordEventResync()
    metrics.recordPreviewFailure()
    metrics.recordLocalArtifactMissing()

    expect(metrics.snapshot()).toEqual({
      scope: 'local_only',
      startedAt: '2026-08-03T08:00:00.000Z',
      terminalRuns: [
        { mediaKind: 'audio', provider: 'none', outcome: 'cancelled', errorCode: 'none', count: 1 },
        { mediaKind: 'image', provider: 'provider-42', outcome: 'succeeded', errorCode: 'none', count: 1 },
        { mediaKind: 'text', provider: 'none', outcome: 'interrupted', errorCode: 'none', count: 1 },
        {
          mediaKind: 'video',
          provider: 'provider-42',
          outcome: 'failed',
          errorCode: 'PROVIDER_UNAVAILABLE',
          count: 1,
        },
      ],
      latency: {
        queueWait: { count: 2, totalMs: 40, minMs: 10, maxMs: 30, averageMs: 20 },
        submit: { count: 1, totalMs: 20, minMs: 20, maxMs: 20, averageMs: 20 },
        provider: { count: 1, totalMs: 40, minMs: 40, maxMs: 40, averageMs: 40 },
        materialization: { count: 1, totalMs: 50, minMs: 50, maxMs: 50, averageMs: 50 },
        databaseQuery: { count: 1, totalMs: 5, minMs: 5, maxMs: 5, averageMs: 5 },
      },
      reliability: { retryCount: 1, rateLimitCount: 1, circuitOpenCount: 1 },
      recovery: { scannedCount: 4, resumedCount: 2, unknownOutcomeCount: 1 },
      events: { gapCount: 1, resyncCount: 1 },
      artifacts: { previewFailureCount: 1, localMissingCount: 1 },
      registry: {
        current: {
          activeCount: 3,
          queuedCount: 1,
          runningCount: 2,
          orphanCount: 0,
          oldestAgeMs: 70,
          oldestQueuedWaitMs: 25,
          maximumObservedQueueWaitMs: 50,
        },
        highWater: { activeCount: 3, queuedCount: 1, runningCount: 2, orphanCount: 0 },
      },
      process: { heapUsedBytes: 101, rssBytes: 202 },
    })
  })

  it('collapses unsafe dimensions and does not retain prompt, URL, media, or secret text', () => {
    const metrics = new RuntimeMetrics({
      clock: () => '2026-08-03T08:00:00.000Z',
      getMemoryUsage: () => ({ heapUsed: 0, rss: 0 }),
    })
    metrics.recordRunTerminal({
      mediaKind: 'text',
      provider: 'https://provider.example/v1?token=secret-value',
      outcome: 'failed',
      errorCode: 'prompt=do-not-store-or-upload',
    })
    metrics.recordRunTerminal({
      mediaKind: 'image',
      provider: 'provider-safe',
      outcome: 'failed',
      errorCode: 'sk-abcdefghijklmnop',
    })

    const serialized = JSON.stringify(metrics.snapshot())

    expect(serialized).toContain('other')
    expect(serialized).not.toContain('provider.example')
    expect(serialized).not.toContain('secret-value')
    expect(serialized).not.toContain('do-not-store-or-upload')
    expect(serialized).not.toContain('sk-abcdefghijklmnop')
  })

  it.each([
    ['queue_wait', -1],
    ['submit', Number.NaN],
    ['provider', Number.POSITIVE_INFINITY],
  ] as const)('rejects invalid %s durations', (kind, durationMs) => {
    const metrics = new RuntimeMetrics({ getMemoryUsage: () => ({ heapUsed: 0, rss: 0 }) })
    expect(() => metrics.recordLatency(kind, durationMs)).toThrow(RangeError)
  })
})
