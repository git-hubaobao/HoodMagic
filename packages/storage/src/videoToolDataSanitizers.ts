import type { VideoLocalSaveStatus, VideoTask, VideoTaskError, VideoTaskOrigin } from '@hoodmagic/video-core'
import { sanitizeVideoTaskAcceptedRecipe } from '@hoodmagic/video-core'
import type { VideoConversation, VideoProject } from './schema/types'
import { sanitizeVideoTokenEstimateSnapshot } from './usage'
import { asNumber, asRecord, asString, isVideoProviderType, missingTimestampFallback } from './videoToolDataDefaults'
import { sanitizeChatVideoDraft, type VideoFolder, type WorkspaceItem } from './workspace'
import { chatVideoDraftRevision, parseChatVideoDraftReceipts } from './chatVideoDraftRevision'

const sanitizeTaskOrigin = (value: unknown): VideoTaskOrigin | undefined => {
  const record = asRecord(value)

  if (record.kind === 'quick_generate') {
    const conversationId = asString(record.conversationId, '').trim()
    return {
      kind: 'quick_generate',
      ...(conversationId ? { conversationId } : {}),
    }
  }

  if (record.kind === 'workflow') {
    const projectId = asString(record.projectId, '').trim()
    const workflowId = asString(record.workflowId, '').trim()
    const nodeId = asString(record.nodeId, '').trim()
    const runId = asString(record.runId, '').trim()

    if (projectId && workflowId && nodeId && runId) {
      return { kind: 'workflow', projectId, workflowId, nodeId, runId }
    }
  }

  return undefined
}

const videoLocalSaveStatuses = new Set<VideoLocalSaveStatus>(['pending', 'saved', 'failed'])

const sanitizeVideoLocalSaveError = (value: unknown): VideoTaskError | undefined => {
  const record = asRecord(value)
  const message = asString(record.message, '')
  if (!message || message.length > 1_024) return undefined

  const code = typeof record.code === 'string' && /^[a-z0-9_]{1,128}$/u.test(record.code) ? record.code : undefined
  const type = typeof record.type === 'string' && record.type.length <= 128 ? record.type : undefined
  return {
    message,
    ...(code ? { code } : {}),
    ...(type ? { type } : {}),
  }
}

export const sanitizeTask = (value: unknown): VideoTask | undefined => {
  const record = asRecord(value)
  const id = asString(record.id, '').trim()
  const provider = isVideoProviderType(record.provider) ? record.provider : undefined
  const model = asString(record.model, '').trim()
  const createdAt = asString(record.createdAt, '')

  if (!id || !provider || !model || !createdAt) {
    return undefined
  }

  const origin = sanitizeTaskOrigin(record.origin)
  const tokenEstimateSnapshot = sanitizeVideoTokenEstimateSnapshot(record.tokenEstimateSnapshot)
  const acceptedRecipe = sanitizeVideoTaskAcceptedRecipe(record.acceptedRecipe)
  const rawOrigin = asRecord(record.origin)
  if (rawOrigin.kind === 'workflow' && !origin) {
    return undefined
  }
  if (Object.hasOwn(record, 'tokenEstimateSnapshot') && !tokenEstimateSnapshot) {
    return undefined
  }

  const {
    hidden: _hidden,
    origin: _origin,
    prompt: _prompt,
    request: _request,
    acceptedRecipe: _acceptedRecipe,
    protocol: _protocol,
    tokenEstimateSnapshot: _tokenEstimateSnapshot,
    localSaveStatus: _localSaveStatus,
    outputDurationSeconds: _outputDurationSeconds,
    localSaveError: _localSaveError,
    ...taskWithoutOrigin
  } = record
  const requestRecord = asRecord(record.request)
  const { prompt: _requestPrompt, ...requestWithoutPrompt } = requestRecord
  const hasRequest = record.request !== null && typeof record.request === 'object' && !Array.isArray(record.request)
  const localSaveStatus = videoLocalSaveStatuses.has(record.localSaveStatus as VideoLocalSaveStatus)
    ? (record.localSaveStatus as VideoLocalSaveStatus)
    : undefined
  const localSaveError = localSaveStatus === 'failed' ? sanitizeVideoLocalSaveError(record.localSaveError) : undefined

  return {
    ...taskWithoutOrigin,
    id,
    provider,
    model,
    createdAt,
    ...(typeof record.prompt === 'string' ? { prompt: record.prompt } : {}),
    ...(record.protocol === 'volcengine-seedance' ? { protocol: 'volcengine-seedance' as const } : {}),
    ...(hasRequest
      ? {
          request: {
            ...requestWithoutPrompt,
            ...(typeof requestRecord.prompt === 'string' ? { prompt: requestRecord.prompt } : {}),
          },
        }
      : {}),
    ...(record.hidden === true ? { hidden: true } : {}),
    ...(origin ? { origin } : {}),
    ...(tokenEstimateSnapshot ? { tokenEstimateSnapshot } : {}),
    ...(acceptedRecipe ? { acceptedRecipe } : {}),
    ...(localSaveStatus ? { localSaveStatus } : {}),
    ...(typeof record.outputDurationSeconds === 'number' && Number.isFinite(record.outputDurationSeconds) && record.outputDurationSeconds > 0 ? { outputDurationSeconds: record.outputDurationSeconds } : {}),
    ...(localSaveError ? { localSaveError } : {}),
  } as VideoTask
}

