import {
  isWorkflowRunInputReference,
  sanitizeWorkflowNodeRun,
  type VideoTaskError,
  type VideoTaskRoutingSnapshot,
  type VideoTaskUsage,
  type WorkflowInputSnapshot,
  type WorkflowNodeRun,
  type WorkflowRunOutput,
} from '@hoodmagic/video-core'
import { WorkflowRunValidationError } from './workflowRunValidationError'
import {
  asRecord,
  assertExactKeys,
  booleanValue,
  boundedStringValue,
  numberValue,
  optionalString,
  stringValue,
} from './workflowRunValueReaders'
import { parseWorkflowVideoRequest } from './workflowRunVideoRequest'

export { WorkflowRunValidationError } from './workflowRunValidationError'

export type WorkflowRunPrivateMetadata = {
  commandSignature?: string
}

export type WorkflowRunPersistenceEnvelope = {
  version: 1
  run: WorkflowNodeRun
  private: WorkflowRunPrivateMetadata
}

export type ParsedWorkflowRunRecord = {
  envelope: WorkflowRunPersistenceEnvelope
  legacy: boolean
}

const publicRunKeys = new Set([
  'id',
  'commandId',
  'workflowId',
  'nodeId',
  'status',
  'inputSnapshot',
  'inputFingerprint',
  'request',
  'taskId',
  'output',
  'error',
  'createdAt',
  'updatedAt',
  'completedAt',
])

const parseVideoTaskRoutingSnapshot = (value: unknown): VideoTaskRoutingSnapshot => {
  const record = asRecord(value, 'run.inputSnapshot.routingSnapshot')
  assertExactKeys(
    record,
    new Set(['providerProfileId', 'providerBaseUrl', 'protocol', 'upstreamModel', 'legacyProvider']),
    'run.inputSnapshot.routingSnapshot',
  )
  const providerProfileId = boundedStringValue(record, 'providerProfileId', 'run.inputSnapshot.routingSnapshot', 256)
  const providerBaseUrl = boundedStringValue(record, 'providerBaseUrl', 'run.inputSnapshot.routingSnapshot', 2_048)
  const upstreamModel = boundedStringValue(record, 'upstreamModel', 'run.inputSnapshot.routingSnapshot', 512)
  if (record.protocol !== 'volcengine-seedance') {
    throw new WorkflowRunValidationError('run.inputSnapshot.routingSnapshot.protocol is invalid.')
  }
  if (record.legacyProvider !== 'hoodmagic' && record.legacyProvider !== 'volcengine') {
    throw new WorkflowRunValidationError('run.inputSnapshot.routingSnapshot.legacyProvider is invalid.')
  }
  return {
    providerProfileId,
    providerBaseUrl,
    protocol: record.protocol,
    upstreamModel,
    legacyProvider: record.legacyProvider,
  }
}

const parseUsage = (value: unknown): VideoTaskUsage => {
  const record = asRecord(value, 'run.output.usage')
  assertExactKeys(record, new Set(['totalTokens', 'completionTokens', 'toolUsage']), 'run.output.usage')
  if (record.totalTokens !== undefined) numberValue(record, 'totalTokens', 'run.output.usage')
  if (record.completionTokens !== undefined) numberValue(record, 'completionTokens', 'run.output.usage')
  if (record.toolUsage !== undefined) {
    const toolUsage = asRecord(record.toolUsage, 'run.output.usage.toolUsage')
    assertExactKeys(toolUsage, new Set(['webSearch']), 'run.output.usage.toolUsage')
    if (toolUsage.webSearch !== undefined) {
      numberValue(toolUsage, 'webSearch', 'run.output.usage.toolUsage')
    }
  }
  return structuredClone(record) as VideoTaskUsage
}

const parseOutput = (value: unknown): WorkflowRunOutput => {
  const record = asRecord(value, 'run.output')
  assertExactKeys(
    record,
    new Set(['availability', 'videoUrl', 'localFilePath', 'localFileUrl', 'lastFrameUrl', 'usage', 'createdAt']),
    'run.output',
  )
  if (!['available', 'remote_expired', 'missing'].includes(String(record.availability))) {
    throw new WorkflowRunValidationError('run.output.availability is invalid.')
  }
  for (const key of ['videoUrl', 'localFilePath', 'localFileUrl', 'lastFrameUrl'] as const) {
    if (record[key] !== undefined) optionalString(record, key, 'run.output')
  }
  stringValue(record, 'createdAt', 'run.output')
  if (record.usage !== undefined) parseUsage(record.usage)
  return structuredClone(record) as WorkflowRunOutput
}

