import type { WorkflowDocument, WorkflowEdge, WorkflowNode } from './shared/types/workflow'
import { isDocumentSourceType } from './workflowDocumentSource'
import type { WorkflowEdgeBinding, WorkflowOutputSelection } from './workflowSelection'

export type CanvasInputBinding =
  | { ok: false; message: string }
  | { ok: true; sourceNodeId: string; binding: WorkflowEdgeBinding; fixedResult: boolean }

/** Plain editable text supplies a prompt only when no output version was selected. */
export function resolveEditableCanvasPrompt(
  edge: WorkflowEdge,
  source: WorkflowNode | undefined,
  binding: CanvasInputBinding,
  selection: WorkflowOutputSelection | undefined,
): string | undefined {
  if (source?.type !== 'text_generation' || edge.sourceHandle !== 'text' || edge.targetHandle !== 'prompt' ||
      !binding.ok || binding.fixedResult || binding.binding.mode !== 'follow_active' ||
      binding.binding.sourceNodeId !== source.id ||
      (selection && (selection.availability !== 'none' || selection.runId || selection.artifactId))) return
  return source.data.documentText?.trim() || undefined
}

/** A result card owns a fixed identity; its owner's later selection is irrelevant. */
export function resolveCanvasInputBinding(workflow: WorkflowDocument, edge: WorkflowEdge): CanvasInputBinding {
  const source = workflow.nodes.find((node) => node.id === edge.sourceNodeId)
  if (isDocumentSourceType(source?.type)) return { ok: false, message: 'A document source has no output. Use a saved export instead.' }
  if (source?.type === 'storyboard_source' || edge.binding?.mode === 'storyboard_row') return { ok: false, message: 'Storyboard rows require the Main Canvas shot compiler.' }
  // Imported history is resolved to verified input content by Main before it reaches
  // the execution binding compiler. Never reinterpret it as a local generation run.
  if (source?.type === 'imported_result' || edge.binding?.mode === 'imported') return { ok: false, message: 'The imported output must be resolved to verified local content before generation.' }
  if ((source?.type === 'image_result' || source?.type === 'audio_result') && 'binding' in source.data) {
    const binding = source.data.binding
    const media = source.type === 'image_result' ? 'image' : 'audio'
    const owner = workflow.nodes.find((node) => node.id === binding.sourceNodeId)
    if (
      binding.mode !== 'pinned' ||
      !binding.runId.trim() ||
      !binding.artifactId.trim() ||
      owner?.type !== `${media}_generation` ||
      edge.sourceHandle !== media ||
      (edge.binding?.mode === 'pinned' &&
        (edge.binding.runId !== binding.runId || edge.binding.artifactId !== binding.artifactId))
    ) {
      return { ok: false, message: 'The result card has an invalid or conflicting pinned artifact owner.' }
    }
    return { ok: true, sourceNodeId: binding.sourceNodeId, binding, fixedResult: true }
  }
  if ((source?.type === 'video_result' || source?.type === 'image_result') && edge.binding?.mode === 'asset' && edge.binding.sourceNodeId === source.id)
    return { ok: true, sourceNodeId: source.id, binding: edge.binding, fixedResult: true }
  if (source?.type === 'video_result')
    return { ok: false, message: 'This legacy video result has no generation run/artifact binding.' }
  return {
    ok: true,
    sourceNodeId: edge.sourceNodeId,
    binding: edge.binding ?? { mode: 'follow_active', sourceNodeId: edge.sourceNodeId },
    fixedResult: false,
  }
}
