import { createHash } from 'node:crypto'

import {
  type GenerationArtifact,
  type GenerationRun,
  generationArtifactOrigin,
  generationRunPurpose,
  type PrepareContext,
} from '@hoodmagic/generation-core'
import {
  assertImageGenerationModeSupported,
  type CreateImageTaskRequest,
  decodeImageGenerationCapabilities,
  type ImageArtifact,
  type StagedImageReferencePublicDto,
  sanitizeImageParameterSelection,
} from '@hoodmagic/image-core'
import sharp from 'sharp'
import { validateImageBinary } from '../../../images/validateImageBinary'
import type { NativeImageArtifactContentReader } from './ImageArtifactMaterializer'
import type {
  ImageGenerationRequestPreparer as ImageGenerationRequestPreparerPort,
  PreparedImageExecution,
} from './ImageGenerationExecutionContracts'
import { ImageGenerationPreparationError } from './ImageGenerationPreparationError'
import {
  type AuthoritativeImageAssetInput,
  type DurableImageArtifactBinding,
  type DurableManagedImageInputBinding,
  decodeImagePreparationConfiguration,
  decodeImagePreparationInput,
} from './ImageGenerationRequestPreparerSnapshot'
import type { ManagedImageInputDescriptor } from './ManagedImageInputStore'

export type {
  AuthoritativeImageAssetInput,
  DurableGeneratedImageArtifactBinding,
  DurableImageArtifactBinding,
  DurableImageAssetBinding,
  DurableLegacyImageArtifactBinding,
  DurableManagedImageInputBinding,
} from './ImageGenerationRequestPreparerSnapshot'

export type ImageGenerationRequestPreparerDependencies = Readonly<{
  generationArtifacts: Readonly<{
    getRun(runId: string): Promise<GenerationRun | undefined>
    getArtifacts(runId: string): Promise<readonly GenerationArtifact[]>
  }>
  legacyArtifacts: Readonly<{
    getArtifact(artifactId: string): Promise<ImageArtifact | undefined>
    readArtifact?(artifact: ImageArtifact): Promise<Uint8Array>
  }>
  assets?: Readonly<{
    getAsset(assetId: string): Promise<AuthoritativeImageAssetInput | undefined>
    download(url: string, signal: AbortSignal): Promise<Readonly<{ bytes: Uint8Array }>>
  }>
  managedInputs?: Readonly<{
    read(descriptor: ManagedImageInputDescriptor): Promise<Uint8Array>
  }>
  nativeArtifacts?: NativeImageArtifactContentReader
  staging: Readonly<{
    stageArtifact(artifact: ImageArtifact): Promise<StagedImageReferencePublicDto>
    stageBytes?(
      input: Readonly<{
        name: string
        mimeType: 'image/png' | 'image/jpeg' | 'image/webp'
        bytes: Uint8Array
      }>,
    ): Promise<StagedImageReferencePublicDto>
    release(referenceIds: readonly string[]): Promise<void>
  }>
}>

type ResolvedImageInput = Readonly<{
  artifact?: ImageArtifact
  bytes?: Uint8Array
  name?: string
  mimeType?: 'image/png' | 'image/jpeg' | 'image/webp'
}>

const legacyArtifactId = (artifact: GenerationArtifact): string => {
  const value = artifact.metadata.legacyArtifactId
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError(`Generation artifact ${artifact.id} has no legacy image projection.`)
  }
  return value
}

const artifactContentHash = (artifact: GenerationArtifact): string => {
  const value = artifact.metadata.contentHash ?? artifact.metadata.sha256
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) {
    throw new TypeError(`Generation artifact ${artifact.id} content hash is invalid.`)
  }
  return value
}

const artifactMimeType = (artifact: GenerationArtifact): 'image/png' | 'image/jpeg' | 'image/webp' => {
  const value = artifact.metadata.mimeType
  if (value !== 'image/png' && value !== 'image/jpeg' && value !== 'image/webp') {
    throw new TypeError(`Generation artifact ${artifact.id} MIME type is invalid.`)
  }
  return value
}

const contentHashFor = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/** Removes workflow-mode metadata before crossing into the strict content store. */
const managedInputDescriptor = (binding: DurableManagedImageInputBinding): ManagedImageInputDescriptor =>
  Object.freeze({
    inputId: binding.inputId,
    contentHash: binding.contentHash,
    contentIdentity: binding.contentIdentity,
    mimeType: binding.mimeType,
    width: binding.width,
    height: binding.height,
    sizeBytes: binding.sizeBytes,
  })

