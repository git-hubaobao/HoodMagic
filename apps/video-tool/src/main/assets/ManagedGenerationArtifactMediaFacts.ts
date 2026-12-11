import { stat } from 'node:fs/promises'
import type { GenerationArtifact } from '@hoodmagic/generation-core'
import { parseManagedContentLocator } from '../../shared/workbench/managedContentLocator'
import type { ManagedContentStore } from '../workbench/library/ManagedContentStore'
import { inspectVideoInputFile, type VideoInputMediaFacts } from './VideoInputMediaFacts'

const caches = new WeakMap<object, Map<string, Promise<VideoInputMediaFacts>>>()

/** Retained originals may predate complete transfer metadata. Measure only
 * after the immutable managed store positively verifies the exact bytes. */
export async function resolveManagedGenerationArtifactMediaFacts(
  artifact: GenerationArtifact,
  store: Pick<ManagedContentStore, 'resolve'>,
): Promise<VideoInputMediaFacts | undefined> {
  if (artifact.locator.kind !== 'controlled_local' || !['image', 'video', 'audio'].includes(artifact.mediaKind))
    return undefined
  const locator = parseManagedContentLocator(artifact.locator.url)
  if (!locator || locator.presentation !== (artifact.mediaKind === 'image' ? 'image' : 'media')) return undefined
  const hash = locator.id.slice(0, 64)
  if (
    artifact.metadata.contentId !== locator.id ||
    artifact.contentIdentity !== `sha256:${hash}` ||
    (artifact.metadata.sha256 ?? artifact.metadata.contentHash) !== hash ||
    (artifact.metadata.sha256 !== undefined && artifact.metadata.sha256 !== hash) ||
    (artifact.metadata.contentHash !== undefined && artifact.metadata.contentHash !== hash)
  )
    return undefined
  const original = await store.resolve(locator.id)
  if (
    original.content.id !== locator.id ||
    original.content.sha256 !== hash ||
    original.content.contentKind !== artifact.mediaKind ||
    original.content.mimeType !== artifact.metadata.mimeType ||
    original.content.sizeBytes !== artifact.metadata.sizeBytes
  )
    return undefined
  // Resolve verifies bytes on every access; only expensive container measurement is cached.
  const file = await stat(original.filePath)
  const key = `${locator.id}:${file.size}:${file.mtimeMs}`
  let cache = caches.get(store)
  if (!cache) {
    cache = new Map()
    caches.set(store, cache)
  }
  let pending = cache.get(key)
  if (!pending) {
    let timer: ReturnType<typeof setTimeout> | undefined
    pending = Promise.race([
      inspectVideoInputFile(
        original.filePath,
        artifact.mediaKind === 'video' ? 'Video' : artifact.mediaKind === 'audio' ? 'Audio' : 'Image',
      ),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Media facts timed out')), 9000)
      }),
    ])
      .finally(() => {
        if (timer) clearTimeout(timer)
      })
      .catch((error) => {
        cache!.delete(key)
        throw error
      })
    cache.set(key, pending)
    if (cache.size > 128) cache.delete(cache.keys().next().value!)
  }
  const facts = await pending
  return facts.mimeType === original.content.mimeType && facts.sizeBytes === original.content.sizeBytes
    ? facts
    : undefined
}
