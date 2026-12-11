export const WORKFLOW_ASSET_MENTION_PREFIX = '{{hoodmagic:asset:'
export const WORKFLOW_MATERIAL_MENTION_PREFIX = '{{hoodmagic:material-ref:'

const WORKFLOW_ASSET_MENTION_SUFFIX = '}}'
const MAX_WORKFLOW_ASSET_ID_LENGTH = 256
const MAX_WORKFLOW_ASSET_MENTION_BODY_LENGTH = 4_096
const MAX_WORKFLOW_MATERIAL_BINDING_ID_LENGTH = 256
const MAX_WORKFLOW_MATERIAL_MENTION_BODY_LENGTH = 4_096

import type { AssetType } from './shared/types/assets'

export type WorkflowAssetMentionErrorCode =
  | 'invalid_asset_mention'
  | 'unbound_asset_mention'
  | 'duplicate_asset_reference'
  | 'inactive_asset_reference'
  | 'incompatible_handles'
  | 'invalid_reference_order'
  | 'too_many_reference_images'
  | 'too_many_reference_videos'
  | 'too_many_reference_audios'
  | 'audio_requires_visual_reference'
  | 'reference_url_required'

export class WorkflowAssetMentionError extends Error {
  constructor(
    readonly code: WorkflowAssetMentionErrorCode,
    readonly assetId?: string,
  ) {
    super(assetId ? `${code}: ${assetId}` : code)
    this.name = 'WorkflowAssetMentionError'
  }
}

export type WorkflowMaterialMentionErrorCode =
  | 'material_mention_invalid'
  | 'material_mention_unbound'
  | 'material_mention_cross_target'
  | 'material_mention_media_mismatch'
  | 'material_mention_model_unsupported'

/**
 * A typed error for persisted Canvas material mentions. The error does not
 * carry user-facing material metadata: callers may safely project its code to
 * UI diagnostics without leaking a display name, URL, or content hash.
 */
export class WorkflowMaterialMentionError extends Error {
  constructor(
    readonly code: WorkflowMaterialMentionErrorCode,
    readonly bindingId?: string,
  ) {
    super(bindingId ? `${code}: ${bindingId}` : code)
    this.name = 'WorkflowMaterialMentionError'
  }
}

export type WorkflowPromptSegment = { type: 'text'; text: string } | { type: 'asset'; assetId: string; marker: string }

export type WorkflowMaterialMentionSegment =
  | Readonly<{ type: 'text'; text: string }>
  | Readonly<{ type: 'material'; bindingId: string; marker: string }>

/**
 * `ordered_audio_mentions` is provider-neutral. It removes durable binding
 * markers from the prompt while preserving their resolved identity/order in
 * the snapshot; the selected audio adapter owns provider prompt syntax.
 */
export type PromptMaterialMentionDialect =
  | 'bailian_material'
  | 'seedance_at_material'
  | 'generic_reference_label'
  | 'ordered_audio_mentions'
  | 'unsupported'

export type WorkflowMaterialMentionBindingMode = 'follow_active' | 'pinned' | 'direct'

/**
 * Main-only material facts used to resolve a persisted binding marker. The
 * marker itself contains only `bindingId`; the identity facts are copied into
 * the immutable run snapshot only after successful resolution.
 */
export type WorkflowMaterialMentionReference = Readonly<{
  bindingId: string
  mediaKind: 'image' | 'video' | 'audio'
  order: number
  sourceNodeId: string
  contentIdentity: string
  contentHash: string
  bindingMode: WorkflowMaterialMentionBindingMode
  /** Exact legacy asset identity, never derived from a displayed material name. */
  legacyAssetId?: string
}>

export type GenerationPromptMaterialMentionSnapshot = Readonly<{
  bindingId: string
  mediaKind: 'image' | 'video' | 'audio'
  ordinal: number
  sourceNodeId: string
  contentIdentity: string
  contentHash: string
  bindingMode: WorkflowMaterialMentionBindingMode
}>

export type CompileWorkflowMaterialMentionsInput = Readonly<{
  text: string
  dialect: PromptMaterialMentionDialect
  references: readonly WorkflowMaterialMentionReference[]
  /** Audio markers must never fall back to legacy asset-id markers. */
  allowLegacyAssetMarkers?: boolean
  /**
   * Bindings that exist in the graph but are not owned by the current video
   * target. Supplying this lets Main distinguish an accidental cross-target
   * marker from a deleted/unbound marker without trusting the renderer.
   */
  knownBindingIds?: readonly string[]
  /** Verified annotation identities remain serialized until final image transport ordinals exist. */
  preservedAnnotationBindingIds?: readonly string[]
}>

