import { execFile, spawn } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, symlink } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { WorkflowTextVideoAttachment } from '@hoodmagic/video-core'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { bundledVideoTranscoder } from '../../../videos/videoPreviewProxy'
import { TextVideoFrameAnalyzer, textVideoFrameLimits } from './TextVideoFrameAnalyzer'

vi.mock('node:child_process', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:child_process')>()
  return { ...original, spawn: vi.fn(original.spawn) }
})

const parent = resolve('../../tmp/text-media-frame-tests')
let root: string
let video: Buffer
beforeAll(async () => {
  await mkdir(parent, { recursive: true })
  root = await mkdtemp(join(parent, 'case-'))
  const path = join(root, 'timed-colors.mp4')
  await promisify(execFile)(
    bundledVideoTranscoder(),
    [
      '-nostdin',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=red:s=256x144:r=10:d=1',
      '-f',
      'lavfi',
      '-i',
      'color=c=blue:s=256x144:r=10:d=1',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=2',
      '-filter_complex',
      '[0:v][1:v]concat=n=2:v=1:a=0[v]',
      '-map',
      '[v]',
      '-map',
      '2:a',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      path,
    ],
    { windowsHide: true, timeout: 20_000 },
  )
  video = await readFile(path)
}, 30_000)
afterAll(async () => {
  if (root && relative(parent, root).startsWith('case-')) await rm(root, { recursive: true, force: true })
})
const analyzer = () => new TextVideoFrameAnalyzer(join(root, 'processing'))

