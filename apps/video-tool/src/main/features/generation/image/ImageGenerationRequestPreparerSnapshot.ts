import { createHash } from 'node:crypto'

import type { JsonObject } from '@hoodmagic/generation-core'
import {
  sanitizeImageAdvancedOptions,
  type CreateImageTaskRequest,
  decodeImageGenerationCapabilities,
  decodeImageGenerationMode,
  type ImageArtifact,
  type ImageGenerationCapabilities,
  type ImageGenerationMode,
  type ImageTaskRuntimeBindingSnapshot,
  isImageTaskRuntimeAdapterId,
  validateImage2ProviderSize,
} from '@hoodmagic/image-core'
import {
  type CanonicalImageInvocationBinding,
  decodeCanonicalImageInvocationBinding,
} from './ImageInvocationBindingSnapshot'

export type DurableGeneratedImageArtifactBinding = Extract<
  CanonicalImageInvocationBinding,
  { kind: 'generation_artifact' }
>
export type DurableLegacyImageArtifactBinding = Extract<CanonicalImageInvocationBinding, { kind: 'legacy_artifact' }>
export type DurableImageAssetBinding = Extract<CanonicalImageInvocationBinding, { kind: 'asset' }>
export type DurableManagedImageInputBinding = Extract<CanonicalImageInvocationBinding, { kind: 'managed_input' }>

export type DurableImageArtifactBinding = CanonicalImageInvocationBinding

export type AuthoritativeImageAssetInput = Readonly<{
  id: string
  name: string
  assetType: 'Image'
  status: 'Active'
  contentIdentity: string
  contentHash: string
  mimeType?: 'image/png' | 'image/jpeg' | 'image/webp'
  sizeBytes?: number
  ownedArtifact?: ImageArtifact
  remoteUrl?: string
}>

export type CanonicalImageInput = Readonly<{
  prompt: string
  mode: ImageGenerationMode<DurableImageArtifactBinding>
}>

export type CanonicalImageConfiguration = Readonly<{
  advancedOptions?: CreateImageTaskRequest['advancedOptions']
  providerProfileId: string
  modelConfigId: string
  runtimeBinding?: ImageTaskRuntimeBindingSnapshot
  size: string
  quality: CreateImageTaskRequest['quality']
  outputFormat: CreateImageTaskRequest['outputFormat']
  count: number
  aspectRatio?: string
  resolutionTier?: '512px' | '1k' | '2k' | '4k'
  providerSize?: string
  editSizeOverride?: string
  capabilities: unknown
}>

export type MainImageExecutionConfiguration = ImageTaskRuntimeBindingSnapshot &
  Readonly<{ capabilities: ImageGenerationCapabilities }>

type MainImageExecutionConfigurationInput = Readonly<{
  providerProfileId: string
  modelConfigId: string
  providerConnectionId: string
  adapterId: string
  contractVersion: number
  upstreamModel: string
  capabilitySchemaId: string
  capabilityValues: Readonly<Record<string, unknown>>
}>

