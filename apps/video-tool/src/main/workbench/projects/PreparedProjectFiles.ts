import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { link, lstat, mkdir, open, readFile, realpath, unlink } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'

const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'
const inside = (root: string, path: string): boolean => { const child = relative(root, path); return child !== '' && child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child) }

/** Main-only, create-once publication of a verified file. Never overwrites an existing graph or original. */
export async function publishPreparedProjectFile(root: string, target: string, source: { bytes: Uint8Array } | { filePath: string; sha256: string; sizeBytes: number }): Promise<void> {
  const absoluteRoot = resolve(root), absoluteTarget = resolve(target)
  if (!inside(absoluteRoot, absoluteTarget)) throw new WorkbenchInputError('invalid_prepared_path', 'The prepared project file is outside its owned directory.')
  await mkdir(dirname(absoluteTarget), { recursive: true, mode: 0o700 })
  const anchoredRoot = await realpath(absoluteRoot), anchoredDirectory = await realpath(dirname(absoluteTarget))
  if (anchoredRoot !== anchoredDirectory && !inside(anchoredRoot, anchoredDirectory)) throw new WorkbenchInputError('invalid_prepared_path', 'The prepared project directory left its owned root.')
  const expectedHash = 'bytes' in source ? createHash('sha256').update(source.bytes).digest('hex') : source.sha256
  const expectedBytes = 'bytes' in source ? source.bytes.byteLength : source.sizeBytes
  const verify = async (): Promise<boolean> => {
    let info
    try { info = await lstat(absoluteTarget) } catch (error) { if (missing(error)) return false; throw error }
    if (!info.isFile() || info.isSymbolicLink() || info.size !== expectedBytes) throw new WorkbenchInputError('prepared_project_file_conflict', 'A prepared project file already exists with different contents. It was not overwritten.')
    const hash = createHash('sha256')
    for await (const bytes of createReadStream(absoluteTarget)) hash.update(bytes as Buffer)
    if (hash.digest('hex') !== expectedHash) throw new WorkbenchInputError('prepared_project_file_conflict', 'A prepared project file already exists with different contents. It was not overwritten.')
    return true
  }
  if (await verify()) return
  const temporary = join(anchoredDirectory, `.project-${randomUUID()}.part`)
  let owned = false
  try {
    const hash = createHash('sha256'); let copied = 0
    const input = 'bytes' in source ? Readable.from([source.bytes]) : createReadStream(source.filePath)
    const output = createWriteStream(temporary, { flags: 'wx', mode: 0o600 }); output.once('open', () => { owned = true })
    const meter = new Transform({ transform(bytes: Buffer, _encoding, next) { copied += bytes.byteLength; if (copied > expectedBytes) return next(new WorkbenchInputError('project_original_changed', 'The original grew during project preparation.')); hash.update(bytes); next(null, bytes) } })
    await pipeline(input, meter, output)
    if (copied !== expectedBytes || hash.digest('hex') !== expectedHash) throw new WorkbenchInputError('project_original_changed', 'The original failed its final project preparation checksum.')
    const handle = await open(temporary, 'r+')
    try { await handle.sync() } finally { await handle.close() }
    try { await link(temporary, absoluteTarget) } catch (error) { if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST') throw error }
    await verify()
  } finally { if (owned) await unlink(temporary).catch((error) => { if (!missing(error)) throw error }) }
}

export async function readPreparedProjectJson<T>(root: string, path: string, maxBytes = 32 * 1024 * 1024): Promise<T> {
  if (!inside(resolve(root), resolve(path))) throw new WorkbenchInputError('invalid_prepared_path', 'The project document is outside its owned root.')
  const info = await lstat(path), actual = await realpath(path), parent = await realpath(root)
  if (!info.isFile() || info.isSymbolicLink() || info.size > maxBytes || !inside(parent, actual) || basename(actual) !== basename(path)) throw new WorkbenchInputError('invalid_prepared_path', 'The project document failed its ownership check.')
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readFile(actual))) as T
}
