import { IMAGE_TASK_OUTPUT_CONTRACT_VERSION, type ImageTask, type ImageTaskSafeRequest } from '@hoodmagic/image-core'

export type ImageOutputDimensions = Readonly<{
  width: number
  height: number
}>

export type ImageOutputMode = 'generation' | 'reference' | 'masked_edit'

export type FixedImageOutputContract = Readonly<{
  kind: 'fixed'
  mode: ImageOutputMode
  expected: ImageOutputDimensions
}>

/**
 * A masked edit without editSizeOverride deliberately sends no size to the
 * provider. Its output remains subject to binary safety validation, but this
 * layer cannot invent a fixed output size that was never part of the request.
 */
export type ProviderDefinedImageOutputContract = Readonly<{
  kind: 'provider_defined'
  mode: 'masked_edit'
}>

/**
 * A succeeded V1 ImageTask is historical evidence, not a new provider
 * completion. Materialization must retain its recorded state and actual image
 * facts even if the task predates output-contract enforcement.
 */
export type HistoricalImageOutputContract = Readonly<{
  kind: 'historical'
  mode: ImageOutputMode
}>

export type ImageOutputContract = (
  | FixedImageOutputContract
  | Readonly<{ kind: 'native_ratio_tier'; mode: ImageOutputMode; aspectRatio?: string; resolutionTier?: '512px' | '1k' | '2k' | '4k' }>
  | ProviderDefinedImageOutputContract
  | HistoricalImageOutputContract
) & { expectedFormat?: 'png' | 'jpeg' | 'webp' }

export type ImageOutputSizeMismatch = Readonly<{
  expected: ImageOutputDimensions
  actual: ImageOutputDimensions
}>

export class ImageOutputContractError extends Error {
  constructor(readonly code: 'image_output_contract_invalid') {
    super(code)
    this.name = 'ImageOutputContractError'
  }
}

const fixedSizePattern = /^([1-9]\d{0,8})x([1-9]\d{0,8})$/u

const freezeDimensions = (width: number, height: number): ImageOutputDimensions => Object.freeze({ width, height })

const parseFixedSize = (value: string): ImageOutputDimensions => {
  const match = fixedSizePattern.exec(value)
  if (!match) throw new ImageOutputContractError('image_output_contract_invalid')
  const width = Number(match[1])
  const height = Number(match[2])
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
    throw new ImageOutputContractError('image_output_contract_invalid')
  }
  return freezeDimensions(width, height)
}

const resolveMode = (request: ImageTaskSafeRequest): ImageOutputMode => {
  if (request.editMode === 'masked_edit' || request.mask !== undefined) return 'masked_edit'
  if (
    request.editMode === 'reference' ||
    request.referenceImageCount !== undefined ||
    (request.referenceImages?.length ?? 0) > 0
  ) {
    return 'reference'
  }
  return 'generation'
}

const freezePendingImageOutputContract = (request: ImageTaskSafeRequest): ImageOutputContract => {
  const mode = resolveMode(request)
  if (request.runtimeBinding?.adapterId === 'volcengine.ark-images' && request.advancedOptions?.layerDecomposition) return Object.freeze({ kind: 'native_ratio_tier', mode })
  // Gemini accepts ratio and a resolution tier, not the UI's OpenAI pixel mapping.
  // Keep the native intent and actual decoded pixels without inventing a fixed-size promise.
  if ((request.runtimeBinding?.adapterId === 'google.gemini-images' || request.runtimeBinding?.adapterId === 'google.gemini-interactions' || request.runtimeBinding?.adapterId === 'kling.images' || request.runtimeBinding?.adapterId === 'kling.image-expand' || request.runtimeBinding?.adapterId === 'kling.subject-completion')) {
    return Object.freeze({
      kind: 'native_ratio_tier',
      mode,
      ...request.parameterSelection,
    })
  }
  if (mode === 'masked_edit' && request.editSizeOverride === undefined) {
    return Object.freeze({ kind: 'provider_defined', mode })
  }
  const size = mode === 'masked_edit' ? request.editSizeOverride : request.size
  if (size === undefined) throw new ImageOutputContractError('image_output_contract_invalid')
  return Object.freeze({
    kind: 'fixed',
    mode,
    expected: parseFixedSize(size),
  })
}

/**
 * The persisted ImageTask request is the Main-created run snapshot. This
 * entry point is only for a task that is still being completed. It prevents
 * later node/configuration changes from changing the accepted output
 * dimensions before Main commits a new successful result.
 */
export const freezeImageOutputContractForPersistence = (task: Pick<ImageTask, 'request'>): ImageOutputContract =>
  freezePendingImageOutputContract(task.request)

/**
 * Canvas materialization is a read path. A result that is already succeeded
 * may predate this repair, so it must retain the originally persisted success
 * state and actual dimensions. New results preserve requested intent through
 * `freezeImageOutputContractForPersistence` before they can reach succeeded.
 */
export const freezeImageOutputContract = (
  task: Pick<ImageTask, 'request' | 'result'> & Readonly<{ status?: ImageTask['status'] }>,
): ImageOutputContract => {
  const mode = resolveMode(task.request)
  if (task.status === 'succeeded' && task.result?.outputContractVersion !== IMAGE_TASK_OUTPUT_CONTRACT_VERSION) {
    return Object.freeze({ kind: 'historical', mode })
  }
  return freezePendingImageOutputContract(task.request)
}

export const validateImageOutputContract = (
  contract: ImageOutputContract | undefined,
  actual: ImageOutputDimensions,
): ImageOutputSizeMismatch | undefined => {
  if (!contract || contract.kind !== 'fixed') return undefined
  if (contract.expected.width === actual.width && contract.expected.height === actual.height) {
    return undefined
  }
  return Object.freeze({
    expected: freezeDimensions(contract.expected.width, contract.expected.height),
    actual: freezeDimensions(actual.width, actual.height),
  })
}

/** Request conformance is advisory; only binary safety decides whether bytes can be saved. */
export const imageOutputWarnings = (
  contract: ImageOutputContract,
  actual: { width?: number; height?: number; mimeType: string },
  outputIndex: number,
): import('@hoodmagic/image-core').ImageTaskError[] => {
  const warnings: import('@hoodmagic/image-core').ImageTaskError[] = []
  const mismatch =
    actual.width && actual.height
      ? validateImageOutputContract(contract, { width: actual.width, height: actual.height })
      : undefined
  if (mismatch)
    warnings.push({
      code: 'image_output_size_mismatch',
      message: 'Image saved with dimensions different from the request.',
      outputIndex,
      outputSize: {
        expectedWidth: mismatch.expected.width,
        expectedHeight: mismatch.expected.height,
        actualWidth: mismatch.actual.width,
        actualHeight: mismatch.actual.height,
      },
    })
  const actualFormat = actual.mimeType.replace('image/', '')
  if (
    contract.expectedFormat &&
    actualFormat !== contract.expectedFormat &&
    (actualFormat === 'png' || actualFormat === 'jpeg' || actualFormat === 'webp')
  )
    warnings.push({
      code: 'image_output_format_mismatch',
      message: 'Image saved in the actual returned format.',
      outputIndex,
      outputFormat: { expected: contract.expectedFormat, actual: actualFormat },
    })
  return warnings
}
