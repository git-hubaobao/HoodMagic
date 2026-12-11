import { sanitizeImageLayerMetadata, type ImageLayerMetadata } from '@hoodmagic/image-core'
import { createHash } from 'node:crypto'

import {
  createGenerationArtifact,
  type ExecutorContext,
  type GenerationArtifact,
  type GenerationRun,
} from '@hoodmagic/generation-core'
import type { ImageOutputContract, ImageOutputSizeMismatch } from '../../../images/imageOutputContract'
import {
  MAX_IMAGE_BINARY_BYTES,
  type ValidatedImageMimeType,
  validateImageBinary,
} from '../../../images/validateImageBinary'
import type { ManagedImageInputDescriptor, ManagedImageInputStore } from './ManagedImageInputStore'

const SHA256_PATTERN = /^[a-f0-9]{64}$/u
const MAX_REVISED_PROMPT_LENGTH = 16_384

const imageMimeTypes = new Set<ValidatedImageMimeType>(['image/png', 'image/jpeg', 'image/webp'])

export type ImageArtifactMaterializerErrorCode =
  | 'image_artifact_content_invalid'
  | 'image_artifact_materialization_failed'
  | 'image_artifact_metadata_invalid'
  | 'image_output_size_mismatch'

/** A URL-free error surface suitable for durable generation diagnostics. */
export class ImageArtifactMaterializerError extends Error {
  readonly outputSize?: ImageOutputSizeMismatch

  constructor(
    readonly code: ImageArtifactMaterializerErrorCode,
    options?: ErrorOptions & Readonly<{ outputSize?: ImageOutputSizeMismatch }>,
  ) {
    super(code, options)
    this.name = 'ImageArtifactMaterializerError'
    if (options?.outputSize !== undefined) this.outputSize = options.outputSize
  }
}

/**
 * The compatibility adapter may validate legacy bytes against this shape, but
 * this type deliberately carries no legacy artifact/task identity.
 */
export type NativeImageArtifactContent = Readonly<{
  layer?: ImageLayerMetadata
  contentHash: string
  contentIdentity: string
  mimeType: ValidatedImageMimeType
  sizeBytes: number
  width?: number
  height?: number
  revisedPrompt?: string
}>

export type ImageArtifactMaterializationCandidate = Readonly<{
  outputIndex: number
  bytes: Uint8Array
  content: NativeImageArtifactContent
}>

export type NativeImageArtifactContentReader = Readonly<{
  readArtifact(artifact: GenerationArtifact): Promise<Uint8Array>
}>

type ImageArtifactContentStore = Pick<ManagedImageInputStore, 'put' | 'read'>

type ValidatedCandidate = Readonly<{
  layer?: ImageLayerMetadata
  outputIndex: number
  bytes: Uint8Array
  contentHash: string
  mimeType: ValidatedImageMimeType
  width: number
  height: number
  sizeBytes: number
  revisedPrompt?: string
}>

type NativeArtifactDescriptor = Readonly<{
  contentHash: string
  mimeType: ValidatedImageMimeType
  width: number
  height: number
  sizeBytes: number
}>

const requireContentHash = (value: unknown): string => {
  if (typeof value !== 'string' || !SHA256_PATTERN.test(value)) {
    throw new ImageArtifactMaterializerError('image_artifact_metadata_invalid')
  }
  return value
}

const requirePositiveInteger = (value: unknown): number => {
  if (!Number.isSafeInteger(value) || (value as number) <= 0) {
    throw new ImageArtifactMaterializerError('image_artifact_metadata_invalid')
  }
  return value as number
}

const requireOutputIndex = (value: unknown): number => {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new ImageArtifactMaterializerError('image_artifact_metadata_invalid')
  }
  return value as number
}

const requireMimeType = (value: unknown): ValidatedImageMimeType => {
  if (typeof value !== 'string' || !imageMimeTypes.has(value as ValidatedImageMimeType)) {
    throw new ImageArtifactMaterializerError('image_artifact_metadata_invalid')
  }
  return value as ValidatedImageMimeType
}

const requireRevisedPrompt = (value: unknown): string | undefined => {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || !value.trim() || value.length > MAX_REVISED_PROMPT_LENGTH) {
    throw new ImageArtifactMaterializerError('image_artifact_metadata_invalid')
  }
  return value
}

