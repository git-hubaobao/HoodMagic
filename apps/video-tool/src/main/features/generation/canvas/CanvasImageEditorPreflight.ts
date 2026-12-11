import type { WorkflowDocument, WorkflowImageGenerationNode } from '@hoodmagic/video-core'
import { type CanvasGenerationDiagnostic, canvasGenerationDiagnostic } from './CanvasGenerationDiagnostics'

type ImageEditorPreflightOptions = Readonly<{
  workflow: WorkflowDocument
  node: WorkflowImageGenerationNode
}>

const diagnostic = (
  node: WorkflowImageGenerationNode,
  code: CanvasGenerationDiagnostic['code'],
  message: string,
  portId: string = 'referenceImages',
): CanvasGenerationDiagnostic =>
  canvasGenerationDiagnostic({
    code,
    message,
    nodeId: node.id,
    portId,
    path: `nodes.${node.id}.data.imageEditorSource`,
  })

const imageEditorEdges = (workflow: WorkflowDocument, nodeId: string) =>
  workflow.edges.filter((edge) => edge.targetNodeId === nodeId && edge.targetHandle === 'referenceImages')

const inputOrderDiagnostic = (node: WorkflowImageGenerationNode): CanvasGenerationDiagnostic | undefined => {
  const inputs = node.data.invocationInputs ?? []
  const image = inputs[0]
  const mask = inputs[1]
  if (!image || image.role !== 'image' || image.order !== 0 || inputs.length > 2) {
    return diagnostic(
      node,
      'image_editor_input_order_invalid',
      'Image editor inputs must contain exactly one image at order 0 and one mask at order 1.',
      'invocationInputs',
    )
  }
  if (!mask) {
    return diagnostic(node, 'image_editor_mask_missing', 'Image editor mode requires a mask input.', 'invocationInputs')
  }
  return mask.role === 'mask' && mask.order === 1
    ? undefined
    : diagnostic(
        node,
        'image_editor_input_order_invalid',
        'Image editor inputs must contain exactly one image at order 0 and one mask at order 1.',
        'invocationInputs',
      )
}

/** Validates image-editor topology before Main resolves authoritative input bindings. */
export const validateCanvasImageEditorPreflight = ({
  workflow,
  node,
}: ImageEditorPreflightOptions): CanvasGenerationDiagnostic | undefined => {
  if (node.data.functionMode !== 'image_editor') return undefined
  const source = node.data.imageEditorSource
  if (!source) return diagnostic(node, 'image_editor_source_missing', 'Image editor mode has no frozen source binding.')

  const inputDiagnostic = inputOrderDiagnostic(node)
  if (inputDiagnostic) return inputDiagnostic
  const imageInput = node.data.invocationInputs?.[0]
  if (!imageInput)
    return diagnostic(node, 'image_editor_source_missing', 'Image editor mode has no source image input.')

  const incoming = imageEditorEdges(workflow, node.id)

  const auxiliaryEdges = incoming.filter((edge) => source.sourceNodeId === node.id || edge.id !== source.edgeId)
  if (auxiliaryEdges.length > 0) {
    return diagnostic(node, 'image_editor_source_ambiguous', '蒙版编辑暂不支持辅助参考，请先解除辅助素材连线。')
  }

  const sourceNode = workflow.nodes.find((candidate) => candidate.id === source.sourceNodeId)
  if (!sourceNode || sourceNode.type !== 'image_generation') {
    return diagnostic(node, 'image_editor_source_stale', 'The frozen image-editor source node is unavailable.')
  }

  if (source.sourceNodeId === node.id) {
    if (source.edgeId) {
      return diagnostic(
        node,
        'image_editor_source_cross_node',
        'An editor-owned image source cannot claim an incoming edge.',
      )
    }
  } else {
    const edge = incoming.find((candidate) => candidate.id === source.edgeId)
    if (!edge) return diagnostic(node, 'image_editor_source_missing', 'The frozen image-editor source edge is missing.')
    if (edge.id !== source.edgeId || edge.sourceNodeId !== source.sourceNodeId || edge.sourceHandle !== 'image') {
      return diagnostic(
        node,
        'image_editor_source_cross_node',
        'The frozen image-editor source no longer matches its baseline edge.',
      )
    }
  }

  if (imageInput.kind === 'managed_input') {
    return source.sourceNodeId === node.id && !source.edgeId && !source.runId && !source.artifactId && !source.assetId
      ? undefined
      : diagnostic(node, 'image_editor_source_cross_node', 'The managed image source binding is inconsistent.')
  }

  if (imageInput.kind === 'asset') {
    if (
      source.assetId !== imageInput.assetId ||
      source.runId ||
      source.artifactId ||
      sourceNode.data.sourceAsset?.assetId !== source.assetId
    ) {
      return diagnostic(
        node,
        'image_editor_source_cross_node',
        'The frozen uploaded source does not belong to this image node.',
      )
    }
    return undefined
  }

  if (imageInput.kind === 'generation_artifact') {
    return source.runId === imageInput.runId && source.artifactId === imageInput.artifactId
      ? undefined
      : diagnostic(node, 'image_editor_source_cross_node', 'The generated image source binding is inconsistent.')
  }

  return source.runId && source.artifactId === imageInput.legacyArtifactId
    ? undefined
    : diagnostic(node, 'image_editor_source_cross_node', 'The legacy image source binding is inconsistent.')
}
