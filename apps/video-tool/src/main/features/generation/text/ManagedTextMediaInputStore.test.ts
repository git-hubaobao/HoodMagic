import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, open, readdir, readFile, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { WorkflowTextAudioAttachment } from '@hoodmagic/video-core'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { bundledVideoTranscoder } from '../../../videos/videoPreviewProxy'
import { ManagedTextMediaInputStore } from './ManagedTextMediaInputStore'
import { TextVideoFrameAnalyzer, TextVideoFrameAnalyzerError } from './TextVideoFrameAnalyzer'

vi.mock('node:fs/promises', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs/promises')>()
  return { ...original, open: vi.fn(original.open) }
})

const parent = resolve('../../tmp/text-media-store-tests')
let root: string
let video: Buffer
let audio: Buffer
beforeAll(async () => {
  await mkdir(parent, { recursive: true })
  root = await mkdtemp(join(parent, 'case-'))
  const wav = join(root, 'speech.wav'),
    mp4 = join(root, 'video.mp4')
  await Promise.all([
    promisify(execFile)(
      bundledVideoTranscoder(),
      ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'pcm_s16le', wav],
      { windowsHide: true, timeout: 20_000 },
    ),
    promisify(execFile)(
      bundledVideoTranscoder(),
      [
        '-nostdin',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=red:s=256x144:r=10:d=1',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        mp4,
      ],
      { windowsHide: true, timeout: 20_000 },
    ),
  ])
  ;[audio, video] = await Promise.all([readFile(wav), readFile(mp4)])
}, 30_000)
afterAll(async () => {
  if (root && relative(parent, root).startsWith('case-')) await rm(root, { recursive: true, force: true })
})
const storeFor = (name: string) => new ManagedTextMediaInputStore(join(root, name))

