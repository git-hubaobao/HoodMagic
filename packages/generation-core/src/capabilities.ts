import type { MediaKind } from './domainTypes'
import { GenerationDomainError, generationInvariant } from './errors'

export type GenerationModelCapabilities = Readonly<{
  mediaKind: MediaKind
  asynchronous: boolean
  supportsCancellation: boolean
  supportsReconciliation: boolean
  supportsMultipleOutputs: boolean
  supportsIdempotencyKey: boolean
  maxOutputs: number
  acceptedInputMedia: readonly MediaKind[]
}>

export const validateGenerationCapabilities = (capabilities: GenerationModelCapabilities): void => {
  generationInvariant(
    Number.isSafeInteger(capabilities.maxOutputs) && capabilities.maxOutputs >= 1,
    'capability_mismatch',
    'Generation maxOutputs must be a positive safe integer.',
  )
  if (capabilities.asynchronous && !capabilities.supportsReconciliation) {
    throw new GenerationDomainError(
      'capability_mismatch',
      'An asynchronous generation model must support reconciliation.',
    )
  }
  if (!capabilities.supportsMultipleOutputs && capabilities.maxOutputs !== 1) {
    throw new GenerationDomainError('capability_mismatch', 'A single-output model must declare maxOutputs as 1.')
  }
}

export const assertGenerationMediaCapability = (
  capabilities: GenerationModelCapabilities,
  mediaKind: MediaKind,
): void => {
  validateGenerationCapabilities(capabilities)
  if (capabilities.mediaKind !== mediaKind) {
    throw new GenerationDomainError('capability_mismatch', `Executor cannot generate ${mediaKind}.`)
  }
}
