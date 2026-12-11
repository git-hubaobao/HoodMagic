import { createHash } from 'node:crypto'
import { readdir, readFile, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { parseAudioContainerDiagnosticCode } from '@hoodmagic/generation-core'

import type {
  DiagnosticExportResult,
  DiagnosticProviderStatus,
  DiagnosticSnapshot,
  RendererCrashReport,
} from '../../shared/ipc/diagnostics'
import type { CrashMarker, CrashMarkerWriter } from './CrashMarkerWriter'
import { exportDiagnosticBundle } from './DiagnosticBundleExporter'
import { RuntimeMetrics } from './RuntimeMetrics'
import type { StructuredJsonlLogger } from './StructuredJsonlLogger'

export type DiagnosticsRuntimeStatus = Readonly<{
  generationMode: DiagnosticSnapshot['storage']['generationMode']
  writable: boolean
  integrity: DiagnosticSnapshot['storage']['integrity']
  recovery: DiagnosticSnapshot['runtime']['recovery']
  lastIntegrityCheckAt?: string
}>

export type DiagnosticsServiceOptions = Readonly<{
  application: Readonly<{ version: string; packaged: boolean }>
  system: DiagnosticSnapshot['system']
  providerContractVersion: string
  dataDirectory: string
  logsDirectory: string
  crashMarkerPath: string
  logger: StructuredJsonlLogger
  crashMarkerWriter: CrashMarkerWriter
  getRuntimeStatus: () => DiagnosticsRuntimeStatus
  getProviderStatuses: () => Promise<readonly DiagnosticProviderStatus[]>
  getAudioDiagnostics?: () => Promise<readonly unknown[]>
  runtimeMetrics?: RuntimeMetrics
  confirmExport: () => Promise<boolean>
  chooseExportPath: () => Promise<string | undefined>
  clock?: () => string
}>

const catalogFingerprint = (providers: readonly DiagnosticProviderStatus[]): string =>
  `sha256:${createHash('sha256')
    .update(
      JSON.stringify(
        providers.map(({ providerId, enabled, credentialStatus, modelCount }) => ({
          providerId,
          enabled,
          credentialStatus,
          modelCount,
        })),
      ),
    )
    .digest('hex')}`

const readCrashMarker = async (path: string): Promise<CrashMarker | undefined> => {
  try {
    const value = JSON.parse(await readFile(path, 'utf8')) as Partial<CrashMarker>
    if (
      value.format !== 'hoodmagic-crash-marker-v1' ||
      typeof value.occurredAt !== 'string' ||
      (value.processType !== 'main' && value.processType !== 'renderer') ||
      typeof value.kind !== 'string'
    ) {
      return undefined
    }
    return value as CrashMarker
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

export class DiagnosticsService {
  readonly #options: DiagnosticsServiceOptions
  readonly #clock: () => string
  readonly #runtimeMetrics: RuntimeMetrics

  constructor(options: DiagnosticsServiceOptions) {
    this.#options = options
    this.#clock = options.clock ?? (() => new Date().toISOString())
    this.#runtimeMetrics = options.runtimeMetrics ?? new RuntimeMetrics()
  }

  async getSnapshot(): Promise<DiagnosticSnapshot> {
    const capturedAt = new Date(this.#clock()).toISOString()
    const providers = [...(await this.#options.getProviderStatuses())].sort((left, right) =>
      left.providerId.localeCompare(right.providerId),
    )
    const runtime = this.#options.getRuntimeStatus()
    const crashMarker = await readCrashMarker(this.#options.crashMarkerPath)
    let freeBytes: number | undefined
    try {
      const fileSystem = await statfs(this.#options.dataDirectory, { bigint: true })
      const available = fileSystem.bavail * fileSystem.bsize
      freeBytes = available <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(available) : undefined
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    return Object.freeze({
      capturedAt,
      application: { name: 'HoodMagic' as const, ...this.#options.application },
      system: this.#options.system,
      versions: {
        dataSchema: 4,
        workflowContract: 1,
        providerContract: this.#options.providerContractVersion,
        catalogFingerprint: catalogFingerprint(providers),
        diagnosticsFormat: 'hoodmagic-diagnostics-v1' as const,
      },
      storage: {
        generationMode: runtime.generationMode,
        writable: runtime.writable,
        integrity: runtime.integrity,
        ...(runtime.lastIntegrityCheckAt ? { lastCheckedAt: runtime.lastIntegrityCheckAt } : {}),
        ...(freeBytes === undefined ? {} : { freeBytes }),
      },
      runtime: { recovery: runtime.recovery, circuit: 'not_exposed' as const },
      metrics: this.#runtimeMetrics.snapshot(),
      providers,
      crashMarker: crashMarker
        ? {
            present: true,
            occurredAt: crashMarker.occurredAt,
            processType: crashMarker.processType,
            kind: crashMarker.kind,
          }
        : { present: false },
      privacy: {
        promptsIncludedByDefault: false as const,
        mediaIncludedByDefault: false as const,
        secretsIncluded: false as const,
      },
    })
  }

  async exportBundle(): Promise<DiagnosticExportResult> {
    if (!(await this.#options.confirmExport())) return { cancelled: true }
    const targetPath = await this.#options.chooseExportPath()
    if (!targetPath) return { cancelled: true }
    const snapshot = await this.getSnapshot()
    const entries: import('./DiagnosticBundleExporter').DiagnosticExportEntry[] = [
      {
        id: 'system-snapshot',
        category: 'system',
        relativePath: 'system/snapshot.json',
        content: `${JSON.stringify(snapshot, null, 2)}\n`,
      },
      { id: 'privacy-prompts', category: 'prompt', relativePath: 'excluded/prompts.txt', content: '[EXCLUDED]\n' },
      { id: 'privacy-media', category: 'media', relativePath: 'excluded/media.txt', content: '[EXCLUDED]\n' },
      { id: 'privacy-secrets', category: 'secret', relativePath: 'excluded/secrets.txt', content: '[EXCLUDED]\n' },
    ]
    if (this.#options.getAudioDiagnostics) {
      // Rebuild the whitelist here rather than serializing run/error objects or trusting callers.
      const safeToken = (value: unknown, maximum = 128): value is string => typeof value === 'string' && value.length <= maximum && /^[A-Za-z0-9._:-]+$/u.test(value)
      const stages = new Set(['binding', 'request', 'response', 'stream', 'result_locator', 'download', 'validate_audio', 'persist'])
      const diagnostics = (await this.#options.getAudioDiagnostics()).slice(-1000).flatMap((value) => {
        if (!value || typeof value !== 'object') return []
        const item = value as Record<string, unknown>
        if (!safeToken(item.diagnosticId) || !stages.has(String(item.stage))) return []
        const providerBusinessCode = Number.isSafeInteger(item.providerBusinessCode) ? item.providerBusinessCode
          : typeof item.providerBusinessCode === 'string' && /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/u.test(item.providerBusinessCode) ? item.providerBusinessCode : undefined
        const containerCode = parseAudioContainerDiagnosticCode(item.containerCode)
        return [{ diagnosticId: item.diagnosticId, stage: item.stage,
          ...(safeToken(item.runId, 256) ? { runId: item.runId } : {}),
          ...(safeToken(item.code) ? { code: item.code } : {}),
          ...(safeToken(item.providerRequestId) ? { providerRequestId: item.providerRequestId } : {}),
          ...(providerBusinessCode !== undefined ? { providerBusinessCode } : {}),
          ...(containerCode ? { containerCode } : {}),
          ...(Number.isInteger(item.httpStatus) && Number(item.httpStatus) >= 100 && Number(item.httpStatus) <= 599 ? { httpStatus: item.httpStatus } : {}),
        }]
      })
      entries.push({ id: 'audio-generation-diagnostics', category: 'timeline', relativePath: 'audio/diagnostics.json',
        content: `${JSON.stringify(diagnostics, null, 2)}\n` })
    }
    try {
      const files = await readdir(this.#options.logsDirectory, { withFileTypes: true })
      for (const file of files.sort((left, right) => left.name.localeCompare(right.name))) {
        if (file.isFile() && /^hoodmagic-\d{4}-\d{2}-\d{2}\.\d{3}\.jsonl$/u.test(file.name)) {
          entries.push({
            id: `log-${file.name}`,
            category: 'logs',
            relativePath: `logs/${file.name}`,
            sourcePath: join(this.#options.logsDirectory, file.name),
          })
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    if (await readCrashMarker(this.#options.crashMarkerPath)) {
      entries.push({
        id: 'crash-marker',
        category: 'crash',
        relativePath: 'crash/marker.json',
        sourcePath: this.#options.crashMarkerPath,
      })
    }
    const manifest = await exportDiagnosticBundle({ targetPath, entries, createdAt: snapshot.capturedAt })
    await this.#options.logger.write({
      level: 'info',
      component: 'diagnostics',
      event: 'bundle_exported',
      fields: {
        includedFiles: manifest.included.length,
        excludedFiles: manifest.excluded.length,
        privacyFindings: manifest.scan.findings,
      },
    })
    return {
      cancelled: false,
      path: targetPath,
      includedFiles: manifest.included.length,
      excludedFiles: manifest.excluded.length,
      findings: manifest.scan.findings,
    }
  }

  async reportRendererCrash(report: RendererCrashReport): Promise<void> {
    const error = new Error(report.message)
    if (report.stack) error.stack = report.stack
    this.#options.crashMarkerWriter.write({
      processType: 'renderer',
      kind:
        report.kind === 'renderer_error_boundary'
          ? 'renderer_error_boundary'
          : report.kind === 'window_error'
            ? 'renderer_window_error'
            : 'unhandled_rejection',
      component: report.component,
      reason: error,
    })
    await this.#options.logger.write({
      level: 'error',
      component: report.component,
      event: report.kind,
      errorCode: 'renderer_crash',
      fields: { message: report.message },
    })
  }
}
