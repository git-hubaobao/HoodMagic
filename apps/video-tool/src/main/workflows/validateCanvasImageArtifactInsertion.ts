import type { ImageArtifact } from '@hoodmagic/image-core'
import type { CanvasCommandEnvelope } from '@hoodmagic/video-core'

/** Validate only newly inserted Chat references, never unrelated historical nodes. */
export const validateCanvasImageArtifactInsertion = async (
  command: CanvasCommandEnvelope,
  dependencies: Readonly<{
    lookupArtifact: (id: string) => Promise<ImageArtifact | undefined>
    readOwnedArtifact: (artifact: ImageArtifact) => Promise<Uint8Array>
  }>,
): Promise<void> => {
  for (const operation of command.operations) {
    if (operation.type !== 'add_nodes') continue
    for (const node of operation.nodes) {
      if (node.type !== 'image_result' || !('source' in node.data) || node.data.source.kind !== 'image_artifact')
        continue
      const artifact = await dependencies.lookupArtifact(node.data.source.artifactId)
      const snapshot = node.data.snapshot
      if (
        !artifact ||
        artifact.id !== node.data.source.artifactId ||
        artifact.id !== snapshot.id ||
        artifact.taskId !== snapshot.taskId ||
        artifact.outputId !== snapshot.outputId ||
        artifact.outputIndex !== snapshot.outputIndex ||
        artifact.width !== snapshot.width ||
        artifact.height !== snapshot.height ||
        artifact.mimeType !== snapshot.mimeType
      ) {
        throw Object.assign(new Error('The selected image is unavailable. Return to Chat and select it again.'), {
          code: 'image_artifact_missing',
        })
      }
      // Existing Main validation checks the owned path, content identity and
      // decoded bytes. No Renderer path or byte payload is accepted here.
      await dependencies.readOwnedArtifact(artifact)
    }
  }
}
