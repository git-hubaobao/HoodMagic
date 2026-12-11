import type { GenerationInputReferenceSnapshot, GenerationPromptMaterialMentionSnapshot } from '@hoodmagic/video-core'
import {
  getVideoModelInputRules,
  isVideoAnnotationSerializedPrompt,
  isWorkflowMaterialMentionBindingId,
} from '@hoodmagic/video-core'

import { isCanonicalVideoContentIdentity } from './VideoGenerationContentIdentity'
import type {
  CanonicalVideoGenerationReference,
  VideoGenerationMode,
  VideoInputRole,
  VideoReferenceMediaKind,
} from './VideoGenerationReferences'

const MAX_IDENTIFIER_LENGTH = 256
const MAX_PROMPT_LENGTH = 20_000
const TARGET_PORT_BY_MEDIA = {
  image: 'referenceImages',
  video: 'referenceVideos',
  audio: 'referenceAudios',
} as const

export type ParsedVideoGenerationInputSnapshot = Readonly<{
  prompt: string
  references: readonly CanonicalVideoGenerationReference[]
  /** Immutable material identities used to compile the prompt, never transport data. */
  mentions: readonly GenerationPromptMaterialMentionSnapshot[]
}>

const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  try {
    const prototype = Object.getPrototypeOf(value)
    return prototype === Object.prototype || prototype === null
  } catch {
    return false
  }
}

