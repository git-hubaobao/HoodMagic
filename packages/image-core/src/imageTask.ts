import { sanitizeImageAdvancedOptions } from './imageAdvancedOptions'
import { sanitizeImageTaskError } from './imageTaskError'
import type { ImageTaskError } from './imageTaskErrorContracts'

export { sanitizeImageTaskError, sanitizeImageTaskOutputSize } from './imageTaskError'
export type { ImageTaskError, ImageTaskErrorRequestSummary, ImageTaskOutputSize } from './imageTaskErrorContracts'
export { IMAGE_TASK_MAX_OUTPUT_DIMENSION } from './imageTaskErrorContracts'

export type ImageTaskStatus = 'queued' | 'running' | 'submission_unknown' | 'succeeded' | 'failed' | 'cancelled'

export type ImageTaskType = 'image_generation' | 'image_edit'

export type ImageTaskOrigin =
  | { kind: 'chat'; workspaceItemId: string }
  | { kind: 'workflow'; workflowId: string; nodeId: string; runId: string }

export type StagedImageReferenceHandle = Readonly<{
  source: 'staged_file'
  referenceId: string
}>

export type StagedImageReferencePublicDto = StagedImageReferenceHandle &
  Readonly<{
    name: string
    mimeType: 'image/png' | 'image/jpeg' | 'image/webp'
    size: number
    width: number
    height: number
    /** Ephemeral Main-controlled, read-only preview; never a generation handle or durable draft identity. */
    previewUrl?: string
    /** Main verified retention by an existing Chat draft; no Renderer timestamp override. */
    retention?: 'chat_draft'
    expiresAt: string
  }>

export type ImageReferenceDescriptor = {
  source: 'staged_file' | 'artifact' | 'asset'
  referenceId: string
  name: string
  mimeType: string
  size: number
  width?: number
  height?: number
}

export type ResolvedImageReferenceInput = ImageReferenceDescriptor & {
  dataUrl?: string
  bytes?: ArrayBuffer | Uint8Array
  buffer?: ArrayBuffer | Uint8Array
  filePath?: string
}

export const IMAGE_TASK_RUNTIME_ADAPTER_IDS = Object.freeze([
  'openai.images',
  'google.gemini-images',
  'google.gemini-interactions',
  'minimax.images',
  'bailian.images',
  'kling.images',
  'kling.image-expand',
  'kling.subject-completion',
  'moyu.images',
  'moyu.seedream-images',
  'moyu.async-images',
  'volcengine.ark-images',
] as const)

export type ImageTaskRuntimeAdapterId = (typeof IMAGE_TASK_RUNTIME_ADAPTER_IDS)[number]

export const isImageTaskRuntimeAdapterId = (value: unknown): value is ImageTaskRuntimeAdapterId =>
  typeof value === 'string' && (IMAGE_TASK_RUNTIME_ADAPTER_IDS as readonly string[]).includes(value)

/**
 * The durable, public-safe identity of a V5 image execution contract.
 * Endpoint configuration, credential bindings, credential values, and
 * transport headers deliberately remain Main-only runtime state.
 */
export type ImageTaskRuntimeBindingSnapshot = Readonly<{
  providerProfileId: string
  modelConfigId: string
  providerConnectionId: string
  adapterId: ImageTaskRuntimeAdapterId
  contractVersion: 1
  upstreamModel: string
  capabilityFingerprint: string
}>

export type CreateImageTaskRequest = {
  advancedOptions?: import('./imageAdvancedOptions').ImageAdvancedOptions
  parameterSelection?: import('./imageParameterEvidence').ImageParameterSelection
  providerProfileId: string
  modelConfigId: string
  /**
   * Required for V5-created work. The optional shape retains read-only
   * compatibility for persisted V4 tasks; active V5 executors reject an
   * absent binding before a provider request can be created.
   */
  runtimeBinding?: ImageTaskRuntimeBindingSnapshot
  prompt: string
  size: string
  quality: 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  outputFormat: 'png' | 'jpeg' | 'webp'
  count: number
  referenceImages?: readonly StagedImageReferenceHandle[]
  mask?: StagedImageReferenceHandle
  editMode?: 'reference' | 'masked_edit'
  editSizeOverride?: string
  origin: ImageTaskOrigin
}

