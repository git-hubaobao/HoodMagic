import type { CanvasCommandEnvelope, WorkflowDocument } from '@hoodmagic/video-core'

import type { CanvasTemplateSaveRequest, TemplateMetadataInput } from '../workbench/templates'

export type CanvasRecoveryTemplateDraft = Readonly<{ operationId: string; metadata: TemplateMetadataInput; prompt?: string; asCopy?: boolean; request?: CanvasTemplateSaveRequest }>

export type CanvasPendingCommand = Readonly<{ envelope: CanvasCommandEnvelope; target: WorkflowDocument }>

export type CanvasRecoveryCheckpoint = Readonly<{
  sessionId: string
  draftRevision: number
  baseRevision: number
  workflow: WorkflowDocument
  pendingCommand?: CanvasPendingCommand
  templateDraft?: CanvasRecoveryTemplateDraft
}>
export type CanvasRecoveryDraft = Readonly<{
  version: 1
  id: string
  kind: 'pending' | 'restore_backup'
  workflowId: string
  workspaceItemId: string
  sessionId: string
  draftRevision: number
  baseRevision: number
  contentHash: string
  updatedAt: string
  workflow: WorkflowDocument
  pendingCommand?: CanvasPendingCommand
  templateDraft?: CanvasRecoveryTemplateDraft
}>
export type CanvasRecoveryReceipt = Pick<CanvasRecoveryDraft, 'id' | 'workflowId' | 'draftRevision' | 'contentHash'>
export type CanvasRecoveryConfirmation = CanvasRecoveryReceipt & { acknowledgedRevision: number }
export type CanvasLeaveResult = Readonly<{ kind: 'stay' | 'recovery_saved' | 'exported' | 'discarded' }>
export type CanvasRecoveryApi = Readonly<{
  prepareCanvasLeave(request: CanvasRecoveryCheckpoint): Promise<CanvasLeaveResult>
  importCanvasRecovery(workflowId: string): Promise<boolean>
  checkpointCanvasRecovery(request: CanvasRecoveryCheckpoint): Promise<CanvasRecoveryReceipt>
  listCanvasRecovery(workflowId: string): Promise<CanvasRecoveryDraft[]>
  confirmCanvasRecovery(request: CanvasRecoveryConfirmation): Promise<boolean>
  discardCanvasRecovery(request: CanvasRecoveryReceipt & { confirmation: 'discard-recovery-copy' }): Promise<boolean>
  prepareCanvasRecoveryRestore(request: CanvasRecoveryReceipt): Promise<CanvasRecoveryDraft>
}>
