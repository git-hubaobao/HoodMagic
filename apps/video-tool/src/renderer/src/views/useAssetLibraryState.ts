import type {
  AssetGroup,
  AssetGroupListResult,
  AssetItem,
  AssetLibraryKind,
  AssetListResult,
  AssetStatus,
  AssetType,
  LocalFileUploadResult,
} from '@hoodmagic/video-core'
import { getAssetGroupLibraryKind, getAssetLibraryKind } from '@hoodmagic/video-core'
import { useEffect, useMemo, useRef, useState } from 'react'

import { filterRemoteAssets, type UploadDialog, type UploadStatus } from './assetLibraryOperations'

export const useAssetLibraryState = ({
  groups,
  assets,
  initialLibraryKind = 'local',
}: Readonly<{
  groups: readonly AssetGroup[]
  assets: readonly AssetItem[]
  initialLibraryKind?: AssetLibraryKind
}>) => {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [selectedGroupId, setSelectedGroupId] = useState<number | undefined>()
  const [libraryKind, setLibraryKind] = useState<AssetLibraryKind>(initialLibraryKind === 'public_url' ? 'public_url' : 'local')
  const [loadedGroups, setLoadedGroups] = useState<readonly AssetGroup[]>()
  const [loadedGroupCache, setLoadedGroupCache] = useState<AssetGroupListResult['cache']>()
  const [loadingGroups, setLoadingGroups] = useState(false)
  const groupsForLibrary = useMemo(
    () => (loadedGroups ?? groups).filter((group) => getAssetGroupLibraryKind(group) === libraryKind),
    [groups, loadedGroups, libraryKind],
  )
  const uploadableGroups = useMemo(
    () => groupsForLibrary,
    [groupsForLibrary, libraryKind],
  )
  const [selectedUploadGroupId, setSelectedUploadGroupId] = useState<number | undefined>()
  const [visibleAssets, setVisibleAssets] = useState<AssetItem[]>(() => [...assets])
  const [newGroupName, setNewGroupName] = useState('')
  const [assetType, setAssetType] = useState<AssetType>('Image')
  const [assetName, setAssetName] = useState('')
  const [assetUrl, setAssetUrl] = useState('')
  const [localAssetType, setLocalAssetType] = useState<AssetType>('Image')
  const [localAssetName, setLocalAssetName] = useState('')
  const [localUploadResult, setLocalUploadResult] = useState<LocalFileUploadResult | undefined>()
  const [assetSearch, setAssetSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState<AssetType | 'All'>('All')
  const [statusFilter, setStatusFilter] = useState<AssetStatus | 'All'>('All')
  const [uploadStatus, setUploadStatus] = useState<UploadStatus | undefined>()
  const [uploadDialog, setUploadDialog] = useState<UploadDialog>()
  const [dragActive, setDragActive] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loadingAssets, setLoadingAssets] = useState(false)
  const [assetPageNumber, setAssetPageNumber] = useState(1)
  const [assetListMetadata, setAssetListMetadata] = useState<
    Pick<AssetListResult, 'cache' | 'pageNumber' | 'pageSize' | 'totalCount'> | undefined
  >()
  const [renamingAsset, setRenamingAsset] = useState<AssetItem>()
  const assetRequestSequenceRef = useRef(0)
  const groupRequestSequenceRef = useRef(0)
  const [assetLoadIssue, setAssetLoadIssue] = useState<{ source: 'local-directory' | 'public-directory' | 'portrait-list'; message: string }>()
  const [groupLoadIssue, setGroupLoadIssue] = useState<{ source: 'portrait-groups'; message: string }>()
  const uploadDialogTriggerRef = useRef<HTMLButtonElement | null>(null)
  const uploadInitialFocusRef = useRef<HTMLButtonElement | null>(null)
  const renameDialogOpenerRef = useRef<HTMLElement | null>(null)
  const libraryAssets = useMemo(() => visibleAssets.filter((asset) => getAssetLibraryKind(asset) === libraryKind), [visibleAssets, libraryKind])
  const filteredAssets = useMemo(
    () =>
      filterRemoteAssets(
        libraryAssets,
        { search: assetSearch, type: typeFilter, status: statusFilter },
      ),
    [assetSearch, libraryAssets, statusFilter, typeFilter],
  )

  useEffect(() => {
    return () => { assetRequestSequenceRef.current += 1; groupRequestSequenceRef.current += 1 }
  }, [])
  useEffect(() => {
    if (selectedGroupId === undefined) setVisibleAssets([...assets])
  }, [assets, selectedGroupId])
  useEffect(() => {
    if (selectedUploadGroupId !== undefined && !uploadableGroups.some((group) => group.id === selectedUploadGroupId)) {
      setSelectedUploadGroupId(undefined)
    }
  }, [libraryKind, selectedUploadGroupId, uploadableGroups])
  useEffect(() => {
    if (selectedGroupId !== undefined && !groupsForLibrary.some((group) => group.id === selectedGroupId))
      setSelectedGroupId(undefined)
  }, [groupsForLibrary, selectedGroupId])

  return {
    fileInputRef,
    selectedGroupId,
    setSelectedGroupId,
    libraryKind,
    setLibraryKind,
    groupsForLibrary,
    loadedGroups,
    setLoadedGroups,
    loadedGroupCache,
    setLoadedGroupCache,
    loadingGroups,
    setLoadingGroups,
    assetLoadIssue,
    setAssetLoadIssue,
    groupLoadIssue,
    setGroupLoadIssue,
    groupRequestSequenceRef,
    uploadableGroups,
    selectedUploadGroupId,
    setSelectedUploadGroupId,
    visibleAssets,
    setVisibleAssets,
    newGroupName,
    setNewGroupName,
    assetType,
    setAssetType,
    assetName,
    setAssetName,
    assetUrl,
    setAssetUrl,
    localAssetType,
    setLocalAssetType,
    localAssetName,
    setLocalAssetName,
    localUploadResult,
    setLocalUploadResult,
    assetSearch,
    setAssetSearch,
    typeFilter,
    setTypeFilter,
    statusFilter,
    setStatusFilter,
    uploadStatus,
    setUploadStatus,
    uploadDialog,
    setUploadDialog,
    dragActive,
    setDragActive,
    busy,
    setBusy,
    loadingAssets,
    setLoadingAssets,
    assetPageNumber,
    setAssetPageNumber,
    assetListMetadata,
    setAssetListMetadata,
    renamingAsset,
    setRenamingAsset,
    assetRequestSequenceRef,
    uploadDialogTriggerRef,
    uploadInitialFocusRef,
    renameDialogOpenerRef,
    filteredAssets,
    libraryAssets,
  }
}

export type AssetLibraryState = ReturnType<typeof useAssetLibraryState>
