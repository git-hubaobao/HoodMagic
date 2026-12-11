import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, realpath } from 'node:fs/promises'
import { isAbsolute, relative, sep } from 'node:path'

/** Reads every byte without loading whole videos into memory. Paths never leave Main. */
export async function inspectCreativeLocalOriginal(id: string, path: string, options: { roots?: readonly string[]; sha256?: string; sizeBytes?: number } = {}): Promise<{ id: string; sha256: string; sizeBytes: number }> {
  const info = await lstat(path)
  if (!info.isFile() || info.isSymbolicLink() || info.size <= 0 || options.sizeBytes !== undefined && options.sizeBytes !== info.size) throw new Error('The delivery original is missing or has a different size.')
  const canonical = await realpath(path)
  if (options.roots) {
    let contained = false
    for (const root of options.roots) {
      try { const child = relative(await realpath(root), canonical); if (child && child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child)) contained = true } catch { /* A missing optional legacy root grants no access. */ }
    }
    if (!contained) throw new Error('The delivery original is outside managed roots.')
  }
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(canonical)) hash.update(chunk as Buffer)
  const sha256 = hash.digest('hex'), after = await lstat(path)
  if (!after.isFile() || after.isSymbolicLink() || after.size !== info.size || after.mtimeMs !== info.mtimeMs || after.ino !== info.ino || await realpath(path) !== canonical || options.sha256 !== undefined && options.sha256.replace(/^sha256:/u, '') !== sha256) throw new Error('The delivery original changed or failed its content identity check.')
  return { id, sha256, sizeBytes: info.size }
}
