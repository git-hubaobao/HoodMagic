import { type VideoGenerationRequest, validateVideoGenerationRequest } from '@hoodmagic/video-core'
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

const parseContent = (value: unknown): void => {
  if (!Array.isArray(value)) {
    throw new WorkflowRunValidationError('run.request.content must be an array.')
  }
  for (const [index, content] of value.entries()) {
    const record = asRecord(content, `run.request.content[${index}]`)
    const label = `run.request.content[${index}]`
    if (record.type === 'text') {
      assertExactKeys(record, new Set(['type', 'text']), label)
      if (typeof record.text !== 'string') {
        throw new WorkflowRunValidationError(`${label}.text must be a string.`)
      }
      continue
    }
    const mediaKey =
      record.type === 'image_url'
        ? 'image_url'
        : record.type === 'video_url'
          ? 'video_url'
          : record.type === 'audio_url'
            ? 'audio_url'
            : undefined
    if (!mediaKey) {
      throw new WorkflowRunValidationError(`${label}.type is invalid.`)
    }
    assertExactKeys(record, new Set(['type', mediaKey, 'role', 'assetType', 'name']), label)
    const media = asRecord(record[mediaKey], `${label}.${mediaKey}`)
    assertExactKeys(media, new Set(['url']), `${label}.${mediaKey}`)
    stringValue(media, 'url', `${label}.${mediaKey}`)
    if (record.role !== undefined && typeof record.role !== 'string') {
      throw new WorkflowRunValidationError(`${label}.role must be a string.`)
    }
    if (record.assetType !== undefined && typeof record.assetType !== 'string') {
      throw new WorkflowRunValidationError(`${label}.assetType must be a string.`)
    }
    if (record.name !== undefined && typeof record.name !== 'string') {
      throw new WorkflowRunValidationError(`${label}.name must be a string.`)
    }
  }
}

const modelCapabilityValidationIssueCodes = new Set([
  'resolution_not_supported',
  'ratio_not_supported',
  'smart_duration_not_supported',
  'duration_out_of_range',
  'tools_not_supported',
  'audio_not_supported',
  'last_frame_not_supported',
  'too_many_reference_images',
  'too_many_reference_videos',
  'too_many_reference_audios',
  'audio_requires_visual_reference',
])

export const parseWorkflowVideoRequest = (value: unknown): VideoGenerationRequest => {
  const record = asRecord(value, 'run.request')
  assertExactKeys(
    record,
    new Set([
      'provider',
      'conversationId',
      'model',
      'modelConfigId',
      'prompt',
      'mode',
      'content',
      'resolution',
      'ratio',
      'duration',
      'generateAudio',
      'seed',
      'watermark',
      'returnLastFrame',
      'tools',
      'callbackUrl',
    ]),
    'run.request',
  )
  if (record.provider !== 'hoodmagic' && record.provider !== 'volcengine' && record.provider !== 'minimax') {
    throw new WorkflowRunValidationError('run.request.provider is invalid.')
  }
  if (record.conversationId !== undefined && typeof record.conversationId !== 'string') {
    throw new WorkflowRunValidationError('run.request.conversationId must be a string.')
  }
  if (Object.hasOwn(record, 'modelConfigId')) {
    boundedStringValue(record, 'modelConfigId', 'run.request', 256)
  }
  stringValue(record, 'model', 'run.request')
  if (typeof record.prompt !== 'string') {
    throw new WorkflowRunValidationError('run.request.prompt must be a string.')
  }
  if (!['text_only', 'first_frame', 'first_last_frame', 'reference'].includes(String(record.mode))) {
    throw new WorkflowRunValidationError('run.request.mode is invalid.')
  }
  parseContent(record.content)
  if (!['480p', '720p', '768p', '1080p', '2k', '4k'].includes(String(record.resolution))) {
    throw new WorkflowRunValidationError('run.request.resolution is invalid.')
  }
  if (!['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'].includes(String(record.ratio))) {
    throw new WorkflowRunValidationError('run.request.ratio is invalid.')
  }
  numberValue(record, 'duration', 'run.request')
  booleanValue(record, 'generateAudio', 'run.request')
  if (record.seed !== undefined) numberValue(record, 'seed', 'run.request')
  if (record.watermark !== undefined) booleanValue(record, 'watermark', 'run.request')
  if (record.returnLastFrame !== undefined) booleanValue(record, 'returnLastFrame', 'run.request')
  if (record.callbackUrl !== undefined) optionalString(record, 'callbackUrl', 'run.request')
  if (record.tools !== undefined) {
    if (!Array.isArray(record.tools)) {
      throw new WorkflowRunValidationError('run.request.tools must be an array.')
    }
    for (const [index, tool] of record.tools.entries()) {
      const item = asRecord(tool, `run.request.tools[${index}]`)
      assertExactKeys(item, new Set(['type']), `run.request.tools[${index}]`)
      if (item.type !== 'web_search') {
        throw new WorkflowRunValidationError(`run.request.tools[${index}].type is invalid.`)
      }
    }
  }

  const request = structuredClone(record) as VideoGenerationRequest
  const validation = validateVideoGenerationRequest(request)
  const issues = validation.ok
    ? []
    : request.modelConfigId
      ? validation.issues.filter((issue) => !modelCapabilityValidationIssueCodes.has(issue.code))
      : validation.issues
  if (issues.length > 0) {
    throw new WorkflowRunValidationError(
      `run.request failed validation: ${issues.map((issue) => `${issue.code}: ${issue.message}`).join(' ')}`,
    )
  }
  return request
}
