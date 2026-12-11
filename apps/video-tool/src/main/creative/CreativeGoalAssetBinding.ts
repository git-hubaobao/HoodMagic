import type { AssetItem, WorkflowImageAssetNode } from '@hoodmagic/video-core'

/** Asset identity alone is insufficient: native Canvas uses these locators for
 * the visible preview and downstream references. A human replacement must
 * invalidate an earlier adoption even if it retains the old asset ID. */
export function hasGoalNativeAssetBinding(data: WorkflowImageAssetNode['data'], asset: AssetItem): boolean {
  const originalLocator = (value: string | undefined) => value === undefined || value === asset.assetUrl || value === asset.url
  return data.assetId === asset.id && data.assetUrl === asset.assetUrl && data.placeholder !== true
    && originalLocator(data.publicUrl) && originalLocator(data.previewUrl)
}
