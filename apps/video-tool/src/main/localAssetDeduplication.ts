import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { type AssetItem, getAssetLibraryKind } from '@hoodmagic/video-core'
import { parseManagedContentLocator } from '../shared/workbench/managedContentLocator'

const retainedInputIdentity = (asset: AssetItem, localDirectory?: string): unknown => {
  const selected = asset.librarySelection
  if (selected && selected.entryId && selected.placementId)
    return ['library_selection', selected.entryId, selected.placementId, selected.origin, selected.connectionId ?? null]
  const owner = asset.localAssetOwner
  if (
    owner?.kind === 'canvas_input' &&
    [owner.workspaceItemId, owner.operationId, owner.dependencyKey].every(
      (value) => typeof value === 'string' && value.trim().length > 0,
    )
  )
    return [owner.kind, owner.workspaceItemId, owner.operationId, owner.dependencyKey, asset.id]
  // Compatibility for already-published aliases. This is not an ID-prefix
  // exemption: the catalog path must be inside the supplied Main controlled
  // root, with an exact asset filename and matching managed-content identity.
  if (!localDirectory || !asset.localFilePath || !isAbsolute(asset.localFilePath)) return null
  const file = resolve(asset.localFilePath),
    ownerDirectory = dirname(file),
    workspaceHash = basename(ownerDirectory)
  const locator = parseManagedContentLocator(asset.assetUrl)
  // Project imports have independently allocated material IDs, which must
  // survive library refresh and deletion even when
  // several materials/templates share the same immutable original bytes.
  if (
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iu.test(workspaceHash) &&
    ownerDirectory === join(resolve(localDirectory), 'project-imports', workspaceHash) &&
    basename(file) === `${asset.id}${extname(file)}` &&
    /^[a-f0-9]{64}$/iu.test(asset.contentHash ?? '')
  )
    return ['controlled_project_material', workspaceHash, asset.id]
  if (
    /^[a-f0-9]{32}$/u.test(workspaceHash) &&
    ownerDirectory === join(resolve(localDirectory), 'chat-result-inputs', workspaceHash) &&
    basename(file) === `${asset.id}${extname(file)}` &&
    locator?.id === `${asset.contentHash}${extname(file)}`
  )
    return ['controlled_canvas_input', workspaceHash, asset.id]
  return null
}

const localAssetContentKey = (asset: AssetItem, localDirectory?: string): string | undefined => {
  if (getAssetLibraryKind(asset) !== 'local' || !asset.contentHash) {
    return undefined
  }

  return JSON.stringify([
    asset.assetType,
    asset.groupId ?? null,
    asset.contentHash,
    retainedInputIdentity(asset, localDirectory),
  ])
}

export const findEquivalentLocalAsset = (
  assets: readonly AssetItem[],
  target: AssetItem,
  localDirectory?: string,
): AssetItem | undefined => {
  const targetKey = localAssetContentKey(target, localDirectory)
  if (!targetKey) return undefined

  return assets.find((asset) => localAssetContentKey(asset, localDirectory) === targetKey)
}

export const collapseEquivalentLocalAssets = (assets: readonly AssetItem[], localDirectory?: string): AssetItem[] => {
  const seen = new Set<string>()

  return assets.filter((asset) => {
    const key = localAssetContentKey(asset, localDirectory)
    if (!key) return true
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export const equivalentLocalAssetIds = (
  assets: readonly AssetItem[],
  target: AssetItem,
  localDirectory?: string,
): Set<string> => {
  const targetKey = localAssetContentKey(target, localDirectory)
  if (!targetKey) return new Set([target.id])

  return new Set(
    assets.filter((asset) => localAssetContentKey(asset, localDirectory) === targetKey).map((asset) => asset.id),
  )
}
