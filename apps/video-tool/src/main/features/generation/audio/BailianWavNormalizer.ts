import { ProviderTransportError } from '@hoodmagic/video-core'

/** Exact streaming-header pair observed in the retained 2026-09-24 Qwen sample.
 * Do not treat arbitrary large, zero, or unsigned-max sizes as placeholders. */
const RIFF_PLACEHOLDER = 2_147_483_583
const DATA_PLACEHOLDER = 2_147_483_547
const MAX_BYTES = 64 * 1024 * 1024

export const normalizeBailianWav = (
  bytes: Uint8Array,
  source: Readonly<{ adapterId?: unknown; upstreamModel?: unknown }>,
  correlationId: string,
): Uint8Array => {
  // This function is called only for a completed bounded download or its durable
  // Main-private receipt. Uploaded files and other providers never enter it.
  if (source.adapterId !== 'bailian.speech-synthesizer' || source.upstreamModel !== 'qwen-audio-3.0-tts-flash')
    return bytes
  const raw = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (raw.length < 12 || raw.toString('ascii', 0, 4) !== 'RIFF' || raw.toString('ascii', 8, 12) !== 'WAVE') return bytes
  if (raw.readUInt32LE(4) !== RIFF_PLACEHOLDER) return bytes
  const reject = (): never => {
    throw new ProviderTransportError({
      code: 'PROVIDER_PROTOCOL_ERROR',
      messageKey: 'audio.wav_size_invalid',
      correlationId,
      retryable: false,
      diagnostic: { stage: 'validate_audio' },
    })
  }
  if (raw.length > MAX_BYTES) return reject()
  let offset = 12
  let hasFormat = false
  while (offset + 8 <= raw.length) {
    const id = raw.toString('ascii', offset, offset + 4)
    const size = raw.readUInt32LE(offset + 4)
    const start = offset + 8
    if (id === 'data') {
      // The observed unfinalized data chunk is terminal. Its payload has no
      // reliable delimiter; never guess a following metadata chunk or strip PCM.
      if (!hasFormat || size !== DATA_PLACEHOLDER || raw.length <= start || (raw.length - start) % 2 !== 0)
        return reject()
      const result = Buffer.from(raw)
      result.writeUInt32LE(result.length - 8, 4)
      result.writeUInt32LE(result.length - start, offset + 4)
      return result
    }
    const end = start + size + (size % 2)
    if (end > raw.length || !/^[\x20-\x7e]{4}$/u.test(id)) return reject()
    if (id === 'fmt ') {
      // Keep the evidence-derived compatibility envelope deliberately narrow:
      // PCM 16-bit mono 24 kHz, canonical fmt or WAVEFORMATEX with no extension.
      if (
        hasFormat ||
        (size !== 16 && size !== 18) ||
        raw.readUInt16LE(start) !== 1 ||
        raw.readUInt16LE(start + 2) !== 1 ||
        raw.readUInt32LE(start + 4) !== 24_000 ||
        raw.readUInt32LE(start + 8) !== 48_000 ||
        raw.readUInt16LE(start + 12) !== 2 ||
        raw.readUInt16LE(start + 14) !== 16 ||
        (size === 18 && raw.readUInt16LE(start + 16) !== 0)
      )
        return reject()
      hasFormat = true
    }
    offset = end
  }
  return reject()
}
