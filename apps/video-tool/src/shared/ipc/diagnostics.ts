export const DIAGNOSTICS_IPC_CHANNELS = Object.freeze({
  getSnapshot: 'video-tool:diagnostics:get-snapshot',
  exportBundle: 'video-tool:diagnostics:export-bundle',
  reportRendererCrash: 'video-tool:diagnostics:report-renderer-crash',
} as const)

export type DiagnosticProviderStatus = Readonly<{
  providerId: string
  name: string
  enabled: boolean
  credentialStatus: 'configured' | 'missing'
  modelCount: number
}>

export type DiagnosticLatencySummary = Readonly<{
  count: number
  totalMs: number
  minMs: number
  maxMs: number
  averageMs: number
}>

/** Local aggregate only: no prompt, media, URL, credential, run ID or event payload is retained. */
export type DiagnosticRuntimeMetrics = Readonly<{
  scope: 'local_only'
  startedAt: string
  terminalRuns: readonly Readonly<{
    mediaKind: 'audio' | 'image' | 'text' | 'video'
    provider: string
    outcome: 'cancelled' | 'failed' | 'interrupted' | 'succeeded'
    errorCode: string
    count: number
  }>[]
  latency: Readonly<{
    queueWait: DiagnosticLatencySummary
    submit: DiagnosticLatencySummary
    provider: DiagnosticLatencySummary
    materialization: DiagnosticLatencySummary
    databaseQuery: DiagnosticLatencySummary
  }>
  reliability: Readonly<{ retryCount: number; rateLimitCount: number; circuitOpenCount: number }>
  recovery: Readonly<{ scannedCount: number; resumedCount: number; unknownOutcomeCount: number }>
  events: Readonly<{ gapCount: number; resyncCount: number }>
  artifacts: Readonly<{ previewFailureCount: number; localMissingCount: number }>
  registry: Readonly<{
    current: Readonly<{
      activeCount: number
      queuedCount: number
      runningCount: number
      orphanCount: number
      oldestAgeMs: number
      oldestQueuedWaitMs: number
      maximumObservedQueueWaitMs: number
    }>
    highWater: Readonly<{ activeCount: number; queuedCount: number; runningCount: number; orphanCount: number }>
  }>
  process: Readonly<{ heapUsedBytes: number; rssBytes: number }>
}>

export type DiagnosticSnapshot = Readonly<{
  capturedAt: string
  application: Readonly<{ name: 'HoodMagic'; version: string; packaged: boolean }>
  system: Readonly<{ platform: string; release: string; arch: string }>
  versions: Readonly<{
    dataSchema: number
    workflowContract: number
    providerContract: string
    catalogFingerprint: string
    diagnosticsFormat: 'hoodmagic-diagnostics-v1'
  }>
  storage: Readonly<{
    generationMode: 'legacy' | 'rollback_read_only' | 'sqlite'
    writable: boolean
    integrity: 'ok' | 'failed' | 'unavailable'
    lastCheckedAt?: string
    freeBytes?: number
  }>
  runtime: Readonly<{ recovery: 'completed' | 'not_started' | 'failed'; circuit: 'not_exposed' }>
  metrics: DiagnosticRuntimeMetrics
  providers: readonly DiagnosticProviderStatus[]
  crashMarker: Readonly<{
    present: boolean
    occurredAt?: string
    processType?: 'main' | 'renderer'
    kind?: string
  }>
  privacy: Readonly<{
    promptsIncludedByDefault: false
    mediaIncludedByDefault: false
    secretsIncluded: false
  }>
}>

export type DiagnosticExportResult =
  | Readonly<{ cancelled: true }>
  | Readonly<{
      cancelled: false
      path: string
      includedFiles: number
      excludedFiles: number
      findings: 0
    }>

export type RendererCrashReport = Readonly<{
  kind: 'renderer_error_boundary' | 'unhandled_rejection' | 'window_error'
  component: string
  message: string
  stack?: string
}>

export type DiagnosticsIpcApi = Readonly<{
  getDiagnosticSnapshot: () => Promise<DiagnosticSnapshot>
  exportDiagnosticBundle: () => Promise<DiagnosticExportResult>
  reportRendererCrash: (report: RendererCrashReport) => Promise<void>
}>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const bounded = (value: unknown, max: number, name: string): string => {
  if (typeof value !== 'string') throw new TypeError(`${name} must be a string.`)
  const normalized = value.trim()
  if (!normalized || normalized.length > max) throw new TypeError(`${name} is invalid.`)
  return normalized
}

export const parseRendererCrashReport = (value: unknown): RendererCrashReport => {
  if (!isRecord(value)) throw new TypeError('Renderer crash report must be an object.')
  const keys = Object.keys(value).sort()
  const allowed = ['component', 'kind', 'message', 'stack']
  if (keys.some((key) => !allowed.includes(key))) throw new TypeError('Renderer crash report contains unknown fields.')
  if (!['renderer_error_boundary', 'unhandled_rejection', 'window_error'].includes(String(value.kind))) {
    throw new TypeError('Renderer crash kind is invalid.')
  }
  const stack = value.stack === undefined ? undefined : bounded(value.stack, 16_384, 'stack')
  return Object.freeze({
    kind: value.kind as RendererCrashReport['kind'],
    component: bounded(value.component, 96, 'component'),
    message: bounded(value.message, 2_048, 'message'),
    ...(stack ? { stack } : {}),
  })
}
