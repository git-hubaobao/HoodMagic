import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import type { DiagnosticProviderStatus } from '../../shared/ipc/diagnostics'
import { CrashMarkerWriter } from './CrashMarkerWriter'
import { DiagnosticsService, type DiagnosticsServiceOptions } from './DiagnosticsService'
import { RuntimeMetrics } from './RuntimeMetrics'

const directories: string[] = []

const temporaryDirectory = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-diagnostics-service-'))
  directories.push(directory)
  return directory
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const providers: readonly DiagnosticProviderStatus[] = [
  { providerId: 'provider-b', name: 'Provider B', enabled: false, credentialStatus: 'missing', modelCount: 1 },
  { providerId: 'provider-a', name: 'Provider A', enabled: true, credentialStatus: 'configured', modelCount: 3 },
]

const createService = async (
  overrides: Partial<DiagnosticsServiceOptions> = {},
): Promise<{
  service: DiagnosticsService
  directory: string
  logsDirectory: string
  crashMarkerPath: string
  targetPath: string
  logWrite: ReturnType<typeof vi.fn>
  confirmExport: ReturnType<typeof vi.fn>
  chooseExportPath: ReturnType<typeof vi.fn>
}> => {
  const directory = await temporaryDirectory()
  const logsDirectory = join(directory, 'diagnostics', 'logs')
  const crashMarkerPath = join(directory, 'diagnostics', 'crash-marker.json')
  const targetPath = join(directory, 'exported-diagnostics')
  await mkdir(logsDirectory, { recursive: true })
  const logWrite = vi.fn(async () => undefined)
  const confirmExport = vi.fn(async () => true)
  const chooseExportPath = vi.fn(async () => targetPath)
  const options: DiagnosticsServiceOptions = {
    application: { version: '1.2.3', packaged: true },
    system: { platform: 'win32', release: '10.0.26100', arch: 'x64' },
    providerContractVersion: '2026-07-30',
    dataDirectory: directory,
    logsDirectory,
    crashMarkerPath,
    logger: { write: logWrite } as never,
    crashMarkerWriter: new CrashMarkerWriter({
      markerPath: crashMarkerPath,
      clock: () => '2026-07-30T09:00:00.000Z',
    }),
    getRuntimeStatus: () => ({
      generationMode: 'sqlite',
      writable: true,
      integrity: 'ok',
      recovery: 'completed',
      lastIntegrityCheckAt: '2026-07-30T08:59:00.000Z',
    }),
    getProviderStatuses: async () => providers,
    confirmExport,
    chooseExportPath,
    clock: () => '2026-07-30T09:00:00.000Z',
    ...overrides,
  }
  return {
    service: new DiagnosticsService(options),
    directory,
    logsDirectory,
    crashMarkerPath,
    targetPath,
    logWrite,
    confirmExport,
    chooseExportPath,
  }
}

