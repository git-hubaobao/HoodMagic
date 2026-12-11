import { getCopy } from '../i18n'
import { createAssetLibraryActions } from './assetLibraryActions'
import type { AssetLibraryViewProps } from './assetLibraryContracts'
import { getUploadStatusText } from './assetLibraryOperations'
import { useAssetLibraryState } from './useAssetLibraryState'

export const useAssetLibraryController = (props: AssetLibraryViewProps, initialLibraryKind: import('@hoodmagic/video-core').AssetLibraryKind = 'local') => {
  const t = getCopy(props.language).assets
  const libraryCopy = t.library
  const state = useAssetLibraryState({ groups: props.groups, assets: props.assets, initialLibraryKind })
  const actions = createAssetLibraryActions({
    api: props.api,
    groups: props.groups,
    state,
    language: props.language,
    t,
    libraryCopy,
    activeChatWorkspaceItemId: props.activeChatWorkspaceItemId,
    onRefresh: props.onRefresh,
    onToast: props.onToast,
    onError: props.onError,
    ...(props.onUseLocalAssetAsReference ? { onUseLocalAssetAsReference: props.onUseLocalAssetAsReference } : {}),
  })
  return {
    ...props,
    groupCache: props.groupCache,
    onRefresh: props.onRefresh,
    t,
    libraryCopy,
    state,
    actions,
    uploadStatusText: getUploadStatusText({
      status: state.uploadStatus,
      libraryKind: state.libraryKind,
      language: props.language,
    }),
  }
}

export type AssetLibraryController = ReturnType<typeof useAssetLibraryController>
