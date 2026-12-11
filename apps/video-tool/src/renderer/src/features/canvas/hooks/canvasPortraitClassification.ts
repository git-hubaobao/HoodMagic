import type { AssetItem } from '@hoodmagic/video-core'
import type { WorkbenchLibraryApi } from '../../../../../shared/workbench/libraryContracts'

/** Main resolves source aliases and the current revision before changing the local category. */
export async function classifyCanvasPortraitAsset(
  api: Pick<WorkbenchLibraryApi, 'classifyWorkbenchAsset'>,
  asset: AssetItem,
): Promise<void> {
  await api.classifyWorkbenchAsset({ assetId: asset.id, category: 'portrait' })
}
