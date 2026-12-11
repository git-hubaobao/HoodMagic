import type { JsonObject } from '@hoodmagic/generation-core'
import { sanitizeGenerationInputSnapshot } from '@hoodmagic/video-core'

/** Main-only durable facts recovered from a persisted graph snapshot. */
export const assetContentIdentitiesFromGraphSnapshot = (
  graphSnapshot: JsonObject | undefined,
): Readonly<Record<string, string | undefined>> => {
  const snapshot = sanitizeGenerationInputSnapshot(graphSnapshot)
  if (!snapshot) return Object.freeze({})
  const identities: Record<string, string | undefined> = {}
  for (const reference of snapshot.references) {
    if (reference.source.kind === 'asset') identities[reference.source.assetId] = reference.contentIdentity
  }
  return Object.freeze(identities)
}

/** Ambiguous reused AssetItem identities intentionally resolve to undefined. */
export const assetMediaKindsFromGraphSnapshot = (
  graphSnapshot: JsonObject | undefined,
): Readonly<Record<string, 'image' | 'video' | 'audio' | undefined>> => {
  const snapshot = sanitizeGenerationInputSnapshot(graphSnapshot)
  if (!snapshot) return Object.freeze({})
  const mediaKinds: Record<string, 'image' | 'video' | 'audio' | undefined> = {}
  const ambiguous = new Set<string>()
  for (const reference of snapshot.references) {
    if (reference.source.kind !== 'asset') continue
    const assetId = reference.source.assetId
    if (ambiguous.has(assetId)) continue
    const current = mediaKinds[assetId]
    if (current === undefined || current === reference.mediaKind) {
      mediaKinds[assetId] = reference.mediaKind
    } else {
      ambiguous.add(assetId)
      mediaKinds[assetId] = undefined
    }
  }
  return Object.freeze(mediaKinds)
}

export const mergeVerifiedAssetContentIdentities = (
  snapshotIdentities: Readonly<Record<string, string | undefined>>,
  resolvedIdentities: Readonly<Record<string, string | undefined>>,
): Readonly<Record<string, string | undefined>> => {
  const merged = { ...snapshotIdentities }
  for (const [assetId, contentIdentity] of Object.entries(resolvedIdentities)) {
    const current = merged[assetId]
    if (current !== undefined && contentIdentity !== undefined && current !== contentIdentity) {
      throw Object.assign(new Error('A persisted asset material identity changed before submission.'), {
        code: 'material_asset_stale',
      })
    }
    merged[assetId] = contentIdentity
  }
  return Object.freeze(merged)
}
