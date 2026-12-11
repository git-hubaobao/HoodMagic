import {
  decodeNumber,
  decodeRecord,
  decodeString,
  decodeSuccessEnvelope,
  failContractDecode,
  optionalBoolean,
  optionalNumber,
  optionalRecord,
  optionalString,
} from './decode'
import type {
  HoodMagicMappedVideoTask,
  HoodMagicVideoCreateWire,
  HoodMagicVideoStatus,
  HoodMagicVideoTaskWire,
  HoodMagicWireError,
} from './wire'

const decodeProgress = (value: unknown, path: string): number | string | undefined => {
  if (value === undefined || value === null) {
    return undefined
  }
  return typeof value === 'number' ? decodeNumber(value, path) : decodeString(value, path)
}

const decodeWireError = (value: unknown, path: string): HoodMagicWireError | undefined => {
  const record = optionalRecord(value)
  if (!record) {
    return undefined
  }
  const message = optionalString(record.message, `${path}.message`)
  if (!message) {
    return undefined
  }
  const code = optionalString(record.code, `${path}.code`)
  return { message, ...(code ? { code } : {}) }
}

export const decodeVideoCreateResponse = (value: unknown): HoodMagicVideoCreateWire => {
  const root = decodeRecord(value, '$')
  const taskId = decodeString(root.task_id, 'task_id')
  const variant = root.object === 'video' || root.id !== undefined ? 'openai-video' : 'seedance'
  const rawStatus = optionalString(root.status, 'status')
  const model = optionalString(root.model, 'model')
  const progress = decodeProgress(root.progress, 'progress')
  const createdAtSeconds = optionalNumber(root.created_at, 'created_at')

  if (variant === 'openai-video') {
    const id = decodeString(root.id, 'id')
    if (id !== taskId) {
      return failContractDecode('id', 'same identity as task_id')
    }
    if (root.object !== 'video') {
      return failContractDecode('object', 'literal "video"')
    }
  }

  return {
    variant,
    taskId,
    ...(rawStatus ? { rawStatus } : {}),
    ...(model ? { model } : {}),
    ...(progress !== undefined ? { progress } : {}),
    ...(createdAtSeconds !== undefined ? { createdAtSeconds } : {}),
  }
}

const decodeSeedanceTaskResponse = (value: unknown): HoodMagicVideoTaskWire => {
  const root = decodeSuccessEnvelope(value)
  const data = decodeRecord(root.data, 'data')
  const taskId = decodeString(data.task_id, 'data.task_id')
  const rawStatus = decodeString(data.status, 'data.status')
  const nested = optionalRecord(data.data)
  const content = optionalRecord(nested?.content)
  const error = decodeWireError(nested?.error, 'data.data.error')
  const failReason = optionalString(data.fail_reason, 'data.fail_reason')
  // A provider may report SUCCESS shortly before its signed output URL is
  // visible. Keep that state decodable so the runtime can continue GET-only
  // reconciliation without losing the paid task identity.
  const videoUrl = optionalString(content?.video_url, 'data.data.content.video_url')
  const usage = optionalRecord(nested?.usage)
  const model = optionalString(nested?.model, 'data.data.model')
  const progress = decodeProgress(data.progress, 'data.progress')
  const generateAudio = optionalBoolean(nested?.generate_audio, 'data.data.generate_audio')
  const totalTokens = optionalNumber(usage?.total_tokens, 'data.data.usage.total_tokens')
  const completionTokens = optionalNumber(usage?.completion_tokens, 'data.data.usage.completion_tokens')
  const mappedError = error ?? (failReason ? { message: failReason } : undefined)

  return {
    variant: 'seedance',
    taskId,
    rawStatus,
    ...(model ? { model } : {}),
    ...(progress !== undefined ? { progress } : {}),
    ...(videoUrl ? { videoUrl } : {}),
    ...(generateAudio !== undefined ? { generateAudio } : {}),
    ...(totalTokens !== undefined || completionTokens !== undefined
      ? {
          usage: {
            ...(totalTokens !== undefined ? { totalTokens } : {}),
            ...(completionTokens !== undefined ? { completionTokens } : {}),
          },
        }
      : {}),
    ...(mappedError ? { error: mappedError } : {}),
  }
}

const decodeFlatVideoTaskResponse = (value: unknown): HoodMagicVideoTaskWire => {
  const root = decodeRecord(value, '$')
  const taskId = decodeString(root.id, 'id')
  if (root.object !== 'video') {
    return failContractDecode('object', 'literal "video"')
  }
  const rawStatus = decodeString(root.status, 'status')
  const videoUrl = optionalString(root.video_url, 'video_url')
  const error = decodeWireError(root.error, 'error')

  return {
    variant: 'openai-video',
    taskId,
    rawStatus,
    model: decodeString(root.model, 'model'),
    progress: decodeNumber(root.progress, 'progress'),
    createdAtSeconds: decodeNumber(root.created_at, 'created_at'),
    ...(optionalNumber(root.completed_at, 'completed_at') !== undefined
      ? { completedAtSeconds: decodeNumber(root.completed_at, 'completed_at') }
      : {}),
    ...(videoUrl ? { videoUrl } : {}),
    ...(error ? { error } : {}),
  }
}

export const decodeVideoTaskResponse = (value: unknown): HoodMagicVideoTaskWire => {
  const root = decodeRecord(value, '$')
  return root.code !== undefined || root.data !== undefined
    ? decodeSeedanceTaskResponse(value)
    : decodeFlatVideoTaskResponse(value)
}

export const decodeVideoCancelResponse = decodeFlatVideoTaskResponse

const normalizeVideoStatus = (rawStatus: string): HoodMagicVideoStatus => {
  switch (rawStatus.toLowerCase()) {
    case 'pending':
    case 'queued':
    case 'not_start':
      return 'queued'
    case 'processing':
    case 'running':
    case 'in_progress':
      return 'running'
    case 'success':
    case 'succeeded':
      return 'succeeded'
    case 'failure':
    case 'failed':
      return 'failed'
    case 'cancelled':
    case 'canceled':
      return 'cancelled'
    default:
      return 'unknown'
  }
}

const secondsToIso = (seconds: number | undefined): string | undefined => {
  return seconds === undefined ? undefined : new Date(seconds * 1000).toISOString()
}

export const mapVideoTaskWire = (wire: HoodMagicVideoTaskWire): HoodMagicMappedVideoTask => {
  const createdAt = secondsToIso(wire.createdAtSeconds)
  const completedAt = secondsToIso(wire.completedAtSeconds)
  return {
    provider: 'hoodmagic',
    providerTaskId: wire.taskId,
    status: normalizeVideoStatus(wire.rawStatus),
    rawStatus: wire.rawStatus,
    ...(wire.model ? { model: wire.model } : {}),
    ...(wire.progress !== undefined ? { progress: wire.progress } : {}),
    ...(createdAt ? { createdAt } : {}),
    ...(completedAt ? { completedAt } : {}),
    ...(wire.videoUrl ? { videoUrl: wire.videoUrl } : {}),
    ...(wire.generateAudio !== undefined ? { generateAudio: wire.generateAudio } : {}),
    ...(wire.usage ? { usage: wire.usage } : {}),
    ...(wire.error
      ? {
          error: {
            ...(wire.error.code ? { providerCode: wire.error.code } : {}),
            message: wire.error.message,
          },
        }
      : {}),
  }
}