const canonicalizeCapabilityValue = (value: unknown): string => {
  if (value === null || typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) return `[${value.map(canonicalizeCapabilityValue).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as Record<string, unknown>)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalizeCapabilityValue((value as Record<string, unknown>)[key])}`)
      .join(',')}}`
  }
  throw new TypeError('Image capability values must be JSON-compatible.')
}

export const imageCapabilityFingerprint = (
  capabilitySchemaId: string,
  capabilityValues: Readonly<Record<string, unknown>>,
): string =>
  createHash('sha256')
    .update(canonicalizeCapabilityValue({ capabilitySchemaId, capabilityValues }), 'utf8')
    .digest('hex')

const imageModeCapabilityValues = (values: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> => {
  const canonicalKeys = ['text_to_image', 'image_to_image', 'edit', 'variation'] as const
  if (canonicalKeys.some((key) => Object.hasOwn(values, key))) {
    return Object.freeze(Object.fromEntries(canonicalKeys.map((key) => [key, values[key]])))
  }

  const legacyKeys = ['textToImage', 'referenceImage', 'maskedEdit'] as const
  return Object.freeze(Object.fromEntries(legacyKeys.map((key) => [key, values[key]])))
}

export const createMainImageExecutionConfiguration = (
  input: MainImageExecutionConfigurationInput,
): MainImageExecutionConfiguration => {
  if (!isImageTaskRuntimeAdapterId(input.adapterId) || input.contractVersion !== 1) {
    throw new TypeError('Image runtime binding adapter is unsupported.')
  }
  const decodedCapabilities = decodeImageGenerationCapabilities(
    input.adapterId === 'openai.images'
      ? imageModeCapabilityValues(input.capabilityValues)
      : Object.freeze({
          textToImage: input.capabilityValues.textToImage === true,
          referenceImage: (input.adapterId === 'google.gemini-images' || input.adapterId === 'google.gemini-interactions' || input.adapterId === 'volcengine.ark-images' || input.adapterId === 'minimax.images' || input.adapterId === 'bailian.images' || input.adapterId === 'kling.images' || input.adapterId === 'kling.image-expand' || input.adapterId === 'kling.subject-completion') && input.capabilityValues.referenceImage === true,
          maskedEdit: input.adapterId === 'bailian.images' && input.upstreamModel === 'wanx-x-painting' && input.capabilityValues.maskedEdit === true,
        }),
  )
  const capabilities = Object.freeze({...decodedCapabilities, ...(input.adapterId === 'google.gemini-interactions' && ['gemini-3.1-flash-image','gemini-3.1-flash-lite-image'].includes(input.upstreamModel) ? {video_to_image:true} : {})})
  const capabilityFingerprint = imageCapabilityFingerprint(input.capabilitySchemaId, input.capabilityValues)
  return Object.freeze({
    providerProfileId: input.providerProfileId,
    modelConfigId: input.modelConfigId,
    providerConnectionId: input.providerConnectionId,
    adapterId: input.adapterId,
    contractVersion: 1,
    upstreamModel: input.upstreamModel,
    capabilityFingerprint,
    capabilities,
  })
}

const recordValue = (value: unknown, path: string): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${path} must be an object.`)
  return value as Record<string, unknown>
}

const exactRecord = (
  value: unknown,
  required: readonly string[],
  optional: readonly string[],
  path: string,
): Record<string, unknown> => {
  const record = recordValue(value, path)
  const requiredKeys = new Set(required)
  const allowedKeys = new Set([...required, ...optional])
  for (const key of requiredKeys) {
    if (!Object.hasOwn(record, key)) throw new TypeError(`${path}.${key} is required.`)
  }
  for (const key of Object.keys(record)) {
    if (!allowedKeys.has(key)) throw new TypeError(`${path}.${key} is not supported.`)
  }
  return record
}

const nonBlankString = (value: unknown, path: string, maximum: number): string => {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(`${path} is required.`)
  if (value.length > maximum) throw new TypeError(`${path} exceeds ${maximum} characters.`)
  return value
}

export const decodeImagePreparationInput = (value: JsonObject, allowEmptyLayerPrompt = false): CanonicalImageInput => {
  const record = exactRecord(value, ['prompt', 'mode'], [], 'inputSnapshot')
  return Object.freeze({
    prompt: allowEmptyLayerPrompt && record.prompt === '' ? '' : nonBlankString(record.prompt, 'inputSnapshot.prompt', 100_000),
    mode: decodeImageGenerationMode(record.mode, (binding, path) =>
      decodeCanonicalImageInvocationBinding(binding, `inputSnapshot.mode${path.slice(1)}`),
    ),
  })
}