const assertImageAssetBinding = (
  asset: AuthoritativeImageAssetInput | undefined,
  binding: Extract<DurableImageArtifactBinding, { kind: 'asset' }>,
): AuthoritativeImageAssetInput => {
  if (
    !asset ||
    asset.id !== binding.assetId ||
    asset.assetType !== 'Image' ||
    asset.status !== 'Active' ||
    asset.contentHash !== binding.contentHash ||
    asset.contentIdentity !== binding.contentIdentity ||
    binding.contentIdentity !== `sha256:${binding.contentHash}`
  ) {
    throw new TypeError(`Image asset binding ${binding.assetId} is stale or unavailable.`)
  }
  return asset
}

export class ImageGenerationRequestPreparer implements ImageGenerationRequestPreparerPort {
  constructor(private readonly dependencies: ImageGenerationRequestPreparerDependencies) {}

  async prepare(run: GenerationRun, context: PrepareContext): Promise<PreparedImageExecution> {
    context.cancellation.throwIfAborted()
    if (
      context.run.id !== run.id ||
      context.run.workflowId !== run.workflowId ||
      context.run.revision !== run.revision
    ) {
      throw new TypeError(`Prepare context does not match generation run ${run.id}.`)
    }
    if (run.mediaKind !== 'image') throw new TypeError(`Run ${run.id} is not an image generation run.`)
    let input: ReturnType<typeof decodeImagePreparationInput>
    try {
      const advanced = run.configurationSnapshot.advancedOptions
      const emptyLayerPrompt = run.configurationSnapshot.adapterId === 'volcengine.ark-images' && ['doubao-seedream-5-0-pro-260628','doubao-seedream-5-0-flash-260915'].includes(String(run.configurationSnapshot.upstreamModel)) && advanced !== null && typeof advanced === 'object' && !Array.isArray(advanced) && (advanced as Record<string, unknown>).layerDecomposition === true
      const completion = run.configurationSnapshot.adapterId === 'kling.subject-completion' && run.configurationSnapshot.upstreamModel === 'subject-completion'
      const expansion = run.configurationSnapshot.adapterId === 'kling.image-expand' && run.configurationSnapshot.upstreamModel === 'image-expand'
      input = decodeImagePreparationInput(run.inputSnapshot, emptyLayerPrompt || completion || expansion)
      if (completion && input.prompt) throw new TypeError('Subject completion does not accept a prompt.')
      if ((completion || expansion || !input.prompt) && (input.mode.type !== 'image_to_image' || (input.mode.additionalInputs?.length ?? 0) > 0)) throw new TypeError('This image operation needs one reference.')
    } catch {
      throw new ImageGenerationPreparationError('image_input_snapshot_invalid')
    }
    let configuration: ReturnType<typeof decodeImagePreparationConfiguration>
    try {
      configuration = decodeImagePreparationConfiguration(run.configurationSnapshot)
    } catch {
      throw new ImageGenerationPreparationError('image_configuration_snapshot_invalid')
    }
    try {
      const capabilities = decodeImageGenerationCapabilities(configuration.capabilities)
      assertImageGenerationModeSupported(input.mode, capabilities)
    } catch {
      throw new ImageGenerationPreparationError('image_mode_unsupported')
    }
    if(input.mode.type === 'video_to_image' ? configuration.advancedOptions?.videoInputReceipt !== input.mode.videoInputReceipt : configuration.advancedOptions?.videoInputReceipt !== undefined)throw new ImageGenerationPreparationError('image_input_snapshot_invalid')
    if (input.mode.type === 'variation') {
      throw new ImageGenerationPreparationError('image_mode_unsupported')
    }
    if (configuration.editSizeOverride !== undefined && (input.mode.type !== 'edit' || !input.mode.mask)) {
      throw new ImageGenerationPreparationError('image_edit_configuration_invalid')
    }
    if (input.mode.type === 'edit' && input.mode.mask && configuration.count !== 1) {
      throw new ImageGenerationPreparationError('image_edit_configuration_invalid')
    }

    const stagedReferenceIds: string[] = []
    try {
      const referenceInputs =
        input.mode.type === 'image_to_image'
          ? await Promise.all(
              [input.mode.input, ...(input.mode.additionalInputs ?? [])].map((binding) =>
                this.resolveInputBinding(run, binding, context.cancellation.signal, 'image_input_unavailable'),
              ),
            )
          : input.mode.type === 'edit'
            ? [
                await this.resolveInputBinding(
                  run,
                  input.mode.image,
                  context.cancellation.signal,
                  'image_input_unavailable',
                ),
              ]
            : []
      const maskInput =
        input.mode.type === 'edit' && input.mode.mask
          ? await this.resolveInputBinding(run, input.mode.mask, context.cancellation.signal, 'image_edit_mask_invalid')
          : undefined
      if (maskInput) {
        const sourceInput = referenceInputs[0]
        if (!sourceInput) throw new ImageGenerationPreparationError('image_edit_mask_invalid')
        try {
          await this.validateMask(sourceInput, maskInput)
        } catch {
          throw new ImageGenerationPreparationError('image_edit_mask_invalid')
        }
      }

      const stage = async (input: ResolvedImageInput): Promise<{ source: 'staged_file'; referenceId: string }> => {
        context.cancellation.throwIfAborted()
        let staged: StagedImageReferencePublicDto
        try {
          staged = input.artifact
            ? await this.dependencies.staging.stageArtifact(input.artifact)
            : this.dependencies.staging.stageBytes && input.bytes && input.name && input.mimeType
              ? await this.dependencies.staging.stageBytes({
                  name: input.name,
                  mimeType: input.mimeType,
                  bytes: input.bytes,
                })
              : (() => {
                  throw new TypeError('Resolved image asset cannot be staged.')
                })()
        } catch {
          throw new ImageGenerationPreparationError('image_input_staging_failed')
        }
        stagedReferenceIds.push(staged.referenceId)
        context.cancellation.throwIfAborted()
        return Object.freeze({ source: 'staged_file' as const, referenceId: staged.referenceId })
      }
      const references: Array<{ source: 'staged_file'; referenceId: string }> = []
      for (const referenceInput of referenceInputs) {
        references.push(await stage(referenceInput))
      }
      const mask = maskInput ? await stage(maskInput) : undefined
      const parameterSelection =
        !mask || configuration.editSizeOverride !== undefined
          ? sanitizeImageParameterSelection(configuration)
          : undefined
      const request: CreateImageTaskRequest = {
        providerProfileId: configuration.providerProfileId,
        modelConfigId: configuration.modelConfigId,
        ...(configuration.runtimeBinding ? { runtimeBinding: configuration.runtimeBinding } : {}),
        prompt: input.prompt,
        size: configuration.size,
        ...(parameterSelection ? { parameterSelection } : {}),
        ...(configuration.advancedOptions ? { advancedOptions: configuration.advancedOptions } : {}),
        quality: configuration.quality,
        outputFormat: configuration.outputFormat,
        count: configuration.count,
        origin: { kind: 'workflow', workflowId: run.workflowId, nodeId: run.nodeId, runId: run.id },
        ...(references.length > 0 ? { referenceImages: Object.freeze(references) } : {}),
        ...(mask ? { mask } : {}),
        ...(references.length > 0 ? { editMode: mask ? ('masked_edit' as const) : ('reference' as const) } : {}),
        ...(configuration.editSizeOverride === undefined ? {} : { editSizeOverride: configuration.editSizeOverride }),
      }
      return Object.freeze({ request: Object.freeze(request) })
    } catch (error) {
      if (stagedReferenceIds.length > 0) {
        try {
          await this.dependencies.staging.release(stagedReferenceIds)
        } catch {
          throw new ImageGenerationPreparationError('image_input_cleanup_failed')
        }
      }
      throw error
    }
  }

