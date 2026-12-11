import type { VideoToolSettings } from '@hoodmagic/storage'
import type { AssetItem, ObjectStorageConfig } from '@hoodmagic/video-core'
import { buildPublicUrl } from './objectStoragePolicies'

export const storageConnections = (settings: VideoToolSettings): ObjectStorageConfig[] =>
  settings.objectStorageConnections ??
  (settings.objectStorage.bucket.trim()
    ? [
        {
          ...settings.objectStorage,
          connectionId: settings.objectStorage.connectionId ?? 'legacy-oss',
          name: settings.objectStorage.name ?? '默认对象存储',
        },
      ]
    : [])

export const storageConfigForAsset = (settings: VideoToolSettings, asset: AssetItem): ObjectStorageConfig => {
  const matches = storageConnections(settings).filter((config) => {
    if (asset.objectStorageConnectionId && config.connectionId !== asset.objectStorageConnectionId) return false
    if (
      config.vendor !== asset.objectStorageVendor ||
      config.bucket !== asset.objectStorageBucket ||
      !asset.objectStorageKey
    )
      return false
    try {
      return buildPublicUrl(config, asset.objectStorageKey) === asset.assetUrl
    } catch {
      return false
    }
  })
  if (matches.length !== 1) throw new Error('object_storage_original_connection_unavailable')
  return { ...matches[0]!, enabled: true }
}

export const sameStorageTarget = (a: ObjectStorageConfig, b: ObjectStorageConfig): boolean =>
  a.vendor === b.vendor &&
  a.region.trim() === b.region.trim() &&
  a.bucket.trim() === b.bucket.trim() &&
  (a.endpoint ?? '').trim().replace(/\/+$/, '') === (b.endpoint ?? '').trim().replace(/\/+$/, '') &&
  (a.publicDomain ?? '').trim().replace(/\/+$/, '') === (b.publicDomain ?? '').trim().replace(/\/+$/, '') &&
  a.generatePublicUrl === b.generatePublicUrl