export const decodeImagePreparationConfiguration = (value: JsonObject): CanonicalImageConfiguration => {
  const record = exactRecord(
    value,
    ['providerProfileId', 'modelConfigId', 'size', 'quality', 'outputFormat', 'count', 'capabilities'],
    [
      'providerConnectionId',
      'adapterId',
      'contractVersion',
      'upstreamModel',
      'capabilityFingerprint',
      'aspectRatio',
      'resolutionTier',
      'providerSize',
      'editSizeOverride',
      'advancedOptions',
    ],
    'configurationSnapshot',
  )
  const quality = record.quality
  if (quality !== 'auto' && quality !== 'low' && quality !== 'medium' && quality !== 'high' && quality !== 'xhigh' && quality !== 'max') {
    throw new TypeError('configurationSnapshot.quality is invalid.')
  }
  const outputFormat = record.outputFormat
  if (outputFormat !== 'png' && outputFormat !== 'jpeg' && outputFormat !== 'webp') {
    throw new TypeError('configurationSnapshot.outputFormat is invalid.')
  }
  const count = record.count
  if (!Number.isSafeInteger(count) || (count as number) < 1 || (count as number) > 16) {
    throw new TypeError('configurationSnapshot.count must be an integer between 1 and 16.')
  }
  const editSizeOverride =
    record.editSizeOverride === undefined
      ? undefined
      : nonBlankString(record.editSizeOverride, 'configurationSnapshot.editSizeOverride', 64)
  const hasAspectRatio = Object.hasOwn(record, 'aspectRatio')
  const hasResolutionTier = Object.hasOwn(record, 'resolutionTier')
  const hasProviderSize = Object.hasOwn(record, 'providerSize')
  if (hasAspectRatio !== hasResolutionTier || hasAspectRatio !== hasProviderSize) {
    throw new TypeError('Canvas image sizing fields must be provided together.')
  }
  const aspectRatio = hasAspectRatio
    ? nonBlankString(record.aspectRatio, 'configurationSnapshot.aspectRatio', 16)
    : undefined
  const resolutionTier = hasResolutionTier ? record.resolutionTier : undefined
  const providerSize = hasProviderSize
    ? nonBlankString(record.providerSize, 'configurationSnapshot.providerSize', 64)
    : undefined
  const declaredAdapterId = record.adapterId
  const usesNativeImageSizing = declaredAdapterId === 'google.gemini-images' || declaredAdapterId === 'google.gemini-interactions' || declaredAdapterId === 'kling.images' || declaredAdapterId === 'kling.image-expand' || declaredAdapterId === 'kling.subject-completion' || declaredAdapterId === 'bailian.images' || declaredAdapterId === 'minimax.images' || declaredAdapterId === 'volcengine.ark-images'
  if (
    (aspectRatio !== undefined &&
      !['smart', '21:9', '16:9', '3:2', '4:3', '1:1', '3:4', '2:3', '9:16', '1:4', '1:8', '4:1', '4:5', '5:4', '8:1'].includes(aspectRatio)) ||
    (resolutionTier !== undefined && resolutionTier !== '512px' && resolutionTier !== '1k' && resolutionTier !== '2k' && resolutionTier !== '4k') ||
    (providerSize !== undefined &&
      (providerSize !== record.size || (!usesNativeImageSizing && !validateImage2ProviderSize(providerSize).ok)))
  ) {
    throw new TypeError('Canvas image sizing configuration is invalid.')
  }
  const runtimeBindingKeys = [
    'providerConnectionId',
    'adapterId',
    'contractVersion',
    'upstreamModel',
    'capabilityFingerprint',
  ] as const
  const hasRuntimeBinding = runtimeBindingKeys.some((key) => Object.hasOwn(record, key))
  const adapterId = record.adapterId
  const runtimeAdapterId = isImageTaskRuntimeAdapterId(adapterId) ? adapterId : undefined
  if (hasRuntimeBinding && !runtimeBindingKeys.every((key) => Object.hasOwn(record, key))) {
    throw new TypeError('configurationSnapshot image runtime binding is incomplete.')
  }
  if (
    hasRuntimeBinding &&
    (runtimeAdapterId === undefined ||
      record.contractVersion !== 1 ||
      typeof record.capabilityFingerprint !== 'string' ||
      !/^[a-f0-9]{64}$/u.test(record.capabilityFingerprint))
  ) {
    throw new TypeError('configurationSnapshot image runtime binding is invalid.')
  }
  const providerProfileId = nonBlankString(record.providerProfileId, 'configurationSnapshot.providerProfileId', 256)
  const modelConfigId = nonBlankString(record.modelConfigId, 'configurationSnapshot.modelConfigId', 256)
  const runtimeBinding =
    hasRuntimeBinding && runtimeAdapterId !== undefined
      ? Object.freeze({
          providerProfileId,
          modelConfigId,
          providerConnectionId: nonBlankString(
            record.providerConnectionId,
            'configurationSnapshot.providerConnectionId',
            256,
          ),
          adapterId: runtimeAdapterId,
          contractVersion: 1 as const,
          upstreamModel: nonBlankString(record.upstreamModel, 'configurationSnapshot.upstreamModel', 512),
          capabilityFingerprint: record.capabilityFingerprint as string,
        })
      : undefined
  return Object.freeze({
    providerProfileId,
    modelConfigId,
    ...(runtimeBinding ? { runtimeBinding } : {}),
    size: nonBlankString(record.size, 'configurationSnapshot.size', 64),
    quality,
    outputFormat,
    count: count as number,
    ...(aspectRatio === undefined ? {} : { aspectRatio }),
    ...(resolutionTier === undefined ? {} : { resolutionTier }),
    ...(providerSize === undefined ? {} : { providerSize }),
    ...(editSizeOverride === undefined ? {} : { editSizeOverride }),
    ...(record.advancedOptions === undefined ? {} : { advancedOptions: sanitizeImageAdvancedOptions(record.advancedOptions) }),
    capabilities: record.capabilities,
  })
}