export const sanitizeProject = (value: unknown, index: number): VideoProject | undefined => {
  const record = asRecord(value)
  const id = asString(record.id, '').trim()
  const name = asString(record.name, '').trim()
  const createdAt = asString(record.createdAt, missingTimestampFallback)
  const updatedAt = asString(record.updatedAt, createdAt)

  if (!id || !name) {
    return undefined
  }

  return {
    id,
    name,
    createdAt,
    updatedAt,
    sortOrder: asNumber(record.sortOrder, index),
  }
}

export const sanitizeConversation = (value: unknown, index: number): VideoConversation | undefined => {
  const record = asRecord(value)
  const id = asString(record.id, '').trim()
  const title = asString(record.title, '').trim()
  const createdAt = asString(record.createdAt, missingTimestampFallback)
  const updatedAt = asString(record.updatedAt, createdAt)
  const taskIds = Array.isArray(record.taskIds)
    ? record.taskIds.filter((taskId): taskId is string => typeof taskId === 'string' && taskId.trim().length > 0)
    : []

  if (!id || !title) {
    return undefined
  }

  return {
    id,
    title,
    createdAt,
    updatedAt,
    sortOrder: asNumber(record.sortOrder, index),
    ...(typeof record.projectId === 'string' && record.projectId.trim() ? { projectId: record.projectId } : {}),
    ...(typeof record.lastMessageAt === 'string' ? { lastMessageAt: record.lastMessageAt } : {}),
    taskIds,
  }
}

export const sanitizeFolder = (value: unknown, index: number): VideoFolder | undefined => sanitizeProject(value, index)

export const sanitizeWorkspaceItem = (
  value: unknown,
  index: number,
  folderIds: ReadonlySet<string>,
): WorkspaceItem | undefined => {
  const record = asRecord(value)
  const id = asString(record.id, '').trim()
  const title = asString(record.title, '').trim()
  const createdAt = asString(record.createdAt, missingTimestampFallback)
  const updatedAt = asString(record.updatedAt, createdAt)
  const folderId = asString(record.folderId, '').trim()
  const base = {
    id,
    title,
    ...(folderId && folderIds.has(folderId) ? { folderId } : {}),
    createdAt,
    updatedAt,
    sortOrder: asNumber(record.sortOrder, index),
  }

  if (!id || !title) {
    return undefined
  }

  if (record.kind === 'chat') {
    const seenTaskIds = new Set<string>()
    const taskIds = Array.isArray(record.taskIds)
      ? record.taskIds.filter((taskId): taskId is string => {
          if (typeof taskId !== 'string' || !taskId.trim() || seenTaskIds.has(taskId)) {
            return false
          }
          seenTaskIds.add(taskId)
          return true
        })
      : []

    return {
      ...base,
      kind: 'chat',
      ...(sanitizeChatVideoDraft(record.videoDraft) ? { videoDraft: sanitizeChatVideoDraft(record.videoDraft)! } : {}),
      ...(record.videoDraftRevision === undefined ? {} : { videoDraftRevision: chatVideoDraftRevision(record.videoDraftRevision) }),
      ...(record.videoDraftReceipts === undefined ? {} : { videoDraftReceipts: parseChatVideoDraftReceipts(record.videoDraftReceipts)! }),
      ...(record.generationMode === 'text' || record.generationMode === 'image' || record.generationMode === 'video' || record.generationMode === 'audio'
        ? { generationMode: record.generationMode }
        : {}),
      ...(typeof record.lastMessageAt === 'string' ? { lastMessageAt: record.lastMessageAt } : {}),
      taskIds,
    }
  }

  if (record.kind === 'canvas') {
    return {
      ...base,
      kind: 'canvas',
      workflowOwnerId: asString(record.workflowOwnerId, '').trim() || id,
    }
  }

  return undefined
}
