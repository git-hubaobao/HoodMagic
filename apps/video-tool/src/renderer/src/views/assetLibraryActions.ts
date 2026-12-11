import type { InterfaceLanguage } from '@hoodmagic/storage'

import type { AssetGroup, AssetItem, AssetLibraryKind, LocalFileUploadResult } from '@hoodmagic/video-core'
import { getAssetGroupLibraryKind, getAssetLibraryKind } from '@hoodmagic/video-core'
import type { DragEvent } from 'react'

import type { VideoToolApi } from '../../../shared/video'
import { buildAssetListQuery, VIRTUAL_HUMAN_ASSET_PAGE_SIZE } from '../components/assets/AssetLibraryPaging'
import { assetStatusLabel, formatLocalizedCount, formatMessage, type getCopy, rendererErrorMessage } from '../i18n'
import {
  executeAssetRename,
  getAssetTypeFromFile,
  isAssetGroupDeleteSupported,
  isPublicHttpUrl,
  type UploadDialog,
} from './assetLibraryOperations'
import { assetDecodeWarning } from './assetLibraryViewModel'
import type { AssetLibraryState } from './useAssetLibraryState'

type AssetLibraryActionsOptions = Readonly<{
  api: VideoToolApi
  groups: readonly AssetGroup[]
  state: AssetLibraryState
  language: InterfaceLanguage
  t: ReturnType<typeof getCopy>['assets']
  libraryCopy: ReturnType<typeof getCopy>['assets']['library']
  activeChatWorkspaceItemId?: string | undefined
  onRefresh: () => Promise<void>
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
  onError: (message: string) => void
  onUseLocalAssetAsReference?: (assetId: string, capturedChatWorkspaceItemId: string) => Promise<void>
}>

