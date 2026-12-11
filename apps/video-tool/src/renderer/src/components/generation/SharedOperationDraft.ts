import {
  parseWorkflowMaterialMentions,
  type VideoAnnotationPrompt,
  type VideoPrimarySourceIdentity,
  type VideoRatio,
  type VideoResolution,
  type WorkflowVideoOperationSourcePromptDraft,
} from '@hoodmagic/video-core'

/** A value owned by a Chat conversation or a Canvas node, never by a global UI store. */
export type SharedOperationDraft = {
  officialRegistrations?: NonNullable<import('@hoodmagic/video-core').VideoOperationParameters['officialRegistrations']>
  providerResources?: NonNullable<import('@hoodmagic/video-core').VideoOperationParameters['providerResources']>
  bailian?: NonNullable<import('@hoodmagic/video-core').VideoOperationParameters['bailian']>
  kling?: NonNullable<import('@hoodmagic/video-core').VideoOperationParameters['kling']>
  annotationDocument?: import('@hoodmagic/video-core').VideoAnnotationDocumentRef
  annotationPrompt?: VideoAnnotationPrompt
  referenceAssetIds?: string[]
  attachments?: ({ kind: 'web_link'; url: string } | { kind: 'document_asset'; assetId: string })[]
  prompt: string
  modelConfigId: string
  source?: VideoPrimarySourceIdentity
  duration: number
  resolution: VideoResolution
  aspectRatio?: VideoRatio
  outputFormat: 'mp4' | 'mov'
  direction: 'forward' | 'backward'
  generateAudio?: boolean
  watermark?: boolean
  cameraFixed?: boolean
  seed?: number
  enableWebSearch?: boolean
  returnLastFrame?: boolean
  editRange?: { startSeconds: number; endSeconds: number }
}

export type VideoOperationDraft = SharedOperationDraft

/** Source-owned prompt state. Model parameters remain owned by the latest node. */
export type VideoOperationSourcePromptDraft = WorkflowVideoOperationSourcePromptDraft

type SourcePromptOwner = {
  generationMode?: string
  primarySource?: VideoPrimarySourceIdentity
  prompt?: string
  annotationPrompt?: VideoAnnotationPrompt
  annotationDocument?: import('@hoodmagic/video-core').VideoAnnotationDocumentRef
  editRange?: { startSeconds: number; endSeconds: number }
  videoOperationSourceDrafts?: Record<string, VideoOperationSourcePromptDraft>
}

/** Archive before replacing a source, then restore only its atomic prompt group. */
export function replaceVideoOperationSourcePrompt<T extends SourcePromptOwner>(
  data: T,
  source: VideoPrimarySourceIdentity | undefined,
): T {
  if (JSON.stringify(data.primarySource) === JSON.stringify(source)) return { ...data }
  const mode = data.generationMode === 'extend' ? 'extend' : 'edit'
  const key = (value: VideoPrimarySourceIdentity | undefined) => JSON.stringify([mode, value])
  const drafts = structuredClone(data.videoOperationSourceDrafts ?? {})
  for (const [archiveKey, draft] of Object.entries(drafts))
    if (draft.generationMode === mode && JSON.stringify(draft.primarySource) === JSON.stringify(data.primarySource))
      delete drafts[archiveKey]
  drafts[key(data.primarySource)] = {
    generationMode: mode,
    ...(data.primarySource ? { primarySource: structuredClone(data.primarySource) } : {}),
    ...(data.prompt !== undefined ? { prompt: data.prompt } : {}),
    ...(data.annotationPrompt ? { annotationPrompt: structuredClone(data.annotationPrompt) } : {}),
    ...(data.annotationDocument ? { annotationDocument: structuredClone(data.annotationDocument) } : {}),
    ...(data.editRange ? { editRange: structuredClone(data.editRange) } : {}),
  }
  const next = withoutVideoAnnotationReferences(data)
  delete next.editRange
  delete next.primarySource
  if (source) next.primarySource = structuredClone(source)
  // Values are the source truth; portable imports can remap identities without
  // having to interpret or trust renderer-authored dictionary keys.
  const restored = Object.values(drafts).find(
    (draft) => draft.generationMode === mode && JSON.stringify(draft.primarySource) === JSON.stringify(source),
  )
  if (restored) {
    if (restored.prompt !== undefined) next.prompt = restored.prompt
    else delete next.prompt
    if (restored.annotationPrompt) next.annotationPrompt = structuredClone(restored.annotationPrompt)
    if (restored.annotationDocument) next.annotationDocument = structuredClone(restored.annotationDocument)
    if (restored.editRange) next.editRange = structuredClone(restored.editRange)
  }
  next.videoOperationSourceDrafts = drafts
  return next
}

/** Deep copy prevents a cancelled advanced editor from mutating host-owned arrays. */
export const cloneOperationDraft = (draft: SharedOperationDraft): SharedOperationDraft =>
  JSON.parse(JSON.stringify(draft)) as SharedOperationDraft

/** Preserve actual local edits while adopting untouched fields from a newer Main snapshot. */
export function mergeOperationDraftSnapshot(
  baseline: SharedOperationDraft,
  local: SharedOperationDraft,
  remote: SharedOperationDraft,
): SharedOperationDraft {
  const baseFields = baseline as unknown as Record<string, unknown>
  const localFields = local as unknown as Record<string, unknown>
  const merged = structuredClone(remote) as unknown as Record<string, unknown>
  const promptFields = ['prompt', 'annotationPrompt', 'annotationDocument']
  const identity = (value: unknown) => JSON.stringify(value)
  const restore = (key: string) => {
    if (localFields[key] === undefined) delete merged[key]
    else merged[key] = structuredClone(localFields[key])
  }
  for (const key of new Set([...Object.keys(baseline), ...Object.keys(local)])) {
    if (!promptFields.includes(key) && identity(localFields[key]) !== identity(baseFields[key])) restore(key)
  }
  if (promptFields.some((key) => identity(localFields[key]) !== identity(baseFields[key])))
    for (const key of promptFields) restore(key)
  return merged as unknown as SharedOperationDraft
}

/** Source replacement removes authenticated frame markers, never surrounding authored text or ordinary mentions. */
export function withoutVideoAnnotationReferences<
  T extends {
    prompt?: string
    annotationPrompt?: VideoAnnotationPrompt
    annotationDocument?: import('@hoodmagic/video-core').VideoAnnotationDocumentRef
  },
>(draft: T): T {
  const next = { ...draft }
  const bindings = new Set(draft.annotationPrompt?.bindings.map((binding) => binding.bindingId))
  if (bindings.size && draft.prompt !== undefined)
    next.prompt = parseWorkflowMaterialMentions(draft.prompt)
      .map((segment) =>
        segment.type === 'text' ? segment.text : bindings.has(segment.bindingId) ? '' : segment.marker,
      )
      .join('')
  delete next.annotationPrompt
  delete next.annotationDocument
  return next
}

export function replaceOperationSource(
  draft: SharedOperationDraft,
  source: VideoPrimarySourceIdentity,
): SharedOperationDraft {
  if (JSON.stringify(draft.source) === JSON.stringify(source)) return cloneOperationDraft(draft)
  const { editRange: _oldRange, ...next } = withoutVideoAnnotationReferences(draft)
  return {
    ...next,
    source,
    referenceAssetIds: draft.referenceAssetIds?.filter((id) => source.kind !== 'asset' || id !== source.assetId) ?? [],
  }
}
