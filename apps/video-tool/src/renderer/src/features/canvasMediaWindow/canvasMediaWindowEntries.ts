import type { GenerationArtifact } from '@hoodmagic/generation-core'
import {
  type PreviewLocator,
  resolveArtifactPreview,
  type WorkflowImageGenerationNode,
  type WorkflowDocument,
  type WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import type { CanvasMediaSource } from '../../../../shared/ipc/canvasMediaWindow'
import type { ImageEditorSourceBinding } from '../../components/workflow/imageEditorSourceBinding'
import type { CanvasMediaWindowEntry } from './CanvasMediaWindowEntryContext'
import { resolveGenerationImageArtifactPreview } from '../../workflow/imageGenerationState'

/** Initial source preview only. The node projects its selected output separately once one exists. */
export function canvasImageEditorPreview(
  node: WorkflowImageGenerationNode,
  artifacts: readonly GenerationArtifact[],
  binding?: ImageEditorSourceBinding,
): PreviewLocator {
  const input = node.data.invocationInputs?.find((item) => item.role === 'image')
  if (!input) return binding?.preview ?? resolveArtifactPreview({})
  if (input.kind === 'generation_artifact')
    return resolveGenerationImageArtifactPreview(
      artifacts.find((item) => item.id === input.artifactId && item.runId === input.runId),
    )
  if (input.kind === 'managed_input')
    return resolveArtifactPreview({
      localUrl: `hoodmagic-image://generation-content/${encodeURIComponent(input.inputId)}`,
    })
  if (input.kind === 'legacy_artifact')
    return resolveArtifactPreview({
      localUrl: `hoodmagic-image://artifact/${encodeURIComponent(input.legacyArtifactId)}`,
    })
  const asset = node.data.sourceAsset
  if (asset?.assetId === input.assetId) {
    const url = asset.previewUrl ?? asset.assetUrl
    return resolveArtifactPreview({ localUrl: url, remoteUrl: url, remoteAvailable: true })
  }
  return binding?.maskSource.kind === 'local_asset' && binding.maskSource.assetId === input.assetId
    ? binding.preview
    : resolveArtifactPreview({})
}

/** Resolve imported history through its saved identity, before a native source fallback. */
export function canvasLinkedImageEditorEntry(
  workflow: WorkflowDocument,
  node: WorkflowImageGenerationNode,
  binding?: ImageEditorSourceBinding,
): CanvasMediaWindowEntry | undefined {
  if (node.data.invocationInputs?.some(input => input.role === 'image')) return canvasImageEditorEntry(node, binding)
  const incoming = workflow.edges.filter(edge => edge.targetNodeId === node.id && edge.targetHandle === 'referenceImages')
  if (incoming.length > 1) return undefined
  const upstream = workflow.nodes.find(candidate => candidate.id === incoming[0]?.sourceNodeId)
  const selection = incoming[0]?.binding?.mode === 'imported' ? incoming[0].binding : upstream?.type === 'imported_result' ? { ...upstream.data.reference, mode:'pinned' } : upstream && 'importedSelection' in upstream ? upstream.importedSelection : undefined
  if (selection && (selection.mode === 'pinned' || !binding?.artifactId)) {
    return { nodeId: upstream!.id, source: { kind: 'imported_result', snapshotId: selection.snapshotId, outputId: selection.outputId }, target: { kind: 'existing', nodeId: node.id } }
  }
  return canvasImageEditorEntry(node, binding)
}

/** Never builds an identity from a URL or whichever artifact is active later. */
export function canvasImageEditorEntry(
  node: WorkflowImageGenerationNode,
  binding?: ImageEditorSourceBinding,
): CanvasMediaWindowEntry | undefined {
  const durable = node.data.invocationInputs?.find((input) => input.role === 'image')
  let source: CanvasMediaSource | undefined
  let nodeId = node.id
  if (durable) {
    source =
      durable.kind === 'managed_input'
        ? { kind: 'managed_input', inputId: durable.inputId }
        : durable.kind === 'asset'
          ? { kind: 'asset', assetId: durable.assetId }
          : durable.kind === 'generation_artifact'
            ? { kind: 'generation_artifact', runId: durable.runId, artifactId: durable.artifactId }
            : { kind: 'image_artifact', artifactId: durable.legacyArtifactId }
    if (durable.kind !== 'managed_input')
      nodeId = node.data.imageEditorSource?.sourceNodeId ?? binding?.sourceNodeId ?? node.id
  } else if (binding) {
    nodeId = binding.sourceNodeId
    const mask = binding.maskSource
    source =
      mask.kind === 'local_asset'
        ? { kind: 'asset', assetId: mask.assetId }
        : mask.binding.kind === 'legacy_artifact'
          ? { kind: 'image_artifact', artifactId: mask.binding.legacyArtifactId }
          : mask.binding.kind === 'asset'
            ? { kind: 'asset', assetId: mask.binding.assetId }
            : mask.binding.kind === 'managed_input'
              ? { kind: 'managed_input', inputId: mask.binding.inputId }
              : { kind: 'generation_artifact', runId: mask.binding.runId, artifactId: mask.binding.artifactId }
    if (source.kind === 'managed_input') nodeId = node.id
  }
  return source ? { nodeId, source, target: { kind: 'existing', nodeId: node.id } } : undefined
}

export function canvasVideoEditorEntry(node: WorkflowVideoGenerationNode): CanvasMediaWindowEntry | undefined {
  return node.data.primarySource
    ? {
        nodeId: node.data.primarySourceNodeId ?? node.id,
        source: { ...node.data.primarySource },
        target: { kind: 'existing', nodeId: node.id },
      }
    : undefined
}
