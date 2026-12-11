import type { VideoTask } from '@hoodmagic/video-core'

/** Submission failures can have an unknown upstream outcome even when locally failed. */
export const canRegenerateHistoricalVideo = (task: Pick<VideoTask, 'status' | 'error'>): boolean => {
  if (!['succeeded', 'failed', 'cancelled', 'expired'].includes(task.status)) return false
  if (task.status !== 'failed') return true
  return !['video_task_create_failed', 'third_party_video_http_error', 'third_party_video_business_error'].includes(task.error?.code ?? '')
}
