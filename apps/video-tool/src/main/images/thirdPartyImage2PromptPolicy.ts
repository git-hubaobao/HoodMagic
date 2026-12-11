import { inferImage2ResolutionTier, type ResolvedImageProviderRequest } from '@hoodmagic/image-core'
import { THIRD_PARTY_PROVIDER_ID } from '../media/registry/thirdPartyProviderContract'

type Image2PolicyBinding = Readonly<{
  providerDefinitionId?: string | undefined
  adapterId: string
  upstreamModel: string
  contractVersion: number
  mediaKind: string
}>

/** Main-only execution facts; never persisted as user prompt or exposed over IPC. */
export type ThirdPartyImage2PromptPolicy = Readonly<{
  id: 'original-prompt' | 'third-party-image2-visual-v2'
  operation: 'generation' | 'reference' | 'masked_edit'
  reason:
    | 'provider-identity-unknown'
    | 'provider-not-third-party'
    | 'model-contract-not-applicable'
    | 'selected-visual-parameters'
  aspectRatio?: string
  resolutionTier?: string
  size?: string
  quality?: ResolvedImageProviderRequest['quality']
}>

// Exact existing relay contracts only. Other image/video adapters retain their
// own native parameter mappings, regardless of the connection's provider label.
const promptMappedModels = new Set(['gpt-image-2', 'gpt-image-2.5-flare', 'gpt-image-2.5-sunburst'])

const reducedRatio = (value: string | undefined, separator: 'x' | ':'): string | undefined => {
  const parts = value?.split(separator)
  if (parts?.length !== 2 || !parts.every((part) => /^\d+$/u.test(part))) return undefined
  const [width, height] = parts.map(Number)
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || !width || !height) return undefined
  let a = width
  let b = height
  while (b) [a, b] = [b, a % b]
  return `${width / a}:${height / a}`
}

/** Call only after Main has admitted the binding and resolved the effective edit canvas. */
export const freezeThirdPartyImage2PromptPolicy = (
  binding: Image2PolicyBinding,
  request: ResolvedImageProviderRequest,
): ThirdPartyImage2PromptPolicy => {
  const operation =
    request.mask || request.editMode === 'masked_edit'
      ? 'masked_edit'
      : request.referenceImages?.length || request.editMode === 'reference'
        ? 'reference'
        : 'generation'
  const original = (reason: ThirdPartyImage2PromptPolicy['reason']): ThirdPartyImage2PromptPolicy =>
    Object.freeze({ id: 'original-prompt', operation, reason })
  if (!binding.providerDefinitionId) return original('provider-identity-unknown')
  if (binding.providerDefinitionId !== THIRD_PARTY_PROVIDER_ID) return original('provider-not-third-party')
  if (
    binding.mediaKind !== 'image' ||
    binding.adapterId !== 'openai.images' ||
    binding.contractVersion !== 1 ||
    !promptMappedModels.has(binding.upstreamModel) ||
    request.upstreamModel !== binding.upstreamModel
  ) {
    return original('model-contract-not-applicable')
  }
  // Mask preparation already freezes either the validated source canvas or an explicit override.
  // A regular reference image does not replace the user's selected output canvas.
  const effectiveSize = operation === 'masked_edit' ? request.editSizeOverride : request.size
  const aspectRatio =
    operation === 'masked_edit'
      ? reducedRatio(request.editSizeOverride, 'x')
      : request.parameterSelection
        ? reducedRatio(request.parameterSelection.aspectRatio, ':')
        : reducedRatio(request.size, 'x')
  // Smart has a catalog fallback pixel size, not a user-selected fixed canvas.
  // Masked edits instead use the admitted effective source/override canvas.
  const size =
    effectiveSize &&
    reducedRatio(effectiveSize, 'x') &&
    (operation === 'masked_edit' || request.parameterSelection?.aspectRatio !== 'smart')
      ? effectiveSize
      : undefined
  const resolutionTier =
    operation === 'masked_edit'
      ? size
        ? inferImage2ResolutionTier(size)
        : undefined
      : (request.parameterSelection?.resolutionTier ?? (size ? inferImage2ResolutionTier(size) : undefined))
  return Object.freeze({
    id: 'third-party-image2-visual-v2',
    operation,
    reason: 'selected-visual-parameters',
    ...(aspectRatio ? { aspectRatio } : {}),
    ...(size ? { size } : {}),
    ...(resolutionTier ? { resolutionTier } : {}),
    quality: request.quality,
  })
}

/** Compile once at the send boundary, always from the task's unchanged original prompt. */
export const compileThirdPartyImage2Prompt = (
  originalPrompt: string,
  policy: ThirdPartyImage2PromptPolicy | undefined,
): string => {
  if (policy?.id !== 'third-party-image2-visual-v2') return originalPrompt
  const square = policy.aspectRatio === '1:1' ? ' This means a square canvas.' : ''
  const constraints = [
    ...(policy.aspectRatio
      ? [
          `Aspect ratio constraint: the final image canvas must be a strict ${policy.aspectRatio} ratio.${square} Do not reinterpret this as a poster, portrait, landscape, social cover, or any other ratio.`,
        ]
      : []),
    ...(policy.resolutionTier ? [`Requested resolution tier: ${policy.resolutionTier.toUpperCase()}.`] : []),
    ...(policy.size ? [`Target canvas dimensions: ${policy.size} pixels.`] : []),
    ...(policy.quality
      ? [
          policy.quality === 'auto'
            ? 'Image quality: auto (choose the appropriate visual detail automatically).'
            : `Image quality: ${policy.quality}.`,
        ]
      : []),
  ]
  return `${originalPrompt}\n\nVisual generation constraints:\n${constraints.join('\n')}`
}