const toDescriptor = (value: NativeArtifactDescriptor): ManagedImageInputDescriptor =>
  Object.freeze({
    inputId: value.contentHash,
    contentHash: value.contentHash,
    contentIdentity: `sha256:${value.contentHash}`,
    mimeType: value.mimeType,
    width: value.width,
    height: value.height,
    sizeBytes: value.sizeBytes,
  })

/**
 * This host is intentionally distinct from V1's `hoodmagic-image://artifact`
 * namespace. Until the protocol reader is migrated, V1 cannot accidentally
 * resolve a V2 content-addressed artifact through a legacy ID lookup.
 */
export const toControlledNativeImageContentUrl = (contentHash: string): string =>
  `hoodmagic-image://generation-content/${requireContentHash(contentHash)}`

const expectedMetadataKeys = new Set([
  'storage',
  'contentHash',
  'mimeType',
  'width',
  'height',
  'sizeBytes',
  'outputIndex',
  'revisedPrompt',
  'layer',
])

const nativeDescriptorFor = (artifact: GenerationArtifact): NativeArtifactDescriptor => {
  if (
    artifact.mediaKind !== 'image' ||
    artifact.availability !== 'available' ||
    artifact.legacyProjection === true ||
    artifact.locator.kind !== 'controlled_local'
  ) {
    throw new ImageArtifactMaterializerError('image_artifact_metadata_invalid')
  }
  const metadata = artifact.metadata
  if (Object.keys(metadata).some((key) => !expectedMetadataKeys.has(key))) {
    throw new ImageArtifactMaterializerError('image_artifact_metadata_invalid')
  }
  if (metadata.storage !== 'managed_local') {
    throw new ImageArtifactMaterializerError('image_artifact_metadata_invalid')
  }
  const contentHash = requireContentHash(metadata.contentHash)
  const mimeType = requireMimeType(metadata.mimeType)
  const width = requirePositiveInteger(metadata.width)
  const height = requirePositiveInteger(metadata.height)
  const sizeBytes = requirePositiveInteger(metadata.sizeBytes)
  if (
    metadata.outputIndex !== artifact.outputIndex ||
    artifact.contentIdentity !== `sha256:${contentHash}` ||
    artifact.locator.url !== toControlledNativeImageContentUrl(contentHash)
  ) {
    throw new ImageArtifactMaterializerError('image_artifact_metadata_invalid')
  }
  requireRevisedPrompt(metadata.revisedPrompt)
  if (metadata.layer !== undefined) sanitizeImageLayerMetadata(metadata.layer)
  return Object.freeze({ contentHash, mimeType, width, height, sizeBytes })
}

const validateCandidate = async (
  candidate: ImageArtifactMaterializationCandidate,
  _outputContract: ImageOutputContract,
): Promise<ValidatedCandidate> => {
  const outputIndex = requireOutputIndex(candidate.outputIndex)
  const contentHash = requireContentHash(candidate.content.contentHash)
  const mimeType = requireMimeType(candidate.content.mimeType)
  const sizeBytes = requirePositiveInteger(candidate.content.sizeBytes)
  const revisedPrompt = requireRevisedPrompt(candidate.content.revisedPrompt)
  const layer = candidate.content.layer === undefined ? undefined : sanitizeImageLayerMetadata(candidate.content.layer)
  if (candidate.content.contentIdentity !== `sha256:${contentHash}`) {
    throw new ImageArtifactMaterializerError('image_artifact_metadata_invalid')
  }
  if (!(candidate.bytes instanceof Uint8Array) || candidate.bytes.byteLength === 0) {
    throw new ImageArtifactMaterializerError('image_artifact_content_invalid')
  }

  let validated: Awaited<ReturnType<typeof validateImageBinary>>
  try {
    validated = await validateImageBinary(candidate.bytes, {
      maxBytes: MAX_IMAGE_BINARY_BYTES,
      expectedMimeType: mimeType,
    })
  } catch (error) {
    throw new ImageArtifactMaterializerError('image_artifact_content_invalid', { cause: error })
  }
  const actualHash = createHash('sha256').update(validated.bytes).digest('hex')
  if (
    actualHash !== contentHash ||
    validated.sizeBytes !== sizeBytes ||
    (candidate.content.width !== undefined && candidate.content.width !== validated.width) ||
    (candidate.content.height !== undefined && candidate.content.height !== validated.height)
  ) {
    throw new ImageArtifactMaterializerError('image_artifact_content_invalid')
  }
  return Object.freeze({
    outputIndex,
    bytes: validated.bytes,
    contentHash,
    mimeType: validated.mimeType,
    width: validated.width,
    height: validated.height,
    sizeBytes: validated.sizeBytes,
    ...(revisedPrompt === undefined ? {} : { revisedPrompt }),
    ...(layer ? { layer } : {}),
  })
}

