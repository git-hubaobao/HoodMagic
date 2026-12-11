import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { assertVideoInputMediaFacts, inspectMp4Video, inspectVideoInputFile } from './VideoInputMediaFacts'

const box = (name: string, payload: Buffer) => {
  const header = Buffer.alloc(8)
  header.writeUInt32BE(payload.length + 8)
  header.write(name, 4)
  return Buffer.concat([header, payload])
}
const videoContainer = () => {
  const tkhd = Buffer.alloc(84)
  tkhd.writeUInt32BE(1280 * 65536, 76)
  tkhd.writeUInt32BE(720 * 65536, 80)
  const mdhd = Buffer.alloc(24)
  mdhd.writeUInt32BE(24000, 12)
  mdhd.writeUInt32BE(120000, 16)
  const hdlr = Buffer.alloc(20)
  hdlr.write('vide', 8)
  const stts = Buffer.alloc(16)
  stts.writeUInt32BE(1, 4)
  stts.writeUInt32BE(120, 8)
  stts.writeUInt32BE(1000, 12)
  const stsdHead = Buffer.alloc(8)
  stsdHead.writeUInt32BE(1, 4)
  return Buffer.concat([
    box('ftyp', Buffer.from('isom0000')),
    box(
      'moov',
      box(
        'trak',
        Buffer.concat([
          box('tkhd', tkhd),
          box(
            'mdia',
            Buffer.concat([
              box('mdhd', mdhd),
              box('hdlr', hdlr),
              box(
                'minf',
                box(
                  'stbl',
                  Buffer.concat([
                    box('stsd', Buffer.concat([stsdHead, box('avc1', Buffer.alloc(78))])),
                    box('stts', stts),
                  ]),
                ),
              ),
            ]),
          ),
        ]),
      ),
    ),
  ])
}
describe('Main video input metadata', () => {
  it('reads real sample counts and audio presence for H3 regeneration constraints', () => {
    const silent = videoContainer()
    expect(inspectMp4Video(silent)).toMatchObject({frameCount:120,hasAudio:false})
    const audioHandler = Buffer.alloc(20); audioHandler.write('soun',8)
    const audioHeader = Buffer.alloc(8); audioHeader.writeUInt32BE(1,4)
    const audioTrack = box('trak',box('mdia',Buffer.concat([
      box('hdlr',audioHandler),box('minf',box('stbl',box('stsd',Buffer.concat([audioHeader,box('mp4a',Buffer.alloc(28))]))))
    ])))
    const ftypLength = silent.readUInt32BE(0)
    const withAudio = Buffer.concat([silent.subarray(0,ftypLength),box('moov',Buffer.concat([silent.subarray(ftypLength+8),audioTrack]))])
    expect(inspectMp4Video(withAudio)).toMatchObject({frameCount:120,hasAudio:true,audioCodec:'mp4a'})
  })
  it.each([90, 270])('preserves track dimensions and projects %s degree rotated display dimensions', (rotation) => {
    const bytes = videoContainer()
    const matrixStart = bytes.indexOf('tkhd') + 4 + 40
    bytes.writeInt32BE(rotation === 90 ? 65536 : -65536, matrixStart + 4)
    bytes.writeInt32BE(rotation === 90 ? -65536 : 65536, matrixStart + 12)
    expect(inspectMp4Video(bytes)).toMatchObject({ width: 1280, height: 720, displayWidth: 720, displayHeight: 1280 })
  })
  it('reads video dimensions, codec, timing from ISO tracks and rejects malformed containers', () => {
    const facts = inspectMp4Video(videoContainer())
    expect(facts).toMatchObject({ width: 1280, height: 720, durationSeconds: 5, framesPerSecond: 24, codec: 'avc1' })
    expect(() => assertVideoInputMediaFacts(facts, 'video')).not.toThrow()
    for (const change of [
      { framesPerSecond: 23 },
      { width: 200 },
      { width: 6000, height: 4000 },
      { codec: 'vp09' },
      { durationSeconds: 16 },
      { sizeBytes: 201 * 1024 * 1024 },
    ]) {
      expect(() => assertVideoInputMediaFacts({ ...facts, ...change }, 'video')).toThrow()
    }
    expect(() => inspectMp4Video(Buffer.from('not-a-video'))).toThrow()
    expect(() => inspectMp4Video(videoContainer().subarray(0, 42))).toThrow()
  })
  it('measures actual local image and WAV bytes and rejects unknown or out-of-contract media', async () => {
    const root = join(process.cwd(), '..', '..', 'tmp', 'video-input-metadata')
    await mkdir(root, { recursive: true })
    const dir = await mkdtemp(join(root, 'case-'))
    try {
      const image = join(dir, 'image.png')
      await sharp({ create: { width: 640, height: 640, channels: 3, background: '#44aacc' } })
        .png()
        .toFile(image)
      const facts = await inspectVideoInputFile(image, 'Image')
      expect(facts).toMatchObject({ width: 640, height: 640, mimeType: 'image/png' })
      expect(() => assertVideoInputMediaFacts(facts, 'image')).not.toThrow()
      const wav = Buffer.alloc(44 + 16000 * 2 * 3)
      wav.write('RIFF')
      wav.writeUInt32LE(wav.length - 8, 4)
      wav.write('WAVEfmt ', 8)
      wav.writeUInt32LE(16, 16)
      wav.writeUInt16LE(1, 20)
      wav.writeUInt16LE(1, 22)
      wav.writeUInt32LE(16000, 24)
      wav.writeUInt32LE(32000, 28)
      wav.writeUInt16LE(2, 32)
      wav.writeUInt16LE(16, 34)
      wav.write('data', 36)
      wav.writeUInt32LE(wav.length - 44, 40)
      const audio = join(dir, 'audio.wav')
      await writeFile(audio, wav)
      const audioFacts = await inspectVideoInputFile(audio, 'Audio')
      expect(audioFacts.durationSeconds).toBe(3)
      expect(() => assertVideoInputMediaFacts(audioFacts, 'audio')).not.toThrow()
      expect(() => assertVideoInputMediaFacts(undefined, 'audio')).toThrow('元数据')
      expect(() => assertVideoInputMediaFacts({ ...audioFacts, durationSeconds: 1 }, 'audio')).toThrow('2–15')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
