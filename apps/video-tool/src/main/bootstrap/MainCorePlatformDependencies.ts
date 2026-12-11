export { mkdir, readFile, writeFile } from 'node:fs/promises'
export { join } from 'node:path'
export {
  createVolcengineSeedanceProvider,
  FetchProviderHttpClient,
  HOODMAGIC_DOCUMENTATION_CAPTURE,
  VideoTaskService,
} from '@hoodmagic/provider-adapters'
export { redactObjectStorageConfig, type VideoToolData, type VideoToolSettings } from '@hoodmagic/storage'
export {
  type AssetItem,
  type AssetProviderConfig,
  getAssetLibraryKind,
  type VideoProviderType,
  type WorkflowDocument,
} from '@hoodmagic/video-core'
export { app, BrowserWindow, dialog, ipcMain, net, protocol, safeStorage, shell } from 'electron'
export { createObservabilityMainComposition } from '../observability/ObservabilityMainComposition'
