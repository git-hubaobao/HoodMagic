import type { ImageArtifactPublicDto } from '@hoodmagic/image-core'
import {
  type PreviewLocator,
  resolveArtifactPreview,
  selectWorkflowNodeRunVersion,
  type WorkflowDocument,
  type WorkflowImageArtifactPublicSnapshot,
  type WorkflowNodeRun,
} from '@hoodmagic/video-core'
import { resolveImageEditorSourceBinding } from './imageEditorSourceBinding'

type ImagePreviewContext = Readonly<{
  workflow: WorkflowDocument
  runsByNodeId: ReadonlyMap<string, readonly WorkflowNodeRun[]>
  imageArtifacts: readonly ImageArtifactPublicDto[]
}>

export const controlledImageUrl = (artifact: Pick<ImageArtifactPublicDto, 'id' | 'fileUrl'>): string | undefined => {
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
      return undefined
    }
    return `hoodmagic-image://artifact/${encodeURIComponent(artifact.id)}`
  } catch {
    return undefined
  }
}

const selectedImageOutputForNode = (context: ImagePreviewContext, nodeId: string) => {
  const node = context.workflow.nodes.find((candidate) => candidate.id === nodeId)
  if (node?.type !== 'image_generation' || !node.data.selectedRunId || !node.data.selectedOutputId) return undefined
  const run = (context.runsByNodeId.get(nodeId) ?? []).find(
    (candidate) =>
      candidate.mediaKind === 'image' && candidate.id === node.data.selectedRunId && candidate.status === 'succeeded',
  )
  return run?.mediaKind === 'image' && run.status === 'succeeded' && run.output
    ? run.output.artifacts.find((candidate) => candidate.source.outputId === node.data.selectedOutputId)
    : undefined
}

export const findWorkflowImageArtifact = (
  context: ImagePreviewContext,
  nodeId: string,
): ImageArtifactPublicDto | undefined => {
  const node = context.workflow.nodes.find((candidate) => candidate.id === nodeId)
  if (node?.type === 'image_result') {
    if (!('snapshot' in node.data)) return undefined
    const artifactId = node.data.snapshot.id
    return context.imageArtifacts.find((candidate) => candidate.id === artifactId)
  }
  const output = selectedImageOutputForNode(context, nodeId)
  return output ? context.imageArtifacts.find((candidate) => candidate.id === output.source.artifactId) : undefined
}

export const resolveWorkflowImagePreview = (context: ImagePreviewContext, nodeId: string): PreviewLocator => {
  const node = context.workflow.nodes.find((candidate) => candidate.id === nodeId)
  const artifact = findWorkflowImageArtifact(context, nodeId)
  const selectedOutput = selectedImageOutputForNode(context, nodeId)
  const localUrl = artifact ? controlledImageUrl(artifact) : undefined
  const snapshotUrl =
    node?.type === 'image_result' && 'snapshot' in node.data
      ? controlledImageUrl(node.data.snapshot)
      : selectedOutput?.snapshot
        ? controlledImageUrl(selectedOutput.snapshot)
        : undefined
  return resolveArtifactPreview({
    ...(localUrl ? { localUrl } : {}),
    ...(snapshotUrl ? { snapshotUrl } : {}),
  })
}

export const resolveWorkflowImageResultPreview = (
  snapshot: WorkflowImageArtifactPublicSnapshot,
  imageArtifacts: readonly ImageArtifactPublicDto[],
): PreviewLocator => {
  const liveArtifact = imageArtifacts.find((candidate) => candidate.id === snapshot.id)
  const localUrl = liveArtifact ? controlledImageUrl(liveArtifact) : undefined
  const snapshotUrl = controlledImageUrl(snapshot)
  return resolveArtifactPreview({
    ...(localUrl ? { localUrl } : {}),
    ...(snapshotUrl ? { snapshotUrl } : {}),
  })
}

export const resolveWorkflowImageEditorPreview = (context: ImagePreviewContext, nodeId: string): PreviewLocator => {
  const result = resolveImageEditorSourceBinding({ ...context, imageGenerationViews: undefined }, nodeId)
  return result.ok ? result.binding.preview : resolveArtifactPreview({})
}

export const resolveWorkflowVideoPreview = (
  workflow: WorkflowDocument,
  nodeId: string,
  runs: readonly WorkflowNodeRun[],
): PreviewLocator => {
  let selectedRun: WorkflowNodeRun | undefined
  try {
    selectedRun = selectWorkflowNodeRunVersion(workflow, nodeId, runs)
  } catch {
    return resolveArtifactPreview({})
  }
  const output = selectedRun.status === 'succeeded' ? selectedRun.output : undefined
  return resolveArtifactPreview({
    ...(output?.localFileUrl ? { localUrl: output.localFileUrl } : {}),
    ...(output?.videoUrl ? { remoteUrl: output.videoUrl } : {}),
    remoteAvailable: Boolean(output) && output?.availability !== 'remote_expired' && output?.availability !== 'missing',
  })
}

export const resolveEditorSourcePreview = (
  generatedPreview: PreviewLocator,
  sourceUrl: string | undefined,
): PreviewLocator =>
  generatedPreview.kind === 'unavailable' && sourceUrl
    ? resolveArtifactPreview({ localUrl: sourceUrl, remoteUrl: sourceUrl, remoteAvailable: true })
    : generatedPreview
