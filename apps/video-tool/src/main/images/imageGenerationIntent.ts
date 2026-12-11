import { geminiImageModelContract } from '@hoodmagic/image-core'
import { isSeedreamProOrFlash, seedreamSizesByTier } from '../media/registry/seedreamImageContract'
import {
  resolveImage2ProviderSize,
  type ResolvedImageProviderRequest,
  type ImageTaskRuntimeAdapterId,
} from '@hoodmagic/image-core'

const ratios = ['21:9', '16:9', '3:2', '4:3', '1:1', '3:4', '2:3', '9:16'] as const

/** Compiles only a Main-frozen request. Both stored and transmitted prompts remain unchanged. */
export const compileImageGenerationIntent = (
  request: ResolvedImageProviderRequest,
  adapterId: ImageTaskRuntimeAdapterId,
): { prompt: string; aspectRatio?: string; resolutionTier?: '512px' | '1k' | '2k' | '4k' } => {
  // Native semantic intent is authoritative. Pixels remain only a legacy snapshot projection.
  if ((adapterId === 'google.gemini-images' || adapterId === 'google.gemini-interactions') && request.parameterSelection) {
    return {
      prompt: request.prompt,
      ...(request.parameterSelection.aspectRatio !== 'smart' ? { aspectRatio: request.parameterSelection.aspectRatio } : {}),
      resolutionTier: request.parameterSelection.resolutionTier,
    }
  }
  const masked = request.editMode === 'masked_edit' || !!request.mask
  const size = masked ? request.editSizeOverride : request.size
  const dimensions = /^(\d+)x(\d+)$/u.exec(size ?? '')
  const width = Number(dimensions?.[1])
  const height = Number(dimensions?.[2])
  const ratioFromSize = ratios.find((ratio) => {
    const [w, h] = ratio.split(':').map(Number)
    return width > 0 && height > 0 && w !== undefined && h !== undefined && Math.abs(width / height - w / h) < 0.000001
  })
  const aspectRatio = masked
    ? ratioFromSize
    : request.parameterSelection?.aspectRatio === 'smart'
      ? String(adapterId).includes('gemini')
        ? ratioFromSize
        : undefined
      : (request.parameterSelection?.aspectRatio ?? ratioFromSize)
  const resolutionTier =
    request.parameterSelection?.resolutionTier ??
    (['2k', '4k'] as const).find((tier) => {
      if (!aspectRatio) return false
      const resolved = resolveImage2ProviderSize({ aspectRatio, resolutionTier: tier })
      return resolved.ok && resolved.value.providerSize === size
    })
  return {
    prompt: request.prompt,
    ...(aspectRatio ? { aspectRatio } : {}),
    ...(resolutionTier ? { resolutionTier } : {}),
  }
}

/** Shared Main preflight and submission compiler. Explicit tiers never downgrade. */
export const compileMainImageSizeIntent = (
  selection: { aspectRatio: string; resolutionTier: string },
  supportedSizes: readonly string[],
  adapterId: string,
  upstreamModel: string,
  defaults?: { defaultSize2k?: string; defaultSize4k?: string },
) => {
  const google = adapterId === 'google.gemini-images' || adapterId === 'google-gemini-images' || adapterId === 'google.gemini-interactions' || adapterId === 'google-gemini-interactions'
  const native = google ? geminiImageModelContract(upstreamModel, adapterId.includes('interactions') ? 'interactions' : 'generateContent') : undefined
  const ark = adapterId === 'volcengine.ark-images' || adapterId === 'volcengine-ark-images'
  const modelDefaultSize = selection.resolutionTier === '2k'
    ? (defaults?.defaultSize2k ?? (ark ? '2048x2048' : undefined))
    : (defaults?.defaultSize4k ?? (ark && !isSeedreamProOrFlash(upstreamModel) ? '4096x4096' : undefined))
  return resolveImage2ProviderSize({ ...selection, supportedSizes,
    ...(native ? { sizesByTier: native.sizesByTier, sizesByRatio: native.sizesByRatio } : {}),
    ...(ark ? { sizesByTier: seedreamSizesByTier(upstreamModel) } : {}),
    ...(modelDefaultSize ? { modelDefaultSize } : {}),
  })
}
