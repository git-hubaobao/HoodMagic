import { appendFile, chmod, mkdir, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'

export type RollingJsonlLogWriterOptions = Readonly<{
  directory: string
  baseName?: string
  maxFileBytes?: number
  maxTotalBytes?: number
  maxFiles?: number
  retentionDays?: number
  now?: () => Date
}>

type LogFile = Readonly<{ name: string; path: string; bytes: number; modifiedMs: number }>

const ONE_DAY_MS = 86_400_000
const FILE_PATTERN = /^(?<base>[a-zA-Z0-9_-]+)-(?<date>\d{4}-\d{2}-\d{2})\.(?<sequence>\d{3})\.jsonl$/u

const positiveInteger = (value: number, name: string): number => {
  if (!Number.isSafeInteger(value) || value <= 0) throw new TypeError(`${name} must be a positive integer.`)
  return value
}

export class RollingJsonlLogWriter {
  readonly #directory: string
  readonly #baseName: string
  readonly #maxFileBytes: number
  readonly #maxTotalBytes: number
  readonly #maxFiles: number
  readonly #retentionDays: number
  readonly #now: () => Date
  #tail: Promise<void> = Promise.resolve()

  constructor(options: RollingJsonlLogWriterOptions) {
    this.#directory = options.directory
    this.#baseName = options.baseName ?? 'hoodmagic'
    if (!/^[a-zA-Z0-9_-]+$/u.test(this.#baseName)) throw new TypeError('Log baseName contains unsafe characters.')
    this.#maxFileBytes = positiveInteger(options.maxFileBytes ?? 10 * 1_024 * 1_024, 'maxFileBytes')
    this.#maxTotalBytes = positiveInteger(options.maxTotalBytes ?? 100 * 1_024 * 1_024, 'maxTotalBytes')
    this.#maxFiles = positiveInteger(options.maxFiles ?? 32, 'maxFiles')
    this.#retentionDays = positiveInteger(options.retentionDays ?? 7, 'retentionDays')
    if (this.#maxTotalBytes < this.#maxFileBytes) {
      throw new TypeError('maxTotalBytes must be greater than or equal to maxFileBytes.')
    }
    this.#now = options.now ?? (() => new Date())
  }

  append(line: string): Promise<void> {
    const bytes = Buffer.byteLength(line)
    if (!line.endsWith('\n')) return Promise.reject(new TypeError('A JSONL record must end with a newline.'))
    if (bytes > this.#maxFileBytes) {
      return Promise.reject(new RangeError(`Log record exceeds the ${this.#maxFileBytes} byte file limit.`))
    }
    const write = this.#tail.then(() => this.#append(line, bytes))
    this.#tail = write.catch(() => undefined)
    return write
  }

  async flush(): Promise<void> {
    await this.#tail
  }

  async #append(line: string, bytes: number): Promise<void> {
    await mkdir(this.#directory, { recursive: true, mode: 0o700 })
    await chmod(this.#directory, 0o700)
    const now = this.#now()
    const files = await this.#listFiles()
    const current = this.#selectCurrent(files, now, bytes)
    await appendFile(current, line, { encoding: 'utf8', mode: 0o600 })
    await chmod(current, 0o600)
    await this.#enforceRetention(now, current)
  }

  #selectCurrent(files: readonly LogFile[], now: Date, incomingBytes: number): string {
    const date = now.toISOString().slice(0, 10)
    const candidates = files
      .filter((file) => file.name.startsWith(`${this.#baseName}-${date}.`))
      .sort((left, right) => left.name.localeCompare(right.name))
    const latest = candidates.at(-1)
    if (latest && latest.bytes + incomingBytes <= this.#maxFileBytes) return latest.path
    const sequence = latest ? Number(FILE_PATTERN.exec(latest.name)?.groups?.sequence ?? -1) + 1 : 0
    if (sequence > 999) throw new RangeError('Daily log rotation sequence exhausted.')
    return join(this.#directory, `${this.#baseName}-${date}.${String(sequence).padStart(3, '0')}.jsonl`)
  }

  async #listFiles(): Promise<readonly LogFile[]> {
    const entries = await readdir(this.#directory, { withFileTypes: true })
    const files: LogFile[] = []
    for (const entry of entries) {
      if (!entry.isFile() || !FILE_PATTERN.test(entry.name) || !entry.name.startsWith(`${this.#baseName}-`)) continue
      const path = join(this.#directory, entry.name)
      const info = await stat(path)
      files.push({ name: entry.name, path, bytes: info.size, modifiedMs: info.mtimeMs })
    }
    return files
  }

  async #enforceRetention(now: Date, currentPath: string): Promise<void> {
    const cutoff = now.valueOf() - this.#retentionDays * ONE_DAY_MS
    let files = [...(await this.#listFiles())].sort(
      (left, right) => left.modifiedMs - right.modifiedMs || left.name.localeCompare(right.name),
    )
    for (const file of files) {
      const date = FILE_PATTERN.exec(file.name)?.groups?.date
      const fileDate = date ? Date.parse(`${date}T00:00:00.000Z`) : Number.NaN
      if (file.path !== currentPath && (!Number.isFinite(fileDate) || fileDate < cutoff)) {
        await rm(file.path, { force: true })
      }
    }
    files = [...(await this.#listFiles())].sort(
      (left, right) => left.modifiedMs - right.modifiedMs || left.name.localeCompare(right.name),
    )
    let totalBytes = files.reduce((sum, file) => sum + file.bytes, 0)
    while (files.length > this.#maxFiles || totalBytes > this.#maxTotalBytes) {
      const removableIndex = files.findIndex((file) => file.path !== currentPath)
      if (removableIndex < 0) break
      const [removed] = files.splice(removableIndex, 1)
      if (!removed) break
      await rm(removed.path, { force: true })
      totalBytes -= removed.bytes
    }
  }
}