describe('DiagnosticsService', () => {
  it('returns a deterministic metadata-only snapshot without provider credentials or endpoints', async () => {
    const first = await createService()
    const firstSnapshot = await first.service.getSnapshot()
    const second = await createService({ getProviderStatuses: async () => [...providers].reverse() })
    const secondSnapshot = await second.service.getSnapshot()

    expect(firstSnapshot.providers.map((provider) => provider.providerId)).toEqual(['provider-a', 'provider-b'])
    expect(firstSnapshot.versions.catalogFingerprint).toMatch(/^sha256:[a-f0-9]{64}$/u)
    expect(firstSnapshot.versions.catalogFingerprint).toBe(secondSnapshot.versions.catalogFingerprint)
    expect(firstSnapshot.storage).toMatchObject({
      generationMode: 'sqlite',
      writable: true,
      integrity: 'ok',
      lastCheckedAt: '2026-07-30T08:59:00.000Z',
    })
    expect(firstSnapshot.runtime).toEqual({ recovery: 'completed', circuit: 'not_exposed' })
    expect(JSON.stringify(firstSnapshot)).not.toMatch(/api.?key|base.?url|endpoint|raw-token/iu)
  })

  it('projects local-only aggregate runtime metrics without retaining sensitive event payloads', async () => {
    const runtimeMetrics = new RuntimeMetrics({
      clock: () => '2026-07-30T08:00:00.000Z',
      getMemoryUsage: () => ({ heapUsed: 1_024, rss: 2_048 }),
    })
    runtimeMetrics.recordRunTerminal({
      mediaKind: 'video',
      provider: 'https://provider.example/v1?token=secret-value',
      outcome: 'failed',
      errorCode: 'prompt=do-not-store',
    })
    runtimeMetrics.recordLatency('provider', 42)
    runtimeMetrics.recordRecovery({ scanned: 2, resumed: 1, unknownOutcome: 1 })
    runtimeMetrics.recordEventGap()
    runtimeMetrics.recordPreviewFailure()

    const harness = await createService({ runtimeMetrics })
    const snapshot = await harness.service.getSnapshot()
    const serialized = JSON.stringify(snapshot)

    expect(snapshot.metrics).toMatchObject({
      scope: 'local_only',
      terminalRuns: [{ mediaKind: 'video', provider: 'other', outcome: 'failed', errorCode: 'other', count: 1 }],
      latency: { provider: { count: 1, averageMs: 42 } },
      recovery: { scannedCount: 2, resumedCount: 1, unknownOutcomeCount: 1 },
      events: { gapCount: 1 },
      artifacts: { previewFailureCount: 1 },
      process: { heapUsedBytes: 1_024, rssBytes: 2_048 },
    })
    expect(serialized).not.toContain('provider.example')
    expect(serialized).not.toContain('secret-value')
    expect(serialized).not.toContain('do-not-store')
  })

  it('projects only crash metadata into the snapshot', async () => {
    const harness = await createService()
    new CrashMarkerWriter({
      markerPath: harness.crashMarkerPath,
      clock: () => '2026-07-30T08:58:00.000Z',
    }).write({
      processType: 'main',
      kind: 'uncaught_exception',
      component: 'electron-main',
      reason: new Error('Bearer raw-token must stay private'),
    })

    const snapshot = await harness.service.getSnapshot()

    expect(snapshot.crashMarker).toEqual({
      present: true,
      occurredAt: '2026-07-30T08:58:00.000Z',
      processType: 'main',
      kind: 'uncaught_exception',
    })
    expect(JSON.stringify(snapshot)).not.toContain('raw-token')
    expect(JSON.stringify(snapshot)).not.toContain('summary')
  })

  it('requires explicit confirmation and a selected destination', async () => {
    const chooseAfterDecline = vi.fn(async () => 'must-not-run')
    const declined = await createService({
      confirmExport: async () => false,
      chooseExportPath: chooseAfterDecline,
    })
    await expect(declined.service.exportBundle()).resolves.toEqual({ cancelled: true })
    expect(chooseAfterDecline).not.toHaveBeenCalled()

    const cancelled = await createService({ chooseExportPath: async () => undefined })
    await expect(cancelled.service.exportBundle()).resolves.toEqual({ cancelled: true })
  })

  it('exports only safe system, log, and crash metadata with hashed manifest entries', async () => {
    const harness = await createService()
    await writeFile(
      join(harness.logsDirectory, 'hoodmagic-2026-07-30.001.jsonl'),
      `${JSON.stringify({ level: 'info', event: 'startup', fields: { authorization: '[REDACTED]' } })}\n`,
      'utf8',
    )
    new CrashMarkerWriter({ markerPath: harness.crashMarkerPath }).write({
      processType: 'renderer',
      kind: 'renderer_error_boundary',
      component: 'workflow-canvas',
      reason: new Error('render failed'),
    })

    const result = await harness.service.exportBundle()
    const manifestText = await readFile(join(harness.targetPath, 'manifest.json'), 'utf8')
    const manifest = JSON.parse(manifestText) as {
      included: Array<{ relativePath: string; sha256: string }>
      excluded: Array<{ category: string; reason: string }>
      scan: { findings: number }
    }
    const snapshotText = await readFile(join(harness.targetPath, 'system', 'snapshot.json'), 'utf8')

    expect(result).toMatchObject({ cancelled: false, includedFiles: 3, excludedFiles: 3, findings: 0 })
    expect(manifest.included.map((entry) => entry.relativePath)).toEqual([
      'crash/marker.json',
      'logs/hoodmagic-2026-07-30.001.jsonl',
      'system/snapshot.json',
    ])
    expect(manifest.included.every((entry) => /^[a-f0-9]{64}$/u.test(entry.sha256))).toBe(true)
    expect(manifest.excluded).toEqual([
      { category: 'media', id: 'privacy-media', reason: 'excluded_by_default_privacy_policy' },
      { category: 'prompt', id: 'privacy-prompts', reason: 'excluded_by_default_privacy_policy' },
      { category: 'secret', id: 'privacy-secrets', reason: 'excluded_by_default_privacy_policy' },
    ])
    expect(manifest.scan.findings).toBe(0)
    expect(snapshotText).not.toMatch(/(?:prompt|negativePrompt|systemPrompt|userPrompt)\s*:/u)
    expect(snapshotText).not.toMatch(/api.?key|base.?url|endpoint|data:(?:image|video|audio)\//iu)
    expect(harness.logWrite).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'bundle_exported', fields: expect.objectContaining({ privacyFindings: 0 }) }),
    )
  })

  it('fails closed and leaves no bundle when a log contains secret material', async () => {
    const harness = await createService()
    await writeFile(
      join(harness.logsDirectory, 'hoodmagic-2026-07-30.001.jsonl'),
      '{event:provider,apiKey:sk-abcdefghijklmnop}\n',
      'utf8',
    )

    await expect(harness.service.exportBundle()).rejects.toThrow(/privacy scan rejected.*secret/iu)
    await expect(readFile(join(harness.targetPath, 'manifest.json'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    expect(harness.logWrite).not.toHaveBeenCalled()
  })

  it('keeps renderer window errors distinct in crash markers and structured events', async () => {
    const write = vi.fn()
    const harness = await createService({ crashMarkerWriter: { write } as never })

    await harness.service.reportRendererCrash({
      kind: 'window_error',
      component: 'renderer-window',
      message: 'render failed',
      stack: 'Error: render failed',
    })

    expect(write).toHaveBeenCalledWith(
      expect.objectContaining({ processType: 'renderer', kind: 'renderer_window_error', component: 'renderer-window' }),
    )
    expect(harness.logWrite).toHaveBeenCalledWith(
      expect.objectContaining({ component: 'renderer-window', event: 'window_error', errorCode: 'renderer_crash' }),
    )
    expect(JSON.stringify(harness.logWrite.mock.calls)).not.toContain('Error: render failed')
  })
})

it('exports only whitelisted audio evidence, excluding injected private fields and malformed trace IDs', async () => {
  const harness = await createService({ getAudioDiagnostics: async () => [{
    runId: 'run-audio', diagnosticId: 'audio-diagnostic', stage: 'response', code: 'audio_provider_auth_invalid',
    httpStatus: 401, providerBusinessCode: 45000000, providerRequestId: 'trace-safe', containerCode: 'audio.wav_size_invalid',
    prompt: 'private-prompt', lyrics: 'private-lyrics', credentials: { apiKey: 'private-key' },
    url: 'https://private.test/audio?signature=private', path: 'C:/private/audio.wav', rawResponse: 'private-response',
  }, { diagnosticId: 'second', stage: 'stream', providerRequestId: 'https://unsafe.test', providerBusinessCode: 'private code', containerCode: 'audio.wav_private-key' }] })
  await expect(harness.service.exportBundle()).resolves.toMatchObject({ cancelled: false, findings: 0 })
  const exported = await readFile(join(harness.targetPath, 'audio', 'diagnostics.json'), 'utf8')
  expect(JSON.parse(exported)).toEqual([
    { runId: 'run-audio', diagnosticId: 'audio-diagnostic', stage: 'response', code: 'audio_provider_auth_invalid', httpStatus: 401, providerBusinessCode: 45000000, providerRequestId: 'trace-safe', containerCode: 'audio.wav_size_invalid' },
    { diagnosticId: 'second', stage: 'stream' },
  ])
  expect(exported).not.toMatch(/private|https|lyrics|prompt|credentials|rawResponse/u)
})
