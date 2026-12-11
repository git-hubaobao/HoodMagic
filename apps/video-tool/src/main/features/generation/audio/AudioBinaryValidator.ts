import type { AudioFormat } from '@hoodmagic/image-core'
import { ProviderTransportError } from '@hoodmagic/video-core'

const MAX_VALIDATION_PREFIX_BYTES = 1_048_576
const MAX_WAV_BYTES = 64 * 1024 * 1024

export type PcmAudioMetadata = Readonly<{
  sampleRate: number
  channels: number
  bitDepth: 8 | 16 | 24 | 32
}>

export type ValidatedAudioMetadata = Readonly<{
  format: AudioFormat
  mimeType: string
  durationMs?: number
  sampleRate?: number
  channels?: number
  bitRate?: number
  bitDepth?: number
}>

export type AudioBinaryValidatorInput = Readonly<{
  format: AudioFormat
  contentType: string | undefined
  correlationId: string
  pcm?: PcmAudioMetadata
}>

const contentTypes: Readonly<Record<AudioFormat, readonly string[]>> = Object.freeze({
  mp3: Object.freeze(['audio/mpeg', 'audio/mp3']),
  wav: Object.freeze(['audio/wav', 'audio/x-wav', 'audio/wave']),
  aac: Object.freeze(['audio/aac', 'audio/aacp', 'audio/x-aac']),
  flac: Object.freeze(['audio/flac', 'audio/x-flac']),
  opus: Object.freeze(['audio/ogg', 'audio/opus']),
  pcm: Object.freeze(['audio/pcm', 'audio/x-pcm']),
})

const canonicalMimeTypes: Readonly<Record<AudioFormat, string>> = Object.freeze({
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  aac: 'audio/aac',
  flac: 'audio/flac',
  opus: 'audio/ogg',
  pcm: 'audio/L16',
})

const protocolError = (
  correlationId: string,
  messageKey: string,
  details?: Readonly<Record<string, string | number | boolean>>,
): ProviderTransportError =>
  new ProviderTransportError({
    code: 'PROVIDER_PROTOCOL_ERROR',
    messageKey,
    retryable: false,
    correlationId,
    ...(details ? { details } : {}),
  })

const normalizeContentType = (value: string | undefined): string | undefined =>
  value?.split(';', 1)[0]?.trim().toLowerCase() || undefined

const safeDurationMs = (samples: number, sampleRate: number): number | undefined => {
  if (!Number.isSafeInteger(samples) || samples < 0 || !Number.isSafeInteger(sampleRate) || sampleRate <= 0) {
    return undefined
  }
  const duration = Math.round((samples * 1_000) / sampleRate)
  return Number.isSafeInteger(duration) && duration >= 0 ? duration : undefined
}

const byteAt = (bytes: Uint8Array, index: number, correlationId: string): number => {
  const value = bytes[index]
  if (value === undefined) {
    throw protocolError(correlationId, 'audio.header_truncated')
  }
  return value
}

const readUInt24BE = (bytes: Uint8Array, offset: number, correlationId: string): number =>
  (byteAt(bytes, offset, correlationId) << 16) |
  (byteAt(bytes, offset + 1, correlationId) << 8) |
  byteAt(bytes, offset + 2, correlationId)

const validateMp3 = (bytes: Uint8Array, totalBytes: number, correlationId: string): ValidatedAudioMetadata => {
  let offset = 0
  if (bytes.length >= 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    const flags = byteAt(bytes, 5, correlationId)
    const size0 = byteAt(bytes, 6, correlationId)
    const size1 = byteAt(bytes, 7, correlationId)
    const size2 = byteAt(bytes, 8, correlationId)
    const size3 = byteAt(bytes, 9, correlationId)
    if ((size0 | size1 | size2 | size3) >= 0x80) {
      throw protocolError(correlationId, 'audio.mp3_id3_size_invalid')
    }
    const tagSize = (size0 << 21) | (size1 << 14) | (size2 << 7) | size3
    offset = 10 + tagSize + ((flags & 0x10) === 0x10 ? 10 : 0)
  }
  if (offset + 4 > bytes.length) {
    throw protocolError(correlationId, 'audio.mp3_header_invalid', { sizeBytes: totalBytes })
  }
  const frameByte1 = byteAt(bytes, offset + 1, correlationId)
  if (bytes[offset] !== 0xff || (frameByte1 & 0xe0) !== 0xe0 || (frameByte1 & 0x06) === 0) {
    throw protocolError(correlationId, 'audio.mp3_header_invalid', { sizeBytes: totalBytes })
  }
  return { format: 'mp3', mimeType: canonicalMimeTypes.mp3 }
}

