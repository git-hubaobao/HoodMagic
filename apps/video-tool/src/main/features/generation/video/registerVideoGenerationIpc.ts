import { ipcMain } from 'electron'

import {
  type CancelVideoGenerationRequest,
  type DetectVideoFacesRequest,
  type PinVideoArtifactRequest,
  type ResumeVideoAutoSelectionRequest,
  type RetryVideoGenerationRequest,
  type ReconcileVideoGenerationResultRequest,
  type StartVideoGenerationRequest,
  VIDEO_GENERATION_V2_IPC_CHANNELS,
  type VideoGenerationEventsRequest,
  type VideoGenerationNodeViewRequest,
} from '../../../../shared/ipc/videoGeneration'
import type { VideoGenerationRuntime } from './VideoGenerationRuntime'

const record = (value: unknown, allowed: readonly string[], label: string): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${label} must be an object.`)
  const candidate = value as Record<string, unknown>
  if (Object.keys(candidate).some((key) => !allowed.includes(key))) {
    throw new TypeError(`${label} has an unknown field.`)
  }
  return candidate
}

const identifier = (value: unknown, label: string, maximum = 256): string => {
  if (
    typeof value !== 'string' ||
    !value ||
    value.trim() !== value ||
    value.length > maximum ||
    [...value].some((character) => {
      const codeUnit = character.charCodeAt(0)
      return codeUnit <= 0x1f || codeUnit === 0x7f
    })
  ) {
    throw new TypeError(`${label} is invalid.`)
  }
  return value
}

const nonNegativeRevision = (value: unknown, label: string): number => {
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new TypeError(`${label} is invalid.`)
  return value as number
}

const startRequest = (value: unknown): StartVideoGenerationRequest => {
  const request = record(
    value,
    ['commandId', 'workflowId', 'nodeId', 'expectedNodeRevision'],
    'Video generation command',
  )
  return Object.freeze({
    commandId: identifier(request.commandId, 'commandId'),
    workflowId: identifier(request.workflowId, 'workflowId'),
    nodeId: identifier(request.nodeId, 'nodeId'),
    expectedNodeRevision: nonNegativeRevision(request.expectedNodeRevision, 'expectedNodeRevision'),
  })
}

const identifiers = <T extends object>(value: unknown, keys: readonly (keyof T & string)[], label: string): T => {
  const candidate = record(value, keys, label)
  return Object.fromEntries(keys.map((key) => [key, identifier(candidate[key], key)])) as T
}

export const registerVideoGenerationIpc = (runtime: VideoGenerationRuntime): void => {
  ipcMain.handle(VIDEO_GENERATION_V2_IPC_CHANNELS.detectFaces, (_event, value: unknown) => {
    const request = record(value, ['draftId','modelConfigId','workflowId','source'], 'Face detection')
    const source = record(request.source, ['kind','assetId','runId','artifactId'], 'Face detection source')
    const draftId = identifier(request.draftId, 'draftId')
    if (!/^(?:chat|canvas):/u.test(draftId)) throw new TypeError('Face detection draft scope is invalid.')
    let selected: DetectVideoFacesRequest['source']
    if (source.kind === 'asset' && !('runId' in source) && !('artifactId' in source))
      selected = {kind:'asset',assetId:identifier(source.assetId,'assetId')}
    else if (source.kind === 'generation_artifact' && !('assetId' in source))
      selected = {kind:'generation_artifact',runId:identifier(source.runId,'runId'),artifactId:identifier(source.artifactId,'artifactId')}
    else throw new TypeError('Face detection source is invalid.')
    return runtime.detectFaces({draftId,modelConfigId:identifier(request.modelConfigId,'modelConfigId'),workflowId:identifier(request.workflowId,'workflowId'),source:selected})
  })
  ipcMain.handle(VIDEO_GENERATION_V2_IPC_CHANNELS.invalidateFaces, (_event, value: unknown) => {
    const request = identifiers<{draftId:string}>(value, ['draftId'], 'Face detection invalidation')
    return runtime.invalidateFaces(request.draftId)
  })
  ipcMain.handle(VIDEO_GENERATION_V2_IPC_CHANNELS.start, (_event, value: unknown) => runtime.start(startRequest(value)))
  ipcMain.handle(VIDEO_GENERATION_V2_IPC_CHANNELS.retrySameSnapshot, (_event, value: unknown) => {
    const request = identifiers<RetryVideoGenerationRequest>(value, ['commandId', 'sourceRunId'], 'Retry video command')
    return runtime.retrySameSnapshot(request.sourceRunId, request.commandId)
  })
  ipcMain.handle(VIDEO_GENERATION_V2_IPC_CHANNELS.reconcileResult, (_event, value: unknown) => {
    const request = identifiers<ReconcileVideoGenerationResultRequest>(
      value,
      ['commandId', 'sourceRunId'],
      'Reconcile video result command',
    )
    return runtime.reconcileProviderResult(request.sourceRunId, request.commandId)
  })
  ipcMain.handle(VIDEO_GENERATION_V2_IPC_CHANNELS.cancel, (_event, value: unknown) => {
    const request = identifiers<CancelVideoGenerationRequest>(value, ['commandId', 'runId'], 'Cancel video command')
    return runtime.cancel(request.runId, request.commandId)
  })
  ipcMain.handle(VIDEO_GENERATION_V2_IPC_CHANNELS.getNodeView, (_event, value: unknown) => {
    const request = identifiers<VideoGenerationNodeViewRequest>(value, ['workflowId', 'nodeId'], 'Video node query')
    return runtime.getNodeView(request.workflowId, request.nodeId)
  })
  ipcMain.handle(VIDEO_GENERATION_V2_IPC_CHANNELS.readEvents, (_event, value: unknown) => {
    const request = record(value, ['workflowId', 'afterSequence', 'limit'], 'Video event query')
    const afterSequence = nonNegativeRevision(request.afterSequence, 'afterSequence')
    if (
      request.limit !== undefined &&
      (!Number.isSafeInteger(request.limit) || (request.limit as number) < 1 || (request.limit as number) > 500)
    ) {
      throw new TypeError('Video event query limit is invalid.')
    }
    return runtime.readEvents(
      identifier(request.workflowId, 'workflowId'),
      afterSequence,
      request.limit as VideoGenerationEventsRequest['limit'],
    )
  })
  ipcMain.handle(VIDEO_GENERATION_V2_IPC_CHANNELS.pinArtifact, (_event, value: unknown) => {
    const request = record(
      value,
      ['commandId', 'workflowId', 'nodeId', 'runId', 'artifactId', 'expectedSelectionRevision'],
      'Pin video artifact command',
    )
    return runtime.pinArtifact({
      commandId: identifier(request.commandId, 'commandId'),
      workflowId: identifier(request.workflowId, 'workflowId'),
      nodeId: identifier(request.nodeId, 'nodeId'),
      runId: identifier(request.runId, 'runId'),
      artifactId: identifier(request.artifactId, 'artifactId'),
      expectedSelectionRevision: nonNegativeRevision(request.expectedSelectionRevision, 'expectedSelectionRevision'),
    } satisfies PinVideoArtifactRequest)
  })
  ipcMain.handle(VIDEO_GENERATION_V2_IPC_CHANNELS.resumeAutoSelection, (_event, value: unknown) => {
    const request = record(
      value,
      ['commandId', 'workflowId', 'nodeId', 'expectedSelectionRevision'],
      'Resume video selection command',
    )
    return runtime.resumeAutoSelection({
      commandId: identifier(request.commandId, 'commandId'),
      workflowId: identifier(request.workflowId, 'workflowId'),
      nodeId: identifier(request.nodeId, 'nodeId'),
      expectedSelectionRevision: nonNegativeRevision(request.expectedSelectionRevision, 'expectedSelectionRevision'),
    } satisfies ResumeVideoAutoSelectionRequest)
  })
}
