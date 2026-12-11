import type { JSX } from 'react'
import { WorkbenchLibraryView } from '../features/library/WorkbenchLibraryView'
import type { AssetLibraryViewProps } from './assetLibraryContracts'

export {
  createGeneratedImageActionController,
  GeneratedImageSection,
  selectGeneratedImageArtifacts,
} from '../components/assets/GeneratedImageLibrarySection'
export {
  AssetGroupCacheStatus,
  AssetLibraryGlobalRefreshButton,
  type AssetLibraryGlobalRefreshButtonProps,
} from './AssetLibraryControls'
export type { AssetLibraryViewProps } from './assetLibraryContracts'
export {
  type ExecuteAssetRenameOptions,
  executeAssetLibraryRefresh,
  executeAssetRename,
  filterRemoteAssets,
  isAssetGroupDeleteSupported,
} from './assetLibraryOperations'

export function AssetLibraryView(props: AssetLibraryViewProps): JSX.Element {
  return <WorkbenchLibraryView api={props.api} templateApi={props.api} language={props.language} onCopy={props.onCopy} onToast={props.onToast} onError={props.onError} {...(props.onConfigureStorage ? { onConfigureStorage: props.onConfigureStorage } : {})} />
}
