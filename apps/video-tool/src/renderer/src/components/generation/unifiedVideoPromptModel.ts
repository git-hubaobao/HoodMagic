import { encodeWorkflowMaterialMention, type VideoAnnotationMaterialProjection } from '@hoodmagic/video-core'
import {
  parseVideoPromptMaterialMentionSegments,
  type VideoPromptMaterialMentionCandidate,
} from '../workflow/videoPromptMaterialMentionModel'
import { formatAnnotationLabelTime, formatAnnotationTime } from './videoAnnotationModel'

export type UnifiedVideoPromptBinding = Readonly<{
  bindingId: string
  entryId: string
  frameId: string
  sourceRevision: string
  timestamp: number
}>

export type UnifiedVideoPromptSelection = Readonly<{ start: number; end: number }>
export type UnifiedVideoPromptSnapshot = Readonly<{
  value: string
  bindings: readonly UnifiedVideoPromptBinding[]
  materials: readonly VideoAnnotationMaterialProjection[]
  metadata: unknown
  selection: UnifiedVideoPromptSelection | undefined
}>
export type UnifiedVideoPromptChangeReason =
  | 'input'
  | 'insert'
  | 'remove'
  | 'transaction'
  | 'undo'
  | 'redo'
  | 'paste'
  | 'cut'

/** Owner snapshots are immutable plain data; equivalent memo/IPC clones are not editing operations. */
export const unifiedVideoPromptMetadataEqual = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) return true
  const stableFields = (_key: string, value: unknown): unknown => {
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      Object.getPrototypeOf(value) !== Object.prototype
    )
      return value
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
  }
  try {
    const serialized = JSON.stringify(left, stableFields)
    return serialized !== undefined && serialized === JSON.stringify(right, stableFields)
  } catch {
    return false
  }
}

export const unifiedVideoPromptBindingIds = (value: string): readonly string[] => [
  ...new Set(
    parseVideoPromptMaterialMentionSegments(value).flatMap((segment) =>
      segment.type === 'material' && segment.bindingId ? [segment.bindingId] : [],
    ),
  ),
]

export const removeUnifiedVideoPromptReference = (value: string, bindingId: string): string =>
  parseVideoPromptMaterialMentionSegments(value)
    .map((segment) => (segment.type === 'text' ? segment.text : segment.bindingId === bindingId ? '' : segment.marker))
    .join('')

/** Expand a partial DOM selection to whole immutable references, never to surrounding free text. */
export const unifiedVideoPromptAtomicSelection = (
  value: string,
  selection: UnifiedVideoPromptSelection,
): UnifiedVideoPromptSelection => {
  let start = Math.max(0, Math.min(value.length, selection.start))
  let end = Math.max(start, Math.min(value.length, selection.end))
  let offset = 0
  for (const segment of parseVideoPromptMaterialMentionSegments(value)) {
    const length = segment.type === 'text' ? segment.text.length : segment.marker.length
    if (segment.type === 'material') {
      if (start === end && start > offset && start < offset + length) start = end = offset + length
      else if (start < offset + length && end > offset) {
        start = Math.min(start, offset)
        end = Math.max(end, offset + length)
      }
    }
    offset += length
  }
  return { start, end }
}

export const unifiedVideoPromptLabel = (
  bindingId: string | undefined,
  bindings: readonly UnifiedVideoPromptBinding[],
  candidates: readonly VideoPromptMaterialMentionCandidate[],
  chinese: boolean,
): Readonly<{ text: string; title: string; entryId?: string }> => {
  const binding = bindings.find((item) => item.bindingId === bindingId)
  if (binding) {
    const precise = bindings.some(
      (item) =>
        item.bindingId !== binding.bindingId &&
        item.timestamp !== binding.timestamp &&
        formatAnnotationLabelTime(item.timestamp) === formatAnnotationLabelTime(binding.timestamp),
    )
    return {
      text: formatAnnotationLabelTime(binding.timestamp, precise),
      title: formatAnnotationTime(binding.timestamp),
      entryId: binding.entryId,
    }
  }
  const candidate = candidates.find((item) => item.bindingId === bindingId)
  if (!candidate)
    return {
      text: chinese ? '@素材' : '@Material',
      title: chinese ? '素材引用不可用' : 'Material reference unavailable',
    }
  const kind =
    candidate.mediaKind === 'image'
      ? chinese
        ? '图片'
        : 'Image'
      : candidate.mediaKind === 'video'
        ? chinese
          ? '视频'
          : 'Video'
        : chinese
          ? '音频'
          : 'Audio'
  return { text: `@${kind}${candidate.ordinal ?? 1} · ${candidate.name}`, title: candidate.name }
}

