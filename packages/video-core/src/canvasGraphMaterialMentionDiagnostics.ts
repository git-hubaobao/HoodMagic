import type {
  CanvasGenerationNode,
  CanvasGraphDiagnostic,
  GenerationInputReferenceSnapshot,
} from './canvasGraphCompilerTypes'
import { resolveWorkflowVideoGenerationMode } from './workflowVideoGenerationMode'

export const materialMentionModeDiagnostics = (
  node: Extract<CanvasGenerationNode, { type: 'video_generation' }>,
  references: readonly GenerationInputReferenceSnapshot[],
  mentionCount: number,
): CanvasGraphDiagnostic[] => {
  if (mentionCount === 0) return []
  const mode = resolveWorkflowVideoGenerationMode(node, references.length)
  const imageCount = references.filter((reference) => reference.mediaKind === 'image').length
  const videoCount = references.filter((reference) => reference.mediaKind === 'video').length
  const audioCount = references.filter((reference) => reference.mediaKind === 'audio').length
  if (!['reference', 'edit', 'extend'].includes(mode) || (audioCount > 0 && imageCount + videoCount === 0)) {
    return [
      {
        code: 'material_mention_mode_conflict',
        message:
          'Material mentions require reference, edit or extend mode and cannot use audio without a visual reference.',
        nodeId: node.id,
        portId: 'prompt',
        path: `nodes.${node.id}.data.prompt`,
      },
    ]
  }
  if (imageCount > 9 || videoCount > 3 || audioCount > 3) {
    return [
      {
        code: 'material_mention_reference_limit',
        message: 'Material mentions exceed the configured Seedance reference media limit.',
        nodeId: node.id,
        portId: 'prompt',
        path: `nodes.${node.id}.data.prompt`,
      },
    ]
  }
  return []
}