export type ResolvedImageProviderRequest = Omit<CreateImageTaskRequest, 'referenceImages' | 'mask'> & {
  upstreamModel: string
  configurationFingerprint: string
  referenceImages?: readonly ResolvedImageReferenceInput[]
  mask?: ResolvedImageReferenceInput
}

/** @deprecated Use CreateImageTaskRequest for the public Renderer/IPC DTO. */
export type ImageGenerationRequest = CreateImageTaskRequest

/** @deprecated Use ResolvedImageProviderRequest inside Electron Main. */
export type ResolvedImageGenerationRequest = ResolvedImageProviderRequest

/** @deprecated Use ResolvedImageReferenceInput inside Electron Main. */
export type ImageReferenceInput = ResolvedImageReferenceInput

/** @deprecated Safe reference metadata is represented by ImageReferenceDescriptor. */
export type ImageReferenceMetadata = ImageReferenceDescriptor

export type ImageTaskSafeRequest = {
  /** Explicit native-video operation; absent on retained pre-video tasks. */
  generationMode?: 'video_to_image'
  advancedOptions?: import('./imageAdvancedOptions').ImageAdvancedOptions
  parameterSelection?: import('./imageParameterEvidence').ImageParameterSelection
  providerProfileId: string
  modelConfigId: string
  runtimeBinding?: ImageTaskRuntimeBindingSnapshot
  upstreamModelSnapshot: string
  configurationFingerprint: string
  prompt: string
  size: string
  quality: 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  outputFormat: 'png' | 'jpeg' | 'webp'
  count: number
  origin: ImageTaskOrigin
  editMode?: 'reference' | 'masked_edit'
  editSizeOverride?: string
  referenceImageCount?: number
  referenceImageNames?: string[]
  referenceImageTotalBytes?: number
  referenceImages?: ImageReferenceDescriptor[]
  mask?: ImageReferenceDescriptor
}

/** The first persisted result version with enforced image output contracts. */
export const IMAGE_TASK_OUTPUT_CONTRACT_VERSION = 1 as const

export type ImageTaskResult = {
  artifactIds: string[]
  outputCount?: number
  failedOutputCount?: number
  warnings?: ImageTaskError[]
  outputContractVersion?: typeof IMAGE_TASK_OUTPUT_CONTRACT_VERSION
}

export type ImageRemoteTask = Readonly<{ providerTaskId: string; operation: string }>
export const sanitizeImageRemoteTask = (value: unknown): ImageRemoteTask | undefined => {
  if (value === undefined) return undefined
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Invalid remote image task.')
  const record = value as Record<string, unknown>
  if (Object.keys(record).length !== 2 || typeof record.providerTaskId !== 'string' || !/^[a-zA-Z0-9_.:-]{1,256}$/u.test(record.providerTaskId) || typeof record.operation !== 'string' || !/^[a-z][a-z0-9_.-]{0,63}$/u.test(record.operation)) throw new TypeError('Invalid remote image task.')
  return Object.freeze({ providerTaskId: record.providerTaskId, operation: record.operation })
}
export type ImageTask = {
  remoteTask?: ImageRemoteTask
  parameterEvidence?: import('./imageParameterEvidence').ImageParameterEvidence
  id: string
  type: ImageTaskType
  status: ImageTaskStatus
  request: ImageTaskSafeRequest
  createdAt: string
  updatedAt: string
  startedAt?: string
  finishedAt?: string
  result?: ImageTaskResult
  error?: ImageTaskError
}

