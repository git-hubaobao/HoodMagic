import type { GenerationArtifact } from '@hoodmagic/generation-core'
import { parseManagedContentLocator } from '../../../shared/workbench/managedContentLocator'
import { createControlledGenerationArtifactPathResolver } from '../../features/generation/sqlite/ControlledGenerationArtifactPathResolver'

/** A retained transfer has no native VideoArtifactMaterializer manifest. Only
 * a canonical workbench locator with exact metadata, size and byte hash may
 * supply the original for the existing annotation/compiler infrastructure. */
export async function verifiedWorkbenchVideoOriginal(
  artifact: GenerationArtifact,
  dataDirectory: string,
): Promise<{ filePath: string; contentHash: string } | undefined> {
  if (artifact.mediaKind !== 'video' || artifact.availability !== 'available' || artifact.locator.kind !== 'controlled_local') return undefined
  const locator = parseManagedContentLocator(artifact.locator.url)
  if (!locator || locator.presentation !== 'media') return undefined
  const filePath = await createControlledGenerationArtifactPathResolver(dataDirectory)(artifact)
  return filePath ? { filePath, contentHash: locator.id.slice(0, 64) } : undefined
}
