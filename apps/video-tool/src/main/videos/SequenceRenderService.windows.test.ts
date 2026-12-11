import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { DEFAULT_EDIT_TRANSFORM, type EditSequence, type EditSequenceClip, type EditSequenceSource } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { inspectMp4Video } from '../assets/VideoInputMediaFacts'
import { LocalVideoMediaService } from './LocalVideoMediaService'
import { SequenceRenderService, type SequenceRenderSpec } from './SequenceRenderService'
import { bundledVideoTranscoder } from './videoPreviewProxy'

const ffmpeg = (args: string[]) => promisify(execFile)(bundledVideoTranscoder(), ['-nostdin', '-hide_banner', '-v', 'error', ...args], {
  windowsHide: true, encoding: 'buffer', maxBuffer: 9_000_000,
})
const spec = { width: 320, height: 180, frameRate: { numerator: 30, denominator: 1 } } as const
const color = { red: [253, 0, 0], blue: [0, 0, 254], green: [0, 254, 0], black: [0, 0, 0] }
const nearColor = (pixel: number[], expected: number[]) => expect(Math.max(...pixel.map((component, i) => Math.abs(component - expected[i]!))), `${pixel} vs ${expected}`).toBeLessThanOrEqual(18)
const stereoHz = (pcm: Buffer, seconds: number, hz: number, channel = 0) => {
  const start = Math.round(seconds * 48_000), count = 4800
  let real = 0, imaginary = 0
  for (let i = 0; i < count; i++) {
    const angle = 2 * Math.PI * hz * i / 48_000
    const value = pcm.readFloatLE((2 * (start + i) + channel) * 4)
    real += value * Math.cos(angle)
    imaginary += value * Math.sin(angle)
  }
  return 2 * Math.hypot(real, imaginary) / count
}
const decodePcm = async (path: string) => (await ffmpeg(['-i', path, '-map', '0:a:0', '-ar', '48000', '-ac', '2', '-f', 'f32le', 'pipe:1'])).stdout
const decodeFrames = async (path: string, indices: readonly number[], width = 320, height = 180) => {
  const bytes = (await ffmpeg(['-i', path, '-map', '0:v:0', '-vf', `select=${indices.map(i => `eq(n\\,${i})`).join('+')}`,
    '-vsync', '0', '-threads', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'])).stdout
  const stride = width * height * 3
  expect(bytes.length).toBe(indices.length * stride)
  return new Map(indices.map((frame, index) => [frame, bytes.subarray(stride * index, stride * (index + 1))]))
}
const pixel = (frames: Map<number, Buffer>, frame: number, x: number, y: number, width = 320) => [
  ...frames.get(frame)!.subarray((y * width + x) * 3, (y * width + x) * 3 + 3),
]

describe.skipIf(process.platform !== 'win32')('V2 composition with the production Windows FFmpeg', () => {
  it('decodes exact cut frames, composed pixels, independent sound and Chinese burn/soft text', async () => {
    await Promise.all([mkdir(resolve('../../tmp'), { recursive: true }), mkdir(resolve('../../output'), { recursive: true })])
    const dir = await mkdtemp(resolve('../../tmp/sequence-v2-'))
    const out = await mkdtemp(resolve('../../output/sequence-v2-媒体-'))
    const originals = new Map<string, { path: string; source: EditSequenceSource }>()
    const addOriginal = async (id: string, extension: string, durationMs: number, args: string[]) => {
      const path = join(dir, `${id}.${extension}`)
      await ffmpeg([...args, path])
      const source = { nodeId: id, assetId: id, durationMs, contentHash: createHash('sha256').update(await readFile(path)).digest('hex') }
      originals.set(id, { source, path })
      return source
    }
    const a = await addOriginal('A-red-440', 'mp4', 5000, ['-f', 'lavfi', '-i', 'color=red:s=320x180:r=30:d=5',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=5', '-c:v', 'libx264', '-c:a', 'aac', '-pix_fmt', 'yuv420p'])
    const b = await addOriginal('B-blue-660', 'mp4', 5000, ['-f', 'lavfi', '-i', 'color=blue:s=320x180:r=30000/1001:d=5',
      '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=48000:duration=5', '-c:v', 'libx264', '-c:a', 'aac', '-pix_fmt', 'yuv420p'])
    const still = await addOriginal('green-pip', 'png', 2000, ['-f', 'lavfi', '-i', 'color=lime:s=80x80', '-frames:v', '1', '-threads', '1'])
    const music = await addOriginal('music-880', 'wav', 4000, ['-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000:duration=4'])
    const clip = (id: string, source: EditSequenceSource, startMs: number, inMs: number, outMs: number): EditSequenceClip =>
      ({ id, source, startMs, inMs, outMs, muted: false })
    const clipA = clip('red', a, 0, 0, 5000), clipB = clip('blue', b, 5000, 0, 5000)
    const picture = { id: 'picture', kind: 'video', clips: [clipA, clipB] } as const
    const base: EditSequence = { id: 'windows-deterministic', revision: 1, version: 2, settings: spec, tracks: [picture] }
    const renderer = new SequenceRenderService(new LocalVideoMediaService({ outputDirectory: out, resolveOriginal: async identity => {
      const original = originals.get(identity.assetId)
      return original?.source.contentHash === identity.contentHash ? original.path : undefined
    } }))
    const output: Record<string, unknown> = {}
    const render = async (name: string, sequence: EditSequence, request: SequenceRenderSpec = spec) => {
      const progress: number[] = []
      const result = await renderer.render(sequence, request, undefined, value => progress.push(value))
      expect(progress[0]).toBe(0)
      expect(progress.at(-1)).toBe(1)
      expect(progress.some(value => value > 0 && value < 1)).toBe(true)
      expect(progress).toEqual([...new Set(progress)].sort((a, b) => a - b))
      const info = inspectMp4Video(await readFile(result.video.filePath))
      expect(info.frameCount).toBe(result.frameCount)
      expect(info).toMatchObject({ width: request.width, height: request.height, codec: 'avc1' })
      output[name] = { ...result, info, progress }
      return result.video.filePath
    }

    const head = { ...clipA, outMs: 2000 }, tail = { ...clipA, id: 'red-tail', inMs: 3000 }
    const keep = await render('delete-leave-gap', { ...base, revision: 2, tracks: [{ ...picture, clips: [head, { ...tail, startMs: 3000 }, clipB] }] })
    const ripplePicture = { ...picture, clips: [head, { ...tail, startMs: 2000 }, { ...clipB, startMs: 4000 }] }
    const ripple = await render('ripple-delete', { ...base, revision: 3, tracks: [ripplePicture] })
    expect(inspectMp4Video(await readFile(keep))).toMatchObject({ frameCount: 300, durationSeconds: 10 })
    expect(inspectMp4Video(await readFile(ripple))).toMatchObject({ frameCount: 270, durationSeconds: 9 })
    const keepFrames = await decodeFrames(keep, [59, ...Array.from({ length: 30 }, (_, i) => 60 + i), 90, 149, 150, 299])
    const rippleFrames = await decodeFrames(ripple, [59, 60, 89, 90, 119, 120, 269])
    const cuts = { gap: [] as unknown[], ripple: [] as unknown[] }
    for (const [key, frames] of [['gap', keepFrames], ['ripple', rippleFrames]] as const) {
      for (const frame of frames.keys()) {
        const sample = pixel(frames, frame, 160, 90)
        nearColor(sample, key === 'gap' && frame >= 60 && frame < 90 ? color.black : frame < (key === 'gap' ? 150 : 120) ? color.red : color.blue)
        cuts[key].push({ frame, centerRgb: sample })
      }
    }

    const pip = { ...clip('pip', still, 1000, 0, 1000), transform: { ...DEFAULT_EDIT_TRANSFORM, x: .24, y: -.24, scale: .44 } }
    const bed = { ...clip('bed', music, 500, 0, 4000), gain: .25, fadeInMs: 1000, fadeOutMs: 1000 }
    const cues = [
      { id: 'cue1', startMs: 1010, endMs: 1990, text: '第一句字幕\n中文换行', style: { size: .10, color: '#FFFFFF', align: 'left' } as const },
      { id: 'cue2', startMs: 5200, endMs: 6200, text: '第二句字幕', style: { size: .12, color: '#FFFF00', align: 'right' } as const },
    ]
    const withLayers: EditSequence = { ...base, revision: 4, tracks: [
      { ...ripplePicture, clips: [...ripplePicture.clips, clip('end-card', still, 9000, 0, 1000)] },
      { id: 'overlay', kind: 'video', clips: [pip] },
      { id: 'bed', kind: 'audio', clips: [bed] },
      { id: 'text', kind: 'subtitle', clips: [], cues },
    ] }
    const soft = await render('soft', withLayers, { ...spec, subtitleMode: 'soft' })
    const burn = await render('burn', withLayers, { ...spec, subtitleMode: 'burn' })
    const clean = await render('none', withLayers, { ...spec, subtitleMode: 'none' })
    const visualIndices = [29, 30, 31, 40, 59, 60, 155, 160, 185, 186, 269, 270, 299]
    const softFrames = await decodeFrames(soft, visualIndices), burnFrames = await decodeFrames(burn, visualIndices), cleanFrames = await decodeFrames(clean, visualIndices)
    const overlayPixels = [29, 30, 59, 60].map(frame => ({ frame, inner: pixel(softFrames, frame, 236, 45), outer: pixel(softFrames, frame, 160, 90) }))
    for (const value of overlayPixels) {
      nearColor(value.inner, value.frame >= 30 && value.frame < 60 ? color.green : color.red)
      nearColor(value.outer, color.red)
    }
    const endCard = [269, 270, 299].map(frame => ({ frame, rgb: pixel(softFrames, frame, 160, 90) }))
    for (const row of endCard) nearColor(row.rgb, row.frame < 270 ? color.blue : color.green)
    expect(softFrames).toEqual(cleanFrames)
    const bright = (frames: Map<number, Buffer>, frame: number, from: number, to: number, white: boolean) => {
      let count = 0
      for (let y = 120; y < 180; y++) for (let x = from; x < to; x++) {
        const offset = (y * 320 + x) * 3, bytes = frames.get(frame)!
        if (bytes[offset]! > 185 && bytes[offset + 1]! > 185 && (white ? bytes[offset + 2]! > 185 : bytes[offset + 2]! < 80)) count++
      }
      return count
    }
    // 1010ms quantizes to frame 31, 1990ms to frame 60. The second cue is at [156,186).
    const subtitlePixels = visualIndices.map(frame => ({ frame,
      whiteLeft: bright(burnFrames, frame, 0, 160, true), whiteRight: bright(burnFrames, frame, 160, 320, true),
      yellowRight: bright(burnFrames, frame, 160, 320, false), softWhite: bright(softFrames, frame, 0, 320, true),
    }))
    for (const row of subtitlePixels) {
      expect(row.softWhite).toBe(0)
      expect(row.whiteRight, JSON.stringify(row)).toBeLessThan(10)
      if (row.frame >= 31 && row.frame < 60) expect(row.whiteLeft).toBeGreaterThan(100)
      else expect(row.whiteLeft).toBe(0)
      if (row.frame >= 156 && row.frame < 186) expect(row.yellowRight, JSON.stringify(row)).toBeGreaterThan(40)
      else expect(row.yellowRight).toBe(0)
    }
    const decodeSub = (path: string) => ffmpeg(['-i', path, '-map', '0:s:0', '-f', 'srt', 'pipe:1'])
    const extracted = (await decodeSub(soft)).stdout.toString('utf8')
    expect(extracted.replace(/\r/g, "")).toContain(cues[0]!.text)
    expect(extracted).toContain(cues[1]!.text)
    await expect(decodeSub(burn)).rejects.toThrow(/matches no streams/u)
    await expect(decodeSub(clean)).rejects.toThrow(/matches no streams/u)
    await writeFile(join(out, 'soft-decoded.srt'), extracted)

    const mixed = await decodePcm(soft), baseline = await decodePcm(keep)
    const meter = (pcm: Buffer, at: number) => ({ at, a440: stereoHz(pcm, at, 440), b880: stereoHz(pcm, at, 880) })
    const before = meter(baseline, .2), overlap = meter(mixed, 1.65), fadeIn = meter(mixed, .95), fadeOut = meter(mixed, 3.95), after = meter(mixed, 4.6)
    expect(overlap.a440).toBeCloseTo(before.a440, 2)
    expect(stereoHz(mixed, 1.65, 440, 1)).toBeCloseTo(overlap.a440, 2)
    expect(overlap.b880 / overlap.a440).toBeCloseTo(.25, 1)
    expect(fadeIn.b880 / overlap.b880).toBeCloseTo(.5, 1)
    expect(fadeOut.b880 / overlap.b880).toBeCloseTo(.5, 1)
    expect(after.b880).toBeLessThan(.002)
    const incomingBlue660 = stereoHz(mixed, 4.1, 660)
    expect(incomingBlue660).toBeCloseTo(overlap.a440, 2)
    const muted = await render('mute-music', { ...withLayers, revision: 5, tracks: withLayers.tracks.map(track =>
      track.id === 'bed' ? { ...track, muted: true } : track) }, { ...spec, subtitleMode: 'none' })
    const mutedMeter = meter(await decodePcm(muted), 1.65)
    expect(mutedMeter.a440).toBeCloseTo(overlap.a440, 2)
    expect(mutedMeter.b880).toBeLessThan(.002)
    const detached = await render('detached-original', { ...base, revision: 6, tracks: [
      { ...picture, clips: [{ ...clipA, muted: true, linkId: 'red-av' }, clipB] },
      { id: 'detached', kind: 'audio', clips: [{ ...clipA, id: 'detached-red', audioOnly: true, linkId: 'red-av' }] },
    ] })
    const detachMeter = meter(await decodePcm(detached), 1.65)
    expect(detachMeter.a440).toBeCloseTo(overlap.a440, 2)
    expect(detachMeter.b880).toBeLessThan(.002)

    // Render a cropped 90° overlay in a portrait project, with alpha over the main image.
    const patterned = await addOriginal('green-cyan', 'png', 1000, ['-f', 'lavfi', '-i', 'color=lime:s=80x80',
      '-vf', 'drawbox=x=40:y=0:w=40:h=80:color=cyan:t=fill', '-frames:v', '1', '-threads', '1'])
    const portrait = { ...spec, width: 180, height: 320, frameRate: { numerator: 25, denominator: 1 } }
    const transformed = await render('portrait-rotate-crop-alpha', { ...base, revision: 7, settings: portrait, tracks: [
      { ...picture, clips: [head] }, { id: 'rotated', kind: 'video', clips: [{ ...clip('rotated', patterned, 0, 0, 1000),
        transform: { ...DEFAULT_EDIT_TRANSFORM, crop: { left: 0, top: 0, right: .25, bottom: 0 }, scale: .5, rotation: 90, opacity: .5 } }] },
    ] }, portrait)
    const portraitFrames = await decodeFrames(transformed, [0, 24, 25], portrait.width, portrait.height)
    const portraitPixels = [[90, 120, [126, 127, 0]], [90, 166, [126, 127, 0]], [90, 196, [126, 127, 127]],
      [144, 140, [126, 127, 0]], [20, 160, color.red], [60, 50, color.black]] as const
    for (const frame of [0, 24]) for (const [x, y, rgb] of portraitPixels)
      nearColor(pixel(portraitFrames, frame, x, y, portrait.width), [...rgb])
    nearColor(pixel(portraitFrames, 25, 90, 166, portrait.width), color.red)

    // Source at 10fps, timeline at 30000/1001. The first timeline image is at 33.367ms;
    // its source time is 73.367ms, so it must be red rather than advancing to the 100ms image.
    const frameSteps = await addOriginal('frame-steps-10fps', 'mp4', 1000, ['-f', 'lavfi', '-i', 'color=red:s=32x32:r=10:d=1',
      '-vf', "drawbox=x=0:y=0:w=32:h=32:color=blue:t=fill:enable='gte(n,1)'", '-c:v', 'libx264', '-pix_fmt', 'yuv420p'])
    const fractional = { width: 64, height: 64, frameRate: { numerator: 30_000, denominator: 1001 } }
    const short = await render('fractional-frame-source-in', { ...base, revision: 8, settings: fractional, tracks: [
      { ...picture, clips: [clip('frame-steps', frameSteps, 10, 50, 167)] },
    ] }, fractional)
    const shortFrames = await decodeFrames(short, [0, 1, 2, 3], fractional.width, fractional.height)
    const fractionalPixels = [0, 1, 2, 3].map(frame => pixel(shortFrames, frame, 32, 32, fractional.width))
    for (const [i, rgb] of [color.black, color.red, color.blue, color.blue].entries()) nearColor(fractionalPixels[i]!, rgb)

    const cancelled = new AbortController(), beforeCancel = (await readdir(out)).sort()
    await expect(renderer.render(withLayers, spec, cancelled.signal, value => { if (value > 0 && value < 1) cancelled.abort() }))
      .rejects.toMatchObject({ code: 'cancelled' })
    expect((await readdir(out)).sort()).toEqual(beforeCancel)
    const missing = { ...clipA, source: { ...clipA.source, assetId: 'missing' } }
    await expect(renderer.render({ ...base, tracks: [{ ...picture, clips: [missing] }] }, spec))
      .rejects.toMatchObject({ code: 'source_missing', clipId: clipA.id })

    await writeFile(join(out, 'evidence.json'), JSON.stringify({ fixtures: { dir, originals: Array.from(originals.values()) },
      output, cuts, overlayPixels, endCard, subtitlePixels, fractionalPixels, portrait: { samples: portraitPixels.map(([x, y]) => ({ x, y, rgb: pixel(portraitFrames, 0, x, y, portrait.width) })) }, spectra: { before, overlap, fadeIn, fadeOut, after, incomingBlue660, mutedMeter, detachMeter },
      cancellationRemovesStaging: true, missingSourceClipId: clipA.id,
    }, null, 2))
    console.info('Deterministic media evidence:', join(out, 'evidence.json'))
  }, 120_000)
})
