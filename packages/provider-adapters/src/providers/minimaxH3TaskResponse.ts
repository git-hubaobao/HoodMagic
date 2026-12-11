import { normalizeVideoTaskStatus, type VideoTask } from '@hoodmagic/video-core'

import { asRecord, extractUsage, getPath, secondsToIso, stringValue, VideoProviderError } from '../common'

type TaskFallback = Pick<VideoTask, 'provider' | 'model' | 'createdAt' | 'updatedAt'> & Partial<VideoTask>

export const mapMiniMaxH3TaskResponse = (responseBody: unknown, fallback: TaskFallback): VideoTask => {
  const root = asRecord(responseBody)
  const task = asRecord(root.task)
  const providerTaskId = stringValue(task.id)
  const rawStatus = stringValue(task.status)
  if (!providerTaskId || !rawStatus) {
    throw new VideoProviderError(
      'minimax_task_response_invalid',
      'MiniMax provider task response is missing an id or status.',
    )
  }

  const status = normalizeVideoTaskStatus(rawStatus)
  if (status === 'unknown' || status === 'expired') {
    throw new VideoProviderError(
      'minimax_task_status_invalid',
      'MiniMax provider returned an undocumented task status.',
    )
  }
  const contentUrl = stringValue(getPath(task, ['content', 'url']))
  if (status === 'succeeded' && !contentUrl) {
    throw new VideoProviderError(
      'minimax_output_missing',
      'MiniMax provider reported success without the documented video output URL.',
    )
  }
  const { error: fallbackError, raw: _raw, ...fallbackWithoutError } = fallback
  const errorMessage = stringValue(getPath(task, ['error', 'message'])) ?? fallback.error?.message
  const errorCode = stringValue(getPath(task, ['error', 'code'])) ?? fallback.error?.code
  const updatedAt = secondsToIso(task.updated_at) ?? new Date().toISOString()
  const completedAt =
    status === 'succeeded' || status === 'failed' || status === 'cancelled' ? updatedAt : fallback.completedAt
  const usage = extractUsage(task.usage)

  return {
    ...fallbackWithoutError,
    id: fallback.id ?? providerTaskId,
    provider: 'minimax',
    providerTaskId,
    status,
    rawStatus,
    model: stringValue(task.model) ?? fallback.model,
    createdAt: secondsToIso(task.created_at) ?? fallback.createdAt,
    updatedAt,
    ...(contentUrl ? { videoUrl: contentUrl } : {}),
    ...(usage ? { usage } : {}),
    ...(completedAt ? { completedAt } : {}),
    ...(status === 'succeeded' || !errorMessage
      ? {}
      : { error: { ...(errorCode ? { code: errorCode } : {}), message: errorMessage } }),
    ...(status === 'succeeded' || errorMessage ? {} : fallbackError ? { error: fallbackError } : {}),
  }
}
