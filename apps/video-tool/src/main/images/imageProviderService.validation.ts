import type {
  CreateImageTaskRequest,
  ImageModelConfig,
  ResolvedImageReferenceInput,
  StagedImageReferenceHandle,
} from '@hoodmagic/image-core'
import { sanitizeImageParameterSelection, validateImage2ProviderSize } from '@hoodmagic/image-core'

import sharp from 'sharp'
import { compileMainImageSizeIntent } from './imageGenerationIntent'

import { fail, ImageProviderServiceError, isRecord } from './imageProviderService.errors'
import type { ImageProviderPreparationContext } from './imageProviderService.types'
import { ImageBinaryValidationError, validateImageBinary } from './validateImageBinary'

const assertFinitePositiveInteger = (value: number, code: string, message: string): void => {
  if (!Number.isInteger(value) || value <= 0) {
    fail(code, message)
  }
}

const assertStagedHandle = (handle: StagedImageReferenceHandle, kind: 'reference' | 'mask'): void => {
  const expectedKeys = ['referenceId', 'source']
  const keys = isRecord(handle) ? Object.keys(handle).sort() : []
  if (
    !isRecord(handle) ||
    handle.source !== 'staged_file' ||
    typeof handle.referenceId !== 'string' ||
    handle.referenceId.trim().length === 0 ||
    keys.length !== expectedKeys.length ||
    keys.some((key, index) => key !== expectedKeys[index])
  ) {
    fail(
      kind === 'mask' ? 'image_mask_handle_invalid' : 'image_reference_handle_invalid',
      kind === 'mask' ? 'Image mask handle is invalid.' : 'Image reference handle is invalid.',
    )
  }
}

export const assertExactResolvedMatching = (
  request: CreateImageTaskRequest,
  context: ImageProviderPreparationContext,
): void => {
  if (typeof context?.taskId !== 'string' || context.taskId.trim().length === 0) {
    fail('image_task_id_invalid', 'Image task identity is invalid.')
  }
  const handles = request.referenceImages ?? []
  const resolved = context.resolvedReferences
  if (!Array.isArray(resolved) || handles.length !== resolved.length) {
    fail('image_reference_resolution_mismatch', 'Resolved image references do not match staged handles.')
  }
  const seen = new Set<string>()
  for (let index = 0; index < handles.length; index += 1) {
    const handle = handles[index]
    const candidate = resolved[index]
    if (!handle) {
      fail('image_reference_resolution_mismatch', 'Resolved image references do not match staged handles.')
    }
    if (
      seen.has(handle.referenceId) ||
      !candidate ||
      candidate.source !== handle.source ||
      candidate.referenceId !== handle.referenceId
    ) {
      fail('image_reference_resolution_mismatch', 'Resolved image references do not match staged handles.')
    }
    seen.add(handle.referenceId)
  }
  const hasMask = request.mask !== undefined
  const hasResolvedMask = context.resolvedMask !== undefined
  if (
    hasMask !== hasResolvedMask ||
    (request.mask &&
      context.resolvedMask &&
      (request.mask.source !== context.resolvedMask.source ||
        request.mask.referenceId !== context.resolvedMask.referenceId))
  ) {
    fail('image_mask_resolution_mismatch', 'Resolved image mask does not match the staged handle.')
  }
}

