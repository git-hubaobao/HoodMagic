import type { AtomicGenerationRuntimeProjection } from '../features/generation/GenerationRuntimeReadModel'
import type { ManagedImageInputContent } from '../features/generation/image/ManagedImageInputStore'
import type { NativeImageOriginal } from './registerImageIpcContracts'

/** Native actions use the immutable selected artifact, never the current node selection or a legacy task alias. */
export const resolveNativeCanvasImageOriginal = async (artifactId: string, dependencies: Readonly<{
  workflowIds(): Promise<readonly string[]>
  projection(workflowId: string): Promise<AtomicGenerationRuntimeProjection>
  content(contentHash: string): Promise<ManagedImageInputContent>
}>): Promise<NativeImageOriginal | undefined> => {
  for (const workflowId of await dependencies.workflowIds()) {
    const projection = await dependencies.projection(workflowId)
    const artifact = projection.artifacts.find(item => item.id === artifactId)
    if (!artifact) continue
    const run = projection.runs.find(item => item.id === artifact.runId)
    const hash = /^sha256:([a-f0-9]{64})$/u.exec(artifact.contentIdentity ?? '')?.[1]
    if (!hash || artifact.mediaKind !== 'image' || artifact.availability !== 'available' || artifact.workflowId !== workflowId ||
      artifact.locator.kind !== 'controlled_local' || artifact.locator.url !== `hoodmagic-image://generation-content/${hash}` ||
      !run || run.status !== 'succeeded' || run.workflowId !== workflowId || run.nodeId !== artifact.nodeId || !run.artifactIds.includes(artifact.id)) return undefined
    const original = await dependencies.content(hash)
    if (original.descriptor.contentHash !== hash || original.descriptor.contentIdentity !== artifact.contentIdentity) return undefined
    return { id: artifactId, filePath: original.filePath, mimeType: original.descriptor.mimeType,
      sizeBytes: original.descriptor.sizeBytes, contentHash: hash, bytes: original.bytes }
  }
  return undefined
}
