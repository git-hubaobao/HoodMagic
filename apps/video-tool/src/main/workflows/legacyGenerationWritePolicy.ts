/**
 * Legacy image/video snapshots are migration input and read-only projections.
 *
 * Availability flags may stop V2 submission, but they must never restore a
 * second writable legacy runtime. A disabled V2 command therefore fails
 * closed while existing legacy projections remain readable.
 */
export const LEGACY_GENERATION_WRITE_POLICY = Object.freeze({
  generationRuntimeV2: true,
  legacyImageWritesEnabled: false,
  legacyVideoWritesEnabled: false,
})
