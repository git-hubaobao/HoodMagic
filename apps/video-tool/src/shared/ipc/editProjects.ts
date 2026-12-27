import type { EditSequence, EditSequencePatch, EditTimelineIntent } from '@hoodmagic/video-core'
import type { EditProjectAssetIpcApi, EditProjectAssetReference } from './editProjectAssets'

export const EDIT_PROJECT_IPC = {
  lifecycle: 'video-tool:edit-project:lifecycle',
  list: 'video-tool:edit-project:list', create: 'video-tool:edit-project:create',
  get: 'video-tool:edit-project:get', adopt: 'video-tool:edit-project:adopt-canvas',
  apply: 'video-tool:edit-project:apply', operation: 'video-tool:edit-project:operation',
  classic: 'video-tool:edit-project:classic',
  changed: 'video-tool:edit-project:changed', playback: 'video-tool:edit-project:playback', export: 'video-tool:edit-project:export',
  thumbnails: 'video-tool:edit-project:thumbnails',
  waveform: 'video-tool:edit-project:waveform',
  startExport: 'video-tool:edit-project:start-export', exportStatus: 'video-tool:edit-project:export-status',
  cancelExport: 'video-tool:edit-project:cancel-export', latestExport: 'video-tool:edit-project:latest-export',
} as const

export type EditProject = Readonly<{
  id: string
  deletedAt?: string
  name: string
  revision: number
  sequence: EditSequence
  assets?: readonly EditProjectAssetReference[]
  createdAt: string
  updatedAt: string
  canvas?: Readonly<{ workflowId: string; workflowOwnerId: string; nodeId: string; legacySequenceRevision: number }>
  canUndo: boolean
  canRedo: boolean
}>
export type CreateEditProjectRequest = Readonly<{ operationId: string; name: string }>
export type AdoptCanvasEditProjectRequest = Readonly<{ workflowId: string; nodeId: string; expectedGraphRevision: number }>
export type EditProjectOperationIdentity = Readonly<{ editProjectId: string; operationId: string }>
export type EditProjectCommand = EditProjectOperationIdentity & Readonly<{ expectedRevision: number }> & (
  | Readonly<{ type: 'timeline'; edit: EditTimelineIntent }>
  | Readonly<{ type: 'patch'; edits: readonly EditSequencePatch[]; upgradeSequence?: true }>
  | Readonly<{ type: 'reorder'; clipIds: readonly string[] }>
  | Readonly<{ type: 'appendAsset'; assetId: string }>
  | Readonly<{ type: 'appendCanvasSource'; workflowId: string; sourceNodeId: string; expectedGraphRevision: number }>
  | Readonly<{ type: 'undo' | 'redo' }>
)
export type EditProjectReceipt = EditProjectOperationIdentity & Readonly<{
  /** The original durable outcome, which does not change on replay. */
  resultingRevision: number
}>
export type EditProjectCommandResult = Readonly<{ project: EditProject; receipt: EditProjectReceipt; duplicate: boolean }>
export type EditProjectRevision = Readonly<{ editProjectId: string; expectedRevision: number }>
export type ClassicExchangeRequest = EditProjectRevision & Readonly<{ action: 'export' | 'inspect' }>
export type ClassicExchangeResult =
  | { status: 'cancelled' | 'unchanged' }
  | { status: 'exported'; revision: number; mediaCount: number; captionLayoutDiffers: boolean }
  | { status: 'review'; revision: number; change: { kind: 'mute'; trackId: string; muted: boolean } | { kind: 'trim'; clipId: string; outMs: number } }
export type EditProjectExportRequest = EditProjectRevision & Readonly<{
  subtitleMode?: 'burn' | 'soft' | 'none'
  width: number; height: number; frameRate: Readonly<{ numerator: number; denominator: number }>
}>
export type EditProjectExportResult = Readonly<{ cancelled: true }> | Readonly<{ cancelled: false; revision: number; fileName: string }>
export type EditProjectExportIdentity = Readonly<{ editProjectId: string; jobId: string }>
export type EditProjectExportJob = Readonly<{
  id: string; editProjectId: string; revision: number; fileName: string
  status: 'rendering' | 'complete' | 'cancelled' | 'failed' | 'interrupted'; progress: number; error?: string
}>
export type StartEditProjectExportResult = Readonly<{ cancelled: true }> | Readonly<{ cancelled: false; job: EditProjectExportJob }>
export type EditProjectThumbnailRequest = EditProjectRevision & (Readonly<{ assetId: string }> | Readonly<{ clipId: string; timesMs: readonly number[] }>)
export type EditProjectPlayback = Readonly<{ sources: readonly { clipId: string; url: string }[] }>
export type EditLifecycle = { editProjectId: string; expectedRevision: number; action: 'trash' | 'restore' | 'purge'; operationId: string }
export type EditProjectIpcApi = Partial<EditProjectAssetIpcApi> & {
  changeEditProjectState?: (request: EditLifecycle) => Promise<void>
  listEditProjects: (includeTrash?: boolean) => Promise<readonly EditProject[]>
  createEditProject: (request: CreateEditProjectRequest) => Promise<EditProject>
  getEditProject: (editProjectId: string) => Promise<EditProject>
  adoptCanvasEditProject: (request: AdoptCanvasEditProjectRequest) => Promise<EditProject>
  applyEditProjectCommand: (command: EditProjectCommand) => Promise<EditProjectCommandResult>
  getEditProjectOperation: (identity: EditProjectOperationIdentity) => Promise<EditProjectReceipt | undefined>
  getEditProjectThumbnails?: (request: EditProjectThumbnailRequest) => Promise<readonly (string | undefined)[]>
  getEditProjectWaveform?: (request: EditProjectRevision & Readonly<{ clipId: string }>) => Promise<{ peaks: readonly number[] }>
  getEditProjectPlayback: (request: EditProjectRevision) => Promise<EditProjectPlayback>
  exchangeClassicEdit?: (request: ClassicExchangeRequest) => Promise<ClassicExchangeResult>
  exportEditProject: (request: EditProjectExportRequest) => Promise<EditProjectExportResult>
  startEditProjectExport?: (request: EditProjectExportRequest) => Promise<StartEditProjectExportResult>
  getEditProjectExport?: (identity: EditProjectExportIdentity) => Promise<EditProjectExportJob>
  cancelEditProjectExport?: (identity: EditProjectExportIdentity) => Promise<EditProjectExportJob>
  getLatestEditProjectExport?: (editProjectId: string) => Promise<EditProjectExportJob | undefined>
  onEditProjectChanged: (callback: (project: EditProject) => void) => () => void
}
