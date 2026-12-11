import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { AssetGroupListResult } from '@hoodmagic/video-core'
import { RefreshCw } from 'lucide-react'
import type { JSX } from 'react'

import { formatDateTime } from '../i18n'
import { executeAssetLibraryRefresh } from './assetLibraryOperations'

type AssetGroupCacheStatusProps = Readonly<{
  cache: AssetGroupListResult['cache']
  language: InterfaceLanguage
}>

export function AssetGroupCacheStatus({ cache, language }: AssetGroupCacheStatusProps): JSX.Element {
  const offline = cache.offlineSnapshot || cache.source === 'offline_snapshot'
  const sourceLabel = offline
    ? language === 'zh'
      ? '素材组离线快照'
      : 'Offline asset-group snapshot'
    : language === 'zh'
      ? {
          memory: '素材组内存缓存',
          network: '素材组网络数据',
          persistent: '素材组本地缓存',
          offline_snapshot: '素材组离线快照',
        }[cache.source]
      : {
          memory: 'Asset-group memory cache',
          network: 'Asset-group network data',
          persistent: 'Asset-group persistent cache',
          offline_snapshot: 'Offline asset-group snapshot',
        }[cache.source]
  return (
    <output
      aria-label={language === 'zh' ? '素材组缓存状态' : 'Asset group cache status'}
      aria-live="polite"
      className="asset-cache-status asset-group-cache-status"
      data-offline-snapshot={offline}
    >
      <span>{sourceLabel}</span>
      <span>
        {language === 'zh' ? '获取于 ' : 'Fetched '}
        {formatDateTime(cache.fetchedAt, language)}
      </span>
      <span>{cache.contractVersion}</span>
    </output>
  )
}

export type AssetLibraryGlobalRefreshButtonProps = Readonly<{
  disabled: boolean
  title: string
  selectedGroupId?: number | undefined
  refresh: () => Promise<void>
  reload: (groupId?: number) => Promise<void>
  run: (action: () => Promise<void>) => Promise<void>
}>

export function AssetLibraryGlobalRefreshButton({
  disabled,
  title,
  selectedGroupId,
  refresh,
  reload,
  run,
}: AssetLibraryGlobalRefreshButtonProps): JSX.Element {
  return (
    <button
      className="icon-button"
      disabled={disabled}
      onClick={() => void run(() => executeAssetLibraryRefresh({ selectedGroupId, refresh, reload }))}
      title={title}
      type="button"
    >
      <RefreshCw size={15} />
    </button>
  )
}