export type CompileWorkflowMaterialMentionsResult = Readonly<{
  text: string
  /** Each mentioned binding once, in first appearance order in the prompt. */
  mentionedBindingIds: readonly string[]
  /** Each mentioned material once, in canonical reference order. */
  mentions: readonly GenerationPromptMaterialMentionSnapshot[]
}>

const normalizeWorkflowAssetId = (assetId: string): string => {
  const normalized = assetId.trim()
  if (!normalized || normalized.length > MAX_WORKFLOW_ASSET_ID_LENGTH) {
    throw new WorkflowAssetMentionError('invalid_asset_mention', assetId)
  }
  return normalized
}

const normalizeWorkflowMaterialBindingId = (bindingId: string): string => {
  const normalized = bindingId.trim()
  const separator = normalized.indexOf(':')
  const scope = separator === -1 ? '' : normalized.slice(0, separator)
  const identifier = separator === -1 ? '' : normalized.slice(separator + 1)
  if (
    normalized !== bindingId ||
    !normalized ||
    normalized.length > MAX_WORKFLOW_MATERIAL_BINDING_ID_LENGTH ||
    (((scope !== 'edge' && scope !== 'direct') || !identifier) && !/^annotation-[\w-]{1,100}$/u.test(normalized)) ||
    /[\p{Cc}\s]/u.test(normalized) ||
    normalized.includes('://') ||
    normalized.includes('{{') ||
    normalized.includes('}}')
  ) {
    throw new WorkflowMaterialMentionError('material_mention_invalid', bindingId)
  }
  return normalized
}

export const isWorkflowMaterialMentionBindingId = (value: unknown): value is string => {
  if (typeof value !== 'string') return false
  try {
    return normalizeWorkflowMaterialBindingId(value) === value
  } catch {
    return false
  }
}

const encodeWorkflowMaterialBindingId = (bindingId: string): string => {
  try {
    const encoded = encodeURIComponent(bindingId)
    if (encoded.length > MAX_WORKFLOW_MATERIAL_MENTION_BODY_LENGTH) {
      throw new WorkflowMaterialMentionError('material_mention_invalid', bindingId)
    }
    return encoded
  } catch (error) {
    if (error instanceof WorkflowMaterialMentionError) throw error
    throw new WorkflowMaterialMentionError('material_mention_invalid', bindingId)
  }
}

export const encodeWorkflowMaterialMention = (bindingId: string): string => {
  const normalized = normalizeWorkflowMaterialBindingId(bindingId)
  return `${WORKFLOW_MATERIAL_MENTION_PREFIX}${encodeWorkflowMaterialBindingId(normalized)}${WORKFLOW_ASSET_MENTION_SUFFIX}`
}

/**
 * Parses only current material-ref markers. The legacy asset marker parser is
 * intentionally retained separately so callers can migrate it only after
 * resolving a unique current-target reference binding.
 */
