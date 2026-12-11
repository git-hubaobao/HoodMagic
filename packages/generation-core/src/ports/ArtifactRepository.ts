import type { ArtifactAvailability, GenerationArtifact, RemoteAssetLink } from '../artifact'
import type { JsonObject } from '../json'

export interface ArtifactRepository {
  getArtifact(artifactId: string): Promise<GenerationArtifact | undefined>
  getArtifacts(runId: string): Promise<readonly GenerationArtifact[]>
  putArtifacts(artifacts: readonly GenerationArtifact[]): Promise<void>
  /** Updates only safe, derived Artifact facts; ownership and identity are immutable. */
  replaceArtifactMetadata(
    artifactId: string,
    expectedContentIdentity: string,
    input: Readonly<{ availability: ArtifactAvailability; metadata: JsonObject }>,
  ): Promise<GenerationArtifact>
  upsertRemoteAssetLink(
    artifactId: string,
    expectedContentIdentity: string,
    expectedLinkRevision: number | undefined,
    link: RemoteAssetLink,
  ): Promise<GenerationArtifact>
}
