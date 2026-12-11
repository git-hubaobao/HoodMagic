/** A portable historical output is content, not evidence of a local provider execution. */
export type WorkflowImportedResultRef = Readonly<{ snapshotId: string; outputId: string }>
export type WorkflowImportedSelection = WorkflowImportedResultRef & Readonly<{ mode: 'fallback' | 'pinned' }>
// The result content is immutable; node position/grouping remain ordinary editable Canvas state.
export type WorkflowImportedResultNode = {
  id: string
  type: 'imported_result'
  position: { x: number; y: number }
  groupId?: string
  data: { name: string; mediaKind: 'text' | 'image' | 'video' | 'audio'; reference: WorkflowImportedResultRef }
}
