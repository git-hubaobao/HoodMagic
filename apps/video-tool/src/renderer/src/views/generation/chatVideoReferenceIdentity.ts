import type { ChatVideoDraft } from '@hoodmagic/storage'
import type { AssetItem } from '@hoodmagic/video-core'
import { toSelectedMedia, type SelectedMedia } from './videoGenerationModel'

type PersistedReference = NonNullable<ChatVideoDraft['composer']>['videoReferences'][number]

/** Legacy records are resolved only by their original exact asset identity. */
export function restoreChatVideoReferences(
  references: readonly PersistedReference[],
  assets: readonly AssetItem[],
): SelectedMedia[] {
  const byId = new Map(assets.map((asset) => [asset.id, asset]))
  const selections = new Set<string>()
  return references.map((reference, index) => {
    let id = reference.selectionId ?? `selection:${index}:${reference.assetId}`
    if (selections.has(id)) id = crypto.randomUUID()
    selections.add(id)
    const asset = byId.get(reference.assetId)
    return asset ? { ...toSelectedMedia(asset), id, role: reference.role } : {
      id, assetId: reference.assetId, missing: true,
      name: reference.assetId, url: `asset://${reference.assetId}`,
      type: reference.role === 'reference_video' ? 'Video' : reference.role === 'reference_audio' ? 'Audio' : 'Image',
      role: reference.role,
    }
  })
}

export function refreshChatVideoReferences(current: SelectedMedia[], assets: readonly AssetItem[]): SelectedMedia[] {
  const byId = new Map(assets.map((asset) => [asset.id, asset]))
  let changed = false
  const next = current.map((item) => {
    const assetId = item.assetId ?? item.id
    const asset = byId.get(assetId)
    // An incomplete list refresh is not authority to delete a previously resolved reference.
    if (!asset) return item
    if (item.assetId === assetId && !item.missing && item.url === asset.assetUrl && item.previewUrl === asset.url && item.name === asset.name) return item
    changed = true
    return { ...toSelectedMedia(asset), id: item.id, role: item.role }
  })
  return changed ? next : current
}

export function persistChatVideoReferences(items: readonly SelectedMedia[]): PersistedReference[] {
  return items.map((item) => ({ selectionId: item.id, assetId: item.assetId ?? item.id, role: item.role }))
}
