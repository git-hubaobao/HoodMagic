import type { CanvasLocalMediaReceipt, CanvasLocalMediaRequest } from './canvasLocalMedia'

export const WORKFLOW_INSTANCE_IPC = {
  get: 'video-tool:workflow-instance:get', start: 'video-tool:workflow-instance:start', export: 'video-tool:workflow-instance:export',
} as const

export type WorkflowInstance = Readonly<{
  workspaceItemId: string
  workflowId: string
  instanceId: string
  templateId: string
  templateVersion: number
  outputNodeId: string
  sequenceId: string
  renderNodeId?: string
  sequenceAv?: import('../workbench/templates').SequenceAvTemplate
}>

export type WorkflowInstanceStart = Readonly<{
  workspaceItemId: string
  operationId: string
  name: string
  expectedGraphRevision: number
  expectedSequenceRevision: number
}>

export type WorkflowInstanceRun = Readonly<{
  instance: WorkflowInstance
  operationId: string
  name: string
  acceptedAt: string
  render: CanvasLocalMediaRequest & { action: Extract<CanvasLocalMediaRequest['action'], { kind: 'render_sequence' }> }
  state: CanvasLocalMediaReceipt['state']
  receipt?: CanvasLocalMediaReceipt
  errorCode?: string
}>

export type WorkflowInstanceView = Readonly<{
  instance: WorkflowInstance
  outputAvailable: boolean
  latestRun?: WorkflowInstanceRun
}>

export type WorkflowInstanceIpcApi = {
  getWorkflowInstance(request: { workspaceItemId: string }): Promise<WorkflowInstanceView | undefined>
  startWorkflowInstance(request: WorkflowInstanceStart): Promise<WorkflowInstanceRun>
  exportWorkflowInstanceOriginal(request: { workspaceItemId: string; operationId: string }): Promise<{ cancelled: boolean }>
}