export const createAssetLibraryActions = ({
  api,
  groups,
  state,
  language,
  t,
  libraryCopy,
  activeChatWorkspaceItemId,
  onRefresh,
  onToast,
  onError,
  onUseLocalAssetAsReference,
}: AssetLibraryActionsOptions) => {
  const closeUploadDialog = (): void => {
    state.setUploadDialog(undefined)
    state.setDragActive(false)
  }
  const run = async (action: () => Promise<void>): Promise<void> => {
    state.setBusy(true)
    try {
      await action()
    } catch (error) {
      console.warn('[asset-library]', error)
      onError(rendererErrorMessage(error, language, 'assets.operation'))
    } finally {
      state.setBusy(false)
    }
  }
  const loadAssetsForGroup = async (
    groupId?: number,
    targetLibrary: AssetLibraryKind = state.libraryKind,
    options: Readonly<{
      pageNumber?: number | undefined
      forceRefresh?: boolean | undefined
    }> = {},
  ): Promise<void> => {
    if (targetLibrary !== 'local' && targetLibrary !== 'public_url') throw new Error('provider_retired')
    const requestSequence = ++state.assetRequestSequenceRef.current
    const requestedPage = options.pageNumber ?? state.assetPageNumber
    state.setLoadingAssets(true)
    state.setAssetLoadIssue(undefined)
    try {
      const result = await api.listAssets(
        buildAssetListQuery({
          libraryKind: targetLibrary,
          groupId,
          pageNumber: requestedPage,
          pageSize: VIRTUAL_HUMAN_ASSET_PAGE_SIZE,
          forceRefresh: options.forceRefresh,
        }),
      )
      if (requestSequence !== state.assetRequestSequenceRef.current) return
      state.setVisibleAssets((current) => [
        ...current.filter((asset) => getAssetLibraryKind(asset) !== targetLibrary),
        ...result.items,
      ])
      state.setAssetPageNumber(result.pageNumber)
      state.setAssetListMetadata({
        ...(result.cache ? { cache: result.cache } : {}),
        pageNumber: result.pageNumber,
        pageSize: result.pageSize,
        totalCount: result.totalCount,
      })
      const warning = assetDecodeWarning(result.rejectedItems.length, language, t.rejectedRecords)
      if (warning !== undefined) state.setAssetLoadIssue({ source: targetLibrary === 'local' ? 'local-directory' : 'public-directory', message: warning })
    } catch (error) {
      if (requestSequence !== state.assetRequestSequenceRef.current) return
      const source = targetLibrary === 'local' ? 'local-directory' : 'public-directory'
      console.warn('[asset-library] list failed', { source, pageNumber: requestedPage })
      state.setAssetLoadIssue({ source, message: formatMessage(libraryCopy.loadIssue, { source: libraryCopy.loadIssueSources[source], message: rendererErrorMessage(error, language, 'assets.load') }) })
    } finally {
      if (requestSequence === state.assetRequestSequenceRef.current) state.setLoadingAssets(false)
    }
  }
  const selectGroup = (groupId: number | undefined): void => {
    state.setAssetPageNumber(1)
    state.setAssetListMetadata(undefined)
    state.setSelectedGroupId(groupId)
    state.setSelectedUploadGroupId(
      groupId,
    )
    void loadAssetsForGroup(groupId, state.libraryKind, { pageNumber: 1 })
  }
  const selectLibrary = (nextLibrary: AssetLibraryKind): void => {
    state.groupRequestSequenceRef.current += 1
    state.setLoadingGroups(false)
    state.setGroupLoadIssue(undefined)
    state.setAssetLoadIssue(undefined)
    if (nextLibrary !== 'local' && nextLibrary !== 'public_url') throw new Error('provider_retired')
    const nextGroups = (state.loadedGroups ?? groups).filter((group) => getAssetGroupLibraryKind(group) === nextLibrary)
    state.setLibraryKind(nextLibrary)
    state.setAssetPageNumber(1)
    state.setAssetListMetadata(undefined)
    state.setSelectedGroupId(undefined)
    state.setSelectedUploadGroupId(
      undefined,
    )
    state.setAssetSearch('')
    state.setTypeFilter('All')
    state.setStatusFilter('All')
    void loadAssetsForGroup(undefined, nextLibrary, { pageNumber: 1 })
  }
  const openUploadDialog = (dialog: Exclude<UploadDialog, undefined>): void => {
    state.setUploadStatus(undefined)
    state.setLocalUploadResult(undefined)
    state.setUploadDialog(dialog)
  }
  const createGroup = async (): Promise<void> => {
    const name = state.newGroupName.trim()
    if (!name) {
      onError(t.groupNameRequired)
      return
    }
    const group = await api.createAssetGroup(name, state.libraryKind)
    state.setNewGroupName('')
    state.setAssetPageNumber(1)
    state.setSelectedGroupId(group.id)
    state.setSelectedUploadGroupId(group.id)
    await onRefresh()
    await loadAssetsForGroup(group.id, state.libraryKind, { pageNumber: 1 })
    onToast(t.groupCreateSuccess, undefined, 'success')
  }
  const deleteGroup = async (group: AssetGroup): Promise<void> => {
    if (!isAssetGroupDeleteSupported(state.libraryKind)) return
    if (!window.confirm(formatMessage(t.confirmDeleteGroupWithAssets, { name: group.name }))) return
    await api.deleteAssetGroup(group.id, state.libraryKind)
    state.setAssetPageNumber(1)
    state.setSelectedGroupId(undefined)
    if (state.selectedUploadGroupId === group.id) state.setSelectedUploadGroupId(undefined)
    await onRefresh()
    await loadAssetsForGroup(undefined, state.libraryKind, { pageNumber: 1 })
    onToast(t.groupDeleteSuccess, undefined, 'success')
  }
  const uploadFiles = async (files: File[]): Promise<void> => {
    if (state.libraryKind !== 'local' && state.libraryKind !== 'public_url') throw new Error('provider_retired')
    const uploadableFiles = files.filter(Boolean).slice(0, 20)
    if (uploadableFiles.length === 0) return
    state.setLocalUploadResult(undefined)
    state.setUploadStatus({ kind: 'uploading-files', count: uploadableFiles.length })
    let lastResult: LocalFileUploadResult | undefined
    let successCount = 0
    for (const file of uploadableFiles) {
      const inferredType = getAssetTypeFromFile(file) ?? state.localAssetType
      state.setLocalAssetType(inferredType)
      const result = await api.uploadLocalAssetFile({
        ...(state.selectedUploadGroupId !== undefined ? { groupId: state.selectedUploadGroupId } : {}),
        targetLibrary: state.libraryKind,
        assetType: inferredType,
        name: state.localAssetName.trim() || file.name,
        fileName: file.name,
        mimeType: file.type || undefined,
        bytes: await file.arrayBuffer(),
      })
      if (result.cancelled) continue
      lastResult = result
      if (result.errorMessage) {
        console.warn('[asset-library] local upload asset creation failed', result.errorMessage)
        onError(
          formatMessage(t.storageUrlRetained, {
            error: rendererErrorMessage(result.errorMessage, language, 'assets.operation'),
          }),
        )
      }
      if (result.asset) successCount += 1
    }
    state.setLocalUploadResult(lastResult)
    state.setUploadStatus(
      lastResult?.asset
        ? lastResult.asset.status === 'Active'
          ? { kind: 'asset-ready' }
          : { kind: 'asset-status', status: lastResult.asset.status }
        : lastResult?.storage
          ? { kind: 'storage-only' }
          : { kind: 'none-completed' },
    )
    state.setLocalAssetName('')
    state.setAssetPageNumber(1)
    state.setSelectedGroupId(state.selectedUploadGroupId)
    await onRefresh()
    await loadAssetsForGroup(state.selectedUploadGroupId, state.libraryKind, { pageNumber: 1 })
    if (successCount > 0) {
      onToast(
        state.libraryKind === 'local'
          ? libraryCopy.imported
          : state.libraryKind === 'public_url'
            ? formatLocalizedCount(successCount, language, t.uploadSuccessObjectStorage)
            : formatLocalizedCount(successCount, language, t.uploadSuccessCount), undefined, 'success',
      )
      closeUploadDialog()
    }
  }
  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    state.setDragActive(false)
    void run(() => uploadFiles(Array.from(event.dataTransfer.files)))
  }
  const renameAsset = async (asset: AssetItem, name: string): Promise<void> => {
    try {
      await executeAssetRename({
        assetId: asset.id,
        name,
        rename: (assetId, nextName) => api.renameAsset(assetId, nextName),
        refresh: onRefresh,
        reload: () => loadAssetsForGroup(state.selectedGroupId),
        toast: () => onToast(t.renamed, undefined, 'success'),
      })
    } catch (error) {
      console.warn('[asset-library] rename asset failed', error)
      onError(rendererErrorMessage(error, language, 'assets.operation'))
      throw error
    }
  }
  const addLocalAssetAsReference = async (asset: AssetItem): Promise<void> => {
    if (!activeChatWorkspaceItemId || !onUseLocalAssetAsReference) {
      onError(libraryCopy.chatRequired)
      return
    }
    try {
      await onUseLocalAssetAsReference(asset.id, activeChatWorkspaceItemId)
      onToast(libraryCopy.referenceAdded, undefined, 'success')
    } catch (error) {
      console.warn('[asset-library] local reference staging failed', error)
      onError(rendererErrorMessage(error, language, 'generation.import'))
    }
  }
  const deleteAsset = async (asset: AssetItem): Promise<void> => {
    if (!window.confirm(formatMessage(t.confirmDeleteAsset, { name: asset.name }))) return
    await api.deleteAsset(asset.id)
    await onRefresh()
    await loadAssetsForGroup(state.selectedGroupId)
    onToast(t.assetDeleted, undefined, 'success')
  }
  return {
    closeUploadDialog,
    run,
    loadAssetsForGroup,
    selectGroup,
    selectLibrary,
    openUploadDialog,
    createGroup,
    deleteGroup,
    uploadFiles,
    handleDrop,
    renameAsset,
    addLocalAssetAsReference,
    deleteAsset,
  }
}