export const parseWorkflowMaterialMentions = (text: string): WorkflowMaterialMentionSegment[] => {
  if (typeof text !== 'string') throw new WorkflowMaterialMentionError('material_mention_invalid')
  const segments: WorkflowMaterialMentionSegment[] = []
  let cursor = 0

  while (cursor < text.length) {
    const markerStart = text.indexOf(WORKFLOW_MATERIAL_MENTION_PREFIX, cursor)
    const malformedMarkerStart = text.indexOf('{{hoodmagic:material-ref', cursor)
    if (markerStart === -1) {
      if (malformedMarkerStart !== -1) throw new WorkflowMaterialMentionError('material_mention_invalid')
      segments.push({ type: 'text', text: text.slice(cursor) })
      break
    }
    if (malformedMarkerStart !== -1 && malformedMarkerStart < markerStart) {
      throw new WorkflowMaterialMentionError('material_mention_invalid')
    }
    if (markerStart > cursor) segments.push({ type: 'text', text: text.slice(cursor, markerStart) })

    const bodyStart = markerStart + WORKFLOW_MATERIAL_MENTION_PREFIX.length
    const markerEnd = text.indexOf(WORKFLOW_ASSET_MENTION_SUFFIX, bodyStart)
    // Reject any HoodMagic marker injection rather than treating it as prompt
    // text embedded in the material binding body.
    const nestedMarkerStart = text.indexOf('{{hoodmagic:', bodyStart)
    if (
      markerEnd === -1 ||
      (nestedMarkerStart !== -1 && nestedMarkerStart < markerEnd) ||
      markerEnd - bodyStart > MAX_WORKFLOW_MATERIAL_MENTION_BODY_LENGTH
    ) {
      throw new WorkflowMaterialMentionError('material_mention_invalid')
    }

    const encodedBindingId = text.slice(bodyStart, markerEnd)
    let decodedBindingId: string
    try {
      decodedBindingId = decodeURIComponent(encodedBindingId)
    } catch {
      throw new WorkflowMaterialMentionError('material_mention_invalid')
    }
    const bindingId = normalizeWorkflowMaterialBindingId(decodedBindingId)
    if (encodedBindingId !== encodeWorkflowMaterialBindingId(bindingId)) {
      throw new WorkflowMaterialMentionError('material_mention_invalid', bindingId)
    }
    const marker = text.slice(markerStart, markerEnd + WORKFLOW_ASSET_MENTION_SUFFIX.length)
    segments.push({ type: 'material', bindingId, marker })
    cursor = markerEnd + WORKFLOW_ASSET_MENTION_SUFFIX.length
  }
  return segments
}

const encodeWorkflowAssetId = (assetId: string): string => {
  try {
    const encoded = encodeURIComponent(assetId)
    if (encoded.length > MAX_WORKFLOW_ASSET_MENTION_BODY_LENGTH) {
      throw new WorkflowAssetMentionError('invalid_asset_mention', assetId)
    }
    return encoded
  } catch (error) {
    if (error instanceof WorkflowAssetMentionError) {
      throw error
    }
    throw new WorkflowAssetMentionError('invalid_asset_mention', assetId)
  }
}

export const encodeWorkflowAssetMention = (assetId: string): string => {
  const normalized = normalizeWorkflowAssetId(assetId)
  const encoded = encodeWorkflowAssetId(normalized)
  return `${WORKFLOW_ASSET_MENTION_PREFIX}${encoded}${WORKFLOW_ASSET_MENTION_SUFFIX}`
}

export const parseWorkflowPromptMentions = (text: string): WorkflowPromptSegment[] => {
  const segments: WorkflowPromptSegment[] = []
  let cursor = 0

  while (cursor < text.length) {
    const markerStart = text.indexOf(WORKFLOW_ASSET_MENTION_PREFIX, cursor)
    if (markerStart === -1) {
      segments.push({ type: 'text', text: text.slice(cursor) })
      break
    }

    if (markerStart > cursor) {
      segments.push({ type: 'text', text: text.slice(cursor, markerStart) })
    }

    const bodyStart = markerStart + WORKFLOW_ASSET_MENTION_PREFIX.length
    const markerEnd = text.indexOf(WORKFLOW_ASSET_MENTION_SUFFIX, bodyStart)
    const nestedMarkerStart = text.indexOf(WORKFLOW_ASSET_MENTION_PREFIX, bodyStart)
    if (
      markerEnd === -1 ||
      (nestedMarkerStart !== -1 && nestedMarkerStart < markerEnd) ||
      markerEnd - bodyStart > MAX_WORKFLOW_ASSET_MENTION_BODY_LENGTH
    ) {
      throw new WorkflowAssetMentionError('invalid_asset_mention')
    }

    const encodedAssetId = text.slice(bodyStart, markerEnd)
    let decodedAssetId: string
    try {
      decodedAssetId = decodeURIComponent(encodedAssetId)
    } catch {
      throw new WorkflowAssetMentionError('invalid_asset_mention')
    }

    const assetId = normalizeWorkflowAssetId(decodedAssetId)
    if (encodedAssetId !== encodeWorkflowAssetId(assetId)) {
      throw new WorkflowAssetMentionError('invalid_asset_mention')
    }
    const marker = text.slice(markerStart, markerEnd + WORKFLOW_ASSET_MENTION_SUFFIX.length)
    segments.push({ type: 'asset', assetId, marker })
    cursor = markerEnd + WORKFLOW_ASSET_MENTION_SUFFIX.length
  }

  return segments
}