  async discard(prepared: PreparedImageExecution): Promise<void> {
    const referenceIds = [
      ...(prepared.request.referenceImages ?? []).map((reference) => reference.referenceId),
      ...(prepared.request.mask ? [prepared.request.mask.referenceId] : []),
    ]
    if (referenceIds.length > 0) await this.dependencies.staging.release(referenceIds)
  }

  private async resolveInputBinding(
    run: GenerationRun,
    binding: DurableImageArtifactBinding,
    signal: AbortSignal | undefined,
    code: 'image_input_unavailable' | 'image_edit_mask_invalid',
  ): Promise<ResolvedImageInput> {
    try {
      return await this.resolveBinding(run, binding, signal)
    } catch (error) {
      if (error instanceof ImageGenerationPreparationError) {
        if (code === 'image_edit_mask_invalid') throw new ImageGenerationPreparationError(code)
        throw error
      }
      throw new ImageGenerationPreparationError(code)
    }
  }

  private async resolveBinding(
    run: GenerationRun,
    binding: DurableImageArtifactBinding,
    signal?: AbortSignal,
  ): Promise<ResolvedImageInput> {
    if (binding.kind === 'managed_input') {
      const managedInputs = this.dependencies.managedInputs
      if (!managedInputs) throw new ImageGenerationPreparationError('image_input_storage_unavailable')
      let bytes: Uint8Array
      try {
        // The Main store validates an exact descriptor through instance state.
        bytes = await managedInputs.read(managedInputDescriptor(binding))
      } catch (error) {
        const storageCode =
          typeof error === 'object' && error !== null && 'code' in error
            ? (error as { code?: unknown }).code
            : undefined
        throw new ImageGenerationPreparationError(
          storageCode === 'managed_image_input_missing'
            ? 'image_input_storage_unavailable'
            : storageCode === 'managed_image_input_invalid'
              ? 'image_input_descriptor_invalid'
              : storageCode === 'managed_image_input_descriptor_shape_invalid'
                ? 'image_input_descriptor_shape_invalid'
                : storageCode === 'managed_image_input_descriptor_identity_invalid'
                  ? 'image_input_descriptor_identity_invalid'
                  : storageCode === 'managed_image_input_descriptor_metadata_invalid'
                    ? 'image_input_descriptor_metadata_invalid'
                    : storageCode === 'managed_image_input_tampered'
                      ? 'image_input_storage_tampered'
                      : 'image_input_integrity_invalid',
        )
      }
      try {
        const validated = await validateImageBinary(bytes, { expectedMimeType: binding.mimeType })
        if (validated.sizeBytes !== binding.sizeBytes || binding.contentIdentity !== `sha256:${binding.contentHash}`) {
          throw new TypeError('Managed image input changed.')
        }
        return Object.freeze({
          bytes: new Uint8Array(validated.bytes),
          name: `${binding.inputId}.${binding.mimeType === 'image/jpeg' ? 'jpg' : binding.mimeType.slice(6)}`,
          mimeType: binding.mimeType,
        })
      } catch {
        throw new ImageGenerationPreparationError('image_input_integrity_invalid')
      }
    }
    if (binding.kind === 'asset') {
      const assets = this.dependencies.assets
      const candidate = assets ? await assets.getAsset(binding.assetId) : undefined
      if (binding.origin === 'legacy_static_asset' && !candidate) {
        const legacy = await this.dependencies.legacyArtifacts.getArtifact(binding.assetId)
        if (
          !legacy ||
          legacy.id !== binding.assetId ||
          legacy.contentIdentity !== binding.contentIdentity ||
          legacy.contentHash !== binding.contentHash
        ) {
          throw new TypeError(`Legacy image artifact ${binding.assetId} is stale or unavailable.`)
        }
        return Object.freeze({ artifact: legacy })
      }
      if (!assets) throw new TypeError('Image asset resolution is unavailable.')
      const asset = assertImageAssetBinding(candidate, binding)
      if (asset.ownedArtifact) {
        if (
          asset.ownedArtifact.contentIdentity !== binding.contentIdentity ||
          asset.ownedArtifact.contentHash !== binding.contentHash
        ) {
          throw new TypeError(`Image asset binding ${binding.assetId} content identity changed.`)
        }
        return Object.freeze({ artifact: asset.ownedArtifact })
      }
      if (!asset.remoteUrl || !this.dependencies.staging.stageBytes) {
        throw new TypeError(`Image asset binding ${binding.assetId} has no usable transport.`)
      }
      const downloaded = await assets.download(asset.remoteUrl, signal ?? new AbortController().signal)
      const validated = await validateImageBinary(downloaded.bytes, {
        ...(asset.mimeType ? { expectedMimeType: asset.mimeType } : {}),
      })
      if (
        (asset.sizeBytes !== undefined && validated.sizeBytes !== asset.sizeBytes) ||
        contentHashFor(validated.bytes) !== binding.contentHash
      ) {
        throw new TypeError(`Image asset binding ${binding.assetId} content changed.`)
      }
      return Object.freeze({
        bytes: new Uint8Array(validated.bytes),
        name: asset.name,
        mimeType: validated.mimeType,
      })
    }
    if (binding.kind === 'legacy_artifact') {
      const legacy = await this.dependencies.legacyArtifacts.getArtifact(binding.legacyArtifactId)
      if (
        !legacy ||
        legacy.id !== binding.legacyArtifactId ||
        legacy.contentIdentity !== binding.contentIdentity ||
        legacy.contentHash !== binding.contentHash
      ) {
        throw new TypeError(`Legacy image artifact ${binding.legacyArtifactId} is stale or unavailable.`)
      }
      return Object.freeze({ artifact: legacy })
    }
    const [sourceRun, artifacts] = await Promise.all([
      this.dependencies.generationArtifacts.getRun(binding.runId),
      this.dependencies.generationArtifacts.getArtifacts(binding.runId),
    ])
    const generationArtifact = artifacts.find((candidate) => candidate.id === binding.artifactId)
    if (
      !sourceRun ||
      sourceRun.id !== binding.runId ||
      sourceRun.workflowId !== run.workflowId ||
      sourceRun.mediaKind !== 'image' ||
      sourceRun.status !== 'succeeded' ||
      !sourceRun.artifactIds.includes(binding.artifactId) ||
      !generationArtifact ||
      generationArtifact.runId !== binding.runId ||
      generationArtifact.workflowId !== run.workflowId ||
      generationArtifact.nodeId !== sourceRun.nodeId ||
      generationArtifact.mediaKind !== 'image' ||
      generationArtifact.availability !== 'available' ||
      generationArtifactOrigin(generationArtifact) !== binding.origin ||
      generationRunPurpose(sourceRun) !== (binding.origin === 'transferred_generation' ? 'result_transfer' : 'generation') ||
      generationArtifact.contentIdentity !== binding.contentIdentity ||
      artifactContentHash(generationArtifact) !== binding.contentHash ||
      binding.contentIdentity !== `sha256:${binding.contentHash}`
    ) {
      throw new TypeError(`Image artifact binding ${binding.artifactId} is stale or unavailable.`)
    }
    if (binding.origin === 'transferred_generation' && generationArtifact.legacyProjection === true) {
      throw new TypeError('Transferred output cannot use a legacy image projection.')
    }
    if (generationArtifact.legacyProjection === true) {
      const legacyId = legacyArtifactId(generationArtifact)
      const legacy = await this.dependencies.legacyArtifacts.getArtifact(legacyId)
      if (
        !legacy ||
        legacy.id !== legacyId ||
        legacy.contentIdentity !== binding.contentIdentity ||
        legacy.contentHash !== binding.contentHash
      ) {
        throw new TypeError(`Legacy image artifact ${legacyId} is stale or unavailable.`)
      }
      return Object.freeze({ artifact: legacy })
    }
    if (binding.origin !== 'transferred_generation' && generationArtifact.metadata.storage !== 'managed_local') {
      throw new TypeError(`Image artifact binding ${binding.artifactId} is stale or unavailable.`)
    }
    const nativeArtifacts = this.dependencies.nativeArtifacts
    if (!nativeArtifacts) throw new TypeError('Native image artifact storage is unavailable.')
    const mimeType = artifactMimeType(generationArtifact)
    const bytes = await nativeArtifacts.readArtifact(generationArtifact)
    const validated = await validateImageBinary(bytes, { expectedMimeType: mimeType })
    if (contentHashFor(validated.bytes) !== binding.contentHash ||
      (generationArtifact.metadata.sizeBytes !== undefined && validated.sizeBytes !== generationArtifact.metadata.sizeBytes)) {
      throw new TypeError('Image artifact original changed.')
    }
    return Object.freeze({
      bytes: new Uint8Array(validated.bytes),
      name: `${generationArtifact.id}.${mimeType === 'image/jpeg' ? 'jpg' : mimeType.slice(6)}`,
      mimeType,
    })
  }

