import { describe, expect, it, vi } from 'vitest'
import { createAnimationContent } from '../../../../shared/animation/model'
import type { AnimationAudioRead, AnimationContent, AnimationDocument } from '../../../../shared/animation/contracts'
import { AnimationPreviewAudio, animationPlaybackPosition } from './AnimationPreviewAudio'

const content = (): AnimationContent => ({ ...createAnimationContent('Soundtrack', 'title', (id) => id), frameCount: 180, assets: [{ id: 'sound', contentId: `${'a'.repeat(64)}.wav`, sha256: 'a'.repeat(64), mimeType: 'audio/wav', name: 'Original.wav' }], audio: [
  { id: 'active', assetId: 'sound', startFrame: 30, trimStartSeconds: 0.25, durationFrames: 90, volume: 2.4 },
  { id: 'delayed', assetId: 'sound', startFrame: 90, trimStartSeconds: 0.5, durationFrames: 120, volume: 0.5 },
  { id: 'muted', assetId: 'sound', startFrame: 0, trimStartSeconds: 0, durationFrames: 180, volume: 0 },
] })
const document = (): AnimationDocument => ({ id: 'animation-audio', revision: 7, content: content(), createdAt: '2026-11-07T00:00:00.000Z', updatedAt: '2026-11-07T00:00:00.000Z' })
function fixture(decode = async () => ({ duration: 4 } as AudioBuffer)) {
  const sources: Array<{ buffer?: AudioBuffer; playbackRate: { value: number }; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }> = []
  const gains: Array<{ gain: { value: number }; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }> = []
  const context = { state: 'running', currentTime: 5, destination: {}, resume: vi.fn(async () => {}), close: vi.fn(async () => {}), decodeAudioData: vi.fn(decode), createBufferSource: vi.fn(() => { const value = { playbackRate: { value: 1 }, start: vi.fn(), stop: vi.fn(), connect: vi.fn(), disconnect: vi.fn() }; sources.push(value); return value }), createGain: vi.fn(() => { const value = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }; gains.push(value); return value }) }
  const read = vi.fn(async (input: AnimationAudioRead) => ({ animationId: input.animationId, revision: input.expectedRevision, assetId: input.assetId, contentId: `${'a'.repeat(64)}.wav`, mimeType: 'audio/wav', bytes: new Uint8Array(8) })), preview = new AnimationPreviewAudio({ createContext: () => context as unknown as AudioContext, read, now: () => 1000 })
  return { context, read, sources, gains, preview }
}
describe('animation shared preview clock and soundtrack', () => {
  it.each([0.5, 2])('synchronizes delayed and trimmed audio with the %sx preview clock', async rate => {
    const f = fixture()
    const startedAt = (await f.preview.play(document(), 60, rate))!
    const clock = { startedAt, startFrame: 60, fps: 30, frameCount: 180, rate }
    expect(f.sources.map(source => source.playbackRate.value)).toEqual([rate, rate])
    expect(f.sources[0]!.start).toHaveBeenCalledWith(5.04, 1.25, 2)
    expect(f.sources[1]!.start).toHaveBeenCalledWith(expect.closeTo(5.04 + 1 / rate), 0.5, 3)
    expect(animationPlaybackPosition(clock, startedAt + 1000 / rate)).toEqual({ frame: 90, ended: false })
    expect(animationPlaybackPosition(clock, startedAt + 4000 / rate)).toEqual({ frame: 179, ended: true })
    f.preview.dispose()
  })
  it('applies preview volume live without altering track gains and exposes only matching decoded assets', async () => {
    const f = fixture(), first = document()
    f.preview.setVolume(0.5)
    expect(f.preview.getAudioBuffer(first, 'sound')).toBeUndefined()
    await f.preview.play(first, 60)
    expect(f.preview.getAudioBuffer(first, 'sound')).toBe(f.sources[0]!.buffer)
    expect(f.preview.getAudioBuffer({ ...first, revision: 8 }, 'sound')).toBeUndefined()
    expect(f.gains.map(gain => gain.gain.value)).toEqual([1.2, 0.25])
    f.preview.setVolume(0)
    expect(f.gains.map(gain => gain.gain.value)).toEqual([0, 0])
    f.preview.setVolume(1)
    expect(f.gains.map(gain => gain.gain.value)).toEqual([2.4, 0.5])
    expect(first.content.audio).toEqual(content().audio)
    f.preview.dispose()
    expect(f.preview.getAudioBuffer(first, 'sound')).toBeUndefined()
  })
  it('schedules exact active offsets, delayed starts, finite duration and gain above one', async () => {
    const f = fixture()
    const startedAt = await f.preview.play(document(), 60)
    expect(startedAt).toBeCloseTo(1040)
    expect(f.read).toHaveBeenCalledTimes(1)
    expect(f.read).toHaveBeenCalledWith({ animationId: 'animation-audio', expectedRevision: 7, assetId: 'sound' })
    expect(f.sources).toHaveLength(2)
    expect(f.sources[0]!.start).toHaveBeenCalledWith(5.04, 1.25, 2)
    expect(f.sources[1]!.start).toHaveBeenCalledWith(expect.closeTo(6.04), 0.5, 3)
    expect(f.gains.map((gain) => gain.gain.value)).toEqual([2.4, 0.5])
    f.preview.pause()
    for (const source of f.sources) { expect(source.stop).toHaveBeenCalledOnce(); expect(source.disconnect).toHaveBeenCalledOnce() }
    for (const gain of f.gains) expect(gain.disconnect).toHaveBeenCalledOnce()
    await f.preview.play(document(), 100)
    expect(f.read).toHaveBeenCalledTimes(1)
    expect(f.sources[2]!.start.mock.calls[0]![1]).toBeCloseTo(0.25 + 100 / 30 - 1)
    f.preview.dispose(); expect(f.context.close).toHaveBeenCalledOnce()
  })
  it('clips at the actual original end and never starts audio after a cancelled decode', async () => {
    let release!: (buffer: AudioBuffer) => void
    const f = fixture(() => new Promise<AudioBuffer>((resolve) => { release = resolve }))
    const pending = f.preview.play(document(), 60)
    await vi.waitFor(() => expect(f.context.decodeAudioData).toHaveBeenCalledOnce())
    f.preview.pause(); release({ duration: 1 } as AudioBuffer)
    expect(await pending).toBeUndefined(); expect(f.sources).toHaveLength(0)
    await f.preview.play(document(), 60)
    expect(f.sources).toHaveLength(1)
    expect(f.sources[0]!.start).toHaveBeenCalledWith(expect.closeTo(6.04), 0.5, 0.5)
    f.preview.dispose()
  })
  it('uses the audio schedule origin for seek/resume and retains the last full video frame', () => {
    const clock = { startedAt: 1040, startFrame: 60, fps: 30, frameCount: 180 }
    expect(animationPlaybackPosition(clock, 1000)).toEqual({ frame: 60, ended: false })
    expect(animationPlaybackPosition(clock, 2040)).toEqual({ frame: 90, ended: false })
    expect(animationPlaybackPosition(clock, 5025)).toEqual({ frame: 179, ended: false })
    expect(animationPlaybackPosition(clock, 5040)).toEqual({ frame: 179, ended: true })
  })
  it('does not create an audio environment for a silent animation', async () => {
    const createContext = vi.fn(), preview = new AnimationPreviewAudio({ createContext, now: () => 500 })
    expect(await preview.play({ ...document(), content: { ...content(), audio: [] } }, 30)).toBe(500)
    expect(createContext).not.toHaveBeenCalled(); preview.dispose()
  })
  it('requires the Main receipt identity before decoding and reauthorizes a changed revision', async () => {
    const f = fixture(), first = document()
    await f.preview.play(first, 60)
    await f.preview.play({ ...first, revision: 8 }, 60)
    expect(f.read).toHaveBeenLastCalledWith({ animationId: first.id, expectedRevision: 8, assetId: 'sound' })
    f.read.mockResolvedValueOnce({ animationId: 'another-animation', revision: 9, assetId: 'sound', contentId: `${'a'.repeat(64)}.wav`, mimeType: 'audio/wav', bytes: new Uint8Array(8) })
    await expect(f.preview.play({ ...first, revision: 9 }, 60)).rejects.toThrow('animation_audio_original_mismatch')
    expect(f.context.decodeAudioData).toHaveBeenCalledTimes(2)
    f.preview.dispose()
  })
})