export const compileWorkflowPromptMentions = (
  text: string,
  references: readonly { assetId: string; order: number; mediaType?: AssetType }[],
): { text: string; mentionedAssetIds: string[] } => {
  const ordinal = new Map(
    references.map((reference) => [
      reference.assetId,
      {
        mediaType: reference.mediaType ?? 'Image',
        ordinal: reference.order + 1,
      },
    ]),
  )
  const mentionedAssetIds: string[] = []
  const compiled = parseWorkflowPromptMentions(text)
    .map((segment) => {
      if (segment.type === 'text') {
        return segment.text
      }
      const reference = ordinal.get(segment.assetId)
      if (!reference) {
        throw new WorkflowAssetMentionError('unbound_asset_mention', segment.assetId)
      }
      mentionedAssetIds.push(segment.assetId)
      const label = reference.mediaType === 'Image' ? 'image' : reference.mediaType === 'Video' ? 'video' : 'audio'
      return `Reference ${label} ${reference.ordinal}`
    })
    .join('')

  return { text: compiled, mentionedAssetIds }
}

const MATERIAL_KINDS = new Set<WorkflowMaterialMentionReference['mediaKind']>(['image', 'video', 'audio'])
const MATERIAL_BINDING_MODES = new Set<WorkflowMaterialMentionBindingMode>(['follow_active', 'pinned', 'direct'])

const normalizeMaterialReference = (reference: WorkflowMaterialMentionReference): WorkflowMaterialMentionReference => {
  const bindingId = normalizeWorkflowMaterialBindingId(reference.bindingId)
  if (
    !MATERIAL_KINDS.has(reference.mediaKind) ||
    !Number.isSafeInteger(reference.order) ||
    reference.order < 0 ||
    typeof reference.sourceNodeId !== 'string' ||
    !reference.sourceNodeId.trim() ||
    reference.sourceNodeId.length > MAX_WORKFLOW_MATERIAL_BINDING_ID_LENGTH ||
    typeof reference.contentHash !== 'string' ||
    !/^[a-f0-9]{64}$/u.test(reference.contentHash) ||
    reference.contentIdentity !== `sha256:${reference.contentHash}` ||
    !MATERIAL_BINDING_MODES.has(reference.bindingMode) ||
    (bindingId.startsWith('direct:') ? reference.bindingMode !== 'direct' : reference.bindingMode === 'direct')
  ) {
    throw new WorkflowMaterialMentionError('material_mention_media_mismatch', bindingId)
  }
  if (reference.legacyAssetId !== undefined) normalizeWorkflowAssetId(reference.legacyAssetId)
  return Object.freeze({ ...reference, bindingId })
}

const materialMentionToken = (
  dialect: Exclude<PromptMaterialMentionDialect, 'unsupported'>,
  mediaKind: WorkflowMaterialMentionReference['mediaKind'],
  ordinal: number,
): string => {
  if (dialect === 'ordered_audio_mentions') return ''
  if (dialect === 'bailian_material')
    return `${mediaKind === 'image' ? '图' : mediaKind === 'video' ? '视频' : '音频'}${ordinal}`
  if (dialect === 'seedance_at_material') {
    const name = mediaKind === 'image' ? '图片' : mediaKind === 'video' ? '视频' : '音频'
    return `@${name}${ordinal}`
  }
  return `Reference ${mediaKind} ${ordinal}`
}

const materialMentionSnapshot = (
  reference: WorkflowMaterialMentionReference,
  ordinal: number,
): GenerationPromptMaterialMentionSnapshot =>
  Object.freeze({
    bindingId: reference.bindingId,
    mediaKind: reference.mediaKind,
    ordinal,
    sourceNodeId: reference.sourceNodeId,
    contentIdentity: reference.contentIdentity,
    contentHash: reference.contentHash,
    bindingMode: reference.bindingMode,
  })

/**
 * Compiles persistent material markers into a provider dialect at the Main
 * boundary. It never parses a material name or transport URL. A legacy asset
 * marker is accepted only when exactly one current-target reference advertises
 * that exact asset identity; ambiguity is intentionally a hard error.
 */