const metadataFor = (candidate: ValidatedCandidate) =>
  Object.freeze({
    storage: 'managed_local',
    contentHash: candidate.contentHash,
    mimeType: candidate.mimeType,
    width: candidate.width,
    height: candidate.height,
    sizeBytes: candidate.sizeBytes,
    outputIndex: candidate.outputIndex,
    ...(candidate.revisedPrompt === undefined ? {} : { revisedPrompt: candidate.revisedPrompt }),
    ...(candidate.layer ? { layer: candidate.layer } : {}),
  })

const sameDescriptor = (left: ManagedImageInputDescriptor, right: ValidatedCandidate): boolean =>
  left.inputId === right.contentHash &&
  left.contentHash === right.contentHash &&
  left.contentIdentity === `sha256:${right.contentHash}` &&
  left.mimeType === right.mimeType &&
  left.width === right.width &&
  left.height === right.height &&
  left.sizeBytes === right.sizeBytes

/**
 * Persists V2 image output bytes into a local content-addressed store before a
 * GenerationArtifact becomes visible. The legacy image runtime is deliberately
 * represented only by the adapter that supplies bytes to this boundary.
 */
export class ImageArtifactMaterializer implements NativeImageArtifactContentReader {
  constructor(private readonly dependencies: Readonly<{ contentStore: ImageArtifactContentStore }>) {}

  async materialize(
    run: GenerationRun,
    candidates: readonly ImageArtifactMaterializationCandidate[],
    context: ExecutorContext,
    outputContract: ImageOutputContract,
  ): Promise<readonly GenerationArtifact[]> {
    context.cancellation.throwIfAborted()
    if (run.mediaKind !== 'image' || candidates.length === 0) {
      throw new ImageArtifactMaterializerError('image_artifact_metadata_invalid')
    }
    const validated = await Promise.all(candidates.map((candidate) => validateCandidate(candidate, outputContract)))
    const outputIndexes = new Set<number>()
    for (const candidate of validated) {
      if (outputIndexes.has(candidate.outputIndex)) {
        throw new ImageArtifactMaterializerError('image_artifact_metadata_invalid')
      }
      outputIndexes.add(candidate.outputIndex)
    }
    const ordered = [...validated].sort((left, right) => left.outputIndex - right.outputIndex)
    const artifacts: GenerationArtifact[] = []
    for (const candidate of ordered) {
      context.cancellation.throwIfAborted()
      let stored: ManagedImageInputDescriptor
      try {
        stored = await this.dependencies.contentStore.put(candidate.bytes, { expectedMimeType: candidate.mimeType })
      } catch (error) {
        throw new ImageArtifactMaterializerError('image_artifact_materialization_failed', { cause: error })
      }
      if (!sameDescriptor(stored, candidate)) {
        throw new ImageArtifactMaterializerError('image_artifact_materialization_failed')
      }
      artifacts.push(
        createGenerationArtifact(
          {
            run,
            role: artifacts.length === 0 ? 'primary' : 'alternate',
            outputIndex: candidate.outputIndex,
            isPrimary: artifacts.length === 0,
            locator: Object.freeze({
              kind: 'controlled_local' as const,
              url: toControlledNativeImageContentUrl(candidate.contentHash),
            }),
            contentIdentity: `sha256:${candidate.contentHash}`,
            metadata: metadataFor(candidate),
          },
          context,
        ),
      )
    }
    return Object.freeze(artifacts)
  }

  async readArtifact(artifact: GenerationArtifact): Promise<Uint8Array> {
    const descriptor = nativeDescriptorFor(artifact)
    try {
      return await this.dependencies.contentStore.read(toDescriptor(descriptor))
    } catch (error) {
      throw new ImageArtifactMaterializerError('image_artifact_content_invalid', { cause: error })
    }
  }
}
