import type { GenerationArtifact } from '@hoodmagic/generation-core'
import type { ImageArtifactPublicDto } from '@hoodmagic/image-core'
import {
  type PreviewLocator,
  resolveArtifactPreview,
  resolveCanvasInputBinding,
  type WorkflowDocument,
  type WorkflowNodeRun,
} from '@hoodmagic/video-core'

import type { ImageGenerationNodeViewDto } from '../../../../shared/video'
import {
  generationImageArtifactEditSource,
  legacyImageArtifactEditSource,
  type WorkflowImageMaskEditSource,
} from '../../workflow/imageGenerationState'

export type ImageEditorSourceDiagnosticCode =
  | 'image_editor_source_missing'
  | 'image_editor_source_ambiguous'
  | 'image_editor_source_stale'
  | 'image_editor_source_cross_node'

export type ImageEditorSourceBinding = Readonly<{
  editorNodeId: string
  origin: 'editor_selection' | 'incoming_edge' | 'editor_upload'
  sourceNodeId: string
  edgeId?: string
  runId?: string
  artifactId?: string
  assetId?: string
  preview: PreviewLocator
  maskSource: WorkflowImageMaskEditSource
}>

export type ImageEditorSourceBindingResult =
  | Readonly<{ ok: true; binding: ImageEditorSourceBinding }>
  | Readonly<{ ok: false; code: ImageEditorSourceDiagnosticCode }>

export type ImageEditorSourceBindingContext = Readonly<{
  workflow: WorkflowDocument
  runsByNodeId: ReadonlyMap<string, readonly WorkflowNodeRun[]>
  imageArtifacts: readonly ImageArtifactPublicDto[]
  imageGenerationViews: ReadonlyMap<string, ImageGenerationNodeViewDto> | undefined
}>

type Candidate = Readonly<{
  runId?: string
  artifactId?: string
  assetId?: string
  preview: PreviewLocator
  maskSource: WorkflowImageMaskEditSource
}>

const unavailable = (code: ImageEditorSourceDiagnosticCode): ImageEditorSourceBindingResult => ({ ok: false, code })

const controlledArtifactPreview = (artifact: Pick<ImageArtifactPublicDto, 'id' | 'fileUrl'>): PreviewLocator => {
  try {
    const url = new URL(artifact.fileUrl)
    if (
      url.protocol !== 'hoodmagic-image:' ||
      url.hostname.toLowerCase() !== 'artifact' ||
      url.username ||
      url.password ||
      url.port ||
      url.search ||
      url.hash ||
      decodeURIComponent(url.pathname.slice(1)) !== artifact.id
    ) {
      return resolveArtifactPreview({})
    }
    return resolveArtifactPreview({ localUrl: `hoodmagic-image://artifact/${encodeURIComponent(artifact.id)}` })
  } catch {
    return resolveArtifactPreview({})
  }
}

const generationArtifactPreview = (artifact: GenerationArtifact): PreviewLocator => {
  if (artifact.locator.kind === 'controlled_local') {
    return resolveArtifactPreview({ localUrl: artifact.locator.url })
  }
  if (artifact.locator.kind === 'remote_reference') {
    const expiresAt = artifact.locator.expiresAt ? Date.parse(artifact.locator.expiresAt) : undefined
    return expiresAt === undefined || (Number.isFinite(expiresAt) && expiresAt > Date.now())
      ? resolveArtifactPreview({ remoteUrl: artifact.locator.url, remoteAvailable: true })
      : resolveArtifactPreview({ remoteAvailable: false })
  }
  return resolveArtifactPreview({})
}

const editorNode = (workflow: WorkflowDocument, nodeId: string) => {
  const node = workflow.nodes.find((candidate) => candidate.id === nodeId)
  return node?.type === 'image_generation' && node.data.functionMode === 'image_editor' ? node : undefined
}

