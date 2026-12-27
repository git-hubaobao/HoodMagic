import { klingVideoElementCount } from './klingVideoParameters'
import { parseVideoOperationParameters } from './videoOperationParameters'
import type {
  CanvasGenerationNode,
  CanvasGraphDiagnostic,
  CanvasGraphDiagnosticCode,
  CompileCanvasGraphInput,
  GenerationInputReferenceSnapshot,
} from './canvasGraphCompilerTypes'
import {
  assertWorkflowVideoGenerationModeInputs,
  resolveWorkflowVideoGenerationMode,
  WorkflowVideoGenerationModeError,
} from './workflowVideoGenerationMode'

const diagnostic = (
  code: CanvasGraphDiagnosticCode,
  message: string,
  nodeId: string,
  portId: string,
  path: string,
): CanvasGraphDiagnostic => ({
  code,
  message,
  nodeId,
  portId,
  path,
})

export const validateCanvasRequiredReferences = (
  node: CanvasGenerationNode,
  references: readonly GenerationInputReferenceSnapshot[],
  invocationInputs: CompileCanvasGraphInput['invocationInputs'],
  inputRules?: import('./videoModelRules').VideoModelInputRules,
): CanvasGraphDiagnostic[] => {
  if (
    node.type === 'image_generation' &&
    node.data.functionMode === 'image_editor' &&
    references.length === 0 &&
    (invocationInputs?.length ?? 0) === 0
  ) {
    return [
      diagnostic(
        'missing_input',
        'Image editor mode requires an image input.',
        node.id,
        'referenceImages',
        `nodes.${node.id}.inputs.referenceImages`,
      ),
    ]
  }
  if (node.type === 'audio_generation' && node.data.audioIntent === 'video_to_sound' && (references.length !== 1 || references[0]?.mediaKind !== 'video')) return [diagnostic('missing_input', 'Video-to-sound requires exactly one video original.', node.id, 'referenceVideos', `nodes.${node.id}.inputs.referenceVideos`)]
  if (node.type !== 'video_generation') return []
  const parameters = parseVideoOperationParameters(node.data as unknown as Record<string,unknown>)
  if (!parameters) return [diagnostic('invalid_graph','Video service parameters are invalid.',node.id,'inputs',`nodes.${node.id}.data`)]
  const resources = [...(parameters.providerResources ?? []), ...(parameters.officialRegistrations ?? [])]
  const total = references.length + resources.length + (parameters.kling?.elements?.length ?? 0)
  const requested = resolveWorkflowVideoGenerationMode(node, total)
  const mode = requested === 'reference' && total === 0 && !parameters.attachments?.length && inputRules?.promptOnly === true
    ? 'text_only' : requested
  if (mode === 'text_only' && inputRules?.promptOnly === false)
    return [diagnostic('missing_input', '请接入至少一张图片或一段视频。', node.id, 'referenceImages', `nodes.${node.id}.inputs`)]
  if (resources.length && (!['reference','edit','extend'].includes(mode) || mode !== 'reference' && resources.some(r=>r.mediaKind==='video'))) return [diagnostic('incompatible_media','Provider resources cannot replace a local primary source.',node.id,'inputs',`nodes.${node.id}.inputs`)]
  const imageCount = references.filter((reference) => reference.mediaKind === 'image').length + resources.filter(r=>r.mediaKind==='image').length
  const videoCount = references.filter((reference) => reference.mediaKind === 'video').length + resources.filter(r=>r.mediaKind==='video').length
  const audioCount = references.filter((reference) => reference.mediaKind === 'audio').length + resources.filter(r=>r.mediaKind==='audio').length
  try {
    assertWorkflowVideoGenerationModeInputs(mode, imageCount, videoCount, audioCount, node.data.model, Boolean(node.data.attachments?.length), inputRules, klingVideoElementCount(node.data.model ?? '', mode, parameters.kling))
    return []
  } catch (error) {
    if (error instanceof WorkflowVideoGenerationModeError && error.code === 'audio_requires_visual_reference') {
      return [
        diagnostic(
          'audio_requires_visual_reference',
          'Reference audio cannot be used alone; add at least one image or video.',
          node.id,
          'referenceAudios',
          `nodes.${node.id}.inputs.referenceAudios`,
        ),
      ]
    }
    const missing = references.length === 0 && mode !== 'text_only'
    return [
      diagnostic(
        missing ? 'missing_input' : 'incompatible_media',
        `Video mode ${mode} has an invalid reference set.`,
        node.id,
        missing ? 'referenceImages' : 'inputs',
        `nodes.${node.id}.inputs`,
      ),
    ]
  }
}
