import type { GenerationArtifact } from '@hoodmagic/generation-core'
import type { ImageArtifactPublicDto } from '@hoodmagic/image-core'
import { type PreviewLocator, resolveArtifactPreview, type WorkflowDocument } from '@hoodmagic/video-core'

import type { ImageGenerationArtifactBindingDto, ImageGenerationNodeViewDto } from '../../../shared/video'

export type WorkflowImageMaskEditSource =
  | Readonly<{ kind: 'binding'; binding: ImageGenerationArtifactBindingDto }>
  | Readonly<{ kind: 'local_asset'; assetId: string }>

export const legacyImageArtifactEditSource = (
  artifact: ImageArtifactPublicDto | undefined,
): WorkflowImageMaskEditSource | undefined => {
  if (
    !artifact ||
    typeof artifact.contentHash !== 'string' ||
    typeof artifact.contentIdentity !== 'string' ||
    !/^[a-f0-9]{64}$/u.test(artifact.contentHash)
  ) {
    return undefined
  }
  return Object.freeze({
    kind: 'binding',
    binding: Object.freeze({
      kind: 'legacy_artifact',
      legacyArtifactId: artifact.id,
      contentIdentity: artifact.contentIdentity,
      contentHash: artifact.contentHash,
    }),
  })
}

export const generationImageArtifactEditSource = (
  artifact: GenerationArtifact | undefined,
): WorkflowImageMaskEditSource | undefined => {
  const contentHash = artifact?.metadata.contentHash ?? artifact?.metadata.sha256
  if (
    !artifact ||
    artifact.mediaKind !== 'image' ||
    artifact.availability !== 'available' ||
    typeof contentHash !== 'string' ||
    !/^[a-f0-9]{64}$/u.test(contentHash)
  ) {
    return undefined
  }
  return Object.freeze({
    kind: 'binding',
    binding: Object.freeze({
      kind: 'generation_artifact',
      artifactId: artifact.id,
      runId: artifact.runId,
      contentIdentity: artifact.contentIdentity,
      contentHash,
    }),
  })
}

export const requireImageSelectionRevision = (view: ImageGenerationNodeViewDto | undefined): number => {
  const revision = view?.selection?.revision
  if (!Number.isSafeInteger(revision) || revision === undefined || revision < 0) {
    throw new Error('Image generation selection is unavailable.')
  }
  return revision
}

export const isImageV2GraphGenerationEligible = (
  workflow: WorkflowDocument,
  nodeId: string,
  view: ImageGenerationNodeViewDto | undefined,
): boolean => {
  const node = workflow.nodes.find((candidate) => candidate.id === nodeId)
  return node?.type === 'image_generation' && view?.runtimeV2Enabled !== false
}

export const hasAvailableV2ImageSelection = (view: ImageGenerationNodeViewDto | undefined, nodeId: string): boolean => {
  const selection = view?.selection
  if (
    selection?.availability !== 'available' ||
    !selection.runId ||
    !selection.artifactId ||
    selection.nodeId !== nodeId
  ) {
    return false
  }
  const activeArtifact = view?.activeArtifact
  const artifact =
    activeArtifact?.id === selection.artifactId
      ? activeArtifact
      : view?.artifacts.find((candidate) => candidate.id === selection.artifactId)
  return (
    artifact?.runId === selection.runId &&
    artifact.nodeId === nodeId &&
    artifact.mediaKind === 'image' &&
    artifact.availability === 'available'
  )
}

export const resolveGenerationImageArtifactPreview = (artifact: GenerationArtifact | undefined): PreviewLocator => {
  if (!artifact || artifact.mediaKind !== 'image') {
    return resolveArtifactPreview({})
  }
  if (artifact.availability !== 'available') {
    return resolveArtifactPreview({ remoteAvailable: false })
  }
  if (artifact.locator.kind === 'controlled_local') {
    return resolveArtifactPreview({ localUrl: artifact.locator.url })
  }
  if (artifact.locator.kind === 'remote_reference') {
    const expiresAt = artifact.locator.expiresAt ? Date.parse(artifact.locator.expiresAt) : undefined
    const remoteAvailable = expiresAt === undefined || (Number.isFinite(expiresAt) && expiresAt > Date.now())
    return remoteAvailable
      ? resolveArtifactPreview({ remoteUrl: artifact.locator.url, remoteAvailable: true })
      : resolveArtifactPreview({ remoteAvailable: false })
  }
  return resolveArtifactPreview({})
}
