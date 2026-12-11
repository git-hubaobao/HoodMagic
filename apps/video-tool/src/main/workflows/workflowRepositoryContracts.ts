import type { WorkflowDocument, WorkflowEvent, WorkflowNodeRun } from '@hoodmagic/video-core'

export type WorkflowProjectExistenceAssertion = (projectId: string) => Promise<void>

export type WorkflowRepositoryOptions = {
  dataDirectory: string
  frameInputValidation?: import('./CanvasFrameInputValidation').CanvasFrameInputValidationDependencies
  now?: () => string
  canvasMutationBatch?: boolean
  generationRuntimeV2?: boolean
  /**
   * SQLite mode owns indexed run and command reads.  The legacy directory is
   * retained only for explicit rollback/read-only compatibility paths.
   */
  legacyWorkflowRunReadEnabled?: boolean
  /** Main-owned V2 storage reservations, queried only while assigning new Canvas node identities. */
  listGenerationRuntimeNodeIds?: (workflowId: string) => Promise<readonly string[]>
  assertProjectExists?: WorkflowProjectExistenceAssertion
  onWorkflowUpdated?: (workflow: WorkflowDocument) => void
  onRunUpdated?: (run: WorkflowNodeRun) => void
  onSelectionUpdated?: (event: Extract<WorkflowEvent, { type: 'selection_updated' }>) => void
}

export type SaveWorkflowRequest = {
  workflow: WorkflowDocument
  expectedRevision: number
}

export type SelectWorkflowRunRequest = {
  workflowId: string
  nodeId: string
  runId: string
  expectedRevision: number
  outputId?: string
}

export type MarkWorkflowSelectionMissingRequest = {
  workflowId: string
  nodeId: string
  artifactId: string
}
