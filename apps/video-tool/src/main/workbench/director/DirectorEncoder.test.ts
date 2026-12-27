import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import { bundledVideoTranscoder } from '../../videos/videoPreviewProxy'
import { directorEncoderArguments, DirectorRawVideoEncoder, verifyDirectorVideo, writeBoundedFrame, type DirectorEncoderSpec } from './DirectorEncoder'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const action of cleanup.splice(0).reverse()) await action() })
async function fixture(spec: DirectorEncoderSpec = { width: 64, height: 48, fps: 24, frameCount: 24 }) {
  const root = await mkdtemp(join(tmpdir(), 'hoodmagic-director-encode-')); cleanup.push(() => rm(root, { recursive: true, force: true }))
  const target = join(root, 'original.mp4'), signal = new AbortController(), encoder = new DirectorRawVideoEncoder(spec, target, signal.signal)
  cleanup.push(() => encoder.cancel())
  const pixels = new Uint8Array(spec.width * spec.height * 4)
  for (let y = 0; y < spec.height; y += 1) for (let x = 0; x < spec.width; x += 1) { const offset = (y * spec.width + x) * 4; pixels[offset] = y < spec.height / 2 ? 200 : 20; pixels[offset + 1] = x < spec.width / 2 ? 40 : 180; pixels[offset + 2] = 30; pixels[offset + 3] = 255 }
  return { root, target, signal, encoder, pixels, spec }
}
async function decodeFirst(path: string): Promise<Buffer> {
  const child = spawn(bundledVideoTranscoder(), ['-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file,pipe', '-i', path, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  const chunks: Buffer[] = []; child.stdout.on('data', (chunk: Buffer) => { chunks.push(chunk) }); child.stderr.resume()
  const code = await new Promise<number | null>((resolve, reject) => { child.once('error', reject); child.once('close', resolve) })
  if (code !== 0) throw new Error('Decoded fixture failed')
  return Buffer.concat(chunks)
}

describe('the shipped encoder: fixed raw-frame movie, backpressure and local resource ownership', () => {
  it.each([
    { width: 3840, height: 2160, fps: 60, frameCount: 3 },
    { width: 32, height: 24, fps: 25, frameCount: 1801 },
  ])('encodes a separate animation profile at $fps fps and verifies the entire decoded sequence', async params => {
    const spec = { ...params, profile: 'animation' as const }
    const f = await fixture(spec)
    for (let index = 0; index < spec.frameCount; index++) await f.encoder.writeFrame(index, f.pixels)
    await f.encoder.finish()
    expect(await verifyDirectorVideo(f.target, spec)).toMatchObject(params)
    expect(f.encoder.maxPendingFrames).toBe(1)
  }, 30_000)
  it('encodes and decodes exactly 24 frames with the same colors and orientation, not a screen recording', async () => {
    const f = await fixture()
    for (let index = 0; index < f.spec.frameCount; index += 1) await f.encoder.writeFrame(index, f.pixels)
    await f.encoder.finish()
    expect(await verifyDirectorVideo(f.target, f.spec)).toMatchObject({ width: 64, height: 48, fps: 24, frameCount: 24, durationSeconds: 1 })
    expect(f.encoder.maxPendingFrames).toBe(1); expect(f.encoder.framesWritten).toBe(24)
    const decoded = await decodeFirst(f.target)
    expect(decoded.length).toBe(64 * 48 * 3)
    for (const [x, y] of [[8, 8], [48, 8], [8, 36], [48, 36]]) for (let channel = 0; channel < 3; channel += 1) expect(Math.abs(decoded[(y! * 64 + x!) * 3 + channel]! - f.pixels[(y! * 64 + x!) * 4 + channel]!)).toBeLessThanOrEqual(8)
  }, 20_000)
  it.each([{ width: 1280, height: 720, fps: 24 as const, frameCount: 3 }, { width: 720, height: 1280, fps: 30 as const, frameCount: 3 }, { width: 1080, height: 1080, fps: 24 as const, frameCount: 3 }])('verifies the actual output at $width × $height / $fps fps', async (spec) => {
    const f = await fixture(spec)
    for (let index = 0; index < spec.frameCount; index += 1) await f.encoder.writeFrame(index, f.pixels)
    await f.encoder.finish()
    expect(await verifyDirectorVideo(f.target, spec)).toMatchObject({ ...spec, durationSeconds: spec.frameCount / spec.fps })
  }, 20_000)
  it('does not finish an incomplete sequence, accept a wrong frame, or accept another write while one is pending', async () => {
    const f = await fixture({ width: 640, height: 480, fps: 24, frameCount: 2 })
    await expect(f.encoder.writeFrame(1, f.pixels)).rejects.toMatchObject({ code: 'director_frame_invalid' })
    await expect(f.encoder.writeFrame(0, new Uint8Array(4))).rejects.toMatchObject({ code: 'director_frame_invalid' })
    const first = f.encoder.writeFrame(0, f.pixels)
    await expect(f.encoder.writeFrame(0, f.pixels)).rejects.toMatchObject({ code: 'director_frame_backpressure' })
    await first
    await expect(f.encoder.finish()).rejects.toMatchObject({ code: 'director_frame_sequence_incomplete' })
    await f.encoder.writeFrame(1, f.pixels); await f.encoder.finish()
    expect((await verifyDirectorVideo(f.target, f.spec)).frameCount).toBe(2)
  }, 20_000)
  it('waits for a slow sink callback before acknowledging a frame without adding a frame queue', async () => {
    let release!: () => void, completed = false
    const writable = new Writable({ highWaterMark: 4, write(_chunk, _encoding, callback) { release = callback } })
    const writing = writeBoundedFrame(writable, new Uint8Array(128)).then(() => { completed = true })
    await Promise.resolve(); expect(completed).toBe(false); expect(writable.writableLength).toBe(128)
    release(); await writing; expect(completed).toBe(true); expect(writable.writableLength).toBe(0)
    writable.destroy()
  })
  it('cancels only its own child and leaves a separate encoder usable', async () => {
    const a = await fixture(), b = await fixture({ width: 64, height: 48, fps: 24, frameCount: 2 })
    await a.encoder.writeFrame(0, a.pixels); a.signal.abort(); await a.encoder.cancel()
    await expect(a.encoder.writeFrame(1, a.pixels)).rejects.toThrow()
    for (let index = 0; index < 2; index += 1) await b.encoder.writeFrame(index, b.pixels)
    await b.encoder.finish(); expect((await verifyDirectorVideo(b.target, b.spec)).frameCount).toBe(2)
  }, 20_000)
  it('refuses to overwrite an existing destination and does not misreport a failed child as a completed video', async () => {
    const root = await mkdtemp(join(tmpdir(), 'hoodmagic-encode-existing-')); cleanup.push(() => rm(root, { recursive: true, force: true }))
    const target = join(root, 'original.mp4'); await writeFile(target, 'Keep the previous output')
    const encoder = new DirectorRawVideoEncoder({ width: 64, height: 48, fps: 24, frameCount: 1 }, target); cleanup.push(() => encoder.cancel())
    try { await encoder.writeFrame(0, new Uint8Array(64 * 48 * 4)) } catch { /* Early exit may reach the pipe before the first write. */ }
    await expect(encoder.finish()).rejects.toThrow()
    expect(await readFile(target, 'utf8')).toBe('Keep the previous output')
  }, 20_000)
  it('uses only local file/pipe protocols and rejects arbitrary dimensions and overlong sequences', () => {
    const args = directorEncoderArguments({ width: 1280, height: 720, fps: 24, frameCount: 120 }, 'original.mp4')
    expect(args[args.indexOf('-protocol_whitelist') + 1]).toBe('file,pipe'); expect(args).toContain('-an'); expect(args).not.toContain('-y')
    expect(() => directorEncoderArguments({ width: 1279, height: 720, fps: 24, frameCount: 120 }, 'x')).toThrow()
    expect(() => directorEncoderArguments({ width: 1280, height: 720, fps: 24, frameCount: 1441 }, 'x')).toThrow()
  })
})
