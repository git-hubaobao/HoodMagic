import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AudioBinaryValidator } from './AudioBinaryValidator'
import { normalizeBailianWav } from './BailianWavNormalizer'

const source = { adapterId: 'bailian.speech-synthesizer', upstreamModel: 'qwen-audio-3.0-tts-flash' }
const chunk = (id: string, payload: Buffer): Buffer => {
  const bytes = Buffer.alloc(8 + payload.length + (payload.length % 2))
  bytes.write(id)
  bytes.writeUInt32LE(payload.length, 4)
  payload.copy(bytes, 8)
  return bytes
}
const format = (): Buffer => {
  const bytes = Buffer.alloc(16)
  bytes.writeUInt16LE(1, 0)
  bytes.writeUInt16LE(1, 2)
  bytes.writeUInt32LE(24000, 4)
  bytes.writeUInt32LE(48000, 8)
  bytes.writeUInt16LE(2, 12)
  bytes.writeUInt16LE(16, 14)
  return bytes
}
const pcm = Buffer.from(Array.from({ length: 30720 }, (_, i) => (i * 19) % 256))
const container = (chunks: Buffer[], placeholder = false): Buffer => {
  const bytes = Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVE', 'binary'), ...chunks])
  bytes.writeUInt32LE(placeholder ? 2147483583 : bytes.length - 8, 4)
  return bytes
}
const fixture = (extras: Buffer[] = []): Buffer => {
  const data = chunk('data', pcm)
  data.writeUInt32LE(2147483547, 4)
  return container([chunk('fmt ', format()), ...extras, data], true)
}
const validate = (bytes: Uint8Array) => {
  const validator = new AudioBinaryValidator({ format: 'wav', contentType: 'audio/wav', correlationId: 'wav-test' })
  // Exercise arbitrary transport chunk boundaries, including odd header splits.
  for (let offset = 0; offset < bytes.length; offset += 137) validator.update(bytes.subarray(offset, offset + 137))
  return validator.finish()
}
const normalize = (bytes: Uint8Array) => normalizeBailianWav(bytes, source, 'wav-test')

