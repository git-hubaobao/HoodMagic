import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { AssetItem, AssetLibraryKind, AssetStatus, AssetType } from '@hoodmagic/video-core'

import { assetStatusLabel, formatLocalizedCount, formatMessage, getCopy } from '../i18n'

export const assetTypes: AssetType[] = ['Image', 'Video', 'Audio']
export const assetStatuses: AssetStatus[] = ['Processing', 'Active', 'Failed', 'Unknown']
export const assetLibraries: AssetLibraryKind[] = ['local', 'public_url']

export type UploadDialog = 'local' | undefined
export type UploadStatus =
  | Readonly<{
      kind: 'creating' | 'asset-ready' | 'storage-only' | 'none-completed'
    }>
  | Readonly<{ kind: 'asset-status'; status: AssetStatus }>
  | Readonly<{ kind: 'uploading-files'; count: number }>

export type ExecuteAssetRenameOptions = Readonly<{
  assetId: string
  name: string
  rename: (assetId: string, name: string) => Promise<void>
  refresh: () => Promise<void>
  reload: () => Promise<void>
  toast: () => void
}>

export const executeAssetRename = async ({
  assetId,
  name,
  rename,
  refresh,
  reload,
  toast,
}: ExecuteAssetRenameOptions): Promise<void> => {
  await rename(assetId, name)
  await refresh()
  await reload()
  toast()
}

export const filterRemoteAssets = (
  assets: readonly AssetItem[],
  filters: Readonly<{
    search: string
    type: AssetType | 'All'
    status: AssetStatus | 'All'
  }>,
): AssetItem[] => {
  const search = filters.search.trim().toLowerCase()
  return assets.filter((asset) => {
    const matchesType = filters.type === 'All' || asset.assetType === filters.type
    const matchesStatus = filters.status === 'All' || asset.status === filters.status
    const matchesSearch =
      !search ||
      asset.name.toLowerCase().includes(search) ||
      asset.assetUrl.toLowerCase().includes(search) ||
      asset.url?.toLowerCase().includes(search)
    return matchesType && matchesStatus && matchesSearch
  })
}

export const executeAssetLibraryRefresh = async ({
  selectedGroupId,
  refresh,
  reload,
}: Readonly<{
  selectedGroupId?: number | undefined
  refresh: () => Promise<void>
  reload: (groupId?: number) => Promise<void>
}>): Promise<void> => {
  await refresh()
  await reload(selectedGroupId)
}

export const isAssetGroupDeleteSupported = (libraryKind: AssetLibraryKind): boolean => libraryKind !== 'virtual_human'

export const isPublicHttpUrl = (value: string): boolean => {
  try {
    const url = new URL(value.trim())
    const host = url.hostname.toLowerCase()
    const privateIp =
      /^10\./.test(host) || /^127\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    return (url.protocol === 'http:' || url.protocol === 'https:') && host !== 'localhost' && !privateIp
  } catch {
    return false
  }
}

export const getAssetTypeFromFile = (file: File): AssetType | undefined => {
  if (file.type.startsWith('image/')) return 'Image'
  if (file.type.startsWith('video/')) return 'Video'
  if (file.type.startsWith('audio/')) return 'Audio'
  const extension = file.name.split('.').pop()?.toLowerCase()
  if (extension && ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(extension)) {
    return 'Image'
  }
  if (extension && ['mp4', 'mov', 'webm'].includes(extension)) return 'Video'
  if (extension && ['mp3', 'wav', 'm4a'].includes(extension)) return 'Audio'
  return undefined
}

export const getUploadStatusText = ({
  status,
  libraryKind,
  language,
}: Readonly<{
  status: UploadStatus | undefined
  libraryKind: AssetLibraryKind
  language: InterfaceLanguage
}>): string => {
  if (!status) return ''
  const copy = getCopy(language).assets
  if (status.kind === 'creating') return copy.creating
  if (status.kind === 'asset-ready') return copy.assetReady
  if (status.kind === 'asset-status') {
    return formatMessage(copy.assetStatus, {
      status: assetStatusLabel(status.status, language),
    })
  }
  if (status.kind === 'uploading-files') {
    if (libraryKind === 'virtual_human') {
      return formatLocalizedCount(status.count, language, copy.uploadingFiles)
    }
    return formatLocalizedCount(status.count, language, copy.processingFiles)
  }
  return status.kind === 'storage-only' ? copy.storageOnly : copy.noCompletedUpload
}
