import type { EditSequenceSource } from '@hoodmagic/video-core'
import type { LibraryOriginalSelection } from '../workbench/libraryContracts'
import type { EditProjectCommandResult, EditProjectOperationIdentity, EditProjectRevision } from './editProjects'

export const EDIT_PROJECT_ASSET_IPC = {
  import: 'video-tool:edit-project:import-assets',
  reference: 'video-tool:edit-project:reference-asset',
  preview: 'video-tool:edit-project:preview-asset',
  remove: 'video-tool:edit-project:remove-asset',
  relink: 'video-tool:edit-project:relink-asset',
} as const

export const EDIT_PROJECT_ASSET_BATCH_LIMIT = 64
export type EditProjectAssetKind = 'image' | 'video' | 'audio'
/** Stored with the project/its history; only Main resolves the immutable original. */
export type EditProjectAssetReference = Readonly<{
  id: string; name: string; kind: EditProjectAssetKind; source: EditSequenceSource; hasAudio?: boolean
}>
export type EditProjectAssetPreview = Readonly<{ assetId: string; missing: boolean; url?: string }>
export type EditProjectAssetMutation = EditProjectRevision & EditProjectOperationIdentity
export type EditProjectAssetSelection = Readonly<{ assetId: string } | { selection: LibraryOriginalSelection }>
export type EditProjectAssetReferenceRequest = EditProjectAssetMutation & EditProjectAssetSelection
export type EditProjectAssetTarget = EditProjectRevision & Readonly<{ assetId: string }>
export type EditProjectAssetTargetMutation = EditProjectAssetMutation & Readonly<{ assetId: string }>
/** Internal IPC payloads only: paths come from native dialogs or Preload's real File handles. */
export type EditProjectAssetImportIpcRequest = EditProjectAssetMutation & Readonly<{ files?: readonly string[] }>
export type EditProjectAssetRelinkIpcRequest = EditProjectAssetTargetMutation & Readonly<{ file?: string }>

export type EditProjectAssetIpcApi = {
  importEditProjectAssets(request: EditProjectAssetMutation, files?: readonly File[]): Promise<EditProjectCommandResult | undefined>
  referenceEditProjectAsset(request: EditProjectAssetReferenceRequest): Promise<EditProjectCommandResult>
  getEditProjectAssetPreview(request: EditProjectAssetTarget): Promise<EditProjectAssetPreview>
  removeEditProjectAsset(request: EditProjectAssetTargetMutation): Promise<EditProjectCommandResult>
  relinkEditProjectAsset(request: EditProjectAssetTargetMutation, file?: File): Promise<EditProjectCommandResult | undefined>
}