const selectedLegacyOutput = (
  context: ImageEditorSourceBindingContext,
  nodeId: string,
): Readonly<{ artifact: ImageArtifactPublicDto; runId: string }> | undefined => {
  const node = context.workflow.nodes.find((candidate) => candidate.id === nodeId)
  if (node?.type !== 'image_generation' || !node.data.selectedRunId || !node.data.selectedOutputId) return undefined
  const run = (context.runsByNodeId.get(nodeId) ?? []).find(
    (candidate) =>
      candidate.mediaKind === 'image' &&
      candidate.id === node.data.selectedRunId &&
      candidate.status === 'succeeded' &&
      candidate.nodeId === nodeId,
  )
  const output = run?.mediaKind === 'image' && run.status === 'succeeded' ? run.output : undefined
  const artifactId = output?.artifacts.find((candidate) => candidate.source.outputId === node.data.selectedOutputId)
    ?.source.artifactId
  const artifact = artifactId ? context.imageArtifacts.find((candidate) => candidate.id === artifactId) : undefined
  if (!run || !artifact || !legacyImageArtifactEditSource(artifact)) return undefined
  return { artifact, runId: run.id }
}

const selectedGenerationArtifact = (
  context: ImageEditorSourceBindingContext,
  nodeId: string,
): GenerationArtifact | undefined => {
  const view = context.imageGenerationViews?.get(nodeId)
  if (!view) return undefined
  const selection = view?.selection
  if (
    selection?.availability !== 'available' ||
    selection.nodeId !== nodeId ||
    !selection.runId ||
    !selection.artifactId
  ) {
    return undefined
  }
  const artifact =
    view.activeArtifact?.id === selection.artifactId
      ? view.activeArtifact
      : view.artifacts.find((candidate) => candidate.id === selection.artifactId)
  return artifact &&
    artifact.nodeId === nodeId &&
    artifact.runId === selection.runId &&
    artifact.mediaKind === 'image' &&
    artifact.availability === 'available' &&
    generationImageArtifactEditSource(artifact)
    ? artifact
    : undefined
}

const selectedCandidate = (context: ImageEditorSourceBindingContext, nodeId: string): Candidate | undefined => {
  const generationArtifact = selectedGenerationArtifact(context, nodeId)
  const generationSource = generationArtifact ? generationImageArtifactEditSource(generationArtifact) : undefined
  if (generationArtifact && generationSource) {
    const preview = generationArtifactPreview(generationArtifact)
    return {
      runId: generationArtifact.runId,
      artifactId: generationArtifact.id,
      preview,
      maskSource: generationSource,
    }
  }
  const legacy = selectedLegacyOutput(context, nodeId)
  const legacySource = legacy ? legacyImageArtifactEditSource(legacy.artifact) : undefined
  const preview = legacy ? controlledArtifactPreview(legacy.artifact) : undefined
  return legacy && legacySource && preview
    ? { runId: legacy.runId, artifactId: legacy.artifact.id, preview, maskSource: legacySource }
    : undefined
}

const adoptedAssetCandidate = (context: ImageEditorSourceBindingContext, nodeId: string): Candidate | undefined => {
  const node = context.workflow.nodes.find((candidate) => candidate.id === nodeId)
  const asset = node?.type === 'image_generation' ? node.data.sourceAsset : node?.type === 'image_asset' ? node.data : undefined
  const assetId = asset?.assetId?.trim()
  const url = asset?.previewUrl ?? asset?.assetUrl
  if (!assetId || asset?.status !== 'Active') return undefined
  const preview = resolveArtifactPreview(url ? { localUrl: url, remoteUrl: url, remoteAvailable: true } : {})
  return { assetId, preview, maskSource: Object.freeze({ kind: 'local_asset', assetId }) }
}

