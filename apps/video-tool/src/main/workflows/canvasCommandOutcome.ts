import type { CanvasCommandRejection } from '../../shared/ipc/canvasCommands'

/** Created only within a boundary which has not committed the graph. */
export class CanvasCommandRejectedError extends Error {
  constructor(
    readonly rejection: CanvasCommandRejection,
    cause?: unknown,
  ) {
    super(rejection.code, { cause })
    this.name = 'CanvasCommandRejectedError'
  }
}

export function rejectCanvasCommand(
  code: CanvasCommandRejection['code'],
  stage: CanvasCommandRejection['stage'],
  cause?: unknown,
): never {
  if (cause instanceof Error && 'code' in cause && (cause.code === 'canvas_reference_invalid' || cause.code === 'canvas_frame_dependency_invalid')) {
    const detail = cause as Error & { nodeId?: string; edgeId?: string; field?: string }
    throw new CanvasCommandRejectedError({ code: cause.code, stage: cause.code === 'canvas_frame_dependency_invalid' ? 'frame_validation' : 'reference_validation', committed: false, retryable: false,
      ...(typeof detail.nodeId === 'string' ? { nodeId: detail.nodeId } : {}),
      ...(typeof detail.edgeId === 'string' ? { edgeId: detail.edgeId } : {}),
      ...(typeof detail.field === 'string' ? { field: detail.field } : {}),
    }, cause)
  }
  const sequenceIssue = stage === 'graph_validation' && cause instanceof Error &&
    /^(?:sequence_(?:output_[a-z_]+|revision_conflict|track_clip_invalid)|local_media_artifact_unavailable)(?::|$)/u.test(cause.message)
    ? cause.message : undefined
  throw new CanvasCommandRejectedError({ code, stage, ...(sequenceIssue ? { sequenceIssue } : {}), retryable: code === 'canvas_persistence_failed' }, cause)
}
