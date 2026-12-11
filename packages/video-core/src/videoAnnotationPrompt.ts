import type { VideoAnnotationDocument, VideoAnnotationKeyframe } from './videoAnnotation'
import { isVideoAnnotationEntryId, videoAnnotationDescription, videoAnnotationEntryId } from './videoAnnotation'
import { encodeWorkflowMaterialMention, parseWorkflowMaterialMentions } from './workflowMention'

export type VideoAnnotationPromptBinding = Readonly<{
  bindingId: string
  entryId: string
  frameId: string
  sourceRevision: string
  timestamp: number
}>
export type VideoAnnotationPrompt = Readonly<{
  schemaVersion: 1
  bindings: readonly VideoAnnotationPromptBinding[]
}>
/** Canonical video snapshots may retain only annotation markers until Main derives frame images. */
export function isVideoAnnotationSerializedPrompt(prompt: string): boolean {
  try {
    return parseWorkflowMaterialMentions(prompt).every((segment) =>
      segment.type === 'material'
        ? segment.bindingId.startsWith('annotation-')
        : !segment.text.includes('{{hoodmagic:'),
    )
  } catch {
    return false
  }
}
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const identity = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.trim() === value &&
  value.length > 0 &&
  value.length <= 256 &&
  !/[\p{Cc}\s]/u.test(value)

/** Exact identity-only parser: URLs, hashes supplied as image identities and unknown versions are rejected. */
export function parseVideoAnnotationPrompt(value: unknown): VideoAnnotationPrompt | undefined {
  if (
    !record(value) ||
    Object.keys(value).some((key) => !['schemaVersion', 'bindings'].includes(key)) ||
    value.schemaVersion !== 1 ||
    !Array.isArray(value.bindings) ||
    value.bindings.length > 30
  )
    return undefined
  const seen = new Set<string>()
  const bindings: VideoAnnotationPromptBinding[] = []
  for (const item of value.bindings) {
    if (
      !record(item) ||
      Object.keys(item).length !== 5 ||
      Object.keys(item).some(
        (key) => !['bindingId', 'entryId', 'frameId', 'sourceRevision', 'timestamp'].includes(key),
      ) ||
      !isVideoAnnotationEntryId(item.entryId) ||
      item.bindingId !== `annotation-${item.entryId}` ||
      !identity(item.frameId) ||
      !identity(item.sourceRevision) ||
      typeof item.timestamp !== 'number' ||
      !Number.isFinite(item.timestamp) ||
      item.timestamp < 0 ||
      seen.has(item.bindingId as string)
    )
      return undefined
    seen.add(item.bindingId as string)
    bindings.push({
      bindingId: item.bindingId as string,
      entryId: item.entryId,
      frameId: item.frameId,
      sourceRevision: item.sourceRevision,
      timestamp: item.timestamp,
    })
  }
  return { schemaVersion: 1, bindings }
}

export function createVideoAnnotationPromptBinding(keyframe: VideoAnnotationKeyframe): VideoAnnotationPromptBinding {
  const entryId = videoAnnotationEntryId(keyframe)
  const binding = {
    bindingId: `annotation-${entryId}`,
    entryId,
    frameId: keyframe.frame.id,
    sourceRevision: keyframe.frame.sourceRevision,
    timestamp: keyframe.frame.timestamp,
  }
  if (!parseVideoAnnotationPrompt({ schemaVersion: 1, bindings: [binding] }))
    throw new TypeError('Invalid video annotation prompt binding.')
  return binding
}

/** A copied project registers new local frame IDs; stable entry/time identities retain the prose positions. */
export function rebindVideoAnnotationPrompt(
  annotationPrompt: VideoAnnotationPrompt,
  document: VideoAnnotationDocument,
): VideoAnnotationPrompt {
  const parsed = parseVideoAnnotationPrompt(annotationPrompt)
  if (!parsed) throw new TypeError('Invalid video annotation prompt.')
  return {
    schemaVersion: 1,
    bindings: parsed.bindings.map((binding) => {
      const matching = document.keyframes.filter(
        (frame) =>
          videoAnnotationEntryId(frame) === binding.entryId &&
          frame.frame.timestamp === binding.timestamp &&
          frame.frame.sourceRevision === binding.sourceRevision,
      )
      if (matching.length !== 1) throw new TypeError('A copied video annotation prompt frame is unavailable.')
      return createVideoAnnotationPromptBinding(matching[0]!)
    }),
  }
}

/** Pure read migration. Only the explicit prompt schema ends the legacy description authority. */
export function migrateVideoAnnotationPrompt(
  prompt: string,
  document: VideoAnnotationDocument | undefined,
  annotationPrompt?: VideoAnnotationPrompt,
  temporaryDescription?: string,
): { prompt: string; annotationPrompt: VideoAnnotationPrompt } {
  if (typeof prompt !== 'string') throw new TypeError('Invalid video annotation prompt.')
  if (annotationPrompt !== undefined) {
    const parsed = parseVideoAnnotationPrompt(annotationPrompt)
    if (!parsed) throw new TypeError('Unsupported video annotation prompt version or binding.')
    return { prompt, annotationPrompt: parsed }
  }
  const legacyFrames = document?.schemaVersion === 3 ? [] : (document?.keyframes ?? [])
  const bindings = legacyFrames.map(createVideoAnnotationPromptBinding)
  const parts = legacyFrames.map(
    (frame, index) =>
      `${encodeWorkflowMaterialMention(bindings[index]!.bindingId)}${videoAnnotationDescription(frame)}`,
  )
  if (prompt.length) parts.push(prompt)
  if (temporaryDescription?.length) parts.push(temporaryDescription)
  return { prompt: parts.join('\n'), annotationPrompt: { schemaVersion: 1, bindings } }
}

/** Retained bindings can support undo; only markers present in the authored prompt are active. */
export function activeVideoAnnotationPromptBindings(
  prompt: string,
  annotationPrompt: VideoAnnotationPrompt,
): readonly VideoAnnotationPromptBinding[] {
  const parsed = parseVideoAnnotationPrompt(annotationPrompt)
  if (!parsed) throw new TypeError('Invalid video annotation prompt.')
  const byId = new Map(parsed.bindings.map((binding) => [binding.bindingId, binding]))
  const active = new Map<string, VideoAnnotationPromptBinding>()
  for (const segment of parseWorkflowMaterialMentions(prompt)) {
    if (segment.type !== 'material' || !segment.bindingId.startsWith('annotation-')) continue
    const binding = byId.get(segment.bindingId)
    if (!binding) throw new TypeError('The video annotation prompt has an unbound frame reference.')
    active.set(binding.bindingId, binding)
  }
  return [...active.values()]
}
