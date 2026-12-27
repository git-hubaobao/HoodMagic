import { spawn } from 'node:child_process'
import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { dirname, join, toNamespacedPath } from 'node:path'
import { bundledVideoTranscoder } from './videoPreviewProxy'

export type VideoDisplayFacts = Readonly<{ displayWidth: number; displayHeight: number }>
const valid = (value: unknown): value is VideoDisplayFacts => {
  const facts = value as VideoDisplayFacts | undefined
  return !!facts && [facts.displayWidth, facts.displayHeight].every((n) => Number.isFinite(n) && n > 0 && n <= 65536)
}
const pending = new Map<string, Promise<VideoDisplayFacts | undefined>>()
let active = 0
const waiting: (() => void)[] = []

/** Decodes only one frame with the bundled decoder. No input-reference size/admission limits apply. */
const probe = async (path: string): Promise<VideoDisplayFacts | undefined> => {
  if (active >= 2 && waiting.length >= 16) return undefined
  if (active >= 2) await new Promise<void>((resolve) => waiting.push(resolve))
  else active++
  try {
    return await new Promise((resolve) => {
      const child = spawn(
        bundledVideoTranscoder(),
        [
          '-nostdin',
          '-hide_banner',
          '-loglevel',
          'info',
          '-protocol_whitelist',
          'file',
          '-threads',
          '1',
          '-max_alloc',
          '67108864',
          '-i',
          toNamespacedPath(path),
          '-map',
          '0:v:0',
          '-an',
          '-vf',
          'showinfo',
          '-frames:v',
          '1',
          '-f',
          'null',
          '-',
        ],
        { windowsHide: true, shell: false, stdio: ['ignore', 'ignore', 'pipe'] },
      )
      let diagnostics = ''
      const timeout = setTimeout(() => {
        child.kill()
        resolve(undefined)
      }, 15_000)
      child.stderr.on('data', (chunk: Buffer) => {
        diagnostics += chunk.toString('utf8')
        if (diagnostics.length > 65536) {
          child.kill()
          diagnostics = ''
        }
      })
      child.once('error', () => {
        clearTimeout(timeout)
        resolve(undefined)
      })
      child.once('close', (code) => {
        clearTimeout(timeout)
        // showinfo runs after autorotation; sample aspect remains explicit.
        const match = /\[Parsed_showinfo[^\]]*\][^\r\n]*\bn:\s*0\b[^\r\n]*\bsar:(\d+)\/(\d+)\s+s:(\d+)x(\d+)/u.exec(
          diagnostics,
        )
        if (code !== 0 || !match) return resolve(undefined)
        const sar = Number(match[1]) > 0 && Number(match[2]) > 0 ? Number(match[1]) / Number(match[2]) : 1
        const result = { displayWidth: Number(match[3]) * sar, displayHeight: Number(match[4]) }
        resolve(valid(result) ? result : undefined)
      })
    })
  } finally {
    const next = waiting.shift()
    if (next) next()
    else active--
  }
}

/** Only Main-owned, integrity-checked materializer files are accepted by callers. */
export const inspectVideoDisplayFacts = (path: string, sha256: string): Promise<VideoDisplayFacts | undefined> => {
  if (!/^[a-f0-9]{64}$/u.test(sha256)) return Promise.resolve(undefined)
  const key = `${path}:${sha256}`
  const prior = pending.get(key)
  if (prior) return prior
  const operation = (async () => {
    const directory = join(dirname(path), 'display-facts-v1')
    await mkdir(directory, { recursive: true })
    const info = await lstat(directory)
    if (
      !info.isDirectory() ||
      info.isSymbolicLink() ||
      (await realpath(directory)) !== join(await realpath(dirname(path)), 'display-facts-v1')
    )
      return undefined
    const target = join(directory, `${sha256}.json`)
    const cachedInfo = await lstat(target).catch(() => undefined)
    if (cachedInfo && (!cachedInfo.isFile() || cachedInfo.isSymbolicLink() || cachedInfo.size > 256)) return undefined
    if (cachedInfo) {
      const cached: unknown = await readFile(target, 'utf8')
        .then(JSON.parse)
        .catch(() => undefined)
      if (valid(cached)) return cached
    }
    const facts = await probe(path)
    if (facts) await writeFile(target, JSON.stringify(facts), { flag: 'wx' }).catch(() => undefined)
    return facts
  })().catch(() => undefined)
  pending.set(key, operation)
  // Include failures in the bounded session cache to avoid retrying on every render.
  void operation.finally(() => {
    const oldest = pending.keys().next().value
    if (pending.size > 128 && oldest) pending.delete(oldest)
  })
  return operation
}
