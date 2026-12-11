import type {
  CreateImageTaskRequest,
  ImageTask,
  ImageTaskRuntimeAdapterId,
  MediaImageModelConfig,
  MediaProviderProfile,
  ResolvedImageProviderRequest,
  ResolvedImageReferenceInput,
} from '@hoodmagic/image-core'
import type {
  Image2EditRequest,
  Image2Fetch,
  Image2GenerateRequest,
  Image2GenerateResult,
  Image2RequestOptions,
} from '@hoodmagic/provider-adapters'
import type { VideoToolData } from '@hoodmagic/storage'
import type { ThirdPartyImage2PromptPolicy } from './thirdPartyImage2PromptPolicy'

export type MaybePromise<T> = T | Promise<T>

export type ImageCredentialReader = {
  get(credentialId: string): Promise<string | undefined>
}

export type ImageProviderGateway = {
  generate(request: Image2GenerateRequest, options?: Image2RequestOptions): Promise<Image2GenerateResult>
  edit(request: Image2EditRequest, options?: Image2RequestOptions): Promise<Image2GenerateResult>
}

export type PreparedImageProviderRequest = {
  task: ImageTask
  resolvedRequest: ResolvedImageProviderRequest
  execution: {
    adapterId: ImageTaskRuntimeAdapterId
    baseUrl: string
    credentialId: string
    /** Main-only credential digest. Never included in task DTOs or logs. */
    credentialScope?: string
    timeoutMs: number
    sendOutputFormat: boolean
    sendResponseFormat: boolean
    responseFormat?: 'url' | 'b64_json'
    thirdPartyProtocol?: 'gemini-generate-content' | 'seedream-images'
    image2PromptPolicy?: ThirdPartyImage2PromptPolicy
    /** Frozen Main connection contract, independent of the visible model name. */
    imageEditEncoding?: 'multipart' | 'json-images'
  }
}

export type ImageConnectionTestPlan = {
  providerProfileId: string
  modelConfigId: string
  billable: true
  prompt: string
  size: string
  quality: CreateImageTaskRequest['quality']
  outputFormat: CreateImageTaskRequest['outputFormat']
  count: 1
}

export type ImageConnectionTestExecutionSnapshot = Readonly<{
  plan: ImageConnectionTestPlan
  prepared: PreparedImageProviderRequest
  apiKey: string
}>

export type ImageProviderExecutionOptions = {
  resumeTask?: Image2RequestOptions['resumeTask']
  onSubmitted?: Image2RequestOptions['onSubmitted']
  onRequestSummary?: Image2RequestOptions['onRequestSummary']
  onPreview?: Image2RequestOptions['onPreview']
  onUsage?: Image2RequestOptions['onUsage']
  signal?: AbortSignal
  fetch?: Image2Fetch
}

export type ImageVideoInputResolver = (modelConfigId:string, receiptId:string, expected:Readonly<{providerConnectionId:string;apiKey:string;baseUrl:string}>, signal?:AbortSignal) => Promise<Readonly<{uri:string;mimeType:'video/mp4'|'video/webm'|'video/quicktime'}>>

export type ImageElementResolver = (modelConfigId: string, receiptIds: readonly string[], expected: Readonly<{ providerConnectionId: string; apiKey: string; baseUrl: string }>) => Promise<readonly Readonly<{ elementId: string; referenceType: 'image_refer' | 'video_refer' }>[]>

/** Active V5 image projection. Legacy parsing retains its historical quality enum. */
export type RuntimeMediaImageModelConfig = Omit<MediaImageModelConfig, 'supportedQualities'> & {
  supportedQualities: CreateImageTaskRequest['quality'][]
}

export type ImageProviderServiceDependencies = {
  resolveVideoInput?: ImageVideoInputResolver
  resolveElementReceipts?: ImageElementResolver
  uploadReferenceImages?: (
    references: readonly ResolvedImageReferenceInput[],
    signal?: AbortSignal,
  ) => Promise<readonly string[]>
  readData: () => MaybePromise<VideoToolData>
  resolveMediaModel?: (
    modelConfigId: string,
    mediaKind: 'image',
  ) => MaybePromise<{
    provider: MediaProviderProfile
    model: RuntimeMediaImageModelConfig
    adapterId?: ImageTaskRuntimeAdapterId
    sizing?: {
      defaultSize2k?: string
      defaultSize4k?: string
      sourceSizeContract?: 'gpt-image-2-arbitrary-v1' | 'google-gemini-ratio-tier-v1'
    }
  }>
  unifiedRequestExecutionTimeoutMs?: number
  credentialStore: ImageCredentialReader
  readReferenceFile?: (path: string) => Promise<Uint8Array>
  createTaskId?: () => string
  gateway: ImageProviderGateway
  providerFetch?: Image2Fetch
  maxProviderResponseBytes?: number
}

export type ImageProviderPreparationContext = {
  taskId: string
  resolvedReferences: readonly ResolvedImageReferenceInput[]
  resolvedMask?: ResolvedImageReferenceInput
}
