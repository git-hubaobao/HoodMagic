import { lstat } from 'node:fs/promises'
import { sha256LocalFile } from '../assets/LocalAssetUploadByteVerification'
import { inspectVideoInputFile, type VideoInputMediaFacts } from '../assets/VideoInputMediaFacts'

export type CanonicalVideoFactsProbe = (path: string) => Promise<VideoInputMediaFacts | undefined>
const factsByHash = new Map<string, Promise<VideoInputMediaFacts | undefined>>()

/** Reads actual ISO-BMFF track display transforms and timing. No request ratio, network or file/cache writes. */
export const readCanonicalVideoOutputFacts: CanonicalVideoFactsProbe = async (path) => {
  try {
    const before = await lstat(path)
    // Reuse the existing bounded local input inspector; unsupported/oversized containers remain "not provided".
    if (!before.isFile() || before.isSymbolicLink() || before.size <= 0 || before.size > 200 * 1024 * 1024)
      return undefined
    const hash = await sha256LocalFile(path, before.size)
    let result = factsByHash.get(hash)
    if (!result) {
      result = inspectVideoInputFile(path, 'Video').catch(() => undefined)
      factsByHash.set(hash, result)
      if (factsByHash.size > 64) {
        const oldest = factsByHash.keys().next().value
        if (oldest) factsByHash.delete(oldest)
      }
    }
    const facts = await result
    const after = await lstat(path)
    return after.isFile() &&
      !after.isSymbolicLink() &&
      before.size === after.size &&
      before.mtimeMs === after.mtimeMs &&
      before.ctimeMs === after.ctimeMs
      ? facts
      : undefined
  } catch {
    return undefined
  }
}