describe('bounded Bailian WAV container normalization', () => {
  it('repairs the observed header pair without changing samples, metadata or repeated identity', () => {
    const bytes = fixture([chunk('JUNK', Buffer.from([1, 2, 3])), chunk('LIST', Buffer.from('INFOtest'))])
    expect(() => validate(bytes)).toThrow(expect.objectContaining({ messageKey: 'audio.wav_size_invalid' }))
    const normalized = normalize(bytes)
    expect(validate(normalized)).toMatchObject({ durationMs: 640, sampleRate: 24000, channels: 1, bitDepth: 16 })
    expect(Buffer.from(normalized).subarray(-pcm.length)).toEqual(pcm)
    expect(Buffer.from(normalized).subarray(12, normalized.length - pcm.length - 4)).toEqual(
      bytes.subarray(12, bytes.length - pcm.length - 4),
    )
    expect(normalize(normalized)).toBe(normalized)
    expect(bytes.readUInt32LE(4)).toBe(2147483583)
  })

  it('leaves a valid file and every unverified provider/model untouched', () => {
    const valid = container([chunk('fmt ', format()), chunk('data', pcm), chunk('LIST', Buffer.from('INFO'))])
    expect(normalize(valid)).toBe(valid)
    expect(validate(valid).durationMs).toBe(640)
    for (const identity of [
      { ...source, adapterId: 'minimax.speech' },
      { ...source, upstreamModel: 'qwen-audio-3.1-tts-next' },
      { ...source, upstreamModel: 'unknown' },
    ]) {
      const bytes = fixture()
      expect(normalizeBailianWav(bytes, identity, 'test')).toBe(bytes)
      expect(() => validate(bytes)).toThrow()
    }
  })

  it.each([
    [
      'arbitrary RIFF size',
      (b: Buffer) => {
        b.writeUInt32LE(b.length + 30, 4)
        return b
      },
    ],
    [
      'unsigned maximum sizes',
      (b: Buffer) => {
        b.writeUInt32LE(0xffffffff, 4)
        b.writeUInt32LE(0xffffffff, 40)
        return b
      },
    ],
    [
      'unknown data placeholder',
      (b: Buffer) => {
        b.writeUInt32LE(2147483546, 40)
        return b
      },
    ],
    [
      'non-placeholder data',
      (b: Buffer) => {
        b.writeUInt32LE(pcm.length, 40)
        return b
      },
    ],
    ['truncated PCM frame', (b: Buffer) => b.subarray(0, b.length - 1)],
    [
      'invalid alignment',
      (b: Buffer) => {
        b.writeUInt16LE(4, 32)
        return b
      },
    ],
    [
      'wrong byte rate',
      (b: Buffer) => {
        b.writeUInt32LE(24000, 28)
        return b
      },
    ],
    [
      'unverified codec',
      (b: Buffer) => {
        b.writeUInt16LE(3, 20)
        return b
      },
    ],
    [
      'unverified sample rate',
      (b: Buffer) => {
        b.writeUInt32LE(48000, 24)
        return b
      },
    ],
    [
      'missing fmt',
      (b: Buffer) => {
        b.write('JUNK', 12)
        return b
      },
    ],
    [
      'missing data',
      (b: Buffer) => {
        b.write('JUNK', 36)
        return b
      },
    ],
    [
      'oversized metadata',
      (b: Buffer) => {
        b.writeUInt32LE(0xffff, 16)
        return b
      },
    ],
  ] as const)('rejects %s through normalization plus strict validation', (_name, mutate) => {
    expect(() => validate(normalize(mutate(fixture())))).toThrow()
  })

  it('rejects duplicate fmt and truncated padding before data', () => {
    expect(() => normalize(fixture([chunk('fmt ', format())]))).toThrow()
    const malformed = chunk('JUNK', Buffer.from([1, 2, 3])).subarray(0, 11)
    expect(() => normalize(fixture([malformed]))).toThrow()
  })

  it('strictly rejects malformed finalized data chunks, duplicates and trailing garbage', () => {
    const regular = () => container([chunk('fmt ', format()), chunk('data', pcm)])
    const truncated = regular()
    truncated.writeUInt32LE(pcm.length + 2, 40)
    expect(() => validate(truncated)).toThrow()
    expect(() => validate(container([chunk('fmt ', format()), chunk('data', Buffer.alloc(3))]))).toThrow()
    expect(() => validate(container([chunk('fmt ', format()), chunk('fmt ', format()), chunk('data', pcm)]))).toThrow()
    expect(() => validate(container([chunk('fmt ', format()), chunk('data', pcm), chunk('data', pcm)]))).toThrow()
    expect(() => validate(container([chunk('fmt ', format()), chunk('data', pcm), Buffer.from([0])]))).toThrow()
    expect(() => validate(Buffer.from('<html>failed</html>'))).toThrow()
    expect(() => validate(Buffer.from('{"error":"failed"}'))).toThrow()
  })

  it('validates trailing chunks after a data payload larger than the former prefix budget', () => {
    const bytes = container([
      chunk('fmt ', format()),
      chunk('data', Buffer.alloc(2 * 1024 * 1024)),
      chunk('LIST', Buffer.from('INFO')),
    ])
    expect(validate(bytes).sampleRate).toBe(24000)
    bytes.writeUInt32LE(1024, bytes.length - 8)
    expect(() => validate(bytes)).toThrow()
  })

  it('reuses the retained real sample offline when available and records byte-identical PCM', async () => {
    const root = resolve(process.cwd(), '../..')
    const original = await readFile(
      resolve(root, 'output/audio-mode-consolidation-20260924/live-wav-container-evidence.wav'),
    ).catch(() => undefined)
    if (!original) return // The redistributable regression above uses synthetic samples.
    expect(() => validate(original)).toThrow()
    const normalized = normalize(original)
    const metadata = validate(normalized)
    const ffmpeg = createRequire(import.meta.url).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
    const decode = (audio: Uint8Array) =>
      execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-f', 's16le', 'pipe:1'], {
        input: audio,
        maxBuffer: 1024 * 1024,
        windowsHide: true,
      })
    expect(decode(normalized)).toEqual(decode(original))
    expect(Buffer.from(normalized).subarray(44)).toEqual(original.subarray(44))
    expect(normalize(normalized)).toBe(normalized)
    const directory = resolve(root, 'output/audio-speech-music-optimization')
    await mkdir(directory, { recursive: true })
    await writeFile(resolve(directory, 'bailian-normalized-production.wav'), normalized)
    await writeFile(
      resolve(directory, 'wav-normalization-evidence.json'),
      JSON.stringify(
        {
          status: 'Passed',
          liveRequests: 0,
          source: 'retained actual qwen-audio-3.0-tts-flash sample',
          pcmByteIdentical: true,
          decodedPcmByteIdentical: true,
          originalBytes: original.length,
          normalizedBytes: normalized.length,
          normalizedSha256: createHash('sha256').update(normalized).digest('hex'),
          metadata,
          policy:
            'Exact observed placeholder pair and PCM format; completed Main download or durable result receipt only',
        },
        null,
        2,
      ),
    )
  })
})
