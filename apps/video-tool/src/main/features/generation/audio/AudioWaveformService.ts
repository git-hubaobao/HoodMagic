import { spawn } from 'node:child_process'
import type { AudioWaveformDto } from '../../../../shared/ipc/audioGeneration'
import { bundledVideoTranscoder } from '../../../videos/videoPreviewProxy'
import type { StoredAudioArtifact } from './AudioArtifactTypes'

const SAMPLE_RATE = 2000
const MAX_SECONDS = 600
const MAX_BYTES = SAMPLE_RATE * MAX_SECONDS * 2
const unavailable: AudioWaveformDto = { status: 'unavailable' }
export type AudioWaveformOriginal = Readonly<{
  filePath: string
  contentHash: string
  metadata: Readonly<{ durationMs?: number }>
}>

export const peaksFromPcm = (pcm: Buffer): AudioWaveformDto => {
  const samples = Math.floor(pcm.length / 2)
  if (!samples || pcm.length > MAX_BYTES) return unavailable
  const count = Math.min(512, samples)
  const peaks = Array.from({ length: count }, (_, bucket) => {
    let peak = 0
    for (
      let index = Math.floor((bucket * samples) / count);
      index < Math.floor(((bucket + 1) * samples) / count);
      index++
    ) {
      peak = Math.max(peak, Math.abs(pcm.readInt16LE(index * 2)) / 32768)
    }
    return peak
  })
  return { status: 'ready', peaks, duration: samples / SAMPLE_RATE }
}

/** Never decodes in Renderer. Both the source and content identity come from the managed store. */
export const decodeAudioWaveform = (
  artifact: Pick<StoredAudioArtifact, 'filePath'>,
  options?: Readonly<{ sampleSeconds?: number; signal?: AbortSignal }>,
): Promise<AudioWaveformDto> =>
  new Promise((resolve) => {
    // Main capture uses a short decode to prove readability without imposing
    // the waveform UI's ten-minute limit on archived originals.
    const sampleSeconds = options?.sampleSeconds
    if (sampleSeconds !== undefined && (!Number.isFinite(sampleSeconds) || sampleSeconds <= 0 || sampleSeconds > 10)) {
      resolve(unavailable)
      return
    }
    if (options?.signal?.aborted) {
      resolve(unavailable)
      return
    }
    const maxBytes = sampleSeconds === undefined ? MAX_BYTES : SAMPLE_RATE * (sampleSeconds + 1) * 2
    const child = spawn(
      bundledVideoTranscoder(),
      [
        '-nostdin',
        '-hide_banner',
        '-loglevel',
        'error',
        '-protocol_whitelist',
        'file,pipe',
        '-threads',
        '1',
        '-max_alloc',
        '67108864',
        '-i',
        artifact.filePath,
        '-vn',
        '-t',
        String(sampleSeconds ?? MAX_SECONDS + 1),
        '-ac',
        '1',
        '-ar',
        String(SAMPLE_RATE),
        '-f',
        's16le',
        'pipe:1',
      ],
      { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'ignore'] },
    )
    const chunks: Buffer[] = []
    let size = 0
    let settled = false
    const finish = (result: AudioWaveformDto): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      options?.signal?.removeEventListener('abort', abort)
      resolve(result)
    }
    const timer = setTimeout(() => {
      child.kill()
      finish(unavailable)
    }, 15_000)
    const abort = (): void => {
      child.kill()
      finish(unavailable)
    }
    options?.signal?.addEventListener('abort', abort, { once: true })
    if (options?.signal?.aborted) abort()
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > maxBytes) {
        child.kill()
        finish(unavailable)
      } else chunks.push(chunk)
    })
    child.once('error', () => finish(unavailable))
    child.once('close', (code) =>
      finish(code === 0 && size <= maxBytes ? peaksFromPcm(Buffer.concat(chunks)) : unavailable),
    )
  })

export class AudioWaveformService {
  private readonly cache = new Map<string, AudioWaveformDto>()
  private readonly pending = new Map<string, Promise<AudioWaveformDto>>()
  constructor(private readonly decode = decodeAudioWaveform) {}

  async get(artifact: AudioWaveformOriginal): Promise<AudioWaveformDto> {
    const key = `pcm-peaks-v1:${artifact.contentHash}`
    const cached = this.cache.get(key)
    if (cached) return cached
    const pending = this.pending.get(key)
    if (pending) return pending
    // No unbounded queue when a large version list enters the viewport.
    if (this.pending.size >= 2 || (artifact.metadata.durationMs ?? 0) > MAX_SECONDS * 1000) return unavailable
    const operation = Promise.resolve()
      .then(() => this.decode(artifact))
      .catch(() => unavailable)
    this.pending.set(key, operation)
    try {
      const result = await operation
      if (this.cache.size >= 64) this.cache.delete(this.cache.keys().next().value as string)
      this.cache.set(key, result)
      return result
    } finally {
      this.pending.delete(key)
    }
  }
}
