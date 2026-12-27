import type { UserPreferenceMutationState } from '../userPreferences'
import type { ImageArtifact, ImageProviderProfile, ImageTask, MediaProviderProfile } from '@hoodmagic/image-core'
import type {
  AssetGroup,
  AssetItem,
  ObjectStorageConfig,
  VideoProviderConfig,
  VideoProviderType,
  VideoTask,
} from '@hoodmagic/video-core'

import type { PromptTemplate, PromptTemplateCategory } from '../promptTemplates'
import type { V5ProviderCatalog } from '../providerConfigurationV5'
import type { ProviderModelDiscoveryV1 } from '../providerModelDiscoveryV1'
import type { TextLibraryItem } from '../textLibrary'
import type { UsageRecord } from '../usage'
import type { ActiveWorkspaceItem, VideoFolder, WorkspaceItem } from '../workspace'

export type AppearanceTheme = 'dark' | 'light'
export type InterfaceLanguage = 'zh' | 'en'

/**
 * Application-owned network routing preference. Credentials are intentionally
 * kept outside this value in Main's credential store.
 */
export type NetworkConfiguration = {
  version: 1
  mode: 'system' | 'manual' | 'direct'
  manualProxy?: {
    protocol: 'http' | 'https'
    host: string
    port: number
    authEnabled: boolean
    username?: string
  }
  revision: number
  proxyCredentialId?: string
}

export type VideoToolSettings = {
  desktopPreferences?: import('../desktopPreferences').DesktopPreferences
  appearanceTheme: AppearanceTheme
  interfaceLanguage: InterfaceLanguage
  libraryViewPreferences?: import('../libraryViewPreferences').LibraryViewPreferences
  providerOrderPreferences?: import('../providerOrderPreferences').ProviderOrderPreferences
  /** Global defaults for the dynamic media catalog. */
  defaultTextModelId?: string
  defaultImageModelId?: string
  defaultVideoModelId?: string
  defaultAudioModelId?: string
  /** @deprecated Legacy V1-V3 compatibility input; never persisted in V4. */
  activeProvider?: VideoProviderType
  /** @deprecated Legacy V1-V3 compatibility input; never persisted in V4. */
  providers?: Record<VideoProviderType, VideoProviderConfig>
  objectStorage: ObjectStorageConfig
  network?: NetworkConfiguration
  objectStorageConnections?: ObjectStorageConfig[]
  defaultObjectStorageConnectionId?: string
  seedanceAssetRegistration?: { autoCreate: boolean; autoPoll: boolean; groupId?: number }
  downloadDirectory?: string
}

/** @deprecated Use VideoFolder. */
export type VideoProject = VideoFolder

export type VideoConversation = {
  id: string
  title: string
  createdAt: string
  updatedAt: string
  sortOrder: number
  projectId?: string
  lastMessageAt?: string
  taskIds: string[]
}

export type VideoSessionState = {
  projects: VideoProject[]
  conversations: VideoConversation[]
  activeProjectId?: string
  activeConversationId?: string
}

export type LocalAssetCache = {
  groups: AssetGroup[]
  items: AssetItem[]
  updatedAt?: string
}

export type PendingProjectCleanup = {
  projectId: string
  requestedAt: string
}

export type VideoToolData = {
  userPreferenceMutationState?: UserPreferenceMutationState
  /** Main-only publication tombstones; deletion must not make an old import run again. */
  workspaceImportReceipts?: import('../workspaceImportReceipts').WorkspaceImportReceipt[]
  version: 4
  settings: VideoToolSettings
  folders: VideoFolder[]
  workspaceItems: WorkspaceItem[]
  activeWorkspaceItem?: ActiveWorkspaceItem
  tasks: VideoTask[]
  assetCache: LocalAssetCache
  pendingProjectCleanups: PendingProjectCleanup[]
  /** Source of truth for provider and model configuration from V4 onward. */
  mediaProviderProfiles: MediaProviderProfile[]
  /**
   * Main-only V5 provider catalog. Public callers must consume a redacted
   * runtime projection rather than endpoint configuration or credential bindings.
   * Canonical documents always contain it; optional typing preserves legacy
   * V4 construction until the data has passed through the sanitizer.
   */
  providerConfigurationV5?: V5ProviderCatalog
  /**
   * Main-only redacted provider discovery state. It contains no credentials,
   * endpoints, provider payloads, or transport metadata. Durable V4 documents
   * may omit an empty state; the sanitizer supplies it for Main runtime use.
   */
  providerModelDiscoveryV1?: ProviderModelDiscoveryV1
  /** @deprecated Read-only V3 image profile compatibility projection. */
  imageProviderProfiles: ImageProviderProfile[]
  imageTasks: ImageTask[]
  imageArtifacts: ImageArtifact[]
  usageRecords: UsageRecord[]
  promptTemplateCategories: PromptTemplateCategory[]
  promptTemplates: PromptTemplate[]
  textLibraryItems?: TextLibraryItem[]
}

/** V4 document shape after provider configuration has been sanitized to V5. */
export type CanonicalVideoToolData = VideoToolData & {
  providerConfigurationV5: V5ProviderCatalog
  providerModelDiscoveryV1: ProviderModelDiscoveryV1
}
