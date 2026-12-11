import type { CanvasCommandEnvelope, CanvasCommandResult, WorkflowDocument } from '@hoodmagic/video-core'

export const CANVAS_COMMAND_IPC_CHANNEL = 'video-tool:apply-canvas-command' as const

export type CanvasCommandConflict = Readonly<{
  code: 'graph_revision_conflict'
  expectedGraphRevision: number
  currentGraphRevision: number
  latestWorkflow: WorkflowDocument
}>

export type CanvasCommandRejection = Readonly<{
  code:
    | 'canvas_request_invalid'
    | 'canvas_graph_invalid'
    | 'canvas_frame_dependency_invalid'
    | 'canvas_reference_invalid'
    | 'canvas_persistence_failed'
    | 'canvas_command_identity_conflict'
  stage: 'request_validation' | 'graph_validation' | 'frame_validation' | 'reference_validation' | 'persistence' | 'identity'
  nodeId?: string
  edgeId?: string
  field?: string
  sequenceIssue?: string
  committed?: false
  retryable: boolean
}>

export type CanvasCommandIpcResponse =
  | Readonly<{ ok: true; result: CanvasCommandResult }>
  | Readonly<{ ok: false; conflict: CanvasCommandConflict }>
  | Readonly<{ ok: false; rejected: CanvasCommandRejection }>
  | Readonly<{ ok: false; unknown: { code: 'canvas_outcome_unknown' } }>

export type CanvasCommandIpcApi = {
  applyCanvasCommand: (command: CanvasCommandEnvelope) => Promise<CanvasCommandIpcResponse>
}
