import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, closeSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { redactSensitiveText, redactSensitiveValue } from './ObservabilityRedaction'
import type { SafeScalar } from './StructuredLogRecord'

export type CrashKind =
  | 'uncaught_exception'
  | 'unhandled_rejection'
  | 'renderer_error_boundary'
  | 'renderer_window_error'

export type CrashMarker = Readonly<{
  format: 'hoodmagic-crash-marker-v1'
  occurredAt: string
  processType: 'main' | 'renderer'
  kind: CrashKind
  component: string
  summary: Readonly<Record<string, SafeScalar>>
}>

export type CrashMarkerWriterOptions = Readonly<{
  markerPath: string
  clock?: () => string
}>

const bounded = (value: string, maxChars = 512): string => {
  const safe = redactSensitiveText(value.replace(/\s+/gu, ' ').trim())
  return safe.length <= maxChars ? safe : `${safe.slice(0, maxChars - 12)}[TRUNCATED]`
}

const hash = (value: string): string => createHash('sha256').update(value).digest('hex')

export const createSafeCrashSummary = (reason: unknown): Readonly<Record<string, SafeScalar>> => {
  if (reason instanceof Error) {
    const code = 'code' in reason && typeof reason.code === 'string' ? bounded(reason.code, 96) : undefined
    return Object.freeze({
      errorType: bounded(reason.name || 'Error', 96),
      message: bounded(reason.message || 'No error message'),
      ...(code ? { errorCode: code } : {}),
      ...(reason.stack ? { stackSha256: hash(reason.stack) } : {}),
    })
  }
  const redacted = redactSensitiveValue(reason)
  const serialized = typeof redacted === 'string' ? redacted : JSON.stringify(redacted)
  return Object.freeze({
    errorType: 'NonErrorRejection',
    message: bounded(serialized || 'Unknown rejection'),
    valueSha256: hash(serialized || 'unknown'),
  })
}

export class CrashMarkerWriter {
  readonly #markerPath: string
  readonly #clock: () => string

  constructor(options: CrashMarkerWriterOptions) {
    this.#markerPath = options.markerPath
    this.#clock = options.clock ?? (() => new Date().toISOString())
  }

  write(
    input: Readonly<{ processType: 'main' | 'renderer'; kind: CrashKind; component: string; reason: unknown }>,
  ): void {
    const occurredAt = new Date(this.#clock())
    if (Number.isNaN(occurredAt.valueOf())) throw new TypeError('Crash marker clock returned an invalid date.')
    const marker: CrashMarker = Object.freeze({
      format: 'hoodmagic-crash-marker-v1',
      occurredAt: occurredAt.toISOString(),
      processType: input.processType,
      kind: input.kind,
      component: bounded(input.component, 96),
      summary: createSafeCrashSummary(input.reason),
    })
    const directory = dirname(this.#markerPath)
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    chmodSync(directory, 0o700)
    const temporaryPath = join(directory, `.${randomUUID()}.crash.tmp`)
    let descriptor: number | undefined
    try {
      descriptor = openSync(temporaryPath, 'wx', 0o600)
      writeFileSync(descriptor, `${JSON.stringify(marker, null, 2)}\n`, 'utf8')
      fsyncSync(descriptor)
      closeSync(descriptor)
      descriptor = undefined
      chmodSync(temporaryPath, 0o600)
      renameSync(temporaryPath, this.#markerPath)
      chmodSync(this.#markerPath, 0o600)
    } catch (error) {
      if (descriptor !== undefined) closeSync(descriptor)
      rmSync(temporaryPath, { force: true })
      throw error
    }
  }
}