const parseError = (value: unknown): VideoTaskError => {
  const record = asRecord(value, 'run.error')
  assertExactKeys(record, new Set(['code', 'message', 'type']), 'run.error')
  stringValue(record, 'message', 'run.error')
  if (record.code !== undefined) optionalString(record, 'code', 'run.error')
  if (record.type !== undefined) optionalString(record, 'type', 'run.error')
  return structuredClone(record) as VideoTaskError
}

const parseSnapshot = (value: unknown): WorkflowInputSnapshot => {
  const record = asRecord(value, 'run.inputSnapshot')
  assertExactKeys(
    record,
    new Set([
      'promptNodeId',
      'prompt',
      'references',
      'provider',
      'providerProfileFingerprint',
      'model',
      'modelConfigId',
      'routingSnapshot',
      'resolution',
      'ratio',
      'duration',
      'generateAudio',
      'enableWebSearch',
      'watermark',
      'returnLastFrame',
    ]),
    'run.inputSnapshot',
  )
  stringValue(record, 'promptNodeId', 'run.inputSnapshot')
  if (typeof record.prompt !== 'string') {
    throw new WorkflowRunValidationError('run.inputSnapshot.prompt must be a string.')
  }
  if (!Array.isArray(record.references)) {
    throw new WorkflowRunValidationError('run.inputSnapshot.references must be an array.')
  }
  const references = record.references.map((reference, index) => {
    const item = asRecord(reference, `run.inputSnapshot.references[${index}]`)
    const label = `run.inputSnapshot.references[${index}]`
    if (Object.hasOwn(item, 'source')) {
      assertExactKeys(
        item,
        new Set(['nodeId', 'source', 'contentIdentity', 'resolvedUrl', 'order', 'mediaType', 'role']),
        label,
      )
      for (const key of ['nodeId', 'contentIdentity', 'resolvedUrl'] as const) {
        stringValue(item, key, label)
      }
      numberValue(item, 'order', label)
      const source = asRecord(item.source, `${label}.source`)
      assertExactKeys(source, new Set(['kind', 'workflowId', 'runId']), `${label}.source`)
      if (source.kind !== 'node_run') {
        throw new WorkflowRunValidationError(`${label}.source.kind must be node_run.`)
      }
      stringValue(source, 'workflowId', `${label}.source`)
      stringValue(source, 'runId', `${label}.source`)
      if (item.mediaType !== 'Video' || item.role !== 'reference_video') {
        throw new WorkflowRunValidationError(`${label} generated run references must use Video/reference_video.`)
      }
      return structuredClone(item) as WorkflowInputSnapshot['references'][number]
    }

    assertExactKeys(
      item,
      new Set(['nodeId', 'assetId', 'contentIdentity', 'resolvedUrl', 'order', 'mediaType', 'role']),
      label,
    )
    for (const key of ['nodeId', 'assetId', 'contentIdentity', 'resolvedUrl'] as const) {
      stringValue(item, key, label)
    }
    numberValue(item, 'order', label)
    const hasMediaType = item.mediaType !== undefined
    const hasRole = item.role !== undefined
    if (!hasMediaType && !hasRole) {
      return {
        ...structuredClone(item),
        mediaType: 'Image' as const,
        role: 'reference_image' as const,
      }
    }
    if (hasMediaType !== hasRole) {
      throw new WorkflowRunValidationError(`${label}.mediaType and role must be provided together.`)
    }
    const validPair =
      (item.mediaType === 'Image' && item.role === 'reference_image') ||
      (item.mediaType === 'Video' && item.role === 'reference_video') ||
      (item.mediaType === 'Audio' && item.role === 'reference_audio')
    if (!validPair) {
      throw new WorkflowRunValidationError(`${label}.mediaType and role do not form a valid pair.`)
    }
    return structuredClone(item) as WorkflowInputSnapshot['references'][number]
  })
  if (record.provider !== 'hoodmagic' && record.provider !== 'volcengine' && record.provider !== 'minimax') {
    throw new WorkflowRunValidationError('run.inputSnapshot.provider is invalid.')
  }
  stringValue(record, 'providerProfileFingerprint', 'run.inputSnapshot')
  stringValue(record, 'model', 'run.inputSnapshot')
  if (Object.hasOwn(record, 'modelConfigId')) {
    boundedStringValue(record, 'modelConfigId', 'run.inputSnapshot', 256)
  }
  if (Object.hasOwn(record, 'routingSnapshot')) {
    parseVideoTaskRoutingSnapshot(record.routingSnapshot)
  }
  if (!['480p', '720p', '768p', '1080p', '2k', '4k'].includes(String(record.resolution))) {
    throw new WorkflowRunValidationError('run.inputSnapshot.resolution is invalid.')
  }
  if (!['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'].includes(String(record.ratio))) {
    throw new WorkflowRunValidationError('run.inputSnapshot.ratio is invalid.')
  }
  numberValue(record, 'duration', 'run.inputSnapshot')
  for (const key of ['generateAudio', 'enableWebSearch', 'watermark', 'returnLastFrame'] as const) {
    booleanValue(record, key, 'run.inputSnapshot')
  }
  return { ...structuredClone(record), references } as WorkflowInputSnapshot
}