/** Ephemeral IPC only. Never persisted as an ImageTask or usable as an artifact/reference. */
export type ImageTaskStreamPreview = Readonly<{
  sequence: number
  outputIndex: number
  partialIndex?: number
  kind: 'partial' | 'completed_output'
  dataUrl: string
  width: number
  height: number
}>
export const sanitizeImageTaskStreamPreview = (value: unknown): ImageTaskStreamPreview => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Invalid image stream preview.')
  const row = value as Record<string, unknown>
  const integer = (key: string, min: number, max: number) => typeof row[key] === 'number' && Number.isSafeInteger(row[key]) && Number(row[key]) >= min && Number(row[key]) <= max
  if (Object.keys(row).some(key => !['sequence','outputIndex','partialIndex','kind','dataUrl','width','height'].includes(key)) ||
    !integer('sequence',1,32) || !integer('outputIndex',0,14) || !integer('width',1,512) || !integer('height',1,512) ||
    (row.partialIndex !== undefined && !integer('partialIndex',0,3)) ||
    !['partial','completed_output'].includes(String(row.kind)) ||
    typeof row.dataUrl !== 'string' || row.dataUrl.length > 2 * 1024 * 1024 || !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/u.test(row.dataUrl) ||
    (row.dataUrl.length - 22) % 4 !== 0) throw new TypeError('Invalid image stream preview.')
  return Object.freeze({ sequence: row.sequence as number, outputIndex: row.outputIndex as number,
    ...(row.partialIndex !== undefined ? { partialIndex: row.partialIndex as number } : {}),
    kind: row.kind as ImageTaskStreamPreview['kind'], dataUrl: row.dataUrl, width: row.width as number, height: row.height as number })
}

export type ImageTaskEvent = {
  type: 'created' | 'updated' | 'submission_unknown' | 'succeeded' | 'failed' | 'cancelled' | 'deleted' | 'preview'
  task: ImageTask
  preview?: ImageTaskStreamPreview
}

const copyOrigin = (origin: ImageTaskOrigin): ImageTaskOrigin => {
  if (origin.kind === 'chat') {
    return { kind: 'chat', workspaceItemId: origin.workspaceItemId }
  }

  return {
    kind: 'workflow',
    workflowId: origin.workflowId,
    nodeId: origin.nodeId,
    runId: origin.runId,
  }
}

const toReferenceDescriptor = (reference: ResolvedImageReferenceInput): ImageReferenceDescriptor => ({
  source: reference.source,
  referenceId: reference.referenceId,
  name: reference.name,
  mimeType: reference.mimeType,
  size: reference.size,
  ...(reference.width !== undefined ? { width: reference.width } : {}),
  ...(reference.height !== undefined ? { height: reference.height } : {}),
})

const nonBlankBindingField = (value: unknown, field: string, maximum: number): string => {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) {
    throw new TypeError(`Image task runtime binding ${field} is invalid.`)
  }
  return value
}

export const copyImageTaskRuntimeBinding = (value: unknown): ImageTaskRuntimeBindingSnapshot | undefined => {
  if (value === undefined) return undefined
  if (!isRecord(value)) throw new TypeError('Image task runtime binding is invalid.')
  const keys = Object.keys(value)
  const expected = [
    'providerProfileId',
    'modelConfigId',
    'providerConnectionId',
    'adapterId',
    'contractVersion',
    'upstreamModel',
    'capabilityFingerprint',
  ]
  if (keys.length !== expected.length || !expected.every((key) => Object.hasOwn(value, key))) {
    throw new TypeError('Image task runtime binding is invalid.')
  }
  if (
    !isImageTaskRuntimeAdapterId(value.adapterId) ||
    value.contractVersion !== 1 ||
    typeof value.capabilityFingerprint !== 'string' ||
    !/^[a-f0-9]{64}$/u.test(value.capabilityFingerprint)
  ) {
    throw new TypeError('Image task runtime binding is invalid.')
  }
  return Object.freeze({
    providerProfileId: nonBlankBindingField(value.providerProfileId, 'providerProfileId', 256),
    modelConfigId: nonBlankBindingField(value.modelConfigId, 'modelConfigId', 256),
    providerConnectionId: nonBlankBindingField(value.providerConnectionId, 'providerConnectionId', 256),
    adapterId: value.adapterId,
    contractVersion: 1,
    upstreamModel: nonBlankBindingField(value.upstreamModel, 'upstreamModel', 512),
    capabilityFingerprint: value.capabilityFingerprint,
  })
}