  private async validateMask(image: ResolvedImageInput, mask: ResolvedImageInput): Promise<void> {
    const readArtifact = this.dependencies.legacyArtifacts.readArtifact
    const bytesFor = (input: ResolvedImageInput): Promise<Uint8Array> => {
      if (input.bytes) return Promise.resolve(input.bytes)
      if (input.artifact && readArtifact) return readArtifact(input.artifact)
      return Promise.reject(new TypeError('Image edit mask validation is unavailable.'))
    }
    let validatedImage: Awaited<ReturnType<typeof validateImageBinary>>
    let validatedMask: Awaited<ReturnType<typeof validateImageBinary>>
    let maskMetadata: Awaited<ReturnType<ReturnType<typeof sharp>['metadata']>>
    try {
      const [imageBytes, maskBytes] = await Promise.all([bytesFor(image), bytesFor(mask)])
      ;[validatedImage, validatedMask, maskMetadata] = await Promise.all([
        validateImageBinary(imageBytes),
        validateImageBinary(maskBytes),
        sharp(maskBytes, { failOn: 'error', sequentialRead: true }).metadata(),
      ])
    } catch {
      throw new TypeError('Image edit mask or source image is invalid.')
    }
    if (validatedMask.mimeType !== 'image/png') {
      throw new TypeError('Image edit mask must be a PNG image.')
    }
    if (maskMetadata.hasAlpha !== true) {
      throw new TypeError('Image edit mask must contain an alpha channel.')
    }
    if (validatedMask.width !== validatedImage.width || validatedMask.height !== validatedImage.height) {
      throw new TypeError('Image edit mask dimensions must match the source image.')
    }
  }
}