const validateResolvedFile = async (
  handle: StagedImageReferenceHandle,
  resolved: ResolvedImageReferenceInput,
  kind: 'reference' | 'mask',
  readReferenceFile: (path: string) => Promise<Uint8Array>,
): Promise<ResolvedImageReferenceInput> => {
  const filePath = typeof resolved.filePath === 'string' ? resolved.filePath : ''
  const metadataValid =
    resolved.source === 'staged_file' &&
    resolved.referenceId === handle.referenceId &&
    typeof resolved.name === 'string' &&
    (resolved.mimeType === 'image/png' || resolved.mimeType === 'image/jpeg' || resolved.mimeType === 'image/webp') &&
    Number.isSafeInteger(resolved.size) &&
    resolved.size > 0 &&
    Number.isSafeInteger(resolved.width) &&
    (resolved.width ?? 0) > 0 &&
    Number.isSafeInteger(resolved.height) &&
    (resolved.height ?? 0) > 0 &&
    filePath.length > 0
  if (!metadataValid) {
    fail(
      kind === 'mask' ? 'image_mask_metadata_mismatch' : 'image_reference_metadata_mismatch',
      kind === 'mask' ? 'Resolved image mask metadata is invalid.' : 'Resolved image reference metadata is invalid.',
    )
  }

  try {
    const bytes = await readReferenceFile(filePath)
    const validated = await validateImageBinary(bytes)
    if (kind === 'mask' && validated.mimeType !== 'image/png') {
      return fail('image_mask_mime_type_unsupported', 'Resolved image masks must be a real PNG image.')
    }
    if (
      resolved.mimeType !== validated.mimeType ||
      resolved.size !== validated.sizeBytes ||
      resolved.width !== validated.width ||
      resolved.height !== validated.height
    ) {
      return fail(
        kind === 'mask' ? 'image_mask_metadata_mismatch' : 'image_reference_metadata_mismatch',
        kind === 'mask'
          ? 'Resolved image mask metadata does not match its validated bytes.'
          : 'Resolved image reference metadata does not match its validated bytes.',
      )
    }
    if (kind === 'mask' && (await sharp(validated.bytes).stats()).isOpaque) {
      return fail('image_mask_content_invalid', 'Paint an area to edit before generating.')
    }
    return {
      source: 'staged_file',
      referenceId: resolved.referenceId,
      name: resolved.name,
      mimeType: validated.mimeType,
      size: validated.sizeBytes,
      width: validated.width,
      height: validated.height,
      filePath,
      bytes: validated.bytes,
    }
  } catch (error) {
    if (error instanceof ImageProviderServiceError) throw error
    if (error instanceof ImageBinaryValidationError && error.code === 'image_too_large') {
      return fail(
        kind === 'mask' ? 'image_mask_too_large' : 'image_reference_too_large',
        kind === 'mask' ? 'Resolved image mask is too large.' : 'Resolved image reference is too large.',
      )
    }
    return fail(
      kind === 'mask' ? 'image_mask_content_invalid' : 'image_reference_content_invalid',
      kind === 'mask' ? 'Resolved image mask content is invalid.' : 'Resolved image reference content is invalid.',
    )
  }
}

export const resolveValidatedReferences = async (
  request: CreateImageTaskRequest,
  context: ImageProviderPreparationContext,
  readReferenceFile: (path: string) => Promise<Uint8Array>,
): Promise<{
  resolvedReferences: ResolvedImageReferenceInput[]
  resolvedMask?: ResolvedImageReferenceInput
}> => {
  const resolvedReferences: ResolvedImageReferenceInput[] = []
  const handles = request.referenceImages ?? []
  for (let index = 0; index < handles.length; index += 1) {
    const handle = handles[index]
    const resolved = context.resolvedReferences[index]
    if (!handle || !resolved) {
      fail('image_reference_resolution_mismatch', 'Resolved image references do not match staged handles.')
    }
    resolvedReferences.push(await validateResolvedFile(handle, resolved, 'reference', readReferenceFile))
  }
  let resolvedMask: ResolvedImageReferenceInput | undefined
  if (request.mask) {
    if (!context.resolvedMask) {
      fail('image_mask_resolution_mismatch', 'Resolved image mask does not match the staged handle.')
    }
    resolvedMask = await validateResolvedFile(request.mask, context.resolvedMask, 'mask', readReferenceFile)
  }
  return {
    resolvedReferences,
    ...(resolvedMask ? { resolvedMask } : {}),
  }
}

