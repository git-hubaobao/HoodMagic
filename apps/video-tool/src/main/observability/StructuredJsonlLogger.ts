import { RollingJsonlLogWriter, type RollingJsonlLogWriterOptions } from './RollingJsonlLogWriter'
import { createLogRecord, type LogRecord, type LogRecordInput, serializeLogRecord } from './StructuredLogRecord'

export type StructuredJsonlLoggerOptions = RollingJsonlLogWriterOptions & Readonly<{ clock?: () => string }>

export class StructuredJsonlLogger {
  readonly #writer: RollingJsonlLogWriter
  readonly #clock: () => string

  constructor(options: StructuredJsonlLoggerOptions) {
    this.#writer = new RollingJsonlLogWriter(options)
    this.#clock = options.clock ?? (() => new Date().toISOString())
  }

  async write(input: LogRecordInput): Promise<LogRecord> {
    const record = createLogRecord(input, this.#clock())
    await this.#writer.append(serializeLogRecord(record))
    return record
  }

  flush(): Promise<void> {
    return this.#writer.flush()
  }
}
