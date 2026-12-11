import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { readCanonicalVideoOutputFacts } from './CanonicalTaskVideoFacts'

const box = (name: string, bytes: Buffer): Buffer => {
  const header = Buffer.alloc(8)
  header.writeUInt32BE(bytes.length + 8)
  header.write(name, 4)
  return Buffer.concat([header, bytes])
}
/** Encoded ISO track header/timing fixture, not request parameters or guessed presentation facts. */
const container = (width: number, height: number, rotated = false): Buffer => {
  const tkhd = Buffer.alloc(84)
  tkhd.writeUInt32BE(width * 65536, 76)
  tkhd.writeUInt32BE(height * 65536, 80)
  if (rotated) {
    tkhd.writeInt32BE(65536, 44)
    tkhd.writeInt32BE(-65536, 52)
  }
  const mdhd = Buffer.alloc(24)
  mdhd.writeUInt32BE(24000, 12)
  mdhd.writeUInt32BE(120000, 16)
  const hdlr = Buffer.alloc(20)
  hdlr.write('vide', 8)
  const stts = Buffer.alloc(16)
  stts.writeUInt32BE(1, 4)
  stts.writeUInt32BE(120, 8)
  stts.writeUInt32BE(1000, 12)
  const head = Buffer.alloc(8)
  head.writeUInt32BE(1, 4)
  const stbl = box(
    'stbl',
    Buffer.concat([box('stsd', Buffer.concat([head, box('avc1', Buffer.alloc(78))])), box('stts', stts)]),
  )
  const track = box(
    'trak',
    Buffer.concat([
      box('tkhd', tkhd),
      box('mdia', Buffer.concat([box('mdhd', mdhd), box('hdlr', hdlr), box('minf', stbl)])),
    ]),
  )
  return Buffer.concat([box('ftyp', Buffer.from('isom0000')), box('moov', track)])
}

describe('read-only legacy task original facts and SHA-256 session cache', () => {
  it('reads rotated actual track dimensions/time, detects changed bytes and creates no persisted cache', async () => {
    const parent = fileURLToPath(new URL('../../../../../tmp/chat-task-video-facts-tests/', import.meta.url))
    await mkdir(parent, { recursive: true })
    const root = await mkdtemp(join(parent, 'readonly-'))
    try {
      const path = join(root, 'original.mp4'),
        original = container(1280, 720, true)
      await writeFile(path, original)
      const initialFiles = await readdir(root)
      const first = await readCanonicalVideoOutputFacts(path)
      expect(first).toMatchObject({
        width: 1280,
        height: 720,
        displayWidth: 720,
        displayHeight: 1280,
        durationSeconds: 5,
      })
      expect(await readCanonicalVideoOutputFacts(path)).toEqual(first)
      expect(await readFile(path)).toEqual(original)
      expect(await readdir(root)).toEqual(initialFiles)
      await writeFile(path, container(640, 480))
      expect(await readCanonicalVideoOutputFacts(path)).toMatchObject({
        displayWidth: 640,
        displayHeight: 480,
        durationSeconds: 5,
      })
      await writeFile(path, 'invalid')
      expect(await readCanonicalVideoOutputFacts(path)).toBeUndefined()
      expect(await readCanonicalVideoOutputFacts(join(root, 'missing.mp4'))).toBeUndefined()
      expect(await readdir(root)).toEqual(initialFiles)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