const hasExactKeys = (
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean => {
  const allowed = new Set([...required, ...optional])
  const keys = Object.keys(value)
  return (
    Reflect.ownKeys(value).length === keys.length &&
    required.every((key) => Object.hasOwn(value, key)) &&
    keys.every((key) => allowed.has(key))
  )
}

const isDenseArray = (value: unknown): value is unknown[] =>
  Array.isArray(value) &&
  Object.keys(value).length === value.length &&
  Reflect.ownKeys(value).every((key) => key === 'length' || /^(?:0|[1-9]\d*)$/u.test(String(key)))

const isNonBlankString = (value: unknown, maximum = MAX_IDENTIFIER_LENGTH): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= maximum && value.trim().length > 0

const isVideoReferenceMediaKind = (value: unknown): value is VideoReferenceMediaKind =>
  value === 'image' || value === 'video' || value === 'audio'

const isVideoInputRole = (value: unknown): value is VideoInputRole =>
  value === 'first_frame' ||
  value === 'last_frame' ||
  value === 'reference_image' ||
  value === 'reference_video' ||
  value === 'reference_audio'

const hasCanonicalContentHash = (contentHash: unknown, contentIdentity: unknown): contentHash is string =>
  typeof contentHash === 'string' && /^[a-f0-9]{64}$/u.test(contentHash) && contentIdentity === `sha256:${contentHash}`

const inputRoleFor = (
  mediaKind: VideoReferenceMediaKind,
  mode: VideoGenerationMode,
  imageIndex: number,
): VideoInputRole | undefined => {
  if (mode === 'avatar') return mediaKind === 'image' ? 'first_frame' : mediaKind === 'audio' ? 'reference_audio' : undefined
  if (mode === 'lip_sync') return mediaKind === 'image' ? 'reference_image' : mediaKind === 'video' ? 'reference_video' : mediaKind === 'audio' ? 'reference_audio' : undefined
  if (mode === 'motion_control') return mediaKind === 'image' ? 'first_frame' : mediaKind === 'video' ? 'reference_video' : undefined
  if (mode === 'last_frame') return mediaKind === 'image' ? 'last_frame' : undefined
  if (mode === 'first_frame') return mediaKind === 'image' ? 'first_frame' : undefined
  if (mode === 'first_last_frame') {
    if (mediaKind !== 'image') return undefined
    if (imageIndex === 0) return 'first_frame'
    if (imageIndex === 1) return 'last_frame'
    return undefined
  }
  if (!['reference', 'edit', 'extend'].includes(mode)) return undefined
  if (mediaKind === 'image') return 'reference_image'
  if (mediaKind === 'video') return 'reference_video'
  return 'reference_audio'
}

export const videoGenerationModeFor = (
  generationMode: VideoGenerationMode | undefined,
  references: readonly GenerationInputReferenceSnapshot[],
): VideoGenerationMode => generationMode ?? (references.length === 0 ? 'text_only' : 'reference')

const graphReferenceIdentity = (reference: GenerationInputReferenceSnapshot): string | undefined => {
  return reference.source.kind === 'workbench_content' ? `workbench\u0000${reference.source.contentId}` : reference.source.kind === 'asset'
    ? `asset\u0000${reference.source.assetId}`
    : `artifact\u0000${reference.source.runId}\u0000${reference.source.artifactId}`
}

const bindingFromGraphReference = (
  reference: GenerationInputReferenceSnapshot,
): CanonicalVideoGenerationReference | undefined => {
  if (!isVideoReferenceMediaKind(reference.mediaKind)) return undefined
  if (!isCanonicalVideoContentIdentity(reference.contentIdentity)) return undefined
  if (!hasCanonicalContentHash(reference.contentHash, reference.contentIdentity)) return undefined
  if (!Number.isSafeInteger(reference.order) || reference.order < 0) return undefined
  if (reference.source.kind === 'workbench_content' && reference.origin === 'storyboard') return Object.freeze({ ...reference.source, origin: 'storyboard', contentIdentity: reference.contentIdentity, contentHash: reference.contentHash, mediaKind: reference.mediaKind, role: reference.role as VideoInputRole, order: reference.order })
  if (
    reference.source.kind === 'asset' &&
    (reference.origin === 'uploaded_asset' || reference.origin === 'legacy_static_asset')
  ) {
    return Object.freeze({
      kind: 'asset' as const,
      origin: reference.origin,
      assetId: reference.source.assetId,
      contentIdentity: reference.contentIdentity,
      contentHash: reference.contentHash,
      mediaKind: reference.mediaKind,
      role: reference.role as VideoInputRole,
      order: reference.order,
    })
  }
  if (
    reference.source.kind === 'generation_artifact' &&
    (reference.origin === 'provider_generation' || reference.origin === 'transferred_generation')
  ) {
    return Object.freeze({
      kind: 'generation_artifact' as const,
      origin: reference.origin,
      artifactId: reference.source.artifactId,
      runId: reference.source.runId,
      ownerNodeId: reference.sourceNodeId,
      contentIdentity: reference.contentIdentity,
      contentHash: reference.contentHash,
      mediaKind: reference.mediaKind,
      role: reference.role as VideoInputRole,
      order: reference.order,
    })
  }
  return undefined
}

export const normalizeVideoGenerationReferences = (
  references: readonly GenerationInputReferenceSnapshot[],
  generationMode: VideoGenerationMode,
  requireExistingRoles: boolean,
  model = '',
  hasAttachments = false,
  providerResources: readonly Pick<import('@hoodmagic/video-core').ProviderResourceReference, 'mediaKind'>[] = [],
  inputRules?: Readonly<{ imageMax: number; videoMax: number; audioMax: number; audioRequiresVisualReference: boolean; lipSyncImageMax?: number }>,
  elementCount = 0,
): readonly GenerationInputReferenceSnapshot[] | undefined => {
  if (providerResources.length && (!['reference', 'edit', 'extend'].includes(generationMode) || (generationMode !== 'reference' && providerResources.some(ref => ref.mediaKind === 'video')))) return undefined
  const limits = inputRules ?? getVideoModelInputRules(model)
  const result: GenerationInputReferenceSnapshot[] = []
  const identities = new Set<string>()
  const counts: Record<VideoReferenceMediaKind, number> = { image: 0, video: 0, audio: 0 }
  for (const resource of providerResources) counts[resource.mediaKind] += 1
  let previousOrder = -1

  for (const reference of references) {
    if (
      !isVideoReferenceMediaKind(reference.mediaKind) ||
      reference.sourcePortId !== reference.mediaKind ||
      reference.targetPortId !== TARGET_PORT_BY_MEDIA[reference.mediaKind] ||
      !isNonBlankString(reference.sourceNodeId) ||
      (reference.edgeId !== undefined && !isNonBlankString(reference.edgeId)) ||
      !isCanonicalVideoContentIdentity(reference.contentIdentity) ||
      !Number.isSafeInteger(reference.order) ||
      reference.order < 0 ||
      reference.order <= previousOrder
    ) {
      return undefined
    }
    const identity = `${graphReferenceIdentity(reference)}\u0000${isVideoInputRole(reference.role) ? reference.role : inputRoleFor(reference.mediaKind, generationMode, counts.image)}`
    if (!identity || identities.has(identity)) return undefined
    identities.add(identity)
    previousOrder = reference.order
    counts[reference.mediaKind] += 1
  }

  if (
    counts.image > limits.imageMax ||
    counts.video > limits.videoMax ||
    counts.audio > limits.audioMax ||
    (generationMode === 'avatar' && (counts.image !== 1 || counts.audio !== 1 || counts.video !== 0)) ||
    (generationMode === 'lip_sync' && (counts.video !== 1 || counts.audio !== 1 || counts.image > (('lipSyncImageMax' in limits ? limits.lipSyncImageMax : 0) ?? 0))) ||
    (generationMode === 'motion_control' && (counts.image !== 1 || counts.video !== 1 || counts.audio !== 0)) ||
    (generationMode === 'text_only' && references.length !== 0) ||
    ((generationMode === 'first_frame' || generationMode === 'last_frame') &&
      (counts.image !== 1 || counts.video !== 0 || counts.audio !== 0)) ||
    (generationMode === 'first_last_frame' && (counts.image !== 2 || counts.video !== 0 || counts.audio !== 0)) ||
    (['reference', 'edit', 'extend'].includes(generationMode) &&
      ((references.length + providerResources.length + elementCount === 0 && !hasAttachments) ||
        (limits.audioRequiresVisualReference && counts.image + counts.video + elementCount === 0)))
  ) {
    return undefined
  }

  let imageIndex = 0
  for (const reference of references) {
    const role =
      (['avatar', 'motion_control'].includes(generationMode) && reference.mediaKind === 'image' && reference.role === 'reference_image')
        ? 'reference_image' : (reference.role === 'first_frame' || reference.role === 'last_frame') &&
      ['first_frame', 'last_frame', 'first_last_frame'].includes(generationMode)
        ? reference.role
        : inputRoleFor(reference.mediaKind, generationMode, imageIndex)
    if (!role || (requireExistingRoles && reference.role !== role)) return undefined
    if (reference.mediaKind === 'image') imageIndex += 1
    result.push(Object.freeze({ ...reference, role }))
  }
  if (
    generationMode === 'first_last_frame' &&
    (result.filter((reference) => reference.role === 'first_frame').length !== 1 ||
      result.filter((reference) => reference.role === 'last_frame').length !== 1)
  )
    return undefined
  if (generationMode === 'first_frame' && result[0]?.role !== 'first_frame') return undefined
  if (generationMode === 'last_frame' && result[0]?.role !== 'last_frame') return undefined
  return Object.freeze(result)
}

export const parseVideoInputReference = (value: unknown): CanonicalVideoGenerationReference | undefined => {
  if (!isPlainRecord(value)) return undefined
  const common = ['kind', 'origin', 'contentIdentity', 'contentHash', 'mediaKind', 'role', 'order'] as const
  if (
    !isCanonicalVideoContentIdentity(value.contentIdentity) ||
    !hasCanonicalContentHash(value.contentHash, value.contentIdentity) ||
    !isVideoReferenceMediaKind(value.mediaKind) ||
    !isVideoInputRole(value.role) ||
    !Number.isSafeInteger(value.order) ||
    (value.order as number) < 0
  ) {
    return undefined
  }
  if (value.kind === 'storyboard_cell_content' && value.origin === 'storyboard' &&
    hasExactKeys(value, ['bookId', 'rowId', 'columnId', 'cellId', 'contentId', 'sizeBytes', ...common]) &&
    ['bookId', 'rowId', 'columnId', 'cellId', 'contentId'].every(key => isNonBlankString(value[key])) &&
    Number.isSafeInteger(value.sizeBytes) && (value.sizeBytes as number) > 0) {
    return Object.freeze({ kind: 'storyboard_cell_content', origin: 'storyboard', bookId: value.bookId as string,
      rowId: value.rowId as string, columnId: value.columnId as string, cellId: value.cellId as string,
      contentId: value.contentId as string, sizeBytes: value.sizeBytes as number,
      contentIdentity: value.contentIdentity, contentHash: value.contentHash, mediaKind: value.mediaKind,
      role: value.role, order: value.order as number })
  }
  if (value.kind === 'workbench_content' && value.origin === 'storyboard' &&
    hasExactKeys(value, ['snapshotId', 'contentId', 'bookId', 'rowId', 'ownerNodeId', ...common]) &&
    ['snapshotId', 'contentId', 'bookId', 'rowId', 'ownerNodeId'].every(key => isNonBlankString(value[key]))) {
    return Object.freeze({ kind: 'workbench_content', origin: 'storyboard', snapshotId: value.snapshotId as string, contentId: value.contentId as string, bookId: value.bookId as string, rowId: value.rowId as string, ownerNodeId: value.ownerNodeId as string, contentIdentity: value.contentIdentity, contentHash: value.contentHash, mediaKind: value.mediaKind, role: value.role, order: value.order as number })
  }
  if (
    value.kind === 'asset' &&
    (value.origin === 'uploaded_asset' || value.origin === 'legacy_static_asset') &&
    hasExactKeys(value, ['assetId', ...common]) &&
    isNonBlankString(value.assetId)
  ) {
    return Object.freeze({
      kind: 'asset' as const,
      origin: value.origin,
      assetId: value.assetId,
      contentIdentity: value.contentIdentity,
      contentHash: value.contentHash,
      mediaKind: value.mediaKind,
      role: value.role,
      order: value.order as number,
    })
  }
  if (
    value.kind === 'generation_artifact' &&
    (value.origin === 'provider_generation' || value.origin === 'transferred_generation') &&
    hasExactKeys(value, ['artifactId', 'runId', ...common], ['ownerNodeId']) &&
    isNonBlankString(value.artifactId) &&
    (value.ownerNodeId === undefined || isNonBlankString(value.ownerNodeId)) &&
    isNonBlankString(value.runId)
  ) {
    return Object.freeze({
      kind: 'generation_artifact' as const,
      origin: value.origin,
      artifactId: value.artifactId,
      runId: value.runId,
      ...(typeof value.ownerNodeId === 'string' ? { ownerNodeId: value.ownerNodeId } : {}),
      contentIdentity: value.contentIdentity,
      contentHash: value.contentHash,
      mediaKind: value.mediaKind,
      role: value.role,
      order: value.order as number,
    })
  }
  return undefined
}

const parsePromptMaterialMention = (value: unknown): GenerationPromptMaterialMentionSnapshot | undefined => {
  if (
    !isPlainRecord(value) ||
    !hasExactKeys(value, [
      'bindingId',
      'mediaKind',
      'ordinal',
      'sourceNodeId',
      'contentIdentity',
      'contentHash',
      'bindingMode',
    ]) ||
    !isWorkflowMaterialMentionBindingId(value.bindingId) ||
    !isVideoReferenceMediaKind(value.mediaKind) ||
    !Number.isSafeInteger(value.ordinal) ||
    (value.ordinal as number) <= 0 ||
    !isNonBlankString(value.sourceNodeId) ||
    !hasCanonicalContentHash(value.contentHash, value.contentIdentity) ||
    (value.bindingMode !== 'follow_active' && value.bindingMode !== 'pinned' && value.bindingMode !== 'direct') ||
    (value.bindingId.startsWith('direct:') ? value.bindingMode !== 'direct' : value.bindingMode === 'direct')
  ) {
    return undefined
  }
  return Object.freeze({
    bindingId: value.bindingId,
    mediaKind: value.mediaKind,
    ordinal: value.ordinal as number,
    sourceNodeId: value.sourceNodeId,
    contentIdentity: value.contentIdentity as string,
    contentHash: value.contentHash,
    bindingMode: value.bindingMode,
  })
}

/**
 * Verifies the URL-free mention snapshots against the immutable canonical
 * media input. This keeps same-snapshot retries bound to exactly the content
 * that was compiled, without exposing a binding ID to the provider payload.
 */
export const videoGenerationMentionsMatchReferences = (
  mentions: readonly GenerationPromptMaterialMentionSnapshot[],
  references: readonly CanonicalVideoGenerationReference[],
): boolean => {
  const ordinalByKind: Record<VideoReferenceMediaKind, number> = { image: 0, video: 0, audio: 0 }
  const referenceByOrdinal = new Map<string, CanonicalVideoGenerationReference>()
  for (const reference of [...references].sort((left, right) => left.order - right.order)) {
    ordinalByKind[reference.mediaKind] += 1
    const ordinal = ordinalByKind[reference.mediaKind]
    referenceByOrdinal.set(`${reference.mediaKind}\u0000${ordinal}`, reference)
  }
  const bindingIds = new Set<string>()
  for (const mention of mentions) {
    if (bindingIds.has(mention.bindingId)) return false
    bindingIds.add(mention.bindingId)
    const reference = referenceByOrdinal.get(`${mention.mediaKind}\u0000${mention.ordinal}`)
    if (
      !reference ||
      reference.mediaKind !== mention.mediaKind ||
      reference.contentIdentity !== mention.contentIdentity ||
      reference.contentHash !== mention.contentHash
    ) {
      return false
    }
  }
  return true
}

export const parseVideoGenerationInputSnapshot = (value: unknown): ParsedVideoGenerationInputSnapshot | undefined => {
  if (
    !isPlainRecord(value) ||
    !hasExactKeys(value, ['prompt', 'references'], ['mentions']) ||
    typeof value.prompt !== 'string' ||
    value.prompt.length > MAX_PROMPT_LENGTH ||
    !isVideoAnnotationSerializedPrompt(value.prompt) ||
    !isDenseArray(value.references)
  ) {
    return undefined
  }
  const references: CanonicalVideoGenerationReference[] = []
  const identities = new Set<string>()
  let previousOrder = -1
  for (const candidate of value.references) {
    const reference = parseVideoInputReference(candidate)
    if (!reference || reference.order <= previousOrder) return undefined
    const identity =
      reference.kind === 'storyboard_cell_content' ? `cell\u0000${reference.bookId}\u0000${reference.cellId}\u0000${reference.contentId}` : reference.kind === 'workbench_content' ? `workbench\u0000${reference.contentId}` : reference.kind === 'asset'
        ? `asset\u0000${reference.assetId}`
        : `artifact\u0000${reference.runId}\u0000${reference.artifactId}`
    const roleIdentity = `${identity}\u0000${reference.role}`
    if (identities.has(roleIdentity)) return undefined
    identities.add(roleIdentity)
    previousOrder = reference.order
    references.push(reference)
  }
  if (Object.hasOwn(value, 'mentions') && !isDenseArray(value.mentions)) return undefined
  const mentions: GenerationPromptMaterialMentionSnapshot[] = []
  for (const candidate of (value.mentions ?? []) as unknown[]) {
    const mention = parsePromptMaterialMention(candidate)
    if (!mention) return undefined
    mentions.push(mention)
  }
  return Object.freeze({
    prompt: value.prompt,
    references: Object.freeze(references),
    mentions: Object.freeze(mentions),
  })
}

const sameReference = (left: CanonicalVideoGenerationReference, right: CanonicalVideoGenerationReference): boolean =>
  left.kind === right.kind &&
  left.origin === right.origin &&
  left.contentIdentity === right.contentIdentity &&
  left.contentHash === right.contentHash &&
  left.mediaKind === right.mediaKind &&
  left.role === right.role &&
  left.order === right.order &&
  (left.kind === 'storyboard_cell_content' && right.kind === 'storyboard_cell_content'
    ? left.contentId === right.contentId && left.bookId === right.bookId && left.rowId === right.rowId && left.columnId === right.columnId && left.cellId === right.cellId && left.sizeBytes === right.sizeBytes
    : left.kind === 'workbench_content' && right.kind === 'workbench_content' ? left.contentId === right.contentId && left.snapshotId === right.snapshotId && left.bookId === right.bookId && left.rowId === right.rowId && left.ownerNodeId === right.ownerNodeId : left.kind === 'asset' && right.kind === 'asset'
    ? left.assetId === right.assetId
    : left.kind === 'generation_artifact' && right.kind === 'generation_artifact'
      ? left.artifactId === right.artifactId && left.runId === right.runId
      : false)

export const videoGenerationBindingsFromReferences = (
  references: readonly GenerationInputReferenceSnapshot[],
): readonly CanonicalVideoGenerationReference[] | undefined => {
  const bindings: CanonicalVideoGenerationReference[] = []
  for (const reference of references) {
    if (!isVideoInputRole(reference.role)) return undefined
    const binding = bindingFromGraphReference(reference)
    if (!binding) return undefined
    bindings.push(binding)
  }
  return Object.freeze(bindings)
}

export const sameVideoGenerationReferences = (
  left: readonly CanonicalVideoGenerationReference[],
  right: readonly CanonicalVideoGenerationReference[],
): boolean =>
  left.length === right.length &&
  left.every((reference, index) => right[index] !== undefined && sameReference(reference, right[index]))

export const sameVideoGenerationMentions = (
  left: readonly GenerationPromptMaterialMentionSnapshot[] | undefined,
  right: readonly GenerationPromptMaterialMentionSnapshot[] | undefined,
): boolean => {
  const normalizedLeft = left ?? []
  const normalizedRight = right ?? []
  return (
    normalizedLeft.length === normalizedRight.length &&
    normalizedLeft.every((mention, index) => {
      const expected = normalizedRight[index]
      return (
        expected !== undefined &&
        mention.bindingId === expected.bindingId &&
        mention.mediaKind === expected.mediaKind &&
        mention.ordinal === expected.ordinal &&
        mention.sourceNodeId === expected.sourceNodeId &&
        mention.contentIdentity === expected.contentIdentity &&
        mention.contentHash === expected.contentHash &&
        mention.bindingMode === expected.bindingMode
      )
    })
  )
}