const validateWav = (bytes: Uint8Array, totalBytes: number, correlationId: string): ValidatedAudioMetadata => {
  if (
    bytes.length < 44 ||
    Buffer.from(bytes.subarray(0, 4)).toString('ascii') !== 'RIFF' ||
    Buffer.from(bytes.subarray(8, 12)).toString('ascii') !== 'WAVE'
  ) {
    throw protocolError(correlationId, 'audio.wav_header_invalid')
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const riffSize = view.getUint32(4, true)
  if (riffSize + 8 !== totalBytes) {
    throw protocolError(correlationId, 'audio.wav_size_invalid', { sizeBytes: totalBytes })
  }
  let offset = 12
  let format:
    | Readonly<{
        audioFormat: number
        channels: number
        sampleRate: number
        byteRate: number
        blockAlign: number
        bitDepth: number
      }>
    | undefined
  let dataBytes: number | undefined
  while (offset + 8 <= bytes.length) {
    const chunkId = Buffer.from(bytes.subarray(offset, offset + 4)).toString('ascii')
    const chunkSize = view.getUint32(offset + 4, true)
    const dataOffset = offset + 8
    if (dataOffset + chunkSize + (chunkSize % 2) > bytes.length) {
      throw protocolError(correlationId, 'audio.wav_size_invalid')
    }
    if (chunkId === 'fmt ') {
      if (format || chunkSize < 16) throw protocolError(correlationId, 'audio.wav_format_invalid')
      format = {
        audioFormat: view.getUint16(dataOffset, true),
        channels: view.getUint16(dataOffset + 2, true),
        sampleRate: view.getUint32(dataOffset + 4, true),
        byteRate: view.getUint32(dataOffset + 8, true),
        blockAlign: view.getUint16(dataOffset + 12, true),
        bitDepth: view.getUint16(dataOffset + 14, true),
      }
    } else if (chunkId === 'data') {
      if (dataBytes !== undefined) throw protocolError(correlationId, 'audio.wav_format_invalid')
      dataBytes = chunkSize
    }
    offset = dataOffset + chunkSize + (chunkSize % 2)
  }
  if (
    offset !== bytes.length ||
    !format ||
    (format.audioFormat !== 1 && format.audioFormat !== 3) ||
    !Number.isSafeInteger(format.channels) ||
    format.channels < 1 ||
    format.channels > 32 ||
    !Number.isSafeInteger(format.sampleRate) ||
    format.sampleRate < 1_000 ||
    format.sampleRate > 768_000 ||
    ![8, 16, 24, 32, 64].includes(format.bitDepth) ||
    (format.audioFormat === 3 && format.bitDepth !== 32 && format.bitDepth !== 64) ||
    format.blockAlign !== (format.channels * format.bitDepth) / 8 ||
    format.byteRate !== format.sampleRate * format.blockAlign ||
    dataBytes === undefined ||
    dataBytes === 0 ||
    dataBytes > totalBytes ||
    dataBytes % format.blockAlign !== 0
  ) {
    throw protocolError(correlationId, 'audio.wav_format_invalid')
  }
  const samples = Math.floor(dataBytes / format.blockAlign)
  const durationMs = safeDurationMs(samples, format.sampleRate)
  return {
    format: 'wav',
    mimeType: canonicalMimeTypes.wav,
    sampleRate: format.sampleRate,
    channels: format.channels,
    bitDepth: format.bitDepth,
    bitRate: format.byteRate * 8,
    ...(durationMs === undefined ? {} : { durationMs }),
  }
}

const validateAac = (bytes: Uint8Array, correlationId: string): ValidatedAudioMetadata => {
  if (bytes.length < 7) {
    throw protocolError(correlationId, 'audio.aac_header_invalid')
  }
  const byte1 = byteAt(bytes, 1, correlationId)
  const byte2 = byteAt(bytes, 2, correlationId)
  const byte3 = byteAt(bytes, 3, correlationId)
  if (bytes[0] !== 0xff || (byte1 & 0xf6) !== 0xf0 || (byte2 & 0x3c) >> 2 === 0x0f) {
    throw protocolError(correlationId, 'audio.aac_header_invalid')
  }
  const sampleRates = [
    96_000, 88_200, 64_000, 48_000, 44_100, 32_000, 24_000, 22_050, 16_000, 12_000, 11_025, 8_000, 7_350,
  ] as const
  const sampleRate = sampleRates[(byte2 & 0x3c) >> 2]
  const channels = ((byte2 & 0x01) << 2) | ((byte3 & 0xc0) >> 6)
  if (!sampleRate || channels < 1) throw protocolError(correlationId, 'audio.aac_header_invalid')
  return { format: 'aac', mimeType: canonicalMimeTypes.aac, sampleRate, channels }
}

const validateFlac = (bytes: Uint8Array, correlationId: string): ValidatedAudioMetadata => {
  if (
    bytes.length < 42 ||
    Buffer.from(bytes.subarray(0, 4)).toString('ascii') !== 'fLaC' ||
    (byteAt(bytes, 4, correlationId) & 0x7f) !== 0 ||
    readUInt24BE(bytes, 5, correlationId) !== 34
  ) {
    throw protocolError(correlationId, 'audio.flac_streaminfo_invalid')
  }
  let packed = 0n
  for (const byte of bytes.subarray(18, 26)) packed = (packed << 8n) | BigInt(byte)
  const sampleRate = Number((packed >> 44n) & 0xfffffn)
  const channels = Number((packed >> 41n) & 0x7n) + 1
  const bitDepth = Number((packed >> 36n) & 0x1fn) + 1
  const totalSamples = Number(packed & 0xfffffffffn)
  if (sampleRate < 1_000 || channels < 1 || channels > 8 || bitDepth < 4 || bitDepth > 32) {
    throw protocolError(correlationId, 'audio.flac_streaminfo_invalid')
  }
  const durationMs = safeDurationMs(totalSamples, sampleRate)
  return {
    format: 'flac',
    mimeType: canonicalMimeTypes.flac,
    sampleRate,
    channels,
    bitDepth,
    ...(durationMs === undefined ? {} : { durationMs }),
  }
}

const validateOpus = (bytes: Uint8Array, correlationId: string): ValidatedAudioMetadata => {
  if (
    bytes.length < 47 ||
    Buffer.from(bytes.subarray(0, 4)).toString('ascii') !== 'OggS' ||
    bytes[4] !== 0 ||
    bytes[26] === 0
  ) {
    throw protocolError(correlationId, 'audio.opus_header_invalid')
  }
  const segmentCount = byteAt(bytes, 26, correlationId)
  if (27 + segmentCount > bytes.length) throw protocolError(correlationId, 'audio.opus_header_invalid')
  const packetOffset = 27 + segmentCount
  if (
    packetOffset + 19 > bytes.length ||
    Buffer.from(bytes.subarray(packetOffset, packetOffset + 8)).toString('ascii') !== 'OpusHead' ||
    bytes[packetOffset + 8] !== 1
  ) {
    throw protocolError(correlationId, 'audio.opus_header_invalid')
  }
  const channels = byteAt(bytes, packetOffset + 9, correlationId)
  if (channels < 1 || channels > 255) throw protocolError(correlationId, 'audio.opus_header_invalid')
  return { format: 'opus', mimeType: canonicalMimeTypes.opus, sampleRate: 48_000, channels }
}

const validatePcm = (
  totalBytes: number,
  pcm: PcmAudioMetadata | undefined,
  correlationId: string,
): ValidatedAudioMetadata => {
  if (
    !pcm ||
    !Number.isSafeInteger(pcm.sampleRate) ||
    pcm.sampleRate < 1_000 ||
    pcm.sampleRate > 768_000 ||
    !Number.isSafeInteger(pcm.channels) ||
    pcm.channels < 1 ||
    pcm.channels > 32 ||
    ![8, 16, 24, 32].includes(pcm.bitDepth)
  ) {
    throw protocolError(correlationId, 'audio.pcm_metadata_invalid')
  }
  const blockAlign = (pcm.channels * pcm.bitDepth) / 8
  if (totalBytes === 0 || totalBytes % blockAlign !== 0) {
    throw protocolError(correlationId, 'audio.pcm_size_invalid', { sizeBytes: totalBytes })
  }
  const durationMs = safeDurationMs(totalBytes / blockAlign, pcm.sampleRate)
  return {
    format: 'pcm',
    mimeType: `audio/L${pcm.bitDepth}`,
    sampleRate: pcm.sampleRate,
    channels: pcm.channels,
    bitDepth: pcm.bitDepth,
    bitRate: pcm.sampleRate * blockAlign * 8,
    ...(durationMs === undefined ? {} : { durationMs }),
  }
}

export class AudioBinaryValidator {
  private readonly chunks: Uint8Array[] = []
  private prefixBytes = 0
  private totalBytes = 0

  constructor(private readonly input: AudioBinaryValidatorInput) {
    const normalized = normalizeContentType(input.contentType)
    const allowed =
      input.format === 'pcm' && input.pcm
        ? [...contentTypes.pcm, `audio/l${input.pcm.bitDepth}`]
        : contentTypes[input.format]
    if (!normalized || !allowed.includes(normalized)) {
      throw protocolError(input.correlationId, 'audio.content_type_invalid', {
        format: input.format,
        ...(normalized ? { contentType: normalized } : {}),
      })
    }
  }

  update(chunk: Uint8Array): void {
    if (!(chunk instanceof Uint8Array) || chunk.byteLength === 0) {
      throw protocolError(this.input.correlationId, 'audio.chunk_invalid')
    }
    this.totalBytes += chunk.byteLength
    // WAV chunk headers may follow a large data chunk. Inspect the complete
    // bounded container instead of silently ignoring its trailing structure.
    if (this.input.format === 'wav' && this.totalBytes > MAX_WAV_BYTES)
      throw protocolError(this.input.correlationId, 'audio.wav_size_invalid')
    const remaining = (this.input.format === 'wav' ? MAX_WAV_BYTES : MAX_VALIDATION_PREFIX_BYTES) - this.prefixBytes
    if (remaining > 0) {
      const retained = chunk.subarray(0, Math.min(remaining, chunk.byteLength)).slice()
      this.chunks.push(retained)
      this.prefixBytes += retained.byteLength
    }
  }

  finish(): ValidatedAudioMetadata {
    if (this.totalBytes === 0) {
      throw protocolError(this.input.correlationId, 'audio.empty_response')
    }
    const prefix = Buffer.concat(
      this.chunks.map((chunk) => Buffer.from(chunk)),
      this.prefixBytes,
    )
    switch (this.input.format) {
      case 'mp3':
        return validateMp3(prefix, this.totalBytes, this.input.correlationId)
      case 'wav':
        return validateWav(prefix, this.totalBytes, this.input.correlationId)
      case 'aac':
        return validateAac(prefix, this.input.correlationId)
      case 'flac':
        return validateFlac(prefix, this.input.correlationId)
      case 'opus':
        return validateOpus(prefix, this.input.correlationId)
      case 'pcm':
        return validatePcm(this.totalBytes, this.input.pcm, this.input.correlationId)
    }
  }
}
