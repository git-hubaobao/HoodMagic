import {
  basename,
  collapseEquivalentLocalAssets,
  dirname,
  equivalentLocalAssetIds,
  extname,
  getAssetGroupLibraryKind,
  getAssetLibraryKind,
  HOODMAGIC_DOCUMENTATION_CAPTURE,
  ipcMain,
  toControlledImageArtifactUrl,
} from './AssetLibraryIpcOperations'
import type {
  AssetGroup,
  AssetGroupListResult,
  AssetItem,
  AssetLibraryKind,
  ImageReferenceStagingService,
  ImportLocalAssetsRequest,
  LocalAssetUploadService,
  LocalFileUploadRequest,
  StagedImageReferencePublicDto,
  VideoToolAssetListRequest,
  VideoToolData,
  VideoToolDataStore,
} from './AssetLibraryIpcTypes'

const isManagedAssetLibraryKind = (libraryKind: AssetLibraryKind): libraryKind is 'local' | 'public_url' =>
  libraryKind === 'local' || libraryKind === 'public_url'

const persistentGroupResult = (
  assetCache: VideoToolData['assetCache'],
  groups: AssetGroup[],
): AssetGroupListResult => ({
  groups,
  cache: {
    source: 'persistent',
    offlineSnapshot: false,
    fetchedAt: assetCache.updatedAt ?? new Date().toISOString(),
    contractVersion: HOODMAGIC_DOCUMENTATION_CAPTURE.contractVersion,
  },
})

const withoutAssetGroup = (asset: AssetItem): AssetItem => {
  const { groupId: _groupId, ...ungroupedAsset } = asset
  return ungroupedAsset
}

