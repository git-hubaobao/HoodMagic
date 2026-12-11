import { sanitizeImageAdvancedOptions, type ImageAdvancedOptions } from '@hoodmagic/image-core'
import type { StagedImageReferencePublicDto } from '@hoodmagic/image-core'
import type { VideoContentRole } from '@hoodmagic/video-core'

/** Editable intent and managed identities only. URLs and file paths are resolved by Main. */
export type ChatComposerDraft = {
  videoPrompt: string
  videoReferences: { assetId: string; selectionId?: string; role: VideoContentRole }[]
  imagePrompt: string
  image: {
    advancedOptions?: ImageAdvancedOptions
    modelConfigId: string
    providerProfileId: string
    size: string
    aspectRatio: 'smart' | '21:9' | '16:9' | '3:2' | '4:3' | '1:1' | '3:4' | '2:3' | '9:16' | '1:4' | '1:8' | '4:1' | '4:5' | '5:4' | '8:1'
    resolutionTier: '512px' | '1k' | '2k' | '4k'
    explicitPixels: boolean
    quality: 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
    outputFormat: 'png' | 'jpeg' | 'webp'
    count: number
    references: StagedImageReferencePublicDto[]
  }
}
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown, max = 256): value is string => typeof value === 'string' && value.length <= max
export function sanitizeChatComposerDraft(value: unknown): ChatComposerDraft | undefined {
  if (!record(value) || !text(value.videoPrompt, 100_000) || !text(value.imagePrompt, 100_000) || !record(value.image))
    return undefined
  const image = value.image
  if (
    !text(image.modelConfigId) ||
    !text(image.providerProfileId) ||
    !text(image.size, 64) ||
    !['smart', '21:9', '16:9', '3:2', '4:3', '1:1', '3:4', '2:3', '9:16', '1:4', '1:8', '4:1', '4:5', '5:4', '8:1'].includes(String(image.aspectRatio)) ||
    !['512px', '1k', '2k', '4k'].includes(String(image.resolutionTier)) ||
    !['auto', 'low', 'medium', 'high', 'xhigh', 'max'].includes(String(image.quality)) ||
    !['png', 'jpeg', 'webp'].includes(String(image.outputFormat)) ||
    !Number.isInteger(image.count) ||
    Number(image.count) < 1 ||
    Number(image.count) > 100
  )
    return undefined
  let advancedOptions: ImageAdvancedOptions | undefined
  try { if (image.advancedOptions !== undefined) advancedOptions = sanitizeImageAdvancedOptions(image.advancedOptions) } catch { return undefined }
  const references: StagedImageReferencePublicDto[] = []
  if (Array.isArray(image.references))
    for (const ref of image.references.slice(0, 100)) {
      if (
        !record(ref) ||
        ref.source !== 'staged_file' ||
        !text(ref.referenceId) ||
        !text(ref.name, 1024) ||
        !['image/png', 'image/jpeg', 'image/webp'].includes(String(ref.mimeType)) ||
        !text(ref.expiresAt, 64) ||
        !Number.isFinite(Date.parse(ref.expiresAt)) ||
        ![ref.size, ref.width, ref.height].every((n) => typeof n === 'number' && Number.isFinite(n) && n > 0)
      )
        continue
      references.push({
        ...(ref.retention === 'chat_draft' ? { retention: 'chat_draft' as const } : {}),
        source: 'staged_file',
        referenceId: ref.referenceId,
        name: ref.name,
        mimeType: ref.mimeType as StagedImageReferencePublicDto['mimeType'],
        size: Number(ref.size),
        width: Number(ref.width),
        height: Number(ref.height),
        expiresAt: ref.expiresAt,
      })
    }
  return {
    videoPrompt: value.videoPrompt,
    imagePrompt: value.imagePrompt,
    videoReferences: Array.isArray(value.videoReferences)
      ? value.videoReferences
          .slice(0, 100)
          .flatMap((ref) =>
            record(ref) &&
            text(ref.assetId) &&
            ['first_frame', 'last_frame', 'reference_image', 'reference_video', 'reference_audio'].includes(
              String(ref.role),
            )
              ? [{
                  assetId: ref.assetId,
                  ...(text(ref.selectionId) && ref.selectionId.trim() ? { selectionId: ref.selectionId } : {}),
                  role: ref.role as VideoContentRole,
                }]
              : [],
          )
      : [],
    image: {
      ...(advancedOptions ? { advancedOptions } : {}),
      modelConfigId: image.modelConfigId,
      providerProfileId: image.providerProfileId,
      size: image.size,
      aspectRatio: image.aspectRatio as ChatComposerDraft['image']['aspectRatio'],
      resolutionTier: image.resolutionTier as ChatComposerDraft['image']['resolutionTier'],
      explicitPixels: image.explicitPixels === true,
      quality: image.quality as ChatComposerDraft['image']['quality'],
      outputFormat: image.outputFormat as ChatComposerDraft['image']['outputFormat'],
      count: Number(image.count),
      references,
    },
  }
}
