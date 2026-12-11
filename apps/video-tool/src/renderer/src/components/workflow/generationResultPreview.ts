import type { GenerationArtifact, MediaKind } from '@hoodmagic/generation-core'
import type { PreviewLocator } from '@hoodmagic/video-core'

import { resolveGenerationImageArtifactPreview } from '../../workflow/imageGenerationState'
import { resolveGenerationVideoArtifactPreview } from '../../workflow/videoGenerationState'

export type ResultComparisonPreview =
  | Readonly<{ kind: 'media'; label: string; locator: PreviewLocator; mediaType: 'audio' | 'image' | 'video' }>
  | Readonly<{ kind: 'text'; text: string }>
  | Readonly<{ kind: 'unavailable' }>

export const generationResultPreview = (
  artifact: GenerationArtifact,
  mediaKind: MediaKind,
  label: string,
): ResultComparisonPreview => {
  if (mediaKind === 'text') {
    return artifact.locator.kind === 'inline_text'
      ? { kind: 'text', text: artifact.locator.text }
      : { kind: 'unavailable' }
  }
  if (mediaKind === 'image') {
    return {
      kind: 'media',
      label,
      locator: resolveGenerationImageArtifactPreview(artifact),
      mediaType: 'image',
    }
  }
  if (mediaKind === 'video') {
    return {
      kind: 'media',
      label,
      locator: resolveGenerationVideoArtifactPreview(artifact),
      mediaType: 'video',
    }
  }
  if (artifact.locator.kind === 'controlled_local') {
    return {
      kind: 'media',
      label,
      locator: { kind: 'url', source: 'local', url: artifact.locator.url },
      mediaType: 'audio',
    }
  }
  if (artifact.locator.kind === 'remote_reference') {
    const expiresAt = artifact.locator.expiresAt ? Date.parse(artifact.locator.expiresAt) : undefined
    if (expiresAt === undefined || expiresAt > Date.now()) {
      return {
        kind: 'media',
        label,
        locator: { kind: 'url', source: 'remote', url: artifact.locator.url },
        mediaType: 'audio',
      }
    }
  }
  return { kind: 'unavailable' }
}
