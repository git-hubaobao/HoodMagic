export const IMAGE_GENERATION_PREPARATION_ERROR_CODES = [
  'image_input_snapshot_invalid',
  'image_configuration_snapshot_invalid',
  'image_mode_unsupported',
  'image_edit_configuration_invalid',
  'image_input_unavailable',
  'image_input_storage_unavailable',
  'image_input_descriptor_invalid',
  'image_input_descriptor_shape_invalid',
  'image_input_descriptor_identity_invalid',
  'image_input_descriptor_metadata_invalid',
  'image_input_storage_tampered',
  'image_input_integrity_invalid',
  'image_edit_mask_invalid',
  'image_input_staging_failed',
  'image_input_cleanup_failed',
] as const

export type ImageGenerationPreparationErrorCode = (typeof IMAGE_GENERATION_PREPARATION_ERROR_CODES)[number]

const MESSAGE_BY_CODE: Readonly<Record<ImageGenerationPreparationErrorCode, string>> = Object.freeze({
  image_input_snapshot_invalid: 'The image generation input is invalid.',
  image_configuration_snapshot_invalid: 'The image generation configuration is invalid.',
  image_mode_unsupported: 'The selected image generation mode is unavailable.',
  image_edit_configuration_invalid: 'The image edit configuration is invalid.',
  image_input_unavailable: 'The image input is unavailable.',
  image_input_storage_unavailable: 'The saved image input is unavailable.',
  image_input_descriptor_invalid: 'The saved image input descriptor is invalid.',
  image_input_descriptor_shape_invalid: 'The saved image input descriptor shape is invalid.',
  image_input_descriptor_identity_invalid: 'The saved image input descriptor identity is invalid.',
  image_input_descriptor_metadata_invalid: 'The saved image input descriptor metadata is invalid.',
  image_input_storage_tampered: 'The saved image input failed storage integrity validation.',
  image_input_integrity_invalid: 'The saved image input failed integrity validation.',
  image_edit_mask_invalid: 'The image edit mask is invalid.',
  image_input_staging_failed: 'The image input could not be prepared.',
  image_input_cleanup_failed: 'The image input cleanup failed.',
})

export const imageGenerationPreparationMessage = (code: ImageGenerationPreparationErrorCode): string =>
  MESSAGE_BY_CODE[code]

export class ImageGenerationPreparationError extends Error {
  readonly code: ImageGenerationPreparationErrorCode

  constructor(code: ImageGenerationPreparationErrorCode) {
    super(imageGenerationPreparationMessage(code))
    this.name = 'ImageGenerationPreparationError'
    this.code = code
  }
}
