import {
  isVideoAnnotationDescription,
  type VideoAnnotationDocument,
  type VideoAnnotationDocumentRef,
  type VideoAnnotationSaveRequest,
  videoAnnotationEntryId,
} from '@hoodmagic/video-core'

export type VideoAnnotationExternalChange = {
  removeEntryIds: readonly string[]
  descriptions?: Readonly<Record<string, string>>
}
export type VideoAnnotationExternalUndo = () => Promise<void>
export type VideoAnnotationExternalMutation = (
  edit: (document: VideoAnnotationDocument) => VideoAnnotationSaveRequest,
  fallback?: VideoAnnotationDocumentRef,
) => Promise<{ before: VideoAnnotationDocument; reference: VideoAnnotationDocumentRef }>

function request(document: VideoAnnotationDocument): VideoAnnotationSaveRequest {
  return {
    source: document.source,
    previous: document.reference,
    keyframes: document.keyframes.map((entry) => ({
      entryId: videoAnnotationEntryId(entry),
      frameId: entry.frame.id,
      objects: entry.objects,
      description: entry.description ?? '',
    })),
    ...(document.editRange ? { editRange: document.editRange } : {}),
  }
}

/** The external selection changes annotations only; overall prompt and ordinary references have separate owners. */
export function annotationExternalChange(
  document: VideoAnnotationDocument,
  change: VideoAnnotationExternalChange,
): VideoAnnotationSaveRequest {
  const ids = new Set(document.keyframes.map(videoAnnotationEntryId))
  for (const id of [...change.removeEntryIds, ...Object.keys(change.descriptions ?? {})])
    if (!ids.has(id)) throw Error('The annotation entry changed. Reload before editing.')
  for (const value of Object.values(change.descriptions ?? {}))
    if (!isVideoAnnotationDescription(value)) throw Error('invalid_description')
  const removed = new Set(change.removeEntryIds)
  const current = request(document)
  return {
    ...current,
    keyframes: current.keyframes
      .filter((entry) => !removed.has(entry.entryId ?? ''))
      .map((entry) => ({
        ...entry,
        description: change.descriptions?.[entry.entryId ?? ''] ?? entry.description ?? '',
      })),
  }
}

function restore(
  current: VideoAnnotationDocument,
  before: VideoAnnotationDocument,
  change: VideoAnnotationExternalChange,
): VideoAnnotationSaveRequest {
  if (
    JSON.stringify(current.source) !== JSON.stringify(before.source) ||
    current.reference.sourceRevision !== before.reference.sourceRevision
  )
    throw Error('The annotation source changed. Your deleted entries are retained.')
  const next = request(current)
  let keyframes = [...next.keyframes]
  const removed = new Set(change.removeEntryIds)
  const previous = request(before)
  for (const entry of previous.keyframes) {
    const id = entry.entryId ?? ''
    const present = keyframes.find((item) => item.entryId === id)
    if (removed.has(id)) {
      if (present || keyframes.some((item) => item.frameId === entry.frameId))
        throw Error('The deleted annotation was replaced. Reload before undoing.')
      keyframes = [...keyframes, entry]
    } else if (Object.hasOwn(change.descriptions ?? {}, id)) {
      if (!present || present.description !== change.descriptions?.[id])
        throw Error('The annotation description changed. Your undo is retained.')
      keyframes = keyframes.map((item) =>
        item.entryId === id ? { ...item, description: entry.description ?? '' } : item,
      )
    }
  }
  return { ...next, keyframes }
}

/** Deletion and undo both use the owner's existing Main save/history command, including its expected-version check. */
export function createVideoAnnotationExternalChange(mutate: VideoAnnotationExternalMutation) {
  return async (change: VideoAnnotationExternalChange): Promise<VideoAnnotationExternalUndo> => {
    const frozen = structuredClone(change)
    const { before, reference } = await mutate((document) => annotationExternalChange(document, frozen))
    let complete = false
    return async () => {
      if (complete) return
      await mutate((document) => restore(document, before, frozen), reference)
      complete = true
    }
  }
}
