import { spawn } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { atomicWriteJson } from '../persistence/atomicJson'
import { localVideoInput, verifiedLocalVideoFile } from '../videos/localVideoFfmpeg'
import { bundledVideoTranscoder } from '../videos/videoPreviewProxy'

const BINS = 256
const RATE = 8000

async function decode(file: string, durationMs: number): Promise<number[]> {
  const original = await verifiedLocalVideoFile(file)
  return new Promise((resolve, reject) => {
    const child = spawn(bundledVideoTranscoder(), ['-nostdin', '-hide_banner', '-v', 'error', ...localVideoInput(original), '-map', '0:a:0',
      '-vn', '-sn', '-t', String(durationMs / 1000), '-ac', '1', '-ar', String(RATE), '-c:a', 'pcm_s16le', '-f', 's16le', 'pipe:1'],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    const peaks = Array<number>(BINS).fill(0)
    let sample = 0
    let carry: number | undefined
    const samples = Math.max(1, Math.ceil(durationMs * RATE / 1000))
    const add = (value: number) => {
      if (sample >= samples) return
      const index = Math.min(BINS - 1, Math.floor(sample++ * BINS / samples))
      peaks[index] = Math.max(peaks[index]!, Math.abs(value) / 32768)
    }
    child.stdout.on('data', (bytes: Buffer) => {
      let index = 0
      if (carry !== undefined && bytes.length) {
        add((carry | (bytes[0]! << 8)) << 16 >> 16)
        carry = undefined
        index++
      }
      for (; index + 1 < bytes.length; index += 2) add(bytes.readInt16LE(index))
      if (index < bytes.length) carry = bytes[index]
    })
    const timer = setTimeout(() => child.kill(), 45_000)
    child.once('error', () => { clearTimeout(timer); reject(new Error('edit_project_waveform_decode_failed')) })
    child.once('close', code => { clearTimeout(timer); resolve(code === 0 && sample ? peaks : []) })
  })
}

/** Only derived data is cached; export always resolves the checked original. */
export class EditProjectWaveforms {
  private readonly pending = new Map<string, Promise<readonly number[]>>()
  private active = 0
  private readonly waiting: (() => void)[] = []
  constructor(private readonly directory: string) {}
  get(hash: string, durationMs: number, file: string): Promise<readonly number[]> {
    if (!/^[a-f0-9]{64}$/u.test(hash) || !Number.isSafeInteger(durationMs) || durationMs < 1 || durationMs > 86_400_000)
      return Promise.reject(new Error('edit_project_waveform_invalid'))
    const key = `${hash}-${durationMs}`
    const previous = this.pending.get(key)
    if (previous) return previous
    if (this.pending.size >= 64) return Promise.reject(new Error('edit_project_waveform_busy'))
    const result = this.readOrDecode(key, file, durationMs).finally(() => this.pending.delete(key))
    this.pending.set(key, result)
    return result
  }
  private async readOrDecode(key: string, file: string, durationMs: number): Promise<readonly number[]> {
    const path = join(this.directory, `waveform-v1-${key}.json`)
    try {
      const peaks: unknown = JSON.parse(await readFile(path, 'utf8'))
      if (Array.isArray(peaks) && peaks.length === BINS && peaks.every(x => Number.isFinite(x) && x >= 0 && x <= 1)) return peaks
    } catch { /* cache is disposable */ }
    if (this.active >= 2) await new Promise<void>(resume => { this.waiting.push(resume) })
    else this.active++
    try {
      const peaks = await decode(file, durationMs)
      if (peaks.length) await mkdir(this.directory, { recursive: true }).then(() => atomicWriteJson(path, peaks)).catch(() => undefined)
      return peaks
    } finally {
      const next = this.waiting.shift()
      if (next) next()
      else this.active--
    }
  }
}
