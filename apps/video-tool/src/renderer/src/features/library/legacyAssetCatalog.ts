import type { VideoToolApi } from '../../../../shared/video'

/** Startup/reference refresh reads persisted catalogs only. Portrait requests belong to its page. */
export async function loadLocalAssetCatalog(api: Pick<VideoToolApi, 'listAssetGroups' | 'listAssets'>) {
  const [local, publicUrls, assets] = await Promise.all([
    api.listAssetGroups('local'),
    api.listAssetGroups('public_url'),
    api.listAssets({ libraryKind: 'all' }),
  ])
  return { groupResult: { groups: [...local.groups, ...publicUrls.groups], cache: local.cache }, assetResult: assets }
}
