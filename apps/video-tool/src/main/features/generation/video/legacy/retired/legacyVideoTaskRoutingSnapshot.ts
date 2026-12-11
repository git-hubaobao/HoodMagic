/**
 * Historical V1 sidecars are deliberately classified here rather than decoded
 * by the active V5 task runtime. They remain readable as local history but
 * cannot submit, retry, reconcile, cancel, or materialize a provider task.
 */
export const legacyVideoTaskRoutingSnapshotReason = (
  value: unknown,
): 'model_protocol_retired' | 'legacy_video_task_read_only' => {
  if (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    (value as Record<string, unknown>).contract === 'hoodmagic-openai-video-2026-07-28'
  ) {
    return 'model_protocol_retired'
  }
  return 'legacy_video_task_read_only'
}

export const isRetiredVideoProtocol = (value: unknown): boolean => value === 'hoodmagic-openai-video'
