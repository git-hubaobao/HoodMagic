import type {
  AddChatResultToCanvasRequest,
  ChatResultCanvasTarget,
  ChatResultSource,
  ConvertChatResultCanvasNodeRequest,
} from './chatResultCanvasTransfer'
import { ChatResultCanvasTransferError } from './chatResultCanvasTransfer'

const invalid = (): never => {
  throw new ChatResultCanvasTransferError('transfer_request_invalid', false)
}
export const transferRecord = (input: unknown, keys: readonly string[]): Record<string, unknown> => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid()
  const value = input as Record<string, unknown>
  if (Object.keys(value).some((key) => !keys.includes(key))) return invalid()
  return value
}
export const transferIdentity = (value: unknown): string => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/u.test(value)) return invalid()
  return value
}
export const transferRevision = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return invalid()
  return value
}
export const parseChatResultSource = (input: unknown): ChatResultSource => {
  const value = transferRecord(input, ['kind', 'workspaceItemId', 'taskId', 'artifactId', 'messageId', 'runId'])
  const workspaceItemId = transferIdentity(value.workspaceItemId)
  if (value.kind === 'image_artifact') {
    transferRecord(input, ['kind', 'workspaceItemId', 'taskId', 'artifactId'])
    return {
      kind: value.kind,
      workspaceItemId,
      taskId: transferIdentity(value.taskId),
      artifactId: transferIdentity(value.artifactId),
    }
  }
  if (value.kind === 'video_task') {
    transferRecord(input, ['kind', 'workspaceItemId', 'taskId'])
    return { kind: value.kind, workspaceItemId, taskId: transferIdentity(value.taskId) }
  }
  if (value.kind === 'generation_artifact') {
    transferRecord(input, ['kind', 'workspaceItemId', 'messageId', 'runId', 'artifactId'])
    return {
      kind: value.kind,
      workspaceItemId,
      runId: transferIdentity(value.runId),
      artifactId: transferIdentity(value.artifactId),
      ...(value.messageId === undefined ? {} : { messageId: transferIdentity(value.messageId) }),
    }
  }
  return invalid()
}
const parseTarget = (input: unknown): ChatResultCanvasTarget => {
  const value = transferRecord(input, ['kind', 'workspaceItemId', 'expectedGraphRevision', 'title', 'folderId'])
  if (value.kind === 'existing') {
    transferRecord(input, ['kind', 'workspaceItemId', 'expectedGraphRevision'])
    return {
      kind: value.kind,
      workspaceItemId: transferIdentity(value.workspaceItemId),
      expectedGraphRevision: transferRevision(value.expectedGraphRevision),
    }
  }
  if (value.kind === 'new') {
    transferRecord(input, ['kind', 'title', 'folderId'])
    if (
      typeof value.title !== 'string' ||
      !value.title.trim() ||
      value.title.trim().length > 120 ||
      [...value.title].some((character) => character.charCodeAt(0) <= 31 || character.charCodeAt(0) === 127)
    )
      return invalid()
    return {
      kind: value.kind,
      title: value.title.trim(),
      ...(value.folderId === undefined ? {} : { folderId: transferIdentity(value.folderId) }),
    }
  }
  return invalid()
}
export const parseAddChatResultToCanvasRequest = (input: unknown): AddChatResultToCanvasRequest => {
  const value = transferRecord(input, ['operationId', 'source', 'target'])
  return {
    operationId: transferIdentity(value.operationId),
    source: parseChatResultSource(value.source),
    target: parseTarget(value.target),
  }
}
export const parseLegacyChatResultTarget = (input: unknown): { workflowId: string; nodeId: string } => {
  const value = transferRecord(input, ['workflowId', 'nodeId'])
  return { workflowId: transferIdentity(value.workflowId), nodeId: transferIdentity(value.nodeId) }
}
export const parseConvertChatResultCanvasNodeRequest = (input: unknown): ConvertChatResultCanvasNodeRequest => {
  const value = transferRecord(input, ['operationId', 'workflowId', 'nodeId', 'expectedGraphRevision'])
  return {
    operationId: transferIdentity(value.operationId),
    workflowId: transferIdentity(value.workflowId),
    nodeId: transferIdentity(value.nodeId),
    expectedGraphRevision: transferRevision(value.expectedGraphRevision),
  }
}
