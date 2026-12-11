import { createHash } from 'node:crypto'
import type { GenerationArtifact } from '@hoodmagic/generation-core'
import {
  type AssetItem,
  type GenerationInputReferenceSnapshot,
  textGenerationInputLimits,
  type WorkflowTextGenerationAttachment,
} from '@hoodmagic/video-core'
import { readBoundedRegularFile } from '../../../images/readBoundedRegularFile'
import type { ManagedImageInputStore } from '../image/ManagedImageInputStore'
import type { TextAssetOriginal } from './TextAssetOriginalReader'

type Dependencies = Readonly<{
  images: Pick<ManagedImageInputStore, 'put'>
  media: Readonly<{
    put(
      kind: 'video' | 'audio',
      bytes: Uint8Array,
      name: string,
      mimeType?: string,
    ): Promise<WorkflowTextGenerationAttachment>
  }>
  getAsset(assetId: string): Promise<AssetItem | undefined>
  resolveAssetOriginal(asset: AssetItem): Promise<TextAssetOriginal>
  getArtifact(workflowId: string, runId: string, artifactId: string): Promise<GenerationArtifact | undefined>
  readArtifact(artifact: GenerationArtifact): Promise<Readonly<{ bytes: Uint8Array; mimeType?: string }>>
}>

const unavailable = (): never => {
  throw Object.assign(
    new Error(
      '所选文本素材原件缺失或身份已变化，请重新选择。 / The selected text material original is missing or changed.',
    ),
    {
      code: 'text_material_original_missing',
    },
  )
}

/** Resolves only Main-compiled semantic identities; copies exact originals into immutable input storage. */
export class TextGraphReferenceResolver {
  constructor(private readonly dependencies: Dependencies) {}

  async resolve(
    workflowId: string,
    reference: GenerationInputReferenceSnapshot,
  ): Promise<WorkflowTextGenerationAttachment> {
    if (!/^[a-f0-9]{64}$/u.test(reference.contentHash) || reference.source.kind === 'workbench_content') return unavailable()
    let bytes: Uint8Array
    let mimeType: string | undefined
    let name: string
    if (reference.source.kind === 'asset') {
      const asset = await this.dependencies.getAsset(reference.source.assetId)
      const expectedType =
        reference.mediaKind === 'image' ? 'Image' : reference.mediaKind === 'video' ? 'Video' : 'Audio'
      if (
        !asset ||
        asset.status !== 'Active' ||
        asset.assetType !== expectedType ||
        asset.contentHash !== reference.contentHash
      )
        return unavailable()
      const original = await this.dependencies.resolveAssetOriginal(asset)
      const maximumBytes =
        reference.mediaKind === 'image'
          ? 25 * 1024 * 1024
          : reference.mediaKind === 'video'
            ? textGenerationInputLimits.maxVideoBytes
            : textGenerationInputLimits.maxAudioBytes
      bytes = 'bytes' in original ? original.bytes : await readBoundedRegularFile(original.filePath, maximumBytes)
      if (bytes.byteLength > maximumBytes) return unavailable()
      const current = await this.dependencies.getAsset(reference.source.assetId)
      if (
        !current ||
        current.status !== 'Active' ||
        current.assetType !== expectedType ||
        current.contentHash !== asset.contentHash ||
        current.sizeBytes !== asset.sizeBytes ||
        current.assetUrl !== asset.assetUrl ||
        current.url !== asset.url
      )
        return unavailable()
      mimeType = original.mimeType
      name = original.originalName
    } else {
      const artifact = await this.dependencies.getArtifact(
        workflowId,
        reference.source.runId,
        reference.source.artifactId,
      )
      if (
        !artifact ||
        artifact.id !== reference.source.artifactId ||
        artifact.workflowId !== workflowId ||
        artifact.nodeId !== reference.sourceNodeId ||
        artifact.runId !== reference.source.runId ||
        artifact.mediaKind !== reference.mediaKind ||
        artifact.availability !== 'available' ||
        artifact.contentIdentity !== reference.contentIdentity
      )
        return unavailable()
      const original = await this.dependencies.readArtifact(artifact)
      bytes = original.bytes
      mimeType = original.mimeType
      name = `${reference.mediaKind}-${artifact.id}`
    }
    if (createHash('sha256').update(bytes).digest('hex') !== reference.contentHash) return unavailable()
    if (reference.mediaKind === 'image') {
      const descriptor = await this.dependencies.images.put(bytes)
      return Object.freeze({ kind: 'image', ...descriptor, name })
    }
    return this.dependencies.media.put(reference.mediaKind, bytes, name, mimeType)
  }
}
