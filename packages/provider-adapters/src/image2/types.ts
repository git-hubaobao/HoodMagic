import type { Image2TransportOptions } from './transport'

export type Image2ProviderConfig = {
  baseUrl: string
  apiKey: string
}

export type Image2Fetch = NonNullable<Image2TransportOptions['fetch']>

export type Image2UsageReceipt = Readonly<{
  contract: 'openai-images' | 'ark-images' | 'gemini-generate-content' | 'gemini-interactions'
  payload: Readonly<Record<string, Readonly<Record<string, number>>>>
}>
export type Image2Preview = Readonly<{
  b64Json?: string
  url?: string
  outputIndex: number
  partialIndex?: number
  kind: 'partial' | 'completed_output'
}>

export type Image2RemoteTask = Readonly<{ providerTaskId: string; operation: string }>
export type Image2RequestOptions = {
  /** Query this accepted task instead of submitting another billable generation. */
  verifiedReferenceUrls?: readonly string[]
  resumeTask?: Image2RemoteTask
  /** Must be durably persisted by Main before polling; errors stop execution without resubmitting. */
  onSubmitted?: (task: Image2RemoteTask) => Promise<void>
  fetch?: Image2Fetch
  signal?: AbortSignal
  timeoutMs?: number
  maxResponseBytes?: number
  maxStreamEventBytes?: number
  maxStreamEvents?: number
  /** Awaited incremental presentation only. Never a saved or successful artifact. */
  onPreview?: (preview: Image2Preview) => Promise<void>
  /** Main receives the constructed wire summary before network submission; throwing prevents submission. */
  onRequestSummary?: (summary: Image2RequestSummary) => void
  /** Awaited once per successful request, before output validation and saving. */
  onUsage?: (receipt: Image2UsageReceipt) => Promise<void>
}

export type Image2RetryHint = 'retry_after' | 'manual_retry'

export type Image2GenerateRequest = {
  provider: Image2ProviderConfig
  model: string
  prompt: string
  size: string
  quality?: 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  n?: number
  outputFormat?: 'png' | 'jpeg' | 'webp'
  responseFormat?: 'url' | 'b64_json'
  background?: 'auto' | 'opaque' | 'transparent'
  inputFidelity?: 'high' | 'low'
  moderation?: 'auto' | 'low'
  outputCompression?: number
  stream?: boolean
  partialImages?: number
}

export type Image2EditImage = {
  name: string
  mimeType: string
  buffer: ArrayBuffer | Uint8Array
}

export type Image2EditSubmitMode = 'original' | 'compatible'

export type Image2EditMaskSemantic = 'transparent-edit' | 'opaque-edit'

export type Image2EditMaskColorMode = 'white' | 'transparent-black' | 'black'

export type Image2EditRequest = {
  encoding?: 'json-images'

  provider: Image2ProviderConfig
  model: string
  prompt: string
  images: Image2EditImage[]
  mask?: Image2EditImage
  size?: string
  quality?: 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  n?: number
  outputFormat?: 'png' | 'jpeg' | 'webp'
  responseFormat?: 'url' | 'b64_json'
  background?: 'auto' | 'opaque' | 'transparent'
  inputFidelity?: 'high' | 'low'
  moderation?: 'auto' | 'low'
  outputCompression?: number
  stream?: boolean
  partialImages?: number
  sendOutputFormat?: boolean
  sendResponseFormat?: boolean
  editSubmitMode?: Image2EditSubmitMode
  maskSemantic?: Image2EditMaskSemantic
  maskColorMode?: Image2EditMaskColorMode
  originalImageWidth?: number
  originalImageHeight?: number
  submittedImageWidth?: number
  submittedImageHeight?: number
  submittedMaskWidth?: number
  submittedMaskHeight?: number
}

export type Image2GeneratedImage = {
  layer?: import('@hoodmagic/image-core').ImageLayerMetadata
  /** Original response position; invalid entries must not shift later outputs into the requested count. */
  outputIndex?: number | undefined
  b64Json?: string | undefined
  url?: string | undefined
  revisedPrompt?: string | undefined
  width?: number | undefined
  height?: number | undefined
}

export type Image2GenerateResult = {
  images: Image2GeneratedImage[]
  request: {
    model: string
    size: string
    quality?: string | undefined
    outputFormat?: string | undefined
    responseFormat?: string | undefined
    n?: number | undefined
  }
  requestSummary?: Image2RequestSummary
}

