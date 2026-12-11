import type { WorkflowEdge, WorkflowGroup, WorkflowNode, WorkflowPosition } from './shared/types/workflow'

export type CanvasTextDocumentSelection = Readonly<{ revision: number; runId?: string; artifactId?: string }>

export type CanvasOperation =
  | Readonly<{
      type: 'sequence_patch'
      nodeId: string
      expectedSequenceRevision: number
      edits: readonly (import('./editSequence').EditSequencePatch | import('./editSequence').EditSequenceOutputIntent)[]
    }>
  | Readonly<{ type: 'replace_archived_edges'; edges: readonly WorkflowEdge[] }>
  | Readonly<{
      type: 'edit_text_document'
      nodeId: string
      documentText: string
      selection?: CanvasTextDocumentSelection
      /** Captured historical selection; null explicitly asserts that none was selected. */
      importedSelection?: import('./shared/types/workflowImportedResults').WorkflowImportedSelection | null
    }>
  | Readonly<{ type: 'add_nodes'; nodes: readonly WorkflowNode[]; insertAt?: number }>
  | Readonly<{ type: 'restore_nodes'; nodes: readonly WorkflowNode[]; insertAt?: number }>
  | Readonly<{ type: 'remove_nodes'; nodeIds: readonly string[] }>
  | Readonly<{
      type: 'move_nodes'
      positions: Readonly<Record<string, WorkflowPosition>>
    }>
  | Readonly<{ type: 'replace_nodes'; nodes: readonly WorkflowNode[] }>
  | Readonly<{ type: 'connect_edges'; edges: readonly WorkflowEdge[]; insertAt?: number }>
  | Readonly<{ type: 'disconnect_edges'; edgeIds: readonly string[] }>
  | Readonly<{
      type: 'replace_edges'
      edges: readonly WorkflowEdge[]
    }>
  | Readonly<{
      type: 'replace_groups'
      groups: readonly WorkflowGroup[]
    }>
