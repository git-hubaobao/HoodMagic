import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { atomicWriteJson } from '../persistence/atomicJson'

const CLEAN_SHUTDOWN_MARKER_FORMAT = 'hoodmagic-clean-shutdown-v1'
const CLEAN_SHUTDOWN_MARKER_FILE = 'clean-shutdown.json'

export type StartupRecoveryMode = 'normal' | 'strict'

type CleanShutdownMarkerRecord = Readonly<{
  format: typeof CLEAN_SHUTDOWN_MARKER_FORMAT
  state: 'clean' | 'running'
  recordedAt: string
}>

export type CleanShutdownMarkerOptions = Readonly<{
  dataDirectory: string
  now?: () => string
}>

const isCanonicalTimestamp = (value: unknown): value is string => {
  if (typeof value !== 'string') return false
  const timestamp = new Date(value)
  return !Number.isNaN(timestamp.valueOf()) && timestamp.toISOString() === value
}

const isCleanShutdownMarkerRecord = (value: unknown): value is CleanShutdownMarkerRecord => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return (
    Object.keys(record).length === 3 &&
    record.format === CLEAN_SHUTDOWN_MARKER_FORMAT &&
    (record.state === 'clean' || record.state === 'running') &&
    isCanonicalTimestamp(record.recordedAt)
  )
}

/**
 * Records whether this Main process reached an orderly shutdown. A process
 * marks itself running before it initializes runtime services, so a crash or
 * failed startup intentionally leaves the next launch in strict recovery.
 */
export class CleanShutdownMarker {
  private readonly markerPath: string
  private readonly now: () => string
  private started = false

  constructor(options: CleanShutdownMarkerOptions) {
    this.markerPath = join(options.dataDirectory, CLEAN_SHUTDOWN_MARKER_FILE)
    this.now = options.now ?? (() => new Date().toISOString())
  }

  async beginStartup(): Promise<StartupRecoveryMode> {
    const previous = await this.read()
    await this.write('running')
    this.started = true
    return previous?.state === 'clean' ? 'normal' : 'strict'
  }

  async markClean(): Promise<boolean> {
    if (!this.started) return false
    await this.write('clean')
    return true
  }

  private async read(): Promise<CleanShutdownMarkerRecord | undefined> {
    try {
      const value = JSON.parse(await readFile(this.markerPath, 'utf8')) as unknown
      return isCleanShutdownMarkerRecord(value) ? value : undefined
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      if (error instanceof SyntaxError) return undefined
      throw error
    }
  }

  private write(state: CleanShutdownMarkerRecord['state']): Promise<void> {
    const recordedAt = new Date(this.now())
    if (Number.isNaN(recordedAt.valueOf())) throw new TypeError('Clean shutdown marker clock returned an invalid date.')
    return atomicWriteJson(this.markerPath, {
      format: CLEAN_SHUTDOWN_MARKER_FORMAT,
      state,
      recordedAt: recordedAt.toISOString(),
    } satisfies CleanShutdownMarkerRecord)
  }
}
