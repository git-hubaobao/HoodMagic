import type { GenerationArtifact, GenerationAssociatedArtifact } from '@hoodmagic/generation-core'
import { managedContentPreviewUrl } from '../../../../shared/workbench/managedContentLocator'

export const associatedVideoIdIsValid = (id: unknown): id is string =>
  typeof id === 'string' && /^audio-video-[a-f0-9]{48}$/u.test(id)

export function associatedVideoLocatorIsValid(item: GenerationAssociatedArtifact): boolean {
  if (item.locator.kind !== 'controlled_local') return false
  const contentId = item.metadata.contentId
  if (contentId !== undefined) {
    return typeof contentId === 'string' && contentId === item.contentIdentity.slice(7) + '.mp4' &&
      /^[a-f0-9]{64}[.]mp4$/u.test(contentId) && item.locator.url === managedContentPreviewUrl(contentId)
  }
  return item.locator.url === 'hoodmagic-media://artifact/' + item.id
}

export function associatedVideoBelongsToParent(item: GenerationAssociatedArtifact, parent: GenerationArtifact): boolean {
  return parent.mediaKind === 'audio' && item.version === 1 && item.mediaKind === 'video' && item.role === 'soundtrack_video' &&
    associatedVideoIdIsValid(item.id) && item.id !== parent.id && item.parentArtifactId === parent.id &&
    item.workflowId === parent.workflowId && item.nodeId === parent.nodeId && item.runId === parent.runId &&
    associatedVideoLocatorIsValid(item) &&
    /^sha256:[a-f0-9]{64}$/u.test(item.contentIdentity) && item.metadata.sha256 === item.contentIdentity.slice(7) &&
    item.metadata.mimeType === 'video/mp4' && Number.isSafeInteger(item.metadata.sizeBytes) && Number(item.metadata.sizeBytes) > 0
}

/** Preserve the primary audio contract. Only opaque controlled URLs and safe facts reach either workspace. */
export function projectAudioAssociatedVideos(parent: GenerationArtifact): GenerationArtifact {
  if (!parent.associatedArtifacts) return parent
  const seen = new Set<string>()
  const associatedArtifacts = parent.associatedArtifacts.flatMap((item): GenerationAssociatedArtifact[] => {
    if (!associatedVideoBelongsToParent(item, parent) || seen.has(item.id)) return []
    seen.add(item.id)
    const duration = item.metadata.durationMs
    return [{
      version: 1, id: item.id, parentArtifactId: parent.id, workflowId: parent.workflowId,
      nodeId: parent.nodeId, runId: parent.runId, mediaKind: 'video', role: 'soundtrack_video',
      locator: { kind: 'controlled_local', url: typeof item.metadata.contentId === 'string' ? managedContentPreviewUrl(item.metadata.contentId) : 'hoodmagic-media://artifact/' + item.id },
      contentIdentity: item.contentIdentity, availability: item.availability, createdAt: item.createdAt,
      metadata: {
        storage: 'managed_local', mimeType: 'video/mp4', sha256: item.metadata.sha256!, sizeBytes: item.metadata.sizeBytes!,
        ...(typeof item.metadata.contentId === 'string' ? { contentId: item.metadata.contentId } : {}),
        ...(typeof duration === 'number' && Number.isFinite(duration) && duration > 0 ? { durationMs: duration } : {}),
      },
    }]
  })
  return { ...parent, associatedArtifacts }
}
