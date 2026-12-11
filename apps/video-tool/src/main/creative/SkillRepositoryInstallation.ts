import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { lstat, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fromBuffer } from 'yauzl'
import type { CreativeExtensions } from './CreativeExtensions'

const MAX_ARCHIVE = 32 * 1024 * 1024, MAX_EXTRACTED = 16 * 1024 * 1024, MAX_FILES = 1000
const executableExtension = /\.(?:exe|dll|com|scr|msi|msp|node|jar|wasm|bat|cmd|ps1|vbs|sh|zip|tar|tgz|gz|7z|rar)$/i
const packageName = /^(?:package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|\.npmrc)$/i
const within = (root: string, target: string) => { const rel = relative(root, target); return !rel || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`)) }
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const jobs = new Map<string, Promise<unknown>>()
type Result = Readonly<{ repository: string; ref: string; commit: string; archiveSha256: string; result: unknown }>
type Ledger = { fingerprint: string; commit: string; result?: Result }
type Options = Readonly<{
  operationId: string; repository: string; ref: string; skillSubdirectory?: string
  stagingRoot: string; extensions: Pick<CreativeExtensions, 'installSkill'>
  fetchImpl: (url: string, init: RequestInit) => Promise<Response>; signal?: AbortSignal
}>
function cleanRelative(value: string): string {
  if (!value || value.includes('\\') || value.includes('\0') || value.startsWith('/') || /^[a-z]:/i.test(value)) throw new Error('Skill archive contains an invalid path.')
  const parts = value.replace(/\/$/, '').split('/')
  if (parts.some(part => !part || part === '..' || part === '.' || /[<>:"|?*\u0000-\u001f]/.test(part) || /[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) throw new Error('Skill archive contains an unsafe Windows path.')
  return parts.join('/')
}
async function bytes(response: Response, limit: number, signal?: AbortSignal): Promise<Buffer> {
  if (!response.ok || !response.body) throw new Error(`Skill repository request failed (${response.status}).`)
  const chunks: Uint8Array[] = []; let total = 0
  const reader = response.body.getReader()
  try { while (true) { if (signal?.aborted) throw signal.reason ?? new Error('Skill installation cancelled.'); const next = await reader.read(); if (next.done) break; total += next.value.length; if (total > limit) throw new Error('Skill download exceeds the managed limit.'); chunks.push(next.value) } }
  finally { await reader.cancel().catch(() => undefined) }
  return Buffer.concat(chunks)
}
async function readLedger(file: string): Promise<Ledger | undefined> {
  try { return JSON.parse(await readFile(file, 'utf8')) as Ledger } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error }
}
async function saveLedger(file: string, ledger: Ledger): Promise<void> { const next = `${file}.next`; await writeFile(next, JSON.stringify(ledger), 'utf8'); await rename(next, file) }

/** Resolves GitHub refs once and imports data-only Skills. Main owns all network and local writes. */
export async function installSkillFromGitHub(options: Options): Promise<Result> {
  if (!options.operationId || options.operationId.length > 500) throw new Error('A stable Skill installation operation identity is required.')
  // One Main process owns installation. Serialize replay before touching deterministic staging.
  const key = `${resolve(options.stagingRoot)}:${hash(options.operationId)}`
  const previous = jobs.get(key) ?? Promise.resolve()
  const pending = previous.catch(() => undefined).then(() => install(options))
  jobs.set(key, pending)
  try { return await pending } finally { if (jobs.get(key) === pending) jobs.delete(key) }
}
async function install(options: Options): Promise<Result> {
  options.signal?.throwIfAborted()
  const parsed = new URL(options.repository)
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'github.com' || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.port) throw new Error('Use a clean HTTPS github.com repository URL.')
  const parts = parsed.pathname.replace(/\/$/, '').replace(/\.git$/, '').split('/').filter(Boolean)
  if (parts.length !== 2 || parts.some(part => !/^[a-zA-Z0-9_.-]+$/.test(part) || part === '.' || part === '..')) throw new Error('Use a repository URL with exactly an owner and repository name.')
  if (!options.ref || options.ref.length > 200 || options.ref.includes('\0') || options.ref.includes('..') || !/^[a-zA-Z0-9_./-]+$/.test(options.ref)) throw new Error('Choose an explicit repository tag, commit or ref.')
  const [owner, repo] = parts.map(part => part.toLowerCase()) as [string, string], repository = `https://github.com/${owner}/${repo}`
  const subdirectory = options.skillSubdirectory ? cleanRelative(options.skillSubdirectory) : ''
  const fingerprint = hash(JSON.stringify({ repository, ref: options.ref, subdirectory }))
  await mkdir(options.stagingRoot, { recursive: true }); const root = await realpath(options.stagingRoot)
  const ledgerPath = join(root, `repository-${hash(options.operationId)}.json`)
  let ledger = await readLedger(ledgerPath)
  if (ledger && ledger.fingerprint !== fingerprint) throw new Error('This Skill operation identity has different repository input.')
  if (ledger?.result) return ledger.result
  const init: RequestInit = { headers: { accept: 'application/vnd.github+json', 'user-agent': 'HoodMagic-Skill-Installer' }, redirect: 'manual', ...(options.signal ? { signal: options.signal } : {}) }
  if (!ledger) {
    const resolved = JSON.parse((await bytes(await options.fetchImpl(`https://api.github.com/repos/${owner}/${repo}/commits/${encodeURIComponent(options.ref)}`, init), 512 * 1024, options.signal)).toString('utf8')) as { sha?: unknown }
    if (typeof resolved.sha !== 'string' || !/^[a-f0-9]{40}$/i.test(resolved.sha)) throw new Error('GitHub did not return a fixed commit identity.')
    ledger = { fingerprint, commit: resolved.sha.toLowerCase() }
    // Freeze a moving branch before downloading. A crash/retry uses this same fixed commit.
    await saveLedger(ledgerPath, ledger)
  }
  const commit = ledger.commit
  let url = `https://api.github.com/repos/${owner}/${repo}/zipball/${commit}`
  let response = await options.fetchImpl(url, init)
  for (let i = 0; [301, 302, 303, 307, 308].includes(response.status); i++) {
    if (i >= 2) throw new Error('Skill archive redirect limit exceeded.')
    const location = response.headers.get('location'); if (!location) throw new Error('Skill archive redirect has no destination.')
    const next = new URL(location, url)
    if (next.protocol !== 'https:' || !['api.github.com', 'codeload.github.com', 'github.com'].includes(next.hostname) || next.username || next.password || next.port || !next.pathname.toLowerCase().includes(`/${owner}/${repo}/`) || !next.pathname.toLowerCase().includes(commit)) throw new Error('Skill archive redirected outside the fixed GitHub repository commit.')
    url = next.href; response = await options.fetchImpl(url, init)
  }
  const archive = await bytes(response, MAX_ARCHIVE, options.signal), archiveSha256 = hash(archive)
  const staging = join(root, `skill-${hash(options.operationId)}`)
  if (!within(root, resolve(staging))) throw new Error('Invalid managed staging directory.')
  try { const stat = await lstat(staging); if (!stat.isDirectory() || stat.isSymbolicLink() || await realpath(staging) !== resolve(staging)) throw new Error('Invalid managed staging entry.'); await rm(staging, { recursive: true }) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
  await mkdir(staging)
  try {
    await new Promise<void>((done, fail) => fromBuffer(archive, { lazyEntries: true, validateEntrySizes: true }, (error, zip) => {
      if (error || !zip) { fail(error ?? new Error('Invalid Skill archive.')); return }
      let rootFolder: string | undefined; let total = 0, count = 0
      const abort = () => { zip.close(); fail(new Error('Skill installation cancelled.')) }
      options.signal?.addEventListener('abort', abort, { once: true })
      const reject = (reason: unknown) => { options.signal?.removeEventListener('abort', abort); zip.close(); fail(reason) }
      zip.once('error', reject)
      zip.on('entry', entry => {
        void (async () => {
          options.signal?.throwIfAborted()
          const name = cleanRelative(entry.fileName), segments = name.split('/')
          rootFolder ??= segments[0]
          if (segments[0] !== rootFolder) throw new Error('Skill archive has multiple roots.')
          const unixType = (entry.externalFileAttributes >>> 16) & 0xf000
          if (unixType === 0xa000 || (unixType !== 0 && unixType !== 0x8000 && unixType !== 0x4000) || (entry.externalFileAttributes & 0x400) !== 0) throw new Error('Skill archives cannot contain links or special files.')
          const repoPath = segments.slice(1).join('/')
          if (!repoPath || (subdirectory && repoPath !== subdirectory && !repoPath.startsWith(`${subdirectory}/`))) { zip.readEntry(); return }
          const local = subdirectory ? repoPath.slice(subdirectory.length + 1) : repoPath
          if (!local || entry.fileName.endsWith('/')) { zip.readEntry(); return }
          const relativePath = cleanRelative(local)
          if (relativePath.split('/').some(part => ['.git', 'node_modules', '.opencode', '.codex'].includes(part.toLowerCase())) || executableExtension.test(relativePath) || packageName.test(relativePath.split('/').at(-1)!)) throw new Error('This Skill contains an executable package or environment configuration. Install documentation-only Skill files.')
          total += entry.uncompressedSize; count++
          if (total > MAX_EXTRACTED || count > MAX_FILES || entry.uncompressedSize > MAX_EXTRACTED) throw new Error('Skill extraction exceeds the managed limit.')
          const destination = resolve(staging, relativePath); if (!within(staging, destination)) throw new Error('Skill extraction path escaped its staging directory.')
          await mkdir(resolve(destination, '..'), { recursive: true })
          await new Promise<void>((resolveStream, rejectStream) => zip.openReadStream(entry, (streamError, stream) => { if (streamError || !stream) { rejectStream(streamError ?? new Error('Missing Skill archive stream.')); return } void pipeline(stream, createWriteStream(destination, { flags: 'wx' }), { ...(options.signal ? { signal: options.signal } : {}) }).then(resolveStream, rejectStream) }))
          zip.readEntry()
        })().catch(reject)
      })
      zip.once('end', () => { options.signal?.removeEventListener('abort', abort); count ? done() : fail(new Error('No Skill files exist in the selected repository directory.')) })
      zip.readEntry()
    }))
    const skillBytes = await readFile(join(staging, 'SKILL.md')); new TextDecoder('utf-8', { fatal: true }).decode(skillBytes)
    const result = await options.extensions.installSkill(options.operationId, staging, `github:${owner}/${repo}${subdirectory ? `/${subdirectory}` : ''}`, `${options.ref}@${commit}`)
    const completed = { repository, ref: options.ref, commit, archiveSha256, result }
    await saveLedger(ledgerPath, { ...ledger, result: completed })
    return completed
  } finally {
    if (!within(root, resolve(staging))) throw new Error('Refusing to remove an invalid staging directory.')
    await rm(staging, { recursive: true, force: true })
  }
}