const bindingFor = (
  editorNodeId: string,
  origin: ImageEditorSourceBinding['origin'],
  sourceNodeId: string,
  candidate: Candidate,
  edgeId?: string,
): ImageEditorSourceBindingResult => ({
  ok: true,
  binding: Object.freeze({
    editorNodeId,
    origin,
    sourceNodeId,
    ...(edgeId ? { edgeId } : {}),
    ...(candidate.runId ? { runId: candidate.runId } : {}),
    ...(candidate.artifactId ? { artifactId: candidate.artifactId } : {}),
    ...(candidate.assetId ? { assetId: candidate.assetId } : {}),
    preview: candidate.preview,
    maskSource: candidate.maskSource,
  }),
})

/** Resolves the one authoritative image identity shared by every image-editor consumer. */
export const resolveImageEditorSourceBinding = (
  context: ImageEditorSourceBindingContext,
  nodeId: string,
): ImageEditorSourceBindingResult => {
  const editor = editorNode(context.workflow, nodeId)
  if (!editor) return unavailable('image_editor_source_missing')

  const incoming = context.workflow.edges.filter(
    (edge) => edge.targetNodeId === nodeId && edge.targetHandle === 'referenceImages',
  )

  if (incoming.length > 1) return unavailable('image_editor_source_ambiguous')

  const ownUpload = adoptedAssetCandidate(context, nodeId)
  if (ownUpload) return bindingFor(nodeId, 'editor_upload', nodeId, ownUpload)

  const edge = incoming[0]
  if (!edge) return unavailable('image_editor_source_missing')
  const sourceNode = context.workflow.nodes.find((candidate) => candidate.id === edge.sourceNodeId)
  if (!sourceNode || !['image_generation', 'image_asset', 'image_result', 'imported_result'].includes(sourceNode.type)) return unavailable('image_editor_source_cross_node')
  if (edge.binding?.mode === 'asset') {
    if (edge.binding.sourceNodeId !== sourceNode.id) return unavailable('image_editor_source_cross_node')
    const current = adoptedAssetCandidate(context, sourceNode.id)
    return bindingFor(nodeId, 'incoming_edge', sourceNode.id, { assetId: edge.binding.assetId, preview: current?.assetId === edge.binding.assetId ? current.preview : resolveArtifactPreview({}), maskSource: {kind:'local_asset',assetId:edge.binding.assetId} }, edge.id)
  }
  const resolved = resolveCanvasInputBinding(context.workflow, edge)
  if (resolved.ok && resolved.binding.mode === 'pinned') {
    const fixed = resolved.binding
    const artifact = context.imageGenerationViews?.get(fixed.sourceNodeId)?.artifacts.find(item => item.id === fixed.artifactId && item.runId === fixed.runId && item.nodeId === fixed.sourceNodeId && item.workflowId === context.workflow.id)
    const maskSource = generationImageArtifactEditSource(artifact)
    if (artifact && maskSource) return bindingFor(nodeId, 'incoming_edge', sourceNode.id, { runId: artifact.runId, artifactId: artifact.id, preview: generationArtifactPreview(artifact), maskSource }, edge.id)
    return unavailable('image_editor_source_stale')
  }
  if (sourceNode.type === 'image_result' && 'snapshot' in sourceNode.data) {
    const snapshot = sourceNode.data.snapshot
    const artifact = context.imageArtifacts.find(item => item.id === snapshot.id)
    const maskSource = legacyImageArtifactEditSource(artifact)
    if (artifact && maskSource) return bindingFor(nodeId, 'incoming_edge', sourceNode.id, { artifactId: artifact.id, preview: controlledArtifactPreview(artifact), maskSource }, edge.id)
  }

  const sourceSelection = sourceNode.type === 'image_generation' ? selectedCandidate(context, sourceNode.id) : undefined
  if (sourceSelection) return bindingFor(nodeId, 'incoming_edge', sourceNode.id, sourceSelection, edge.id)
  const sourceUpload = adoptedAssetCandidate(context, sourceNode.id)
  if (sourceUpload) return bindingFor(nodeId, 'incoming_edge', sourceNode.id, sourceUpload, edge.id)
  return unavailable('image_editor_source_stale')
}
