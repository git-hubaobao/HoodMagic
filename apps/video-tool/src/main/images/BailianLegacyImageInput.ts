import sharp from 'sharp'
import type { ResolvedImageReferenceInput } from '@hoodmagic/image-core'
import { fail } from './imageProviderService.errors'

/** Converts the app's alpha edit mask to Bailian's white edited region. No crop or resize is implicit. */
export async function prepareBailianLegacyReferences(
  model: string, references: readonly ResolvedImageReferenceInput[], mask?: ResolvedImageReferenceInput,
): Promise<readonly ResolvedImageReferenceInput[]> {
  if (references.length !== 1) return fail('image_reference_count_unsupported', 'This legacy operation requires exactly one input image.')
  const source = references[0]!
  const inpaint = model === 'wanx-x-painting'
  const width = source.width ?? 0, height = source.height ?? 0
  if (width < (inpaint ? 257 : 256) || height < (inpaint ? 257 : 256) || width > (inpaint ? 4095 : 2048) || height > (inpaint ? 4095 : 2048) || source.size > 10 * 1024 * 1024 || (inpaint && !['image/png','image/jpeg'].includes(source.mimeType))) return fail('image_reference_dimensions_unsupported', 'Legacy Bailian input exceeds its format, dimension or 10 MB limit.')
  if (!inpaint) {
    if (mask) return fail('image_adapter_parameter_unsupported', 'Sketch generation does not accept a mask.')
    return references
  }
  if (!mask || mask.width !== width || mask.height !== height) return fail('image_mask_dimensions_unsupported', 'An alpha edit mask matching the original image is required.')
  const bytes = mask.bytes instanceof Uint8Array ? mask.bytes : mask.bytes instanceof ArrayBuffer ? new Uint8Array(mask.bytes) : undefined
  if (!bytes) return fail('image_mask_resolution_mismatch', 'The edit mask is unavailable.')
  const metadata = await sharp(bytes).metadata()
  if (!metadata.hasAlpha) return fail('image_mask_resolution_mismatch', 'The app edit mask must include an alpha channel.')
  const nativeMask = await sharp(bytes).extractChannel('alpha').negate().threshold(127).png().toBuffer()
  if (nativeMask.length > 10 * 1024 * 1024) return fail('image_reference_dimensions_unsupported', 'Native mask exceeds 10 MB.')
  return [source, { ...mask, bytes: nativeMask, size: nativeMask.length, mimeType: 'image/png', name: 'bailian-edit-region.png' }]
}
