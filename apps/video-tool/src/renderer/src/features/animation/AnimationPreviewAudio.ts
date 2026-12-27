import type { AnimationApi, AnimationDocument } from '../../../../shared/animation/contracts'

type PreviewBuffer = { ready: Promise<AudioBuffer>; decoded?: AudioBuffer }

function bufferIdentity(document: AnimationDocument, assetId: string): string {
  const asset = document.content.assets.find(item => item.id === assetId)
  return JSON.stringify([document.id, document.revision, assetId, asset?.contentId, asset?.mimeType])
}

export type AnimationPlaybackClock = Readonly<{ startedAt: number; startFrame: number; fps: number; frameCount: number; rate?: number }>
export function animationPlaybackPosition(clock: AnimationPlaybackClock, now: number): Readonly<{ frame: number; ended: boolean }> {
  const elapsedFrames = Math.max(0, Math.floor((now - clock.startedAt) * clock.fps * (clock.rate ?? 1) / 1000))
  return { frame: Math.min(clock.frameCount - 1, clock.startFrame + elapsedFrames), ended: clock.startFrame + elapsedFrames >= clock.frameCount }
}

/** Decode only Main's managed originals. Web Audio schedules the exact same
 * trim, delay, duration and gain as the frozen FFmpeg soundtrack. All tracks
 * share one clock, including gains above one; no independent media player can
 * keep playing after the editor has paused, sought or left the workspace. */
export class AnimationPreviewAudio {
  private context: AudioContext | undefined
  private readonly buffers = new Map<string, PreviewBuffer>()
  private readonly sources = new Set<{ source: AudioBufferSourceNode; gain: GainNode; trackVolume: number }>()
  private volume = 1
  private sequence = 0
  constructor(private readonly ports: Readonly<{ createContext?: () => AudioContext; read?: AnimationApi['readAudio']; now?: () => number }> = {}) {}
  async unlock(required: boolean): Promise<void> {
    if (!required) return
    this.context ??= (this.ports.createContext ?? (() => new AudioContext()))()
    if (this.context.state !== 'running') await this.context.resume()
  }
  getAudioBuffer(document: AnimationDocument, assetId: string): AudioBuffer | undefined {
    return this.buffers.get(bufferIdentity(document, assetId))?.decoded
  }
  // Monitoring level is local to the editor. It never changes the exported mix.
  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume))
    for (const { gain, trackVolume } of this.sources) gain.gain.value = trackVolume * this.volume
  }
  async play(document: AnimationDocument, startFrame: number, rate = 1): Promise<number | undefined> {
    this.pause()
    const content = document.content
    const sequence = this.sequence, now = this.ports.now ?? (() => performance.now())
    if (!content.audio?.length) { this.buffers.clear(); return now() }
    await this.unlock(true)
    if (sequence !== this.sequence) return undefined
    const context = this.context!
    const identities = new Set(content.audio.map((track) => bufferIdentity(document, track.assetId)))
    for (const key of this.buffers.keys()) if (!identities.has(key)) this.buffers.delete(key)
    const tracks = await Promise.all(content.audio.map(async (track) => {
      const asset = content.assets.find((item) => item.id === track.assetId)
      if (!asset) throw new Error('animation_audio_original_missing')
      const key = bufferIdentity(document, asset.id)
      let buffer = this.buffers.get(key)
      if (!buffer) {
        if (!this.ports.read) throw new Error('animation_audio_reader_unavailable')
        const ready = this.ports.read({ animationId: document.id, expectedRevision: document.revision, assetId: asset.id }).then((original) => {
          if (original.animationId !== document.id || original.revision !== document.revision || original.assetId !== asset.id || original.contentId !== asset.contentId || original.mimeType !== asset.mimeType) throw new Error('animation_audio_original_mismatch')
          return context.decodeAudioData(new Uint8Array(original.bytes).buffer)
        })
        buffer = { ready }
        this.buffers.set(key, buffer)
        void ready.catch(() => { if (this.buffers.get(key) === buffer) this.buffers.delete(key) })
      }
      buffer.decoded = await buffer.ready
      return { track, buffer: buffer.decoded }
    }))
    if (sequence !== this.sequence || context.state === 'closed') return undefined
    const at = context.currentTime + 0.04, from = startFrame / content.fps
    for (const { track, buffer } of tracks) {
      const trackStart = track.startFrame / content.fps, start = Math.max(from, trackStart)
      const end = Math.min(content.frameCount, track.startFrame + track.durationFrames) / content.fps
      const offset = track.trimStartSeconds + start - trackStart
      const duration = Math.min(end - start, buffer.duration - offset)
      if (duration <= 0 || track.volume === 0) continue
      const source = context.createBufferSource(), gain = context.createGain(), entry = { source, gain, trackVolume: track.volume }
      source.buffer = buffer
      source.playbackRate.value = rate
      gain.gain.value = track.volume * this.volume
      source.connect(gain); gain.connect(context.destination); this.sources.add(entry)
      source.onended = () => { source.disconnect(); gain.disconnect(); this.sources.delete(entry) }
      // Web Audio takes offset and duration in buffer seconds. Only the delay
      // until the track starts is measured in wall-clock seconds.
      source.start(at + (start - from) / rate, offset, duration)
    }
    return now() + (at - context.currentTime) * 1000
  }
  pause(): void {
    this.sequence++
    for (const { source, gain } of this.sources) { try { source.stop() } catch { /* Already ended. */ } source.disconnect(); gain.disconnect() }
    this.sources.clear()
  }
  dispose(): void { this.pause(); this.buffers.clear(); if (this.context?.state !== 'closed') void this.context?.close().catch(() => {}); this.context = undefined }
}
