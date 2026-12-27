import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { AssetGroup, AssetGroupListResult, AssetItem } from '@hoodmagic/video-core'

import type { VideoToolApi } from '../../../shared/video'
import type { GeneratedImageLibraryInput } from '../components/assets/GeneratedImageLibrarySection'

export type AssetLibraryViewProps = Omit<GeneratedImageLibraryInput, 'onUseImageArtifactAsReference'> & {
  api: VideoToolApi
  groups: readonly AssetGroup[]
  groupCache?: AssetGroupListResult['cache'] | undefined
  assets: readonly AssetItem[]
  activeChatWorkspaceItemId?: string | undefined
  language: InterfaceLanguage
  onRefresh: () => Promise<void>
  onCopy: (value: string, label?: string) => Promise<void>
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
  onError: (message: string) => void
  onConfigureStorage?: () => void
  onUseLocalAssetAsReference?: (assetId: string, capturedChatWorkspaceItemId: string) => Promise<void>
}
