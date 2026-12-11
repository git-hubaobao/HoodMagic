import { Image2AdapterError } from './types'

export type ImageSseEvent = Readonly<{ event?: string; data: Record<string, unknown> }>

export const imageStreamProtocolError = (
  message = 'Image stream protocol validation failed; upstream acceptance is unknown.',
): Image2AdapterError => new Image2AdapterError({ code: 'image2_protocol_error', message, retryHint: 'manual_retry' })

/** Incremental, fatal UTF-8 SSE framing. Never dispatches an unterminated event at EOF. */
export class BoundedImageSseDecoder {
  private readonly decoder = new TextDecoder('utf-8', { fatal: true })
  private lineParts: string[] = []
  private eventName: string | undefined
  private data: string[] = []
  private eventBytes = 0
  private eventCount = 0
  private skipLf = false
  private aborted = false

  abort(): void {
    this.aborted = true
    this.lineParts = []
    this.data = []
  }

  constructor(
    private readonly onEvent: (event: ImageSseEvent) => Promise<void>,
    private readonly maxEventBytes = 32 * 1024 * 1024,
    private readonly maxEvents = 64,
  ) {
    if (
      !Number.isSafeInteger(maxEventBytes) ||
      maxEventBytes < 1 ||
      !Number.isSafeInteger(maxEvents) ||
      maxEvents < 1
    ) {
      throw imageStreamProtocolError('Image stream limits must be positive integers.')
    }
  }

  async write(chunk: Uint8Array): Promise<void> {
    if (this.aborted) throw imageStreamProtocolError()
    let offset = 0
    while (offset < chunk.byteLength) {
      if (this.aborted) throw imageStreamProtocolError()
      if (this.skipLf) {
        this.skipLf = false
        if (chunk[offset] === 10) {
          offset += 1
          continue
        }
      }
      const cr = chunk.indexOf(13, offset)
      const lf = chunk.indexOf(10, offset)
      const end = cr < 0 ? lf : lf < 0 ? cr : Math.min(cr, lf)
      const hasNewline = end >= 0
      const boundary = hasNewline ? end : chunk.byteLength
      // Reserve both CRLF bytes at CR, including across chunks (conservative for bare CR).
      this.eventBytes += boundary - offset + (hasNewline ? (chunk[boundary] === 13 ? 2 : 1) : 0)
      if (this.eventBytes > this.maxEventBytes)
        throw imageStreamProtocolError('Image stream event exceeded its byte limit; upstream acceptance is unknown.')
      try {
        const decoded = this.decoder.decode(chunk.subarray(offset, boundary), { stream: !hasNewline })
        if (decoded) this.lineParts.push(decoded)
      } catch {
        throw imageStreamProtocolError()
      }
      offset = boundary + (hasNewline ? 1 : 0)
      if (hasNewline) {
        this.skipLf = chunk[boundary] === 13
        const line = this.lineParts.join('')
        this.lineParts = []
        await this.consumeLine(line)
      }
    }
  }

  private async consumeLine(line: string): Promise<void> {
    if (line === '') {
      if (this.data.length) {
        if (++this.eventCount > this.maxEvents)
          throw imageStreamProtocolError('Image stream exceeded its event limit; upstream acceptance is unknown.')
        let value: unknown
        try {
          value = JSON.parse(this.data.join('\n'))
        } catch {
          throw imageStreamProtocolError()
        }
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw imageStreamProtocolError()
        await this.onEvent({
          ...(this.eventName !== undefined ? { event: this.eventName } : {}),
          data: value as Record<string, unknown>,
        })
        if (this.aborted) throw imageStreamProtocolError()
      } else if (this.eventName !== undefined) {
        throw imageStreamProtocolError()
      }
      this.eventName = undefined
      this.data = []
      this.eventBytes = 0
      return
    }
    if (line.startsWith(':')) return
    const colon = line.indexOf(':')
    const field = colon < 0 ? line : line.slice(0, colon)
    const rawValue = colon < 0 ? '' : line.slice(colon + 1)
    const value = rawValue.startsWith(' ') ? rawValue.slice(1) : rawValue
    if (field === 'data') this.data.push(value)
    else if (field === 'event') {
      if (this.eventName !== undefined || !/^[a-z_.]{1,100}$/u.test(value)) throw imageStreamProtocolError()
      this.eventName = value
    } else if (field !== 'id' && field !== 'retry') throw imageStreamProtocolError()
  }

  finish(): void {
    try {
      if (this.decoder.decode()) throw imageStreamProtocolError()
    } catch {
      throw imageStreamProtocolError()
    }
    if (this.lineParts.length || this.data.length || this.eventName !== undefined)
      throw imageStreamProtocolError('Image stream ended in an incomplete event; upstream acceptance is unknown.')
  }
}
