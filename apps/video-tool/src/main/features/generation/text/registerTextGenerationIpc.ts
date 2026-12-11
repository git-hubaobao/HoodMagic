import { ipcMain } from 'electron'

import {
  type CancelTextGenerationRequest,
  type ImportTextGenerationInputRequest,
  type PinTextArtifactRequest,
  type ResumeTextAutoSelectionRequest,
  type RetryTextGenerationRequest,
  type StartTextGenerationRequest,
  TEXT_GENERATION_IPC_CHANNELS,
  type TextGenerationEventsRequest,
  type TextGenerationNodeViewRequest,
} from '../../../../shared/ipc/textGeneration'
import type { TextGenerationRuntime } from './TextGenerationRuntime'

const identifier = (value: unknown, label: string): string => {
  if (typeof value !== 'string' || !value.trim() || value.length > 256) throw new Error(`${label} is invalid.`)
  return value
}

const exactRecord = (value: unknown, allowedKeys: readonly string[], label: string): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object.`)
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) throw new Error(`${label} must be a plain object.`)
  const record = value as Record<string, unknown>
  if (Object.keys(record).some((key) => !allowedKeys.includes(key))) {
    throw new Error(`${label} contains an unsupported field.`)
  }
  return record
}

const startRequest = (value: unknown): StartTextGenerationRequest => {
  const request = exactRecord(
    value,
    ['commandId', 'workflowId', 'nodeId', 'expectedNodeRevision'],
    'Text generation command',
  ) as StartTextGenerationRequest
  identifier(request.commandId, 'commandId')
  identifier(request.workflowId, 'workflowId')
  identifier(request.nodeId, 'nodeId')
  if (!Number.isSafeInteger(request.expectedNodeRevision) || request.expectedNodeRevision < 0) {
    throw new Error('Text generation command is invalid.')
  }
  return request
}

const importInputRequest = (value: unknown): ImportTextGenerationInputRequest => {
  const request = exactRecord(value, ['kind', 'bytes', 'name', 'mimeType'], 'Text generation input')
  if (
    !['image', 'markdown', 'document', 'video', 'audio'].includes(request.kind as string) ||
    !(request.bytes instanceof Uint8Array) ||
    request.bytes.byteLength < 1 ||
    typeof request.name !== 'string' ||
    !request.name.trim() ||
    request.name.length > 500 ||
    (request.mimeType !== undefined && (typeof request.mimeType !== 'string' || request.mimeType.length > 128))
  ) {
    throw new Error('Text generation input is invalid.')
  }
  return request as ImportTextGenerationInputRequest
}

const identifiers = <T extends object>(value: unknown, keys: readonly (keyof T & string)[], label: string): T => {
  const record = exactRecord(value, keys, label)
  return Object.fromEntries(keys.map((key) => [key, identifier(record[key], key)])) as T
}

const expectedSelectionRevision = (record: Record<string, unknown>): number => {
  const revision = record.expectedSelectionRevision
  if (!Number.isSafeInteger(revision) || (revision as number) < 0) {
    throw new Error('expectedSelectionRevision is invalid.')
  }
  return revision as number
}

const pinArtifactRequest = (value: unknown): PinTextArtifactRequest => {
  const record = exactRecord(
    value,
    ['commandId', 'workflowId', 'nodeId', 'runId', 'artifactId', 'expectedSelectionRevision'],
    'Pin text artifact command',
  )
  return {
    commandId: identifier(record.commandId, 'commandId'),
    workflowId: identifier(record.workflowId, 'workflowId'),
    nodeId: identifier(record.nodeId, 'nodeId'),
    runId: identifier(record.runId, 'runId'),
    artifactId: identifier(record.artifactId, 'artifactId'),
    expectedSelectionRevision: expectedSelectionRevision(record),
  }
}

const resumeAutoSelectionRequest = (value: unknown): ResumeTextAutoSelectionRequest => {
  const record = exactRecord(
    value,
    ['commandId', 'workflowId', 'nodeId', 'expectedSelectionRevision'],
    'Resume text selection command',
  )
  return {
    commandId: identifier(record.commandId, 'commandId'),
    workflowId: identifier(record.workflowId, 'workflowId'),
    nodeId: identifier(record.nodeId, 'nodeId'),
    expectedSelectionRevision: expectedSelectionRevision(record),
  }
}

export const registerTextGenerationIpc = (runtime: TextGenerationRuntime): void => {
  ipcMain.handle(TEXT_GENERATION_IPC_CHANNELS.importInput, (_event, request: unknown) =>
    runtime.importInput(importInputRequest(request)),
  )
  ipcMain.handle(TEXT_GENERATION_IPC_CHANNELS.start, (_event, request: unknown) => runtime.start(startRequest(request)))
  ipcMain.handle(TEXT_GENERATION_IPC_CHANNELS.retrySameSnapshot, (_event, request: unknown) => {
    const decoded = identifiers<RetryTextGenerationRequest>(request, ['sourceRunId', 'commandId'], 'Retry command')
    return runtime.retrySameSnapshot(decoded.sourceRunId, decoded.commandId)
  })
  ipcMain.handle(TEXT_GENERATION_IPC_CHANNELS.cancel, (_event, request: unknown) => {
    const decoded = identifiers<CancelTextGenerationRequest>(request, ['runId', 'commandId'], 'Cancel command')
    return runtime.cancel(decoded.runId, decoded.commandId)
  })
  ipcMain.handle(TEXT_GENERATION_IPC_CHANNELS.recoverLocalOutput, (_event, request: unknown) => {
    const decoded = identifiers<CancelTextGenerationRequest>(request, ['runId', 'commandId'], 'Recover local output command')
    return runtime.recoverLocalOutput(decoded.runId, decoded.commandId)
  })
  ipcMain.handle(TEXT_GENERATION_IPC_CHANNELS.getNodeView, (_event, request: unknown) => {
    const decoded = identifiers<TextGenerationNodeViewRequest>(
      request,
      ['workflowId', 'nodeId'],
      'Text node view query',
    )
    return runtime.getNodeView(decoded.workflowId, decoded.nodeId)
  })
  ipcMain.handle(TEXT_GENERATION_IPC_CHANNELS.readEvents, (_event, value: unknown) => {
    const request = exactRecord(
      value,
      ['workflowId', 'afterSequence', 'limit'],
      'Text event query',
    ) as TextGenerationEventsRequest
    identifier(request.workflowId, 'workflowId')
    if (
      !Number.isSafeInteger(request.afterSequence) ||
      request.afterSequence < 0 ||
      (request.limit !== undefined &&
        (!Number.isSafeInteger(request.limit) || request.limit < 1 || request.limit > 1_000))
    ) {
      throw new Error('Text generation event query is invalid.')
    }
    return runtime.readEvents(request.workflowId, request.afterSequence, request.limit)
  })
  ipcMain.handle(TEXT_GENERATION_IPC_CHANNELS.pinArtifact, (_event, request: unknown) =>
    runtime.pinArtifact(pinArtifactRequest(request)),
  )
  ipcMain.handle(TEXT_GENERATION_IPC_CHANNELS.resumeAutoSelection, (_event, request: unknown) =>
    runtime.resumeAutoSelection(resumeAutoSelectionRequest(request)),
  )
}
