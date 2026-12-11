import type { AudioFormat } from '@hoodmagic/image-core'
import { describe, expect, it } from 'vitest'

import { AudioBinaryValidator, type AudioBinaryValidatorInput } from './AudioBinaryValidator'

const validate = (bytes: Uint8Array, input: Omit<AudioBinaryValidatorInput, 'correlationId'>) => {
  const validator = new AudioBinaryValidator({
    ...input,
    correlationId: 'audio-validator-test',
  })
  const midpoint = Math.max(1, Math.floor(bytes.byteLength / 2))
  validator.update(bytes.subarray(0, midpoint))
  if (midpoint < bytes.byteLength) validator.update(bytes.subarray(midpoint))
  return validator.finish()
}

const wavFixture = (): Buffer => {
  const dataBytes = 16
  const bytes = Buffer.alloc(44 + dataBytes)
  bytes.write('RIFF', 0, 'ascii')
  bytes.writeUInt32LE(bytes.byteLength - 8, 4)
  bytes.write('WAVE', 8, 'ascii')
  bytes.write('fmt ', 12, 'ascii')
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(8_000, 24)
  bytes.writeUInt32LE(16_000, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36, 'ascii')
  bytes.writeUInt32LE(dataBytes, 40)
  return bytes
}

const flacFixture = (): Buffer => {
  const bytes = Buffer.alloc(42)
  bytes.write('fLaC', 0, 'ascii')
  bytes[4] = 0x80
  bytes.writeUIntBE(34, 5, 3)
  bytes.writeUInt16BE(4_096, 8)
  bytes.writeUInt16BE(4_096, 10)
  const sampleRate = 48_000n
  const channelsMinusOne = 1n
  const bitsMinusOne = 15n
  const totalSamples = 96_000n
  let packed = (sampleRate << 44n) | (channelsMinusOne << 41n) | (bitsMinusOne << 36n) | totalSamples
  for (let offset = 25; offset >= 18; offset -= 1) {
    bytes[offset] = Number(packed & 0xffn)
    packed >>= 8n
  }
  return bytes
}

const opusFixture = (): Buffer => {
  const bytes = Buffer.alloc(47)
  bytes.write('OggS', 0, 'ascii')
  bytes[4] = 0
  bytes[26] = 1
  bytes[27] = 19
  bytes.write('OpusHead', 28, 'ascii')
  bytes[36] = 1
  bytes[37] = 2
  bytes.writeUInt32LE(48_000, 40)
  return bytes
}

describe('AudioBinaryValidator', () => {
  it.each([
    {
      format: 'mp3',
      contentType: 'audio/mpeg',
      bytes: Buffer.from([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0xfb, 0x90, 0x64]),
      expected: { format: 'mp3', mimeType: 'audio/mpeg' },
    },
    {
      format: 'wav',
      contentType: 'audio/wav; codecs=1',
      bytes: wavFixture(),
      expected: {
        format: 'wav',
        mimeType: 'audio/wav',
        sampleRate: 8_000,
        channels: 1,
        bitDepth: 16,
        bitRate: 128_000,
        durationMs: 1,
      },
    },
    {
      format: 'aac',
      contentType: 'audio/aac',
      bytes: Buffer.from([0xff, 0xf1, 0x50, 0x80, 0x00, 0x1f, 0xfc]),
      expected: { format: 'aac', mimeType: 'audio/aac', sampleRate: 44_100, channels: 2 },
    },
    {
      format: 'flac',
      contentType: 'audio/flac',
      bytes: flacFixture(),
      expected: {
        format: 'flac',
        mimeType: 'audio/flac',
        sampleRate: 48_000,
        channels: 2,
        bitDepth: 16,
        durationMs: 2_000,
      },
    },
    {
      format: 'opus',
      contentType: 'audio/ogg',
      bytes: opusFixture(),
      expected: { format: 'opus', mimeType: 'audio/ogg', sampleRate: 48_000, channels: 2 },
    },
    {
      format: 'pcm',
      contentType: 'audio/L16',
      bytes: Buffer.alloc(32),
      pcm: { sampleRate: 8_000, channels: 1, bitDepth: 16 },
      expected: {
        format: 'pcm',
        mimeType: 'audio/L16',
        sampleRate: 8_000,
        channels: 1,
        bitDepth: 16,
        bitRate: 128_000,
        durationMs: 2,
      },
    },
  ] satisfies ReadonlyArray<{
    format: AudioFormat
    contentType: string
    bytes: Uint8Array
    pcm?: { sampleRate: number; channels: number; bitDepth: 16 }
    expected: Record<string, unknown>
  }>)('validates a strict $format stream', ({ format, contentType, bytes, pcm, expected }) => {
    expect(
      validate(bytes, {
        format,
        contentType,
        ...(pcm ? { pcm } : {}),
      }),
    ).toEqual(expected)
  })

  it.each([
    ['mp3', 'audio/mpeg', Buffer.from('{"error":"not audio"}'), 'audio.mp3_header_invalid'],
    ['wav', 'audio/wav', Buffer.from('RIFF invalid'), 'audio.wav_header_invalid'],
    ['aac', 'audio/aac', Buffer.alloc(8), 'audio.aac_header_invalid'],
    ['flac', 'audio/flac', Buffer.from('fLaC invalid'), 'audio.flac_streaminfo_invalid'],
    ['opus', 'audio/ogg', Buffer.from('OggS invalid'), 'audio.opus_header_invalid'],
  ] as const)('rejects invalid %s magic/header', (format, contentType, bytes, messageKey) => {
    expect(() => validate(bytes, { format, contentType })).toThrow(
      expect.objectContaining({ messageKey, code: 'PROVIDER_PROTOCOL_ERROR' }),
    )
  })

  it('rejects a format/content-type mismatch before accepting bytes', () => {
    expect(
      () =>
        new AudioBinaryValidator({
          format: 'mp3',
          contentType: 'image/png',
          correlationId: 'audio-validator-test',
        }),
    ).toThrow(expect.objectContaining({ messageKey: 'audio.content_type_invalid' }))
  })

  it('requires explicit PCM metadata and frame-aligned non-empty bytes', () => {
    expect(() =>
      validate(Buffer.alloc(4), {
        format: 'pcm',
        contentType: 'audio/pcm',
      }),
    ).toThrow(expect.objectContaining({ messageKey: 'audio.pcm_metadata_invalid' }))
    expect(() =>
      validate(Buffer.alloc(3), {
        format: 'pcm',
        contentType: 'audio/L16',
        pcm: { sampleRate: 48_000, channels: 2, bitDepth: 16 },
      }),
    ).toThrow(expect.objectContaining({ messageKey: 'audio.pcm_size_invalid' }))
  })

  it('rejects a WAV whose declared RIFF size does not match the stream', () => {
    const wav = wavFixture()
    wav.writeUInt32LE(36, 4)
    expect(() =>
      validate(wav, {
        format: 'wav',
        contentType: 'audio/wav',
      }),
    ).toThrow(expect.objectContaining({ messageKey: 'audio.wav_size_invalid' }))
  })

  it('rejects empty chunks and empty responses', () => {
    const validator = new AudioBinaryValidator({
      format: 'mp3',
      contentType: 'audio/mpeg',
      correlationId: 'audio-validator-test',
    })
    expect(() => validator.update(new Uint8Array())).toThrow(
      expect.objectContaining({ messageKey: 'audio.chunk_invalid' }),
    )
    expect(() => validator.finish()).toThrow(expect.objectContaining({ messageKey: 'audio.empty_response' }))
  })
})