export const compileWorkflowMaterialMentions = (
  input: CompileWorkflowMaterialMentionsInput,
): CompileWorkflowMaterialMentionsResult => {
  if (!input || typeof input.text !== 'string') throw new WorkflowMaterialMentionError('material_mention_invalid')

  const references = input.references.map(normalizeMaterialReference)
  const referencesByBinding = new Map<string, WorkflowMaterialMentionReference>()
  for (const reference of references) {
    if (referencesByBinding.has(reference.bindingId)) {
      throw new WorkflowMaterialMentionError('material_mention_invalid', reference.bindingId)
    }
    referencesByBinding.set(reference.bindingId, reference)
  }
  const knownBindingIds = new Set(
    (input.knownBindingIds ?? []).map((bindingId) => normalizeWorkflowMaterialBindingId(bindingId)),
  )
  const preserved = new Set(
    (input.preservedAnnotationBindingIds ?? []).map((id) => {
      if (!/^annotation-[\w-]{1,100}$/u.test(id)) throw new WorkflowMaterialMentionError('material_mention_invalid', id)
      return id
    }),
  )
  const orderedReferences = [...references].sort(
    (left, right) => left.order - right.order || left.bindingId.localeCompare(right.bindingId),
  )
  const ordinalByBinding = new Map<string, number>()
  const ordinalByKind = new Map<WorkflowMaterialMentionReference['mediaKind'], number>()
  for (const reference of orderedReferences) {
    const ordinal = (ordinalByKind.get(reference.mediaKind) ?? 0) + 1
    ordinalByKind.set(reference.mediaKind, ordinal)
    ordinalByBinding.set(reference.bindingId, ordinal)
  }

  const mentionedBindingIds: string[] = []
  const mentionedBindings = new Set<string>()
  const bind = (bindingId: string): string => {
    const reference = referencesByBinding.get(bindingId)
    if (!reference) {
      throw new WorkflowMaterialMentionError(
        knownBindingIds.has(bindingId) ? 'material_mention_cross_target' : 'material_mention_unbound',
        bindingId,
      )
    }
    if (input.dialect === 'unsupported') {
      throw new WorkflowMaterialMentionError('material_mention_model_unsupported', bindingId)
    }
    if (input.dialect === 'ordered_audio_mentions' && reference.mediaKind !== 'audio') {
      throw new WorkflowMaterialMentionError('material_mention_media_mismatch', bindingId)
    }
    const ordinal = ordinalByBinding.get(bindingId)
    if (!ordinal) throw new WorkflowMaterialMentionError('material_mention_media_mismatch', bindingId)
    if (!mentionedBindings.has(bindingId)) {
      mentionedBindings.add(bindingId)
      mentionedBindingIds.push(bindingId)
    }
    return materialMentionToken(input.dialect, reference.mediaKind, ordinal)
  }

  const compiled = parseWorkflowMaterialMentions(input.text)
    .map((segment) => {
      if (segment.type === 'material')
        return preserved.has(segment.bindingId) ? segment.marker : bind(segment.bindingId)
      let legacySegments: WorkflowPromptSegment[]
      try {
        legacySegments = parseWorkflowPromptMentions(segment.text)
      } catch (error) {
        if (error instanceof WorkflowAssetMentionError) {
          throw new WorkflowMaterialMentionError('material_mention_invalid', error.assetId)
        }
        throw error
      }
      return legacySegments
        .map((legacy) => {
          if (legacy.type === 'text') return legacy.text
          if (input.allowLegacyAssetMarkers === false) {
            throw new WorkflowMaterialMentionError('material_mention_invalid', legacy.assetId)
          }
          const matches = references.filter((reference) => reference.legacyAssetId === legacy.assetId)
          if (matches.length !== 1) {
            throw new WorkflowMaterialMentionError('material_mention_unbound', legacy.assetId)
          }
          const match = matches[0]
          if (!match) throw new WorkflowMaterialMentionError('material_mention_unbound', legacy.assetId)
          return bind(match.bindingId)
        })
        .join('')
    })
    .join('')

  const mentions = orderedReferences
    .filter((reference) => mentionedBindings.has(reference.bindingId))
    .map((reference) => materialMentionSnapshot(reference, ordinalByBinding.get(reference.bindingId) as number))
  return Object.freeze({
    text: compiled,
    mentionedBindingIds: Object.freeze(mentionedBindingIds),
    mentions: Object.freeze(mentions),
  })
}

export const compareWorkflowReferenceEdges = (
  left: Readonly<{ id: string; order: number }>,
  right: Readonly<{ id: string; order: number }>,
): number => {
  if (left.order !== right.order) {
    return left.order - right.order
  }
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0
}
