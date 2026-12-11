import type {
  CanvasOperation,
  WorkflowEdge,
  WorkflowEditSequenceNode,
  WorkflowNode,
  WorkflowSequenceTrackEdge,
  WorkflowSequenceTrackSourceHandle,
  WorkflowSequenceTrackTargetHandle,
} from '@hoodmagic/video-core'

/** The wire schema preserves handle pairing and does not permit a media binding on a symbolic edge. */
type NativeCanvasEdge = WorkflowSequenceTrackEdge | (Omit<WorkflowEdge, 'sourceHandle' | 'targetHandle'> & {
  sourceHandle: Exclude<WorkflowEdge['sourceHandle'], WorkflowSequenceTrackSourceHandle>
  targetHandle: Exclude<WorkflowEdge['targetHandle'], WorkflowSequenceTrackTargetHandle>
})

/** An Agent can author a track shell; concrete original-bearing sequences still use the dedicated tools. */
type NativeEmptyTimeline = Omit<WorkflowEditSequenceNode, 'data'> & { data: { name: string; sequence: {
  id: string; revision: 0 | 1; tracks: readonly { id: string; kind: 'video' | 'audio'; clips: readonly [] }[];
} } }

/** Original-bearing creation resolves originals in Main; patching uses the dedicated clip schema. */
type AgentCanvasOperation<T = CanvasOperation> = T extends { type: 'sequence_patch' } ? never
  : T extends { edges: readonly WorkflowEdge[] } ? Omit<T, 'edges'> & { readonly edges: readonly NativeCanvasEdge[] }
  : T extends { type: 'add_nodes' } ? Omit<T, 'nodes'> & { readonly nodes: readonly (Exclude<WorkflowNode, { type: 'edit_sequence' }> | NativeEmptyTimeline)[] }
  : T extends { nodes: readonly WorkflowNode[] } ? Omit<T, 'nodes'> & { readonly nodes: readonly Exclude<WorkflowNode, { type: 'edit_sequence' }>[] }
  : T
export type NativeCanvasInputTypes = { canvas_operations: readonly AgentCanvasOperation[] }