describe('TextVideoFrameAnalyzer actual bundled ffmpeg', () => {
  it('returns real JPEG pixels, chronological decoded timestamps, and explicit visual-only coverage', async () => {
    const result = await analyzer().analyze(video, { maxFrames: 4 })
    expect(result).toMatchObject({
      kind: 'video',
      method: 'frame-analysis',
      durationSeconds: 2,
      startSeconds: 0,
      endSeconds: 2,
      audioAnalyzed: false,
      sampling: { requestedFrames: 4, extractedFrames: 4 },
    })
    expect(result.frames.map((frame) => frame.timestampSeconds)).toEqual([0, 0.5, 1, 1.5])
    const pixels = await Promise.all(
      result.frames.map(async (frame) => {
        expect((await sharp(frame.bytes).metadata()).format).toBe('jpeg')
        expect(frame.mimeType).toBe('image/jpeg')
        const { data } = await sharp(frame.bytes).resize(1, 1).removeAlpha().raw().toBuffer({ resolveWithObject: true })
        return [...data]
      }),
    )
    expect(pixels[0]?.[0]).toBeGreaterThan(200)
    expect(pixels[0]?.[2]).toBeLessThan(40)
    expect(pixels[3]?.[2]).toBeGreaterThan(200)
    expect(pixels[3]?.[0]).toBeLessThan(40)
    expect(result.limitations.join(' ')).toContain('audio is not decoded or transcribed')
    expect(await readdir(join(root, 'processing'))).toEqual([])
  }, 20_000)

  it('honors an attachment interval and returns actual rather than requested fractional frame times', async () => {
    const attachment = {
      kind: 'video',
      processing: { mode: 'frame-analysis', startSeconds: 0.53, endSeconds: 1.6, maxFrames: 2 },
    } as WorkflowTextVideoAttachment
    const result = await analyzer().analyze(video, attachment)
    expect(result.sampling).toMatchObject({ startSeconds: 0.53, endSeconds: 1.6 })
    expect(result.frames[0]?.timestampSeconds).toBeCloseTo(0.6)
    expect(result.frames[0]?.timestampSeconds).not.toBe(0.53)
    expect(result.frames.every((frame) => frame.timestampSeconds >= 0.53 && frame.timestampSeconds < 1.6)).toBe(true)
  }, 15_000)

  it('accepts a real fragmented MP4 whose empty moov duration is supplied by moof fragments', async () => {
    const { stdout } = await promisify(execFile)(
      bundledVideoTranscoder(),
      [
        '-nostdin',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc=size=80x60:rate=8:duration=2',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        'frag_keyframe+empty_moov',
        '-f',
        'mp4',
        'pipe:1',
      ],
      { windowsHide: true, encoding: 'buffer', maxBuffer: 2 * 1024 * 1024 },
    )
    const result = await analyzer().analyze(stdout, { maxFrames: 2 })
    expect(result.durationSeconds).toBeGreaterThan(1.5)
    expect(result.durationSeconds).toBeLessThanOrEqual(2.5)
    expect(result.frames).toHaveLength(2)
    const first = result.frames[0]
    if (!first) throw new Error('Frame missing')
    expect(await sharp(first.bytes).metadata()).toMatchObject({ format: 'jpeg', width: 80, height: 60 })
  }, 15_000)

  it('requires an explicit interval for a long video and enforces original duration bounds', async () => {
    const path = join(root, 'long.mp4')
    await promisify(execFile)(
      bundledVideoTranscoder(),
      [
        '-nostdin',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=red:s=80x60:r=1:d=301',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        path,
      ],
      { windowsHide: true, timeout: 20_000 },
    )
    const long = await readFile(path)
    const a = analyzer()
    await expect(a.analyze(long)).rejects.toMatchObject({ code: 'text_video_sampling_limit' })
    const result = await a.analyze(long, { startSeconds: 100, endSeconds: 102, maxFrames: 1 })
    expect(result).toMatchObject({ durationSeconds: 301, startSeconds: 100, endSeconds: 102 })
    const tooLongPath = join(root, 'too-long.mp4')
    await promisify(execFile)(
      bundledVideoTranscoder(),
      [
        '-nostdin',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=red:s=80x60:r=1:d=3601',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        tooLongPath,
      ],
      { windowsHide: true, timeout: 20_000 },
    )
    await expect(a.analyze(await readFile(tooLongPath), { maxFrames: 1 })).rejects.toMatchObject({
      code: 'text_video_input_limit',
    })
  }, 30_000)

  it.each([3, 4])(
    'queues %i legal concurrent videos and keeps actual ffmpeg concurrency at two',
    async (count) => {
      const a = analyzer()
      const trackedSpawn = vi.mocked(spawn)
      const actualSpawn = trackedSpawn.getMockImplementation()
      if (!actualSpawn) throw new Error('Actual bundled ffmpeg spawn missing')
      let active = 0
      let peak = 0
      const sources = new Set<string>()
      trackedSpawn.mockImplementation((...args) => {
        const child = actualSpawn(...args)
        active++
        peak = Math.max(peak, active)
        const command = args[1]
        if (Array.isArray(command)) sources.add(command[command.indexOf('-i') + 1] ?? '')
        child.once('close', () => active--)
        return child
      })
      try {
        const results = await Promise.allSettled(
          Array.from({ length: count }, () => a.analyze(video, { maxFrames: 4 })),
        )
        expect(results.map((result) => result.status)).toEqual(Array(count).fill('fulfilled'))
        for (const result of results) {
          if (result.status !== 'fulfilled') throw result.reason
          expect(result.value.frames.map((frame) => frame.timestampSeconds)).toEqual([0, 0.5, 1, 1.5])
          for (const frame of result.value.frames)
            expect(await sharp(frame.bytes).metadata()).toMatchObject({ format: 'jpeg', width: 256, height: 144 })
        }
        expect(peak).toBe(2)
        expect(active).toBe(0)
        expect(sources.size).toBe(count)
        expect(await readdir(join(root, 'processing'))).toEqual([])
      } finally {
        trackedSpawn.mockImplementation(actualSpawn)
      }
    },
    20_000,
  )

  it('cancels a waiting video without a decoder or temp file, reuses its bounded queue slot, and reports overflow busy', async () => {
    const a = analyzer()
    const trackedSpawn = vi.mocked(spawn)
    trackedSpawn.mockClear()
    const controller = new AbortController()
    const active = [a.analyze(video, { maxFrames: 1 }), a.analyze(video, { maxFrames: 1 })]
    const waiting = a.analyze(video, { maxFrames: 1, signal: controller.signal })
    const queued = Array.from({ length: 3 }, () => a.analyze(video, { maxFrames: 1 }))
    const overflow = expect(a.analyze(video, { maxFrames: 1 })).rejects.toMatchObject({
      code: 'text_video_processing_busy',
    })
    const cancellation = expect(waiting).rejects.toMatchObject({ code: 'text_video_cancelled' })
    controller.abort()
    await cancellation
    // The running jobs are preparing input asynchronously; the canceled waiter
    // must settle before it can create a case directory or start a decoder.
    expect(trackedSpawn).not.toHaveBeenCalled()
    const replacement = a.analyze(video, { maxFrames: 1 })
    await overflow
    const results = await Promise.allSettled([...active, ...queued, replacement])
    expect(results.map((result) => result.status)).toEqual(Array(6).fill('fulfilled'))
    // Each successful one-frame analysis performs one inspection and one
    // JPEG extraction. Neither the canceled waiter nor overflow starts a tool.
    expect(trackedSpawn).toHaveBeenCalledTimes(12)
    const sources = new Set(
      trackedSpawn.mock.calls.map((call) => {
        const args = call[1]
        return Array.isArray(args) ? args[args.indexOf('-i') + 1] : undefined
      }),
    )
    expect(sources.size).toBe(6)
    expect(await readdir(join(root, 'processing'))).toEqual([])
  }, 20_000)

  it('freezes queued original bytes before the caller can mutate them', async () => {
    const a = analyzer()
    const mutable = Buffer.from(video)
    const running = [a.analyze(video, { maxFrames: 1 }), a.analyze(video, { maxFrames: 1 })]
    const queued = a.analyze(mutable, { maxFrames: 1 })
    mutable.fill(0)
    const results = await Promise.allSettled([...running, queued])
    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled'])
    const result = results[2]
    if (result?.status !== 'fulfilled') throw new Error('Queued analysis failed')
    const frame = result.value.frames[0]
    if (!frame) throw new Error('Queued frame missing')
    expect(await sharp(frame.bytes).metadata()).toMatchObject({ format: 'jpeg', width: 256, height: 144 })
    expect(await readdir(join(root, 'processing'))).toEqual([])
  }, 15_000)

  it.each([
    { startSeconds: -1 },
    { endSeconds: Infinity },
    { startSeconds: 1, endSeconds: 0.5 },
    { maxFrames: 9 },
    { maxFrames: 1.5 },
    { endSeconds: 3 },
  ])('rejects invalid controls %j without silently truncating', async (options) => {
    await expect(analyzer().analyze(video, options)).rejects.toMatchObject({ code: 'text_video_sampling_invalid' })
  })

  it('rejects damaged input and prevents oversized allocation or unsafe protocols', async () => {
    await expect(analyzer().analyze(Buffer.from('not a valid video container'))).rejects.toMatchObject({
      code: 'text_video_input_invalid',
    })
    await expect(
      analyzer().analyze({ byteLength: textVideoFrameLimits.maxInputBytes + 1 } as Uint8Array),
    ).rejects.toMatchObject({ code: 'text_video_input_invalid' })
    const oversized = new Uint8Array(16)
    Object.defineProperty(oversized, 'byteLength', { value: textVideoFrameLimits.maxInputBytes + 1 })
    await expect(analyzer().analyze(oversized)).rejects.toMatchObject({ code: 'text_video_input_limit' })
    await expect(analyzer().analyze(Buffer.from('#EXTM3U\nhttp://127.0.0.1:9/secret.ts\n'))).rejects.toMatchObject({
      code: 'text_video_input_invalid',
    })
  })

  it('honors preflight and in-flight cancellation and releases temporary files after process exit', async () => {
    const a = analyzer()
    const preflight = new AbortController()
    preflight.abort()
    await expect(a.analyze(video, { signal: preflight.signal })).rejects.toMatchObject({ code: 'text_video_cancelled' })
    const controller = new AbortController()
    const running = a.analyze(video, { maxFrames: 8, signal: controller.signal })
    setTimeout(() => controller.abort(), 25)
    await expect(running).rejects.toMatchObject({ code: 'text_video_cancelled' })
    expect(await readdir(join(root, 'processing'))).toEqual([])
    expect((await a.analyze(video, { maxFrames: 1 })).frames).toHaveLength(1)
  }, 15_000)

  it('rejects a redirected processing root and a missing executable with specific errors', async () => {
    const outside = join(root, 'outside')
    await mkdir(outside)
    const redirected = join(root, 'redirected')
    await symlink(outside, redirected, 'junction')
    await expect(new TextVideoFrameAnalyzer(redirected).analyze(video)).rejects.toMatchObject({
      code: 'text_video_temporary_directory_invalid',
    })
    await expect(
      new TextVideoFrameAnalyzer({
        temporaryDirectory: join(root, 'missing-exe'),
        transcoder: join(root, 'absent.exe'),
      }).analyze(video),
    ).rejects.toMatchObject({ code: 'text_video_transcoder_unavailable' })
  })
})
