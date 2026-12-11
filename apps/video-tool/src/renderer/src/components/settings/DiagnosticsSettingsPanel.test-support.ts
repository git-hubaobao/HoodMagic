import type { DiagnosticSnapshot } from '../../../../shared/ipc/diagnostics'

/** Deliberately zero samples / unknown health; no connection calls or credentials. */
export function diagnosticsUiFixture(): DiagnosticSnapshot {
  const empty = { count: 0, totalMs: 0, minMs: 0, maxMs: 0, averageMs: 0 }
  return {
    capturedAt: '2026-10-01T12:00:00.000Z',
    application: { name: 'HoodMagic', version: '1.0.1', packaged: false },
    system: { platform: 'win32', release: '10.0.26200', arch: 'x64' },
    versions: { dataSchema: 4, workflowContract: 1, providerContract: 'fixture-v1', catalogFingerprint: 'fixture', diagnosticsFormat: 'hoodmagic-diagnostics-v1' },
    storage: { generationMode: 'sqlite', writable: true, integrity: 'unavailable' },
    runtime: { recovery: 'not_started', circuit: 'not_exposed' },
    metrics: {
      scope: 'local_only', startedAt: '2026-10-01T11:00:00.000Z', terminalRuns: [],
      latency: { queueWait: empty, submit: empty, provider: empty, materialization: empty, databaseQuery: { ...empty, count: 2 } },
      reliability: { retryCount: 0, rateLimitCount: 0, circuitOpenCount: 0 },
      recovery: { scannedCount: 0, resumedCount: 0, unknownOutcomeCount: 0 },
      events: { gapCount: 0, resyncCount: 0 }, artifacts: { previewFailureCount: 0, localMissingCount: 0 },
      registry: { current: { activeCount: 0, queuedCount: 0, runningCount: 0, orphanCount: 0, oldestAgeMs: 0, oldestQueuedWaitMs: 0, maximumObservedQueueWaitMs: 0 }, highWater: { activeCount: 0, queuedCount: 0, runningCount: 0, orphanCount: 0 } },
      process: { heapUsedBytes: 64 * 1024 ** 2, rssBytes: 128 * 1024 ** 2 },
    },
    providers: [
      { providerId: 'fixture-a', name: '命名连接 A · very-long-provider-name-with-no-health-claim', enabled: true, credentialStatus: 'configured', modelCount: 2 },
      { providerId: 'fixture-b', name: '命名连接 B', enabled: false, credentialStatus: 'missing', modelCount: 0 },
    ],
    crashMarker: { present: false },
    privacy: { promptsIncludedByDefault: false, mediaIncludedByDefault: false, secretsIncluded: false },
  }
}
