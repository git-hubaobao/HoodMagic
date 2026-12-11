import { ImageBinaryValidationError } from './validateImageBinary'

export type ImageReferenceStagingErrorCode =
  | 'invalid_image_binary'
  | 'image_too_large'
  | 'unsupported_image_format'
  | 'image_pixel_limit_exceeded'
  | 'image_mime_mismatch'
  | 'image_reference_path_invalid'
  | 'image_artifact_invalid'
  | 'image_reference_id_generation_failed'
  | 'image_reference_publish_failed'
  | 'image_reference_index_read_failed'
  | 'image_reference_index_write_failed'
  | 'image_reference_unknown'
  | 'image_reference_expired'
  | 'image_reference_duplicate'
  | 'image_reference_leased'
  | 'image_reference_tampered'
  | 'image_task_id_invalid'
  | 'image_reference_recovery_failed'

export class ImageReferenceStagingServiceError extends Error {
  constructor(readonly code: ImageReferenceStagingErrorCode) {
    super(code)
    this.name = 'ImageReferenceStagingServiceError'
  }
}

export const mapImageReferenceValidationError = (error: unknown): ImageReferenceStagingServiceError => {
  if (!(error instanceof ImageBinaryValidationError)) {
    return new ImageReferenceStagingServiceError('invalid_image_binary')
  }
  switch (error.code) {
    case 'image_too_large':
      return new ImageReferenceStagingServiceError('image_too_large')
    case 'unsupported_image_format':
      return new ImageReferenceStagingServiceError('unsupported_image_format')
    case 'image_pixel_limit_exceeded':
      return new ImageReferenceStagingServiceError('image_pixel_limit_exceeded')
    case 'image_mime_mismatch':
      return new ImageReferenceStagingServiceError('image_mime_mismatch')
    default:
      return new ImageReferenceStagingServiceError('invalid_image_binary')
  }
}