/** Registers asset groups, CRUD, local import/upload, and staged-reference IPC. */
export const registerAssetLibraryIpc = (dependencies: {
  dataStore: VideoToolDataStore
  readData(): Promise<VideoToolData>
  localAssets: LocalAssetUploadService
  localAssetResultsDir: string
  imageReferenceStagingService: ImageReferenceStagingService
  projectAssetPreviews?(assets: readonly AssetItem[]): Promise<AssetItem[]>
}): void => {
  const rendererAssets = async (assets: AssetItem[]): Promise<AssetItem[]> =>
    (dependencies.projectAssetPreviews ? await dependencies.projectAssetPreviews(assets) : assets)
      .map(dependencies.localAssets.toRendererAsset)
  ipcMain.handle(
    'video-tool:list-asset-groups',
    async (
      _event,
      libraryKind: AssetLibraryKind | 'all' = 'all',
      _forceRefresh = false,
    ): Promise<AssetGroupListResult> => {
      const assetCache = (await dependencies.readData()).assetCache
      const cachedGroups = assetCache.groups
      if (libraryKind === 'local' || libraryKind === 'public_url') {
        return persistentGroupResult(
          assetCache,
          cachedGroups.filter((group) => getAssetGroupLibraryKind(group) === libraryKind),
        )
      }
      return persistentGroupResult(assetCache, cachedGroups.filter(group => libraryKind === 'all' || getAssetGroupLibraryKind(group) === libraryKind))
    },
  )

  ipcMain.handle(
    'video-tool:create-asset-group',
    async (_event, name: string, libraryKind: AssetLibraryKind = 'local'): Promise<AssetGroup> => {
      const trimmedName = name.trim()
      if (!trimmedName) {
        throw new Error('请输入素材库分组名称。')
      }

      if (isManagedAssetLibraryKind(libraryKind)) {
        let createdGroup: AssetGroup | undefined
        await dependencies.dataStore.transact((current) => {
          const managedIds = current.assetCache.groups
            .filter((group) => isManagedAssetLibraryKind(getAssetGroupLibraryKind(group)))
            .map((group) => group.id)
          const id = Math.min(-999, ...managedIds) - 1
          const group: AssetGroup = {
            id,
            name: trimmedName,
            libraryKind,
            assetCount: 0,
          }
          createdGroup = group
          return {
            ...current,
            assetCache: {
              ...current.assetCache,
              groups: [...current.assetCache.groups, group],
              updatedAt: new Date().toISOString(),
            },
          }
        })
        if (!createdGroup) {
          throw new Error('素材分组创建失败。')
        }
        return createdGroup
      }

      throw new Error('旧人像服务已停用，请在人像分类中管理素材。')
    },
  )

  ipcMain.handle(
    'video-tool:delete-asset-group',
    async (_event, id: number, requestedLibraryKind?: AssetLibraryKind): Promise<void> => {
      const cachedGroup = (await dependencies.readData()).assetCache.groups.find((group) => group.id === id)
      const libraryKind =
        requestedLibraryKind ?? (cachedGroup ? getAssetGroupLibraryKind(cachedGroup) : 'virtual_human')
      if (isManagedAssetLibraryKind(libraryKind)) {
        await dependencies.dataStore.transact((current) => ({
          ...current,
          assetCache: {
            ...current.assetCache,
            groups: current.assetCache.groups.filter((group) => group.id !== id),
            items: current.assetCache.items.map((asset) => (asset.groupId === id ? withoutAssetGroup(asset) : asset)),
            updatedAt: new Date().toISOString(),
          },
        }))
        return
      }

      throw new Error('Deleting virtual-human asset groups is disabled because the provider contract is not verified.')
    },
  )

  ipcMain.handle('video-tool:list-assets', async (_event, request?: VideoToolAssetListRequest) => {
    {
      const items = await rendererAssets(collapseEquivalentLocalAssets(
        (await dependencies.readData()).assetCache.items
          .filter(asset => !asset.pendingProjectImportId)
          .filter((asset) =>
            !request?.libraryKind || request.libraryKind === 'all' ? true : getAssetLibraryKind(asset) === request.libraryKind,
          )
          .filter((asset) => (request?.groupId === undefined ? true : asset.groupId === request.groupId)),
        dependencies.localAssetResultsDir,
      ))
      return {
        items,
        rejectedItems: [],
        totalCount: items.length,
        pageNumber: 1,
        pageSize: items.length,
      }
    }


  })

  ipcMain.handle('video-tool:get-asset', async (_event, id: string): Promise<AssetItem> => {
    const cached = (await dependencies.readData()).assetCache.items.find((asset) => asset.id === id)
    if (cached) {
      return (await rendererAssets([cached]))[0]!
    }
    throw new Error('素材已丢失，请重新导入。')
  })

  ipcMain.handle('video-tool:rename-asset', async (_event, id: string, name: string): Promise<void> => {
    const trimmedName = name.trim()
    if (!trimmedName) {
      throw new Error('请输入素材名称。')
    }

    const cached = (await dependencies.readData()).assetCache.items.find((asset) => asset.id === id)
    if (cached && getAssetLibraryKind(cached) !== 'virtual_human') {
      await dependencies.dataStore.transact((current) => ({
        ...current,
        assetCache: {
          ...current.assetCache,
          items: current.assetCache.items.map((asset) =>
            asset.id === id ? { ...asset, name: trimmedName, updatedAt: new Date().toISOString() } : asset,
          ),
          updatedAt: new Date().toISOString(),
        },
      }))
      return
    }

    throw new Error('旧服务素材仅保留历史记录。')
  })

  ipcMain.handle('video-tool:delete-asset', async (_event, id: string): Promise<void> => {
    const data = await dependencies.readData()
    const cached = data.assetCache.items.find((asset) => asset.id === id)
    if (cached && getAssetLibraryKind(cached) !== 'virtual_human') {
      const duplicateIds = equivalentLocalAssetIds(data.assetCache.items, cached, dependencies.localAssetResultsDir)
      const localFilePaths = data.assetCache.items
        .filter((asset) => duplicateIds.has(asset.id))
        .flatMap((asset) => (asset.localFilePath ? [asset.localFilePath] : []))
      await dependencies.dataStore.transact((current) => ({
        ...current,
        assetCache: {
          ...current.assetCache,
          items: current.assetCache.items.filter((asset) => !duplicateIds.has(asset.id)),
          updatedAt: new Date().toISOString(),
        },
      }))
      void dependencies.localAssets.removeLocalAssetFiles(localFilePaths)
      return
    }

    throw new Error('旧服务素材仅保留历史记录。')
  })

  ipcMain.handle('video-tool:import-local-assets', async (_event, request?: ImportLocalAssetsRequest) => {
    return dependencies.localAssets.importLocalAssets(request)
  })

  ipcMain.handle('video-tool:upload-local-asset-file', async (_event, request: LocalFileUploadRequest) => {
    return dependencies.localAssets.uploadLocalAssetFile(request)
  })

  ipcMain.handle('video-tool:plan-local-asset-upload', () => {
    return { ok: true } as const
  })

  ipcMain.handle(
    'video-tool:stage-local-asset-reference',
    async (_event, assetId: string): Promise<StagedImageReferencePublicDto> => {
      const asset = (await dependencies.readData()).assetCache.items.find(
        (candidate) =>
          candidate.id === assetId && getAssetLibraryKind(candidate) === 'local' && candidate.assetType === 'Image',
      )
      if (
        !asset?.localFilePath ||
        dirname(asset.localFilePath) !== dependencies.localAssetResultsDir ||
        basename(asset.localFilePath, extname(asset.localFilePath)) !== asset.id ||
        asset.assetUrl !== toControlledImageArtifactUrl(asset.id)
      ) {
        throw new Error('Local image asset is unavailable.')
      }
      const [staged] = await dependencies.imageReferenceStagingService.stagePaths([asset.localFilePath])
      if (!staged) {
        throw new Error('Local image asset could not be staged.')
      }
      return staged
    },
  )
}
