import type { GenerationRun } from '@hoodmagic/generation-core'

export type CanvasNodeGenerationDiagnostic = Readonly<{
  code: string
  message: string
  nodeId: string
  portId: string
  path?: string
  edgeId?: string
  retryable?: boolean
}>

export type CanvasNodeGenerationPreflightResult = Readonly<{
  ok: boolean
  workflowId: string
  nodeId: string
  workflowRevision: number
  mediaKind?: 'text' | 'image' | 'audio' | 'video'
  fingerprint?: string
  imageSize?: string
  diagnostics: readonly CanvasNodeGenerationDiagnostic[]
}>

export const CANVAS_NODE_GENERATION_IPC_CHANNELS = {
  preflight: 'video-tool:canvas-node-generation-preflight',
  start: 'video-tool:canvas-node-generation-start',
  bindAndAdoptAsset: 'video-tool:canvas-node-generation-bind-and-adopt-asset',
  detachAsset: 'video-tool:canvas-node-generation-detach-asset',
} as const

export type CanvasNodeGenerationIdentity = Readonly<{
  workflowId: string
  nodeId: string
  expectedWorkflowRevision: number
}>

export type CanvasNodeGenerationStartRequest = CanvasNodeGenerationIdentity & Readonly<{ commandId: string }>

/**
 * Identity-only command. Main resolves the asset, validates its bytes, writes
 * the source binding, and adopts its output as one Canvas use case.
 */
export type BindAndAdoptCanvasAssetCommand = CanvasNodeGenerationIdentity &
  Readonly<{
    commandId: string
    assetId: string
    expectedExistingAssetId?: string
  }>

export type CanvasAssetBindingFailureCode =
  | 'asset_not_found'
  | 'asset_type_mismatch'
  | 'asset_content_unreadable'
  | 'asset_identity_invalid'
  | 'asset_identity_unavailable'
  | 'asset_metadata_unavailable'
  | 'workflow_revision_conflict'
  | 'node_not_found'
  | 'asset_binding_conflict'

/** Renderer supplies only the workflow/node/asset identities required for a Main-owned detach Saga. */
export type DetachCanvasAssetCommand = CanvasNodeGenerationIdentity &
  Readonly<{
    commandId: string
    expectedAssetId: string
  }>

export type CanvasAssetDetachFailureCode =
  | 'asset_not_bound'
  | 'workflow_revision_conflict'
  | 'selection_revision_conflict'
  | 'node_not_found'
  | 'asset_binding_conflict'
  | 'asset_detach_failed'

/**
 * A stable Main-owned acknowledgement. The authoritative workflow still
 * arrives through the existing Canvas projection event.
 */
export type BindAndAdoptCanvasAssetResult =
  | Readonly<{
      ok: true
      workflowId: string
      workflowRevision: number
      nodeId: string
      assetId: string
    }>
  | Readonly<{
      ok: false
      code: CanvasAssetBindingFailureCode
    }>

/** A stable acknowledgement; renderer waits for the existing Main workflow projection. */
export type DetachCanvasAssetResult =
  | Readonly<{
      ok: true
      workflowId: string
      workflowRevision: number
      nodeId: string
      assetId: string
    }>
  | Readonly<{
      ok: false
      code: CanvasAssetDetachFailureCode
    }>

export type CanvasNodeGenerationIpcApi = Readonly<{
  preflightCanvasNodeGeneration: (request: CanvasNodeGenerationIdentity) => Promise<CanvasNodeGenerationPreflightResult>
  startCanvasNodeGeneration: (request: CanvasNodeGenerationStartRequest) => Promise<GenerationRun>
  bindAndAdoptCanvasAsset: (command: BindAndAdoptCanvasAssetCommand) => Promise<BindAndAdoptCanvasAssetResult>
  detachCanvasAsset: (command: DetachCanvasAssetCommand) => Promise<DetachCanvasAssetResult>
}>

import type { CanvasAudioMaterialMentionIpcApi, CanvasVideoMaterialMentionIpcApi } from './canvasMaterialMention'

export type CanvasMaterialMentionIpcApi = CanvasVideoMaterialMentionIpcApi & CanvasAudioMaterialMentionIpcApi

export type { CanvasAudioMaterialMentionIpcApi, CanvasVideoMaterialMentionIpcApi } from './canvasMaterialMention'
