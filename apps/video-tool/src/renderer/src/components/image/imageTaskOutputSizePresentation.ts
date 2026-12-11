import type { ImageArtifactPublicDto } from '@hoodmagic/image-core'
import {
  IMAGE_TASK_MAX_OUTPUT_DIMENSION,
  sanitizeImageTaskOutputSize,
  type ImageTaskError,
  type ImageTaskOutputSize,
} from '@hoodmagic/image-core'
import { parseSafeImageDimensions } from '../../image/imageGenerationParameters'

export type SafeImageTaskOutputSize = ImageTaskOutputSize

export const safeImageTaskOutputSize = (error: ImageTaskError | undefined): SafeImageTaskOutputSize | undefined =>
  error?.code === 'image_output_size_mismatch' ? sanitizeImageTaskOutputSize(error.outputSize) : undefined

export const imageTaskOutputSizeMatches = (outputSize: SafeImageTaskOutputSize): boolean =>
  outputSize.expectedWidth === outputSize.actualWidth && outputSize.expectedHeight === outputSize.actualHeight

const safeArtifactDimension = (value: number | undefined): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= IMAGE_TASK_MAX_OUTPUT_DIMENSION
    ? value
    : undefined

/**
 * Keep the persisted request fact and the decoded artifact fact separate.
 * In particular, never replace a historical requested size with the size
 * that happened to be decoded from the returned file.
 */
export const imageTaskOutputSizeForArtifact = (
  requestedSize: string,
  artifact: Pick<ImageArtifactPublicDto, 'width' | 'height'>,
): SafeImageTaskOutputSize | undefined => {
  const expected = parseSafeImageDimensions(requestedSize)
  const actualWidth = safeArtifactDimension(artifact.width)
  const actualHeight = safeArtifactDimension(artifact.height)
  if (
    !expected ||
    expected.width > IMAGE_TASK_MAX_OUTPUT_DIMENSION ||
    expected.height > IMAGE_TASK_MAX_OUTPUT_DIMENSION ||
    actualWidth === undefined ||
    actualHeight === undefined
  )
    return undefined

  return {
    expectedWidth: expected.width,
    expectedHeight: expected.height,
    actualWidth,
    actualHeight,
  }
}
