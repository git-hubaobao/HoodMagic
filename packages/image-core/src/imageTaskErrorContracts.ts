export type ImageTaskErrorRequestSummary = {
  httpStatus?: number
  responseRequestId?: string
  returnedImageCount?: number
  mode?: 'generation' | 'edit' | 'reference' | 'video_to_image'
  model: string
  size: string
  quality: string
  outputFormat: string
  responseFormat: string
  n?: number
  imageCount?: number
  referenceImageNames?: string[]
  referenceImageTotalBytes?: number
  hasMask?: boolean
  /** Main-only raw-input compatibility field. Sanitization never persists it. */
  finalEndpoint?: string
  multipartFields?: string[]
  editSubmitMode?: 'original' | 'compatible'
  maskSemantic?: 'transparent-edit' | 'opaque-edit'
  maskColorMode?: 'white' | 'transparent-black' | 'black'
  imageBytes?: number
  originalImageWidth?: number
  originalImageHeight?: number
  submittedImageWidth?: number
  submittedImageHeight?: number
  submittedMaskWidth?: number
  submittedMaskHeight?: number
  sourceImageFileName?: string
  sourceImageMimeType?: string
  sourceImageBytes?: number
  sourceImageWidth?: number
  sourceImageHeight?: number
  maskFileName?: string
  maskMimeType?: string
  maskBytes?: number
  maskWidth?: number
  maskHeight?: number
  maskHasTransparentPixel?: boolean
  maskHasOnlyAlpha0And255?: boolean
  otherAlphaCount?: number
}

/**
 * Pixel dimensions are the only output-contract facts that may leave the
 * Main process with an image task error. They intentionally exclude any
 * response body, URL, file identity, or local path.
 */
export type ImageTaskOutputSize = Readonly<{
  expectedWidth: number
  expectedHeight: number
  actualWidth: number
  actualHeight: number
}>

/**
 * Output dimensions are UI facts, not arbitrary provider values. This upper
 * bound covers the current 4K image contract while keeping the durable task
 * and Renderer projections bounded.
 */
export const IMAGE_TASK_MAX_OUTPUT_DIMENSION = 16_777_216

export type ImageTaskError = {
  outputIndex?: number
  outputFormat?: Readonly<{ expected: 'png' | 'jpeg' | 'webp'; actual: 'png' | 'jpeg' | 'webp' }>
  code?: string
  message: string
  status?: number
  upstreamType?: string
  upstreamCode?: string
  /** Main-only raw-input compatibility field. Sanitization never persists it. */
  endpoint?: string
  requestSummary?: ImageTaskErrorRequestSummary
  outputSize?: ImageTaskOutputSize
}
