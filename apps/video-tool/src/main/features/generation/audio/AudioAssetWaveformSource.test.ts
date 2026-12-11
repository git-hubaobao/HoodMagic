import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createAudioAssetWaveformSource } from './AudioAssetWaveformSource'
import { AudioWaveformService } from './AudioWaveformService'

const fixtureRoot = fileURLToPath(new URL('../../../../../../../tmp/audio-waveform-tests/', import.meta.url))
const wav = (frequency = 440): Buffer => {
  const pcm = 16000, bytes = Buffer.alloc(44 + pcm)
  bytes.write('RIFF', 0); bytes.writeUInt32LE(36 + pcm, 4); bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(8000, 24); bytes.writeUInt32LE(16000, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36); bytes.writeUInt32LE(pcm, 40)
  for (let index = 0; index < 8000; index++) bytes.writeInt16LE(Math.round(Math.sin(index * frequency * Math.PI * 2 / 8000) * 16000), 44 + index * 2)
  return bytes
}

describe('Main-owned asset waveforms', () => {
  it('decodes real local originals with shared waveform limits and detects original replacement', async () => {
    await mkdir(fixtureRoot, { recursive: true })
    const directory = await mkdtemp(join(fixtureRoot, 'original-'))
    try {
      const filePath = join(directory, 'original.wav'), bytes = wav()
      await writeFile(filePath, bytes)
      let contentHash = createHash('sha256').update(bytes).digest('hex')
      const source = createAudioAssetWaveformSource(async id => id === 'asset-1' ? { mediaKind: 'audio', filePath, mimeType: 'audio/wav', sizeBytes: bytes.length, contentHash } : undefined)
      const original = await source('asset-1')
      expect(original?.contentHash).toBe(contentHash)
      const result = await new AudioWaveformService().get(original!)
      expect(result.status).toBe('ready')
      if (result.status !== 'ready') throw new Error('Expected the bundled decoder to read the local WAV.')
      expect(result.duration).toBeCloseTo(1, 1)
      expect(result.peaks).toHaveLength(512)
      expect(result.peaks.every(peak => peak > 0 && peak <= 1)).toBe(true)
      expect(await source('unknown')).toBeUndefined()
      const replacement = wav(880)
      await writeFile(filePath, replacement)
      expect(await source('asset-1')).toBeUndefined()
      contentHash = createHash('sha256').update(replacement).digest('hex')
      expect((await source('asset-1'))?.contentHash).toBe(contentHash)
    } finally { await rm(directory, { recursive: true, force: true }) }
  })

  it('rejects wrong media, changed size, invalid hashes and resolver failures without exposing paths', async () => {
    await mkdir(fixtureRoot, { recursive: true })
    const directory = await mkdtemp(join(fixtureRoot, 'invalid-'))
    try {
      const filePath = join(directory, 'original.wav'), bytes = wav()
      await writeFile(filePath, bytes)
      for (const facts of [
        { mediaKind: 'image' as const }, { sizeBytes: bytes.length + 1 }, { contentHash: 'invalid' }, { mimeType: 'image/png' },
      ]) {
        const resolve = createAudioAssetWaveformSource(async () => ({ mediaKind: 'audio', filePath, mimeType: 'audio/wav', ...facts }))
        expect(await resolve('asset-1')).toBeUndefined()
      }
      expect(await createAudioAssetWaveformSource(async () => { throw new Error(filePath) })('asset-1')).toBeUndefined()
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})
