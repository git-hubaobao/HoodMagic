import type {
  ImagePromptTemplateType,
  PromptTemplateMediaKind,
  PromptTemplateMutationContext,
  VideoPromptTemplateType,
} from './promptTemplateTypes'

export type PromptTemplateRecord = Record<string, unknown>

export const record = (value: unknown): PromptTemplateRecord | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as PromptTemplateRecord) : undefined

export const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0

export const entityId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]+$/.test(value) && value.length <= 160

export const timestamp = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
  Number.isFinite(Date.parse(value))

export const display = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined

export const clone = <T>(value: T): T => structuredClone(value)

export const PROMPT_TEMPLATE_PREVIEW_ASSET_ID_MAX_LENGTH = 160

const localPreviewAssetId = /^[A-Za-z0-9_.-]+$/
const opaquePreviewAssetId = /^[A-Za-z][A-Za-z0-9_.-]*:[A-Za-z0-9][A-Za-z0-9_.:/-]*$/

const hasControlCharacter = (value: string): boolean => {
  for (const character of value) {
    const code = character.charCodeAt(0)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

export const isPromptTemplatePreviewAssetId = (value: unknown): value is string => {
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > PROMPT_TEMPLATE_PREVIEW_ASSET_ID_MAX_LENGTH ||
    value.trim() !== value
  )
    return false
  if (hasControlCharacter(value) || value.includes('..') || value.includes('\\')) return false
  if (
    /^(?:file|data|https?|hoodmagic-image):/i.test(value) ||
    /^[A-Za-z]:/.test(value) ||
    /:\/\//.test(value) ||
    value.startsWith('/')
  )
    return false
  return localPreviewAssetId.test(value) || opaquePreviewAssetId.test(value)
}

const imageTypes = new Set<ImagePromptTemplateType>(['text_to_image', 'reference_to_image', 'image_edit'])
const videoTypes = new Set<VideoPromptTemplateType>([
  'text_to_video',
  'first_frame_to_video',
  'first_last_frame_to_video',
  'reference_to_video',
])

export const validPromptTemplatePair = (media: unknown, type: unknown): media is PromptTemplateMediaKind =>
  media === 'image'
    ? imageTypes.has(type as ImagePromptTemplateType)
    : media === 'video' && videoTypes.has(type as VideoPromptTemplateType)

export const validPromptTemplateMutationContext = (context: unknown): context is PromptTemplateMutationContext => {
  const value = context as { now?: unknown; createId?: unknown } | null | undefined
  return Boolean(value && timestamp(value.now) && typeof value.createId === 'function')
}