export const createImageTask = (request: ResolvedImageProviderRequest, options: { taskId: string }): ImageTask => {
  if (typeof options?.taskId !== 'string' || options.taskId.trim().length === 0) {
    throw new TypeError('Image task ID must be a non-empty string.')
  }
  const now = new Date().toISOString()
  const references = request.referenceImages ?? []
  const isEdit = references.length > 0 || request.mask !== undefined
  const runtimeBinding = copyImageTaskRuntimeBinding(request.runtimeBinding)
  if (
    runtimeBinding &&
    (runtimeBinding.providerProfileId !== request.providerProfileId ||
      runtimeBinding.modelConfigId !== request.modelConfigId ||
      runtimeBinding.upstreamModel !== request.upstreamModel)
  ) {
    throw new TypeError('Image task runtime binding does not match the resolved request.')
  }
  const safeRequest: ImageTaskSafeRequest = {
    ...(request.advancedOptions?.videoInputReceipt ? {generationMode:'video_to_image' as const} : {}),
    ...(request.advancedOptions ? { advancedOptions: sanitizeImageAdvancedOptions(request.advancedOptions) } : {}),
      ...(request.parameterSelection ? { parameterSelection: { ...request.parameterSelection } } : {}),
    providerProfileId: request.providerProfileId,
    modelConfigId: request.modelConfigId,
    ...(runtimeBinding ? { runtimeBinding } : {}),
    upstreamModelSnapshot: request.upstreamModel,
    configurationFingerprint: request.configurationFingerprint,
    prompt: request.prompt,
    size: request.size,
    quality: request.quality,
    outputFormat: request.outputFormat,
    count: request.count,
    origin: copyOrigin(request.origin),
    ...(isEdit
      ? {
          editMode: request.editMode ?? (request.mask ? 'masked_edit' : 'reference'),
          ...(request.editSizeOverride !== undefined ? { editSizeOverride: request.editSizeOverride } : {}),
          referenceImageCount: references.length,
          referenceImageNames: references.map((reference) => reference.name),
          referenceImageTotalBytes: references.reduce((total, reference) => total + reference.size, 0),
          referenceImages: references.map(toReferenceDescriptor),
          ...(request.mask ? { mask: toReferenceDescriptor(request.mask) } : {}),
        }
      : {}),
  }

  return {
    id: options.taskId,
    type: isEdit ? 'image_edit' : 'image_generation',
    status: 'queued',
    request: safeRequest,
    createdAt: now,
    updatedAt: now,
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export const markImageTaskRunning = (task: ImageTask): ImageTask => {
  const now = new Date().toISOString()

  return {
    ...task,
    status: 'running',
    updatedAt: now,
    startedAt: task.startedAt ?? now,
  }
}

export const markImageTaskSucceeded = (task: ImageTask, result: ImageTaskResult): ImageTask => {
  const now = new Date().toISOString()
  const { error: _error, ...taskWithoutError } = task
  const safeResult: ImageTaskResult = {
    artifactIds: result.artifactIds.filter((artifactId) => typeof artifactId === 'string'),
    ...(typeof result.outputCount === 'number' ? { outputCount: result.outputCount } : {}),
    ...(typeof result.failedOutputCount === 'number' ? { failedOutputCount: result.failedOutputCount } : {}),
    ...(Array.isArray(result.warnings) ? { warnings: result.warnings.map(sanitizeImageTaskError) } : {}),
    ...(result.outputContractVersion === IMAGE_TASK_OUTPUT_CONTRACT_VERSION
      ? { outputContractVersion: IMAGE_TASK_OUTPUT_CONTRACT_VERSION }
      : {}),
  }

  return {
    ...taskWithoutError,
    status: 'succeeded',
    updatedAt: now,
    finishedAt: now,
    result: safeResult,
  }
}

export const markImageTaskFailed = (task: ImageTask, error: ImageTaskError): ImageTask => {
  const now = new Date().toISOString()

  return {
    ...task,
    status: 'failed',
    updatedAt: now,
    finishedAt: now,
    error: sanitizeImageTaskError(error),
  }
}

export const markImageTaskSubmissionUnknown = (task: ImageTask, error: ImageTaskError): ImageTask => {
  const now = new Date().toISOString()

  return {
    ...task,
    status: 'submission_unknown',
    updatedAt: now,
    finishedAt: now,
    error: sanitizeImageTaskError(error),
  }
}

export const markImageTaskCancelled = (task: ImageTask): ImageTask => {
  const now = new Date().toISOString()

  return {
    ...task,
    status: 'cancelled',
    updatedAt: now,
    finishedAt: now,
  }
}
