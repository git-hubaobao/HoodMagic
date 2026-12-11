import type { GenerationArtifact } from '@hoodmagic/generation-core'

export const generationArtifactFileActionId = (artifact: GenerationArtifact): string | undefined => {
  if (artifact.availability !== 'available' || artifact.locator.kind !== 'controlled_local') return undefined
  if (artifact.mediaKind === 'audio') return artifact.id
  if (artifact.mediaKind !== 'image') return undefined
  const legacyArtifactId = artifact.metadata.legacyArtifactId
  return typeof legacyArtifactId === 'string' && legacyArtifactId.trim().length > 0
    ? legacyArtifactId.trim()
    : undefined
}
