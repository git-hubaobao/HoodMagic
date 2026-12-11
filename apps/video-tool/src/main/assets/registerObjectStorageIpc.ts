import { randomUUID } from 'node:crypto'
import {
  createDefaultObjectStorageConfig,
  mergeRedactedObjectStorageConfig,
  redactObjectStorageConfig,
  type VideoToolData,
} from '@hoodmagic/storage'
import type { ObjectStorageConfig, ObjectStorageTestResult } from '@hoodmagic/video-core'
import { ipcMain } from 'electron'
import {
  sameStorageTarget,
  storageConfigForAsset,
  storageConnections,
} from '../services/objectStorage/objectStorageConnections'
import type { getTemporaryCredentials, ObjectStorageService } from '../services/objectStorage/objectStorageService'
import type { VideoToolDataStore } from '../videoToolDataStore'

const REMOTE_ASSET_SMOKE_ENABLED = () => process.env.HOODMAGIC_CANVAS_REMOTE_ASSET_SMOKE === '1'
const REMOTE_ASSET_SMOKE_NAME_PREFIX = 'Canvas remote asset smoke '
const validContentHash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value)

/** Keeps object-storage credential/configuration IPC separate from asset CRUD. */
export const registerObjectStorageIpc = (dependencies: {
  dataStore: VideoToolDataStore
  readData(): Promise<VideoToolData>
  objectStorageService: ObjectStorageService
  getTemporaryCredentials(config: ObjectStorageConfig): ReturnType<typeof getTemporaryCredentials>
  uploadTestFile(config?: ObjectStorageConfig): Promise<unknown>
}): void => {
  const resolveDraft = async (draft?: ObjectStorageConfig): Promise<ObjectStorageConfig> => {
    const data = await dependencies.readData()
    if (!draft) return data.settings.objectStorage
    const existing = storageConnections(data.settings).find((item) => item.connectionId === draft.connectionId)
    if (existing && !sameStorageTarget(existing, draft))
      throw new Error('对象存储目标不可原地修改；请新增连接以保留历史素材。')
    return mergeRedactedObjectStorageConfig(
      existing ?? { ...createDefaultObjectStorageConfig(), vendor: draft.vendor },
      draft,
    )
  }
  const saveConnection = async (incoming: ObjectStorageConfig): Promise<ObjectStorageConfig> => {
    let savedId = ''
    const next = await dependencies.dataStore.transact((current) => {
      const connections = storageConnections(current.settings)
      const existing = incoming.connectionId
        ? connections.find((item) => item.connectionId === incoming.connectionId)
        : undefined
      if (incoming.connectionId && !existing) throw new Error('object_storage_connection_not_found')
      if (existing?.archived) throw new Error('object_storage_connection_archived')
      if (existing && !sameStorageTarget(existing, incoming))
        throw new Error('对象存储目标不可原地修改；请新增连接以保留历史素材。')
      const config = mergeRedactedObjectStorageConfig(
        existing ?? { ...createDefaultObjectStorageConfig(), vendor: incoming.vendor },
        incoming,
      )
      savedId = existing?.connectionId ?? randomUUID()
      const saved = {
        ...config,
        connectionId: savedId,
        name: config.name?.trim() || `${config.vendor} ${connections.length + 1}`,
      }
      const defaultId = current.settings.defaultObjectStorageConnectionId ?? connections[0]?.connectionId ?? savedId
      const updated = [...connections.filter((item) => item.connectionId !== savedId), saved]
      return {
        ...current,
        settings: {
          ...current.settings,
          objectStorageConnections: updated,
          defaultObjectStorageConnectionId: defaultId,
          objectStorage: updated.find((item) => item.connectionId === defaultId) ?? saved,

        },
      }
    })
    return redactObjectStorageConfig(
      next.settings.objectStorageConnections!.find((item) => item.connectionId === savedId)!,
    )
  }
  ipcMain.handle('video-tool:list-object-storage-connections', async () =>
    storageConnections((await dependencies.readData()).settings).map(redactObjectStorageConfig),
  )
  ipcMain.handle('video-tool:save-object-storage-connection', async (_event, config: ObjectStorageConfig) =>
    saveConnection(config),
  )
  ipcMain.handle('video-tool:set-default-object-storage-connection', async (_event, id: string) => {
    const next = await dependencies.dataStore.transact((current) => {
      const connections = storageConnections(current.settings)
      const config = connections.find((item) => item.connectionId === id && !item.archived)
      if (!config) throw new Error('object_storage_connection_not_found')
      return {
        ...current,
        settings: {
          ...current.settings,
          objectStorageConnections: connections,
          objectStorage: config,
          defaultObjectStorageConnectionId: id,
        },
      }
    })
    return redactObjectStorageConfig(next.settings.objectStorage)
  })
  ipcMain.handle('video-tool:archive-object-storage-connection', async (_event, id: string) => {
    const next = await dependencies.dataStore.transact((current) => {
      const connections = storageConnections(current.settings)
      if (!connections.some((item) => item.connectionId === id)) throw new Error('object_storage_connection_not_found')
      // Retire the connection but retain its credentials and target for historical objects. No cloud deletion.
      const updated = connections.map((item) =>
        item.connectionId === id ? { ...item, archived: true, enabled: false } : item,
      )
      const config =
        current.settings.objectStorage.connectionId === id ||
        (!current.settings.objectStorage.connectionId && id === 'legacy-oss')
          ? { ...current.settings.objectStorage, connectionId: id, archived: true, enabled: false }
          : current.settings.objectStorage
      return { ...current, settings: { ...current.settings, objectStorageConnections: updated, objectStorage: config } }
    })
    return storageConnections(next.settings).map(redactObjectStorageConfig)
  })
  ipcMain.handle('video-tool:get-object-storage-config', async (): Promise<ObjectStorageConfig> => {
    return redactObjectStorageConfig((await dependencies.readData()).settings.objectStorage)
  })

  ipcMain.handle(
    'video-tool:save-object-storage-config',
    async (_event, config: ObjectStorageConfig): Promise<ObjectStorageConfig> => {
      if ((await dependencies.readData()).settings.objectStorageConnections) return saveConnection(config)
      const nextData = await dependencies.dataStore.transact((current) => ({
        ...current,
        settings: {
          ...current.settings,
          objectStorage: mergeRedactedObjectStorageConfig(current.settings.objectStorage, config),
        },
      }))
      return redactObjectStorageConfig(nextData.settings.objectStorage)
    },
  )

  ipcMain.handle(
    'video-tool:test-object-storage-connection',
    async (_event, draft?: ObjectStorageConfig): Promise<ObjectStorageTestResult> => {
      return dependencies.objectStorageService.testConnection(await resolveDraft(draft))
    },
  )

  ipcMain.handle(
    'video-tool:test-object-storage-sts',
    async (_event, draft?: ObjectStorageConfig): Promise<ObjectStorageTestResult> => {
      const data = await dependencies.readData()
      const config = draft ? await resolveDraft(draft) : data.settings.objectStorage
      const credentials = await dependencies.getTemporaryCredentials(config)
      if (config.vendor === 'tencent-cos') {
        if (!credentials.secretId?.trim() || !credentials.secretKey?.trim()) {
          throw new Error('STS 接口未返回腾讯 COS 需要的 secretId/secretKey。')
        }
      } else if (!credentials.accessKeyId?.trim() || !credentials.accessKeySecret?.trim()) {
        throw new Error('STS 接口未返回对象存储需要的 accessKeyId/accessKeySecret。')
      }
      return { ok: true, message: 'STS 临时凭证接口测试成功。' }
    },
  )

  ipcMain.handle('video-tool:test-object-storage-upload-file', async (_event, draft?: ObjectStorageConfig) =>
    dependencies.uploadTestFile(await resolveDraft(draft)),
  )

  const smokeAsset = async (assetId: unknown) => {
    if (!REMOTE_ASSET_SMOKE_ENABLED() || typeof assetId !== 'string' || !assetId) {
      throw new Error('canvas_remote_asset_smoke_unavailable')
    }
    const data = await dependencies.readData()
    const asset = data.assetCache.items.find((candidate) => candidate.id === assetId)
    const config = asset ? storageConfigForAsset(data.settings, asset) : data.settings.objectStorage
    if (
      !asset ||
      !config.enabled ||
      asset.sourceType !== 'remote' ||
      asset.libraryKind !== 'public_url' ||
      !asset.name.startsWith(REMOTE_ASSET_SMOKE_NAME_PREFIX) ||
      !asset.objectStorageKey ||
      asset.objectStorageVendor !== config.vendor ||
      asset.objectStorageBucket !== config.bucket
    ) {
      throw new Error('canvas_remote_asset_smoke_asset_invalid')
    }
    return { asset, config, objectKey: asset.objectStorageKey }
  }

  ipcMain.handle('video-tool:canvas-remote-asset-smoke-verify', async (_event, assetId: unknown) => {
    const { asset, config, objectKey } = await smokeAsset(assetId)
    const head = await dependencies.objectStorageService.headObject(objectKey, config)
    return Object.freeze({
      contentHashMatchesHead: Boolean(
        head.exists &&
          head.size === asset.sizeBytes &&
          validContentHash(asset.contentHash) &&
          head.contentHash === asset.contentHash,
      ),
      imageDimensions:
        asset.assetType === 'Image' &&
        typeof asset.width === 'number' &&
        Number.isSafeInteger(asset.width) &&
        asset.width > 0 &&
        typeof asset.height === 'number' &&
        Number.isSafeInteger(asset.height) &&
        asset.height > 0
          ? Object.freeze({ width: asset.width, height: asset.height })
          : undefined,
    })
  })

  ipcMain.handle('video-tool:canvas-remote-asset-smoke-cleanup', async (_event, rawAssetIds: unknown) => {
    if (!Array.isArray(rawAssetIds) || rawAssetIds.length === 0 || rawAssetIds.length > 8) {
      throw new Error('canvas_remote_asset_smoke_asset_invalid')
    }
    const assets = await Promise.all(rawAssetIds.map((assetId) => smokeAsset(assetId)))
    const uniqueObjectKeys = new Map(assets.map(({ config, objectKey }) => [objectKey, config]))
    for (const [objectKey, config] of uniqueObjectKeys) {
      await dependencies.objectStorageService.deleteObject(objectKey, config)
    }
    const assetIds = new Set(assets.map(({ asset }) => asset.id))
    await dependencies.dataStore.transact((current) => ({
      ...current,
      assetCache: {
        ...current.assetCache,
        items: current.assetCache.items.filter((asset) => !assetIds.has(asset.id)),
        updatedAt: new Date().toISOString(),
      },
    }))
    return Object.freeze({ deletedObjectCount: uniqueObjectKeys.size, removedAssetCount: assetIds.size })
  })
}
