import { execFile } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { atomicPublishFileIfAbsent } from '../persistence/atomicJson'
import { localVideoInput, verifiedLocalVideoFile } from '../videos/localVideoFfmpeg'
import { bundledVideoTranscoder } from '../videos/videoPreviewProxy'

const run = promisify(execFile)
const jpg = (bytes: Buffer) => bytes.length > 4 && bytes.length < 40_000 && bytes[0] === 0xff && bytes[1] === 0xd8
const still = (file: string) => /\.(png|jpe?g|webp|bmp|tiff?|gif)$/iu.test(file)

/** Bounded, regenerable derivatives; cache misses never replace or change source facts. */
export class EditProjectThumbnails {
  private readonly tasks = new Map<string, Promise<string | undefined>>()
  private slots = 0
  private readonly queue: (() => void)[] = []
  constructor(private readonly root: string) {}
  get(file: string, hash: string, timeMs: number) {
    if (!/^[a-f0-9]{64}$/u.test(hash)) return Promise.resolve(undefined)
    const boundary = still(file) ? 0 : Math.floor(timeMs / 250) * 250
    const key = `${hash}-${boundary}`
    const previous = this.tasks.get(key)
    if (previous) return previous
    if (this.tasks.size >= 48) return Promise.resolve(undefined)
    const task = this.obtain(file, key, boundary).finally(() => this.tasks.delete(key))
    this.tasks.set(key, task)
    return task
  }
  private async obtain(file: string, key: string, timeMs: number) {
    const cached = join(this.root, `filmstrip-v1-${key}.jpg`)
    const previous = await readFile(cached).catch(() => undefined)
    if (previous && jpg(previous)) return `data:image/jpeg;base64,${previous.toString('base64')}`
    if (this.slots === 2) await new Promise<void>(resolve => this.queue.push(resolve))
    else this.slots++
    try {
      const original = await verifiedLocalVideoFile(file)
      const { stdout } = await run(bundledVideoTranscoder(), ['-nostdin','-hide_banner','-v','error',
        ...(timeMs ? ['-ss', String(timeMs / 1000)] : []), ...localVideoInput(original), '-map','0:v:0','-an','-sn',
        '-frames:v','1','-vf','scale=128:72:force_original_aspect_ratio=decrease','-threads','1','-c:v','mjpeg','-q:v','5','-f','image2pipe','pipe:1'],
      { windowsHide: true, encoding: 'buffer', timeout: 8000, maxBuffer: 100_000 })
      if (!jpg(stdout)) return undefined
      await mkdir(this.root, { recursive: true }).then(() => atomicPublishFileIfAbsent(cached, stdout)).catch(() => undefined)
      return `data:image/jpeg;base64,${stdout.toString('base64')}`
    } catch { return undefined }
    finally {
      const next = this.queue.shift()
      if (next) next()
      else this.slots--
    }
  }
}
