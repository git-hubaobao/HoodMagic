import type { WorkflowDocument, WorkflowPosition } from '@hoodmagic/video-core'

export type CreateCanvasGenerationNodeFromMaterialRequest = Readonly<{
  commandId: string
  workflowId: string
  expectedWorkflowRevision: number
  position: WorkflowPosition
  material: Readonly<{ kind: 'asset'; assetId: string }> | Readonly<{ kind: 'text_library'; textItemId: string }>
}>

export type CreateCanvasGenerationNodeFromMaterialResult = Readonly<{
  workflow: WorkflowDocument
  nodeId: string
}>