export const parseWorkflowNodeRun = (value: unknown): WorkflowNodeRun => {
  const record = asRecord(value, 'run')
  if (record.mediaKind === 'image' || record.mediaKind === 'video') {
    const sanitized = sanitizeWorkflowNodeRun(record)
    if (!sanitized) {
      throw new WorkflowRunValidationError(`run.${String(record.mediaKind)} discriminated record is invalid.`)
    }
    return structuredClone(sanitized)
  }
  assertExactKeys(record, publicRunKeys, 'run')
  const statuses = new Set([
    'preparing',
    'submitting',
    'queued',
    'running',
    'succeeded',
    'failed',
    'cancelled',
    'expired',
    'interrupted',
    'unknown',
  ])
  if (!statuses.has(String(record.status))) {
    throw new WorkflowRunValidationError('run.status is invalid.')
  }

  const run: WorkflowNodeRun = {
    id: stringValue(record, 'id', 'run'),
    commandId: stringValue(record, 'commandId', 'run'),
    workflowId: stringValue(record, 'workflowId', 'run'),
    nodeId: stringValue(record, 'nodeId', 'run'),
    status: record.status as WorkflowNodeRun['status'],
    inputSnapshot: parseSnapshot(record.inputSnapshot),
    inputFingerprint: stringValue(record, 'inputFingerprint', 'run'),
    request: parseWorkflowVideoRequest(record.request),
    ...(record.taskId !== undefined ? { taskId: stringValue(record, 'taskId', 'run') } : {}),
    ...(record.output !== undefined ? { output: parseOutput(record.output) } : {}),
    ...(record.error !== undefined ? { error: parseError(record.error) } : {}),
    createdAt: stringValue(record, 'createdAt', 'run'),
    updatedAt: stringValue(record, 'updatedAt', 'run'),
    ...(record.completedAt !== undefined ? { completedAt: stringValue(record, 'completedAt', 'run') } : {}),
  }
  for (const reference of run.inputSnapshot.references) {
    if (isWorkflowRunInputReference(reference) && reference.source.workflowId !== run.workflowId) {
      throw new WorkflowRunValidationError('run.inputSnapshot generated references must belong to run.workflowId.')
    }
  }
  return run
}

const parsePrivateMetadata = (value: unknown): WorkflowRunPrivateMetadata => {
  const record = asRecord(value, 'private run metadata')
  assertExactKeys(record, new Set(['commandSignature']), 'private run metadata')
  return {
    ...(record.commandSignature !== undefined
      ? { commandSignature: stringValue(record, 'commandSignature', 'private run metadata') }
      : {}),
  }
}

export const createWorkflowRunEnvelope = (
  run: WorkflowNodeRun,
  metadata: WorkflowRunPrivateMetadata = {},
): WorkflowRunPersistenceEnvelope => ({
  version: 1,
  run: parseWorkflowNodeRun(run),
  private: parsePrivateMetadata(metadata),
})

export const parseWorkflowRunRecord = (value: unknown): ParsedWorkflowRunRecord => {
  const record = asRecord(value, 'workflow run persistence envelope')
  if (record.version === 1 && Object.hasOwn(record, 'run')) {
    assertExactKeys(record, new Set(['version', 'run', 'private']), 'workflow run persistence envelope')
    return {
      envelope: {
        version: 1,
        run: parseWorkflowNodeRun(record.run),
        private: parsePrivateMetadata(record.private),
      },
      legacy: false,
    }
  }

  const legacy = { ...record }
  const commandSignature = legacy.commandSignature
  delete legacy.commandSignature
  return {
    envelope: createWorkflowRunEnvelope(
      parseWorkflowNodeRun(legacy),
      commandSignature === undefined ? {} : { commandSignature: stringValue(record, 'commandSignature', 'legacy run') },
    ),
    legacy: true,
  }
}