export const validateRequest = (
  request: CreateImageTaskRequest,
  model: ImageModelConfig,
  adapterKind?: string,
  sizing?: { defaultSize2k?: string; defaultSize4k?: string; sourceSizeContract?: string },
  source?: Pick<ResolvedImageReferenceInput, 'width' | 'height'>,
): void => {
  if (request.parameterSelection) {
    const selection = sanitizeImageParameterSelection(request.parameterSelection)
    if (!selection) fail('image_parameter_selection_invalid', 'Image parameter selection is invalid.')
    const maskedEdit = request.editMode === 'masked_edit' || request.mask !== undefined
    const effectiveSize = maskedEdit ? request.editSizeOverride : request.size
    if (adapterKind !== undefined && effectiveSize !== undefined) {
      const selected = compileMainImageSizeIntent(
        selection,
        model.supportedSizes,
        adapterKind,
        model.upstreamModel,
        sizing,
      )
      if (!selected.ok || selected.value.providerSize !== effectiveSize)
        fail('image_parameter_selection_invalid', 'Image parameter selection differs from the frozen size.')
    }
  }
  const references = request.referenceImages ?? []
  const hasReferences = references.length > 0
  const hasMask = request.mask !== undefined

  const optionalLayerPrompt = adapterKind === 'volcengine-ark-images' && ['doubao-seedream-5-0-pro-260628','doubao-seedream-5-0-flash-260915'].includes(model.upstreamModel) && request.advancedOptions?.layerDecomposition === true && references.length === 1 && !hasMask
  const optionalServicePrompt = adapterKind === 'kling-images' && ['image-expand','subject-completion'].includes(model.upstreamModel) && references.length === 1 && !hasMask
  if (model.upstreamModel === 'subject-completion' && adapterKind === 'kling-images' && request.prompt?.trim()) fail('image_adapter_parameter_unsupported', 'Subject completion accepts no prompt. Clear the prompt explicitly before running.')
  if (typeof request.prompt !== 'string' || (request.prompt.trim().length === 0 && !optionalLayerPrompt && !optionalServicePrompt)) {
    fail('image_prompt_required', 'Image prompt is required.')
  }
  assertFinitePositiveInteger(request.count, 'image_output_count_unsupported', 'Image output count is unsupported.')
  if (adapterKind === 'bailian-images' && model.upstreamModel.startsWith('wan2.7') && !request.advancedOptions?.sequential && request.count > 4) {
    fail('image_output_count_unsupported', 'Wan requires sequential mode for more than four outputs.')
  }
  if (request.count > model.maxOutputCount) {
    fail('image_output_count_unsupported', 'Image output count is unsupported by this model.')
  }
  if (!model.supportedSizes.includes(request.size)) {
    fail('image_size_unsupported', 'Image size is unsupported by this model.')
  }
  if (request.parameterSelection && model.supportedQualities.length === 0 && request.quality !== 'auto') {
    fail('image_quality_unsupported', 'This model does not support an explicit quality selection.')
  }
  if (request.parameterSelection && model.supportedFormats.length === 0 && request.outputFormat !== 'png') {
    fail('image_output_format_unsupported', 'This model does not support an explicit output format selection.')
  }
  if (model.supportedQualities.length > 0 && !model.supportedQualities.includes(request.quality)) {
    fail('image_quality_unsupported', 'Image quality is unsupported by this model.')
  }
  if (model.supportedFormats.length > 0 && !model.supportedFormats.includes(request.outputFormat)) {
    fail('image_output_format_unsupported', 'Image output format is unsupported by this model.')
  }
  if (references.length > model.maxReferenceImages) {
    fail('image_reference_count_unsupported', 'Image reference count is unsupported by this model.')
  }
  if (!hasReferences && !hasMask && request.editMode !== undefined) {
    fail('image_edit_input_required', 'Image edit mode requires image input.')
  }
  if (hasMask && !hasReferences) {
    fail('image_mask_reference_required', 'A masked image edit requires at least one reference image.')
  }
  if (request.editMode === 'masked_edit' && !hasMask) {
    fail('image_mask_required', 'Masked image edit mode requires a mask.')
  }
  if (hasMask && request.editMode === 'reference') {
    fail('image_mask_edit_mode_invalid', 'Image masks require masked edit mode.')
  }
  if (request.editSizeOverride !== undefined) {
    if (!hasMask && request.editMode !== 'masked_edit') {
      fail('image_edit_size_override_invalid', 'Image edit size override requires a masked edit request.')
    }
    // The first prepare freezes a preserve-source mask edit into editSizeOverride.
    // Re-prepare must admit that same source size under the exact source-size
    // contract. Main revalidates these dimensions against the file bytes below.
    const preservesAdmittedSource =
      hasMask &&
      adapterKind === 'openai-images-compatible' &&
      sizing?.sourceSizeContract === 'gpt-image-2-arbitrary-v1' &&
      source !== undefined &&
      request.editSizeOverride === `${source.width}x${source.height}` &&
      validateImage2ProviderSize(request.editSizeOverride).ok
    if (!model.supportedSizes.includes(request.editSizeOverride) && !preservesAdmittedSource) {
      fail('image_size_unsupported', 'The selected image edit size is not supported by this model.')
    }
  }
  if (!hasReferences && !hasMask && !model.capabilities.textToImage) {
    fail('image_text_to_image_unsupported', 'This model does not support text-to-image generation.')
  }
  if (hasReferences && !model.capabilities.referenceImage) {
    fail('image_reference_unsupported', 'This model does not support reference images.')
  }
  if (hasMask && !model.capabilities.maskedEdit) {
    fail('image_masked_edit_unsupported', 'This model does not support masked image edits.')
  }

  for (const reference of references) assertStagedHandle(reference, 'reference')
  if (request.mask) {
    assertStagedHandle(request.mask, 'mask')
  }
}