export const unifiedVideoPromptReadableText = (
  value: string,
  bindings: readonly UnifiedVideoPromptBinding[],
  candidates: readonly VideoPromptMaterialMentionCandidate[],
  chinese: boolean,
): string =>
  parseVideoPromptMaterialMentionSegments(value)
    .map((segment) =>
      segment.type === 'text'
        ? segment.text
        : unifiedVideoPromptLabel(segment.bindingId, bindings, candidates, chinese).text,
    )
    .join('')

/** Keep ordinary timestamps and @图片 text verbatim; reserved machine syntax cannot authenticate a paste. */
export const unifiedVideoPromptExternalText = (value: string): string =>
  value.replace(/\r\n?/gu, '\n').replaceAll('{{hoodmagic:', '{{hoodmagic:\u2060')

export const UNIFIED_VIDEO_PROMPT_CLIPBOARD_TYPE = 'application/x-hoodmagic-video-prompt+json'

export const encodeUnifiedVideoPromptClipboard = (
  value: string,
  scopeKey: string,
  bindings: readonly UnifiedVideoPromptBinding[],
): string =>
  JSON.stringify({
    version: 1,
    scopeKey,
    value,
    bindings: bindings.filter((binding) => unifiedVideoPromptBindingIds(value).includes(binding.bindingId)),
  })

export const decodeUnifiedVideoPromptClipboard = (
  payload: string,
  scopeKey: string,
  bindings: readonly UnifiedVideoPromptBinding[],
): string | undefined => {
  try {
    const decoded: unknown = JSON.parse(payload)
    if (
      !decoded ||
      typeof decoded !== 'object' ||
      !('version' in decoded) ||
      decoded.version !== 1 ||
      !('scopeKey' in decoded) ||
      decoded.scopeKey !== scopeKey ||
      !('value' in decoded) ||
      typeof decoded.value !== 'string' ||
      decoded.value.length > 20_000 ||
      !('bindings' in decoded) ||
      !Array.isArray(decoded.bindings)
    )
      return undefined
    const refs = unifiedVideoPromptBindingIds(decoded.value)
    for (const id of refs) {
      const actual = bindings.find((binding) => binding.bindingId === id)
      const copied: unknown = decoded.bindings.find((item: unknown) =>
        Boolean(item && typeof item === 'object' && 'bindingId' in item && item.bindingId === id),
      )
      if (
        !actual ||
        !copied ||
        typeof copied !== 'object' ||
        !('entryId' in copied) ||
        copied.entryId !== actual.entryId ||
        !('frameId' in copied) ||
        copied.frameId !== actual.frameId ||
        !('sourceRevision' in copied) ||
        copied.sourceRevision !== actual.sourceRevision ||
        !('timestamp' in copied) ||
        copied.timestamp !== actual.timestamp
      )
        return undefined
      // Also rejects malformed/noncanonical material markers and partial markers.
      if (!decoded.value.includes(encodeWorkflowMaterialMention(id))) return undefined
    }
    if (
      parseVideoPromptMaterialMentionSegments(decoded.value).some(
        (segment) => segment.type === 'material' && !segment.bindingId,
      )
    )
      return undefined
    return decoded.value
  } catch {
    return undefined
  }
}
