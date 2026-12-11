import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { EditSequence } from '@hoodmagic/video-core'
import { inspectMp4Video } from '../assets/VideoInputMediaFacts'
import { LocalVideoMediaService, type LocalVideoSource } from './LocalVideoMediaService'
import { SequenceRenderService } from './SequenceRenderService'
import { runLocalVideoFfmpeg } from './localVideoFfmpeg'
import { bundledVideoTranscoder } from './videoPreviewProxy'

const exec = promisify(execFile)
const ffmpeg = (args: string[]) => exec(bundledVideoTranscoder(), ['-nostdin', '-hide_banner', ...args], {
  encoding: 'buffer', maxBuffer: 8 * 1024 * 1024, windowsHide: true,
})
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const center = async (file: string): Promise<number[]> => {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const offset = (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) * info.channels
  return [...data.subarray(offset, offset + 3)]
}
const expectColor = (pixel: number[], rgb: number[]): void => {
  expect(pixel).toHaveLength(3)
  rgb.forEach((value, i) => expect(Math.abs(pixel[i]! - value)).toBeLessThan(20))
}
const tonePower = (pcm: Buffer, at: number, hz: number): number => {
  const start = Math.round(at * 48_000), length = 2400
  let real = 0, imaginary = 0
  for (let i = 0; i < length; i++) {
    const sample = pcm.readInt16LE((start + i) * 2)
    real += sample * Math.cos(2 * Math.PI * hz * i / 48_000)
    imaginary += sample * Math.sin(2 * Math.PI * hz * i / 48_000)
  }
  return Math.hypot(real, imaginary) / length
}
const decodeVideo = async (file: string, width: number, height: number) => {
  const { stdout } = await ffmpeg(['-v', 'error', '-i', file, '-map', '0:v:0', '-vsync', '0', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'])
  const stride = width * height * 3
  const offset = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 3
  return { count: stdout.length / stride, center: (frame: number) => [...stdout.subarray(frame * stride + offset, frame * stride + offset + 3)] }
}
const decodeAudio = async (file: string): Promise<Buffer> => (await ffmpeg([
  '-v', 'error', '-i', file, '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-f', 's16le', 'pipe:1',
])).stdout

describe.skipIf(process.platform !== 'win32')('local media service with bundled Windows ffmpeg', () => {
  const testParent = resolve('../../tmp')
  let directory: string, output: string, first: LocalVideoSource, second: LocalVideoSource, silent: LocalVideoSource
  let media: LocalVideoMediaService
  const originals = new Map<string, { file: string; identity: LocalVideoSource }>()
  const add = async (assetId: string, file: string): Promise<LocalVideoSource> => {
    const identity = { nodeId: `node-${assetId}`, assetId, contentHash: hash(await readFile(file)) }
    originals.set(assetId, { file, identity })
    return identity
  }
  const resolveOriginal = async (source: LocalVideoSource): Promise<string | undefined> => {
    const original = originals.get(source.assetId)
    if (original?.identity.nodeId === source.nodeId && original.identity.contentHash === source.contentHash)
      return original.file
  }
  beforeAll(async () => {
    await mkdir(testParent, { recursive: true })
    directory = await mkdtemp(join(testParent, 'p1a-video-'))
    output = join(directory, 'output')
    media = new LocalVideoMediaService({ outputDirectory: output, resolveOriginal })
    const make = async (assetId: string, color: string, filters: string, duration: number, tone?: string) => {
      const file = join(directory, `${assetId} original.mov`)
      await ffmpeg([
        '-v', 'error', '-f', 'lavfi', '-i', `color=${color}:s=160x90:r=24:d=${duration}${filters}`,
        ...(tone ? ['-f', 'lavfi', '-i', tone, '-c:a', 'pcm_s16le'] : []),
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file,
      ])
      return add(assetId, file)
    }
    first = await make('first', 'red', ",drawbox=color=yellow:t=fill:enable='gte(t,2)'", 4, 'sine=frequency=440:sample_rate=48000:duration=4')
    second = await make('second', 'blue', ",drawbox=color=lime:t=fill:enable='gte(t,2)',drawbox=color=magenta:t=fill:enable='gte(t,5)'", 6,
      "aevalsrc='0.2*sin(2*PI*if(lt(t,2),330,880)*t)':s=48000:d=6")
    silent = await make('silent', 'cyan', '', 1)
  }, 30_000)
  afterAll(async () => {
    if (directory && dirname(directory) === testParent) await rm(directory, { recursive: true })
  })

  it('probes regular originals and extracts actual first, specified and last frames', async () => {
    expect(await media.probe(second)).toEqual({ kind: 'video', durationMs: 6000, width: 160, height: 90, hasAudio: true })
    const first = await media.extractFrame(second, { mode: 'first' })
    const at = await media.extractFrame(second, { mode: 'at', atMs: 2001 })
    const last = await media.extractFrame(second, { mode: 'last' })
    expect(first.timestampMs).toBe(0)
    expect(at.timestampMs).toBeCloseTo(2041.67, 1)
    expect(last.timestampMs).toBeCloseTo(5958.333, 2)
    expect(last.source).toEqual(second)
    expect(last.request).toEqual({ mode: 'last' })
    expectColor(await center(first.image.filePath), [0, 0, 255])
    expectColor(await center(at.image.filePath), [0, 255, 0])
    expectColor(await center(last.image.filePath), [255, 0, 255])
  }, 20_000)

  it('uses decoded timestamps for sparse variable-rate input', async () => {
    const file = join(directory, 'variable.mov')
    await ffmpeg([
      '-v', 'error', '-f', 'lavfi', '-i', "color=red:s=160x90:r=24:d=1,drawbox=color=blue:t=fill:enable='gte(t,0.7)'",
      '-vf', "select='eq(n,0)+eq(n,10)+eq(n,21)'", '-vsync', '0', '-c:v', 'libx264', file,
    ])
    const source = await add('variable', file)
    const at = await media.extractFrame(source, { mode: 'at', atMs: 200 })
    const last = await media.extractFrame(source, { mode: 'last' })
    expect(at.timestampMs).toBeCloseTo(416.667, 2)
    expect(last.timestampMs).toBeCloseTo(875, 3)
    expectColor(await center(at.image.filePath), [255, 0, 0])
    expectColor(await center(last.image.filePath), [0, 0, 255])
  }, 20_000)

  it('separates real PCM audio, emits a silent video, and reports an absent track', async () => {
    const split = await media.separateAv(first)
    expect(split.audio.status).toBe('extracted')
    if (split.audio.status !== 'extracted') throw new Error('Expected the source audio track')
    expect((await readFile(split.audio.artifact.filePath)).subarray(0, 4).toString()).toBe('RIFF')
    const decoded = await ffmpeg(['-v', 'error', '-i', split.audio.artifact.filePath, '-f', 's16le', '-ac', '1', 'pipe:1'])
    expect(decoded.stdout.length).toBe(4 * 48_000 * 2)
    const video = await add('split', split.video.filePath)
    expect((await media.probe(video)).hasAudio).toBe(false)
    expect((await media.separateAv(silent)).audio).toEqual({ status: 'no_track' })
  }, 20_000)

  it('selects the requested audio ordinal even when audio is mapped before picture', async () => {
    const path = join(directory, 'multi-audio.mov')
    await ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=64x48:r=24:d=1',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1',
      '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000:duration=1',
      '-map', '1:a', '-map', '0:v', '-map', '2:a', '-c:v', 'libx264', '-c:a', 'pcm_s16le', path])
    const source = await add('multi-audio', path)
    const verify = async (ordinal: number | undefined, frequency: number) => {
      const { video, audio } = await media.separateAv(source, undefined, ordinal)
      expect((await media.probe(await add(`split-${ordinal}`, video.filePath))).hasAudio).toBe(false)
      expect(audio.status).toBe('extracted')
      if (audio.status !== 'extracted') throw new Error('Expected the selected audio stream')
      const pcm = await decodeAudio(audio.artifact.filePath)
      expect(tonePower(pcm, 0.2, frequency)).toBeGreaterThan(1000)
      expect(tonePower(pcm, 0.2, frequency === 440 ? 880 : 440)).toBeLessThan(20)
    }
    await verify(undefined, 440)
    await verify(1, 880)
    const missing = await media.separateAv(source, undefined, Number.MAX_SAFE_INTEGER)
    expect(missing.audio).toEqual({ status: 'no_track' })
    expect((await media.probe(await add('split-missing', missing.video.filePath))).hasAudio).toBe(false)
    expect((await media.separateAv(silent, undefined, 1)).audio).toEqual({ status: 'no_track' })
    for (const index of [-1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1])
      await expect(media.separateAv(source, undefined, index)).rejects.toMatchObject({ code: 'invalid_parameters' })
  }, 20_000)

  it('crops and resizes visual media without modifying the source', async () => {
    const file = originals.get(first.assetId)!.file
    const before = hash(await readFile(file))
    const cropped = await media.cropResize(first, { crop: { x: 17, y: 9, width: 81, height: 45 }, width: 96, height: 64 })
    expect(await media.probe(await add('cropped', cropped.filePath))).toMatchObject({ width: 96, height: 64, hasAudio: true })
    const frame = await media.extractFrame(first, { mode: 'first' })
    const resized = await media.cropResize(await add('image', frame.image.filePath), { width: 33, height: 21 })
    expect(await sharp(resized.filePath).metadata()).toMatchObject({ width: 33, height: 21, format: 'png' })
    expectColor(await center(resized.filePath), [255, 0, 0])
    expect(hash(await readFile(file))).toBe(before)
    await expect(media.cropResize(first, { crop: { x: 150, y: 3, width: 11, height: 10 }, width: 96, height: 64 }))
      .rejects.toMatchObject({ code: 'invalid_parameters' })
  }, 20_000)

  it('rejects missing/unverified and nonlocal inputs, and excludes local playlist indirection', async () => {
    await expect(media.probe({ ...first, contentHash: 'unverified' })).rejects.toMatchObject({ code: 'source_missing' })
    const from = (file: string) => new LocalVideoMediaService({ outputDirectory: output, resolveOriginal: async () => file })
    await expect(from('https://example.invalid/video.mp4').probe(first)).rejects.toMatchObject({ code: 'source_invalid' })
    await expect(from(join(directory, 'missing.mp4')).probe(first)).rejects.toMatchObject({ code: 'source_missing' })
    const list = join(directory, 'indirect.ffconcat')
    await writeFile(list, "ffconcat version 1.0\nfile 'first original.mov'\n")
    await expect(from(list).probe(first)).rejects.toMatchObject({ code: 'ffmpeg_failed' })
  })

  it('terminates active ffmpeg and removes partially written staged output', async () => {
    const controller = new AbortController()
    const staging = join(directory, 'cancel')
    const service = new LocalVideoMediaService({ outputDirectory: staging, resolveOriginal })
    let active = false
    let path: string | undefined
    const aborted = service.stageOutput(controller.signal, async allocate => {
      path = allocate('partial.mp4')
      await runLocalVideoFfmpeg([
        '-v', 'info', '-re', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=24:d=30', '-c:v', 'libx264', path,
      ], { signal: controller.signal, stderrLine: line => {
        if (line.startsWith('Output #0') && !active) {
          active = true
          setTimeout(() => controller.abort(), 200)
        }
      } })
    })
    await expect(aborted).rejects.toMatchObject({ code: 'cancelled' })
    expect(active).toBe(true)
    expect(await readdir(staging)).toEqual([])
    await expect(lstat(path!)).rejects.toMatchObject({ code: 'ENOENT' })
  }, 10_000)

  it('cleans staged artifacts and scratch files on a failed local operation', async () => {
    const staging = join(directory, 'failed')
    const service = new LocalVideoMediaService({ outputDirectory: staging, resolveOriginal })
    const failed = service.stageOutput(undefined, async (allocate, scratch) => {
      const partial = allocate('partial.png')
      const malformed = scratch('filters.txt')
      await writeFile(partial, 'partial output')
      await writeFile(malformed, 'filter-that-does-not-exist')
      await runLocalVideoFfmpeg([
        '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=24:d=1', '-filter_complex_script', malformed, '-f', 'null', '-',
      ])
    })
    await expect(failed).rejects.toMatchObject({ code: 'ffmpeg_failed' })
    expect(await readdir(staging)).toEqual([])

    const blockedRoot = join(directory, 'not-a-directory')
    await writeFile(blockedRoot, 'cannot write here')
    const blocked = new LocalVideoMediaService({ outputDirectory: blockedRoot, resolveOriginal })
    await expect(blocked.separateAv(first)).rejects.toMatchObject({ code: 'output_failed' })
    expect(await readFile(blockedRoot, 'utf8')).toBe('cannot write here')
  }, 10_000)

  const opening = () => ({ id: 'opening', revision: 7, tracks: [{ id: 'picture', kind: 'video' as const, clips: [
    { id: 'a', source: { ...first, durationMs: 4000 }, startMs: 0, inMs: 0, outMs: 2000, muted: false },
    { id: 'b', source: { ...second, durationMs: 6000 }, startMs: 2000, inMs: 2000, outMs: 5000, muted: false },
  ] }] })
  const spec = { width: 96, height: 64, frameRate: { numerator: 24, denominator: 1 } }

  it('renders frozen [0s,2s) + [2s,5s), with the original sound and matching frame and audio edits', async () => {
    const sequence = opening(), outputSpec = structuredClone(spec)
    const renderer = new SequenceRenderService(new LocalVideoMediaService({ outputDirectory: output, resolveOriginal: async source => {
      sequence.revision = 8
      sequence.tracks[0]!.clips[1]!.inMs = 3000
      outputSpec.width = 120
      return resolveOriginal(source)
    } }))
    const rendered = await renderer.render(sequence, outputSpec)
    expect(rendered).toMatchObject({ sequenceId: 'opening', sequenceRevision: 7, durationMs: 5000, frameCount: 120, hasAudio: true, spec })
    expect(await readdir(dirname(rendered.video.filePath))).toEqual(['sequence.mp4'])
    const facts = await media.probe(await add('rendered', rendered.video.filePath))
    expect(facts).toMatchObject({ width: 96, height: 64, hasAudio: true })
    expect(Math.abs(facts.durationMs! - 5000)).toBeLessThan(1000 / 24)
    expect(inspectMp4Video(await readFile(rendered.video.filePath))).toMatchObject({ frameCount: 120, durationSeconds: 5 })
    const decoded = await decodeVideo(rendered.video.filePath, 96, 64)
    expect(decoded.count).toBe(120)
    expectColor(decoded.center(0), [255, 0, 0])
    expectColor(decoded.center(47), [255, 0, 0])
    expectColor(decoded.center(48), [0, 255, 0])
    expectColor(decoded.center(119), [0, 255, 0])
    const pcm = await decodeAudio(rendered.video.filePath)
    expect(Math.abs(pcm.length / 2 - 240_000)).toBeLessThan(1024)
    expect(tonePower(pcm, 1.94, 440)).toBeGreaterThan(500)
    expect(tonePower(pcm, 1.94, 880)).toBeLessThan(100)
    expect(tonePower(pcm, 2.01, 880)).toBeGreaterThan(1000)
    expect(tonePower(pcm, 2.01, 330)).toBeLessThan(100)
    expect(tonePower(pcm, 4.93, 880)).toBeGreaterThan(1000)
    for (const original of [first, second]) expect(hash(await readFile(originals.get(original.assetId)!.file))).toBe(original.contentHash)
  }, 20_000)

  it('uses a single rational frame grid for a gap, a muted clip and a repeated source', async () => {
    const sequence = opening()
    const clips = sequence.tracks[0]!.clips
    clips[0]!.outMs = 1001
    clips[0]!.muted = true
    clips[1] = { ...clips[1]!, source: clips[0]!.source, startMs: 1301, inMs: 2000, outMs: 3001 }
    const renderer = new SequenceRenderService(media)
    const frameRate = { numerator: 30_000, denominator: 1001 }
    const rendered = await renderer.render(sequence, { ...spec, frameRate })
    expect(rendered).toMatchObject({ durationMs: 2302, frameCount: 69, hasAudio: true })
    const decoded = await decodeVideo(rendered.video.filePath, 96, 64)
    expect(decoded.count).toBe(69)
    expectColor(decoded.center(29), [255, 0, 0])
    expectColor(decoded.center(30), [0, 0, 0])
    expectColor(decoded.center(38), [0, 0, 0])
    expectColor(decoded.center(39), [255, 255, 0])
    const pcm = await decodeAudio(rendered.video.filePath)
    expect(tonePower(pcm, 0.6, 440)).toBeLessThan(2)
    expect(tonePower(pcm, 1.1, 440)).toBeLessThan(2)
    expect(tonePower(pcm, 1.35, 440)).toBeGreaterThan(500)
  }, 20_000)

  it('mixes independent audio at its timeline position and muxes timed Unicode subtitles', async () => {
    const base = opening()
    const cueText = '\u4f60\u597d opening'
    const sequence: EditSequence = { ...base, tracks: [...base.tracks,
      { id: 'voice', kind: 'audio', clips: [
        { id: 'voice-b', source: { ...second, durationMs: 6000 }, startMs: 500, inMs: 2000, outMs: 3000, muted: false },
      ] },
      { id: 'captions', kind: 'subtitle', clips: [], cues: [{ id: 'caption-1', startMs: 1250, endMs: 2400, text: cueText }] },
    ] }
    const result = await new SequenceRenderService(media).render(sequence, spec)
    expect(result).toMatchObject({ durationMs: 5000, frameCount: 120, hasAudio: true })
    const pcm = await decodeAudio(result.video.filePath)
    expect(tonePower(pcm, 0.2, 880)).toBeLessThan(100)
    expect(tonePower(pcm, 0.7, 880)).toBeGreaterThan(500)
    expect(tonePower(pcm, 0.7, 440)).toBeGreaterThan(250)
    expect(tonePower(pcm, 1.7, 880)).toBeLessThan(100)
    const decoded = await ffmpeg(['-v', 'error', '-i', result.video.filePath, '-map', '0:s:0', '-f', 'srt', 'pipe:1'])
    expect(decoded.stdout.toString('utf8').replaceAll(/<[^>]+>/gu, '')).toContain(`00:00:01,250 --> 00:00:02,400\n${cueText}`)
  }, 20_000)

  it('renders a still picture followed by video and reads an independent WAV original', async () => {
    const still = await media.extractFrame(second, { mode: 'first' })
    const wav = await media.separateAv(first)
    if (wav.audio.status !== 'extracted') throw new Error('The fixture requires audio.')
    const image = await add('still', still.image.filePath)
    const audio = await add('standalone-audio', wav.audio.artifact.filePath)
    const sequence: EditSequence = { id: 'mixed', revision: 1, tracks: [
      { id: 'picture', kind: 'video', clips: [
        { id: 'still', source: { ...image, durationMs: 86_400_000 }, startMs: 0, inMs: 0, outMs: 1000, muted: true },
        { id: 'silent', source: { ...silent, durationMs: 1000 }, startMs: 1000, inMs: 0, outMs: 1000, muted: true },
      ] },
      { id: 'sound', kind: 'audio', clips: [
        { id: 'wav', source: { ...audio, durationMs: 4000 }, startMs: 500, inMs: 0, outMs: 1000, muted: false },
      ] },
    ] }
    const result = await new SequenceRenderService(media).render(sequence, spec)
    expect(result).toMatchObject({ durationMs: 2000, frameCount: 48, hasAudio: true })
    const pixels = await decodeVideo(result.video.filePath, 96, 64)
    expectColor(pixels.center(0), [0, 0, 255])
    expectColor(pixels.center(23), [0, 0, 255])
    expectColor(pixels.center(24), [0, 255, 255])
    const pcm = await decodeAudio(result.video.filePath)
    expect(tonePower(pcm, 0.2, 440)).toBeLessThan(10)
    expect(tonePower(pcm, 1, 440)).toBeGreaterThan(500)
    expect(tonePower(pcm, 1.7, 440)).toBeLessThan(10)
  }, 20_000)

  it('does not replace older exports, add an audio track to silent media, or stage invalid renders', async () => {
    const sequence = opening()
    sequence.tracks[0]!.clips.splice(0, 2, {
      id: 'silent', source: { ...silent, durationMs: 1000 }, startMs: 0, inMs: 0, outMs: 1000, muted: false,
    })
    const renderer = new SequenceRenderService(media)
    const previous = await renderer.render(sequence, spec)
    const before = hash(await readFile(previous.video.filePath))
    sequence.revision++
    const current = await renderer.render(sequence, spec)
    expect(current).toMatchObject({ sequenceRevision: 8, durationMs: 1000, frameCount: 24, hasAudio: false })
    expect(current.video.filePath).not.toBe(previous.video.filePath)
    expect(hash(await readFile(previous.video.filePath))).toBe(before)
    expect((await media.probe(await add('silent-rendered', current.video.filePath))).hasAudio).toBe(false)
    const staged = (await readdir(output)).sort()
    const missing = new SequenceRenderService(new LocalVideoMediaService({ outputDirectory: output, resolveOriginal: async () => undefined }))
    const subtitle: EditSequence = { ...sequence, tracks: [{ ...sequence.tracks[0]!, kind: 'subtitle' }] }
    await expect(renderer.render(subtitle, spec)).rejects.toMatchObject({ code: 'unsupported_sequence' })
    await expect(missing.render(sequence, spec)).rejects.toMatchObject({ code: 'source_missing' })
    await expect(renderer.render(sequence, spec, AbortSignal.abort())).rejects.toMatchObject({ code: 'cancelled' })
    expect((await readdir(output)).sort()).toEqual(staged)
  }, 20_000)
})
