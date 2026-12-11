import type { ManagedImageInputContent } from './ManagedImageInputStore'

/**
 * Preserves only verified local-image attributes when crossing from the
 * managed store into Main-process protocol or promotion adapters.
 */
export const toResolvedNativeImageContent = (content: ManagedImageInputContent) =>
  Object.freeze({
    contentHash: content.descriptor.contentHash,
    mimeType: content.descriptor.mimeType,
    sizeBytes: content.descriptor.sizeBytes,
    filePath: content.filePath,
    bytes: content.bytes,
  })
