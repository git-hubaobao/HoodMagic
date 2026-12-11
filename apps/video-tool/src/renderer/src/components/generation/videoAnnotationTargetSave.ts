import type {
  VideoAnnotationDocumentRef,
  VideoAnnotationPrompt,
  VideoAnnotationSaveRequest,
} from '@hoodmagic/video-core'
import type { AnnotationSaveReceipt } from '../../../../shared/ipc/videoAnnotation'

export type VideoAnnotationTargetCommand = {
  operationId: string
  expectedAnnotationDocument?: VideoAnnotationDocumentRef
  annotation: VideoAnnotationSaveRequest
  prompt?: string
  annotationPrompt?: VideoAnnotationPrompt
  expectedPrompt?: string
  expectedAnnotationPrompt?: VideoAnnotationPrompt
}

export type VideoAnnotationPromptSnapshot = { prompt: string; annotationPrompt: VideoAnnotationPrompt }

/** Lost acknowledgements retry the same operation and frozen expected version. */
export function createVideoAnnotationTargetSaver(
  initial: VideoAnnotationDocumentRef | undefined,
  save: (request: VideoAnnotationTargetCommand) => Promise<AnnotationSaveReceipt>,
  accepted?: (receipt: AnnotationSaveReceipt) => void,
  initialSnapshot?: { prompt: string; annotationPrompt?: VideoAnnotationPrompt },
) {
  let expected = initial
  let expectedSnapshot = initialSnapshot ? structuredClone(initialSnapshot) : undefined
  let attempt:
    | { fingerprint: string; request: VideoAnnotationTargetCommand; result?: AnnotationSaveReceipt }
    | undefined
  let pending: Promise<VideoAnnotationDocumentRef> | undefined
  return async (
    annotation: VideoAnnotationSaveRequest,
    snapshot?: VideoAnnotationPromptSnapshot,
  ): Promise<VideoAnnotationDocumentRef> => {
    const fingerprint = JSON.stringify([annotation, snapshot])
    if (pending) {
      if (attempt?.fingerprint !== fingerprint) throw Error('An annotation save is already pending')
      return pending
    }
    if (!attempt || attempt.fingerprint !== fingerprint)
      attempt = {
        fingerprint,
        request: {
          operationId: crypto.randomUUID(),
          ...(expected ? { expectedAnnotationDocument: expected } : {}),
          annotation: structuredClone(annotation),
          ...(snapshot ? structuredClone(snapshot) : {}),
          ...(snapshot && expectedSnapshot
            ? {
                expectedPrompt: expectedSnapshot.prompt,
                ...(expectedSnapshot.annotationPrompt
                  ? { expectedAnnotationPrompt: structuredClone(expectedSnapshot.annotationPrompt) }
                  : {}),
              }
            : {}),
        },
      }
    if (attempt.result) return attempt.result.document
    const current = attempt
    pending = save(current.request)
      .then((receipt) => {
        current.result = receipt
        expected = snapshot
          ? annotation.keyframes.length
            ? receipt.document
            : undefined
          : annotation.keyframes.some((frame) => frame.objects.length || frame.description?.trim())
            ? receipt.document
            : undefined
        if (snapshot)
          expectedSnapshot = {
            prompt: receipt.prompt ?? snapshot.prompt,
            annotationPrompt: receipt.annotationPrompt ?? structuredClone(snapshot.annotationPrompt),
          }
        accepted?.(receipt)
        return receipt.document
      })
      .finally(() => {
        pending = undefined
      })
    return pending
  }
}
