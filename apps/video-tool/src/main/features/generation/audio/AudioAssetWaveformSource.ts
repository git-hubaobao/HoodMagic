import { createHash } from 'node:crypto'
import { lstat, realpath } from 'node:fs/promises'
import { readBoundedRegularFile } from '../../../images/readBoundedRegularFile'
import type { LocalAudioReferenceContent } from './AudioReferenceResolver'
import type { AudioWaveformOriginal } from './AudioWaveformService'

const MAX_SOURCE_BYTES = 64 * 1024 * 1024
const SHA256 = /^[a-f0-9]{64}$/u

/** The resolver accepts only persisted asset identities, never renderer URLs or paths. */
export function createAudioAssetWaveformSource(
  resolveAsset: (assetId: string) => Promise<LocalAudioReferenceContent | undefined>,
): (assetId: string) => Promise<AudioWaveformOriginal | undefined> {
  const verified = new Map<string, { signature: string; original: AudioWaveformOriginal }>()
  const pending = new Map<string, Promise<AudioWaveformOriginal | undefined>>()
  return async (assetId) => {
    const existing = pending.get(assetId)
    if (existing) return existing
    if (pending.size >= 2) return undefined
    const operation = (async () => {
      const source = await resolveAsset(assetId)
      if (!source || source.mediaKind !== 'audio' || source.mimeType && !source.mimeType.startsWith('audio/')) return undefined
      const before = await lstat(source.filePath)
      if (!before.isFile() || before.isSymbolicLink() || before.size < 1 || before.size > MAX_SOURCE_BYTES ||
        source.sizeBytes !== undefined && source.sizeBytes !== before.size) return undefined
      const path = await realpath(source.filePath)
      const signature = `${path}:${before.dev}:${before.ino}:${before.size}:${before.mtimeMs}:${before.ctimeMs}:${source.contentHash ?? ''}`
      const cached = verified.get(assetId)
      if (cached?.signature === signature) return cached.original
      const bytes = await readBoundedRegularFile(path, MAX_SOURCE_BYTES)
      const contentHash = createHash('sha256').update(bytes).digest('hex')
      if (source.contentHash && (!SHA256.test(source.contentHash) || source.contentHash !== contentHash)) return undefined
      const after = await lstat(source.filePath)
      if (after.isSymbolicLink() || before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size ||
        before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs || await realpath(source.filePath) !== path) return undefined
      const original = { filePath: path, contentHash, metadata: { ...(source.durationMs === undefined ? {} : { durationMs: source.durationMs }) } }
      if (verified.size >= 64) verified.delete(verified.keys().next().value as string)
      verified.set(assetId, { signature, original })
      return original
    })().catch(() => undefined)
    pending.set(assetId, operation)
    try { return await operation } finally { pending.delete(assetId) }
  }
}