describe('Main managed text media originals', () => {
  it('preserves explicit native intent and verifies actual WAV/MP4 originals after restart', async () => {
    const store = storeFor('native-originals')
    const originalVideo = await store.put('video', video, 'native.mp4')
    const originalAudio = await store.put('audio', audio, 'native.wav')
    const nativeVideo = { ...originalVideo, processing: { ...originalVideo.processing, mode: 'native' as const } }
    const nativeAudio = { ...originalAudio, processing: { mode: 'native' as const } }
    const restarted = storeFor('native-originals')
    expect(Buffer.from(await restarted.read(nativeVideo))).toEqual(video)
    expect(Buffer.from(await restarted.read(nativeAudio))).toEqual(audio)
    expect(originalVideo.processing.mode).toBe('frame-analysis')
    expect(originalAudio.processing.mode).toBe('transcription-required')
    await expect(restarted.read({ ...nativeVideo, contentHash: 'f'.repeat(64) })).rejects.toThrow()
    await expect(restarted.read({ ...nativeAudio, mimeType: 'audio/mpeg' })).rejects.toThrow()
  }, 15000)

  it('returns Workflow descriptors with accurate duration/identity and persists original bytes across restart', async () => {
    const store = storeFor('roundtrip')
    const descriptor = await store.put('video', video, 'clip.mp4', 'video/mp4')
    expect(descriptor).toMatchObject({
      kind: 'video',
      name: 'clip.mp4',
      mimeType: 'video/mp4',
      sizeBytes: video.length,
      inputId: createHash('sha256').update(video).digest('hex'),
      durationSeconds: 1,
      width: 256,
      height: 144,
      processing: { mode: 'frame-analysis', startSeconds: 0, endSeconds: 1, maxFrames: 8 },
    })
    expect(descriptor.contentHash).toBe(descriptor.inputId)
    expect(descriptor.contentIdentity).toBe(`sha256:${descriptor.inputId}`)
    expect(Object.isFrozen(descriptor)).toBe(true)
    const restarted = storeFor('roundtrip')
    expect(Buffer.from(await restarted.read(descriptor))).toEqual(video)
    expect(JSON.stringify(descriptor)).not.toContain(root)
    const ranged = {
      ...descriptor,
      processing: { ...descriptor.processing, startSeconds: 0.1, endSeconds: 0.7, maxFrames: 2 },
    }
    expect(Buffer.from(await restarted.read(ranged))).toEqual(video)
  }, 15_000)

  it('deduplicates concurrent audio writes without inventing transcription or dropping the original', async () => {
    const store = storeFor('audio-dedup')
    const [first, second] = await Promise.all([
      store.put('audio', audio, 'speech.wav', 'audio/x-wav'),
      store.put('audio', audio, 'speech.wav', 'audio/wav'),
    ])
    expect(first).toEqual(second)
    expect(first).toMatchObject({
      kind: 'audio',
      mimeType: 'audio/wav',
      durationSeconds: 1,
      processing: { mode: 'transcription-required' },
    })
    expect(Buffer.from(await store.read(first))).toEqual(audio)
    expect((await readdir(store.directory)).filter((name) => name.endsWith('.audio'))).toHaveLength(1)
    expect((await readdir(store.directory)).some((name) => name.endsWith('.tmp'))).toBe(false)
  })

  it('reads four concurrent valid video originals instead of reporting processing contention as tampering', async () => {
    const store = storeFor('concurrent-video')
    const descriptor = await store.put('video', video, 'clip.mp4')
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => store.read(descriptor)))
    expect(results.map((result) => result.status)).toEqual(Array(4).fill('fulfilled'))
    for (const result of results) {
      if (result.status !== 'fulfilled') throw result.reason
      expect(Buffer.from(result.value)).toEqual(video)
    }
    expect(await readdir(join(store.directory, 'processing'))).toEqual([])
  }, 15_000)

  it('rejects pre-canceled video/audio reads and leaves originals usable', async () => {
    const store = storeFor('pre-cancel')
    const descriptors = await Promise.all([
      store.put('video', video, 'clip.mp4'),
      store.put('audio', audio, 'speech.wav'),
    ])
    const controller = new AbortController()
    controller.abort()
    for (const descriptor of descriptors)
      await expect(store.read(descriptor, controller.signal)).rejects.toMatchObject({ code: 'text_video_cancelled' })
    for (const descriptor of descriptors)
      expect(Buffer.from(await store.read(descriptor))).toEqual(descriptor.kind === 'video' ? video : audio)
  }, 15_000)

  it('observes cancellation during real original file reads before invoking media inspection', async () => {
    const store = storeFor('read-cancel')
    const descriptor = await store.put('video', video, 'clip.mp4')
    const controller = new AbortController()
    const trackedOpen = vi.mocked(open)
    const actualOpen = trackedOpen.getMockImplementation()
    if (!actualOpen) throw new Error('Actual file open missing')
    const inspection = vi.spyOn(TextVideoFrameAnalyzer.prototype, 'inspect')
    let readBytes = 0
    trackedOpen.mockImplementation(async (...args) => {
      const handle = await actualOpen(...args)
      const originalRead = handle.read.bind(handle)
      vi.spyOn(handle, 'read').mockImplementation(async (...readArgs) => {
        const result = await originalRead(...readArgs)
        readBytes += result.bytesRead
        controller.abort()
        return result
      })
      return handle
    })
    try {
      await expect(store.read(descriptor, controller.signal)).rejects.toMatchObject({ code: 'text_video_cancelled' })
      expect(readBytes).toBeGreaterThan(0)
      expect(inspection).not.toHaveBeenCalled()
    } finally {
      trackedOpen.mockImplementation(actualOpen)
      inspection.mockRestore()
    }
    expect(Buffer.from(await store.read(descriptor))).toEqual(video)
  }, 15_000)

  it('forwards cancellation into actual ffmpeg original reinspection and releases processing files', async () => {
    const store = storeFor('inspect-cancel')
    const descriptor = await store.put('video', video, 'clip.mp4')
    const controller = new AbortController()
    const actualInspect = TextVideoFrameAnalyzer.prototype.inspect
    const inspection = vi.spyOn(TextVideoFrameAnalyzer.prototype, 'inspect')
    inspection.mockImplementation(function (this: TextVideoFrameAnalyzer, bytes, options) {
      const result = actualInspect.call(this, bytes, options)
      // Give actual input preparation and ffmpeg a chance to start; the
      // analyzer's own test verifies cancellation of the child after spawn.
      setTimeout(() => controller.abort(), 25)
      return result
    })
    try {
      await expect(store.read(descriptor, controller.signal)).rejects.toMatchObject({ code: 'text_video_cancelled' })
      expect(inspection).toHaveBeenCalledWith(expect.any(Uint8Array), { signal: controller.signal })
      expect(await readdir(join(store.directory, 'processing'))).toEqual([])
    } finally {
      inspection.mockRestore()
    }
    expect(Buffer.from(await store.read(descriptor))).toEqual(video)
  }, 15_000)

  it.each(['text_video_processing_busy', 'text_video_cancelled'] as const)(
    'preserves %s through initial inspection, original read, and post-write verification',
    async (code) => {
      const store = storeFor(`error-${code}`)
      const descriptor = await store.put('video', video, 'clip.mp4')
      const inspection = vi.spyOn(TextVideoFrameAnalyzer.prototype, 'inspect')
      const failure = new TextVideoFrameAnalyzerError(code)
      try {
        inspection.mockRejectedValueOnce(failure)
        await expect(store.read(descriptor)).rejects.toBe(failure)
        inspection.mockRejectedValueOnce(failure)
        await expect(store.put('video', video, 'clip.mp4')).rejects.toBe(failure)
        const newStore = storeFor(`post-write-${code}`)
        inspection.mockResolvedValueOnce({ durationSeconds: 1, width: 256, height: 144 }).mockRejectedValueOnce(failure)
        await expect(newStore.put('video', video, 'clip.mp4')).rejects.toBe(failure)
        expect((await readdir(newStore.directory)).some((name) => name.endsWith('.tmp'))).toBe(false)
        expect(Buffer.from(await newStore.read(descriptor))).toEqual(video)
      } finally {
        inspection.mockRestore()
      }
    },
    15_000,
  )

  it.each([
    ['mov', 'video/quicktime', 'libx264'],
    ['webm', 'video/webm', 'libvpx'],
  ] as const)(
    'validates actual %s video originals and extracts their duration from the bundled tool',
    async (extension, mimeType, codec) => {
      const path = join(root, `real.${extension}`)
      await promisify(execFile)(
        bundledVideoTranscoder(),
        [
          '-nostdin',
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'color=c=blue:s=160x120:r=8:d=1',
          '-c:v',
          codec,
          '-pix_fmt',
          'yuv420p',
          path,
        ],
        { windowsHide: true, timeout: 20_000 },
      )
      const bytes = await readFile(path)
      const store = storeFor(`container-${extension}`)
      const descriptor = await store.put('video', bytes, `real.${extension}`, mimeType)
      expect(descriptor).toMatchObject({ mimeType, durationSeconds: 1, width: 160, height: 120 })
      expect(Buffer.from(await store.read(descriptor))).toEqual(bytes)
    },
    15_000,
  )

  it('validates real bytes and MIME independently of filenames and rejects damaged media', async () => {
    const store = storeFor('invalid')
    await expect(store.put('video', video, 'clip.mp4', 'video/webm')).rejects.toMatchObject({
      code: 'managed_text_media_input_invalid',
    })
    await expect(store.put('audio', audio, 'clip.mp3', 'audio/mpeg')).rejects.toMatchObject({
      code: 'managed_text_media_input_invalid',
    })
    await expect(store.put('video', audio, 'clip.mp4')).rejects.toMatchObject({
      code: 'managed_text_media_input_invalid',
    })
    await expect(store.put('audio', Buffer.from('RIFFfakeWAVEgarbage'), 'speech.wav')).rejects.toMatchObject({
      code: 'managed_text_media_input_invalid',
    })
    await expect(store.put('audio', new Uint8Array(), 'speech.wav')).rejects.toMatchObject({
      code: 'managed_text_media_input_invalid',
    })
    await expect(store.put('audio', audio, 'bad\nname.wav')).rejects.toMatchObject({
      code: 'managed_text_media_input_invalid',
    })
  })

  it('rejects Renderer paths, forged size/hash/identity, and altered duration before using the original', async () => {
    const store = storeFor('descriptor')
    const descriptor = await store.put('audio', audio, 'speech.wav')
    for (const patch of [
      { path: join(root, 'speech.wav') },
      { filePath: join(root, 'speech.wav') },
      { inputId: '../speech' },
      { contentHash: 'b'.repeat(64) },
      { contentIdentity: 'sha256:forged' },
      { sizeBytes: descriptor.sizeBytes + 1 },
      { durationSeconds: 2 },
    ])
      await expect(store.read({ ...descriptor, ...patch } as WorkflowTextAudioAttachment)).rejects.toMatchObject({
        code: expect.stringMatching(/^managed_text_media_input_(invalid|tampered)$/u),
      })
  })

  it('fails closed on same-size byte tampering, truncated files, and missing originals', async () => {
    const store = storeFor('tamper')
    const descriptor = await store.put('audio', audio, 'speech.wav')
    const path = join(store.directory, `${descriptor.inputId}.audio`)
    const changed = Buffer.from(audio)
    changed[changed.length - 1] = ((changed[changed.length - 1] ?? 0) + 1) % 256
    await writeFile(path, changed)
    await expect(store.read(descriptor)).rejects.toMatchObject({ code: 'managed_text_media_input_tampered' })
    await writeFile(path, audio.subarray(0, 30))
    await expect(store.read(descriptor)).rejects.toMatchObject({ code: 'managed_text_media_input_tampered' })
    await unlink(path)
    await expect(store.read(descriptor)).rejects.toMatchObject({ code: 'managed_text_media_input_missing' })
  })

  it('refuses redirected originals and directory junctions without reading outside the store', async () => {
    const store = storeFor('redirect')
    const descriptor = await store.put('audio', audio, 'speech.wav')
    const path = join(store.directory, `${descriptor.inputId}.audio`),
      saved = join(root, 'saved.audio')
    await rename(path, saved)
    const redirectedOriginal = join(root, 'redirected-original')
    await mkdir(redirectedOriginal)
    await symlink(redirectedOriginal, path, 'junction')
    await expect(store.read(descriptor)).rejects.toMatchObject({ code: 'managed_text_media_input_tampered' })
    const alternate = join(root, 'alternate')
    await mkdir(alternate)
    await rename(store.directory, `${store.directory}-saved`)
    await symlink(alternate, store.directory, 'junction')
    await expect(store.put('audio', audio, 'speech.wav')).rejects.toMatchObject({
      code: 'managed_text_media_input_tampered',
    })
  })
})