export type Image2RequestSummary = {
  /** Explicit native Gemini effort; absent means the provider default was not overridden. */
  nativeThinkingLevel?: 'minimal' | 'high' | undefined
  stream?: boolean | undefined
  partialImages?: number | undefined
  /** Gemini native intent; size elsewhere is a frozen client expectation, not a wire pixel field. */
  nativeImageConfig?: { aspectRatio?: string; imageSize?: '512px' | '1K' | '2K' | '4K' } | undefined
  transport?:
    | {
        encoding: 'json' | 'multipart'
        size: string
        quality: string
        outputFormat: string
        responseFormat: string
        n?: number | undefined
        stream?: boolean | undefined
        partialImages?: number | undefined
        imageCount: number
        hasMask: boolean
        fieldNames: string[]
      }
    | undefined
  responseDeclaredSize?: string | undefined
  responseDeclaredQuality?: string | undefined
  responseDeclaredOutputFormat?: string | undefined
  responseImageFields?: ('b64_json' | 'url')[] | undefined
  httpStatus?: number | undefined
  responseRequestId?: string | undefined
  returnedImageCount?: number | undefined
  mode?: 'generation' | 'edit' | 'reference' | 'video_to_image' | undefined
  model: string
  size: string
  quality: string
  outputFormat: string
  responseFormat: string
  n?: number | undefined
  imageCount?: number | undefined
  referenceImageNames?: string[] | undefined
  referenceImageTotalBytes?: number | undefined
  hasMask?: boolean | undefined
  finalEndpoint?: string | undefined
  multipartFields?: string[] | undefined
  editSubmitMode?: Image2EditSubmitMode | undefined
  maskSemantic?: Image2EditMaskSemantic | undefined
  maskColorMode?: Image2EditMaskColorMode | undefined
  imageBytes?: number | undefined
  originalImageWidth?: number | undefined
  originalImageHeight?: number | undefined
  submittedImageWidth?: number | undefined
  submittedImageHeight?: number | undefined
  submittedMaskWidth?: number | undefined
  submittedMaskHeight?: number | undefined
  sourceImageFileName?: string | undefined
  sourceImageMimeType?: string | undefined
  sourceImageBytes?: number | undefined
  sourceImageWidth?: number | undefined
  sourceImageHeight?: number | undefined
  maskFileName?: string | undefined
  maskMimeType?: string | undefined
  maskBytes?: number | undefined
  maskWidth?: number | undefined
  maskHeight?: number | undefined
  maskHasTransparentPixel?: boolean | undefined
  maskHasOnlyAlpha0And255?: boolean | undefined
  otherAlphaCount?: number | undefined
}

export type Image2AdapterErrorShape = {
  code: string
  message: string
  status?: number | undefined
  upstreamType?: string | undefined
  upstreamCode?: string | undefined
  endpoint?: string | undefined
  requestSummary?: Image2RequestSummary | undefined
  retryAfterMs?: number | undefined
  retryHint?: Image2RetryHint | undefined
}

export type Image2RequestBody = {
  model: string
  prompt: string
  size: string
  quality: NonNullable<Image2GenerateRequest['quality']>
  n?: number | undefined
  response_format?: NonNullable<Image2GenerateRequest['responseFormat']>
  output_format?: NonNullable<Image2GenerateRequest['outputFormat']>
  background?: Image2GenerateRequest['background']
  input_fidelity?: Image2GenerateRequest['inputFidelity']
  moderation?: Image2GenerateRequest['moderation']
  output_compression?: number
  stream?: boolean
  partial_images?: number
}

export type Image2ResponseDataItem = {
  b64_json?: unknown
  b64Json?: unknown
  image?: unknown
  base64?: unknown
  content?: unknown
  url?: unknown
  revised_prompt?: unknown
  width?: unknown
  height?: unknown
}

export type Image2ResponseBody = unknown

export class Image2AdapterError extends Error implements Image2AdapterErrorShape {
  code: string
  status?: number | undefined
  upstreamType?: string | undefined
  upstreamCode?: string | undefined
  endpoint?: string | undefined
  requestSummary?: Image2RequestSummary | undefined
  retryAfterMs?: number | undefined
  retryHint?: Image2RetryHint | undefined

  constructor(error: Image2AdapterErrorShape) {
    super(error.message)
    this.name = 'Image2AdapterError'
    this.code = error.code
    this.status = error.status
    this.upstreamType = error.upstreamType
    this.upstreamCode = error.upstreamCode
    this.endpoint = error.endpoint
    this.requestSummary = error.requestSummary
    this.retryAfterMs = error.retryAfterMs
    this.retryHint = error.retryHint
  }
}
