import {
  textGenerationInputLimits,
  type WorkflowTextGenerationAttachment,
  type WorkflowTextGenerationNode,
  type WorkflowTextVideoProcessing,
} from './shared/types/workflowTextGeneration'
import { isWorkflowGenerationNodeLabelMode, normalizeWorkflowGenerationNodeLabel } from './workflowGenerationNodeLabel'
import { workflowLimits } from './workflowPolicy'
import { hasExactKeys, hasOwn, isNonBlankString, isRecord, isSafeIntegerAtLeast } from './workflowSanitizerPrimitives'

const INPUT_HASH = /^[a-f0-9]{64}$/u

export const sanitizeTextAudioProcessing = (value: unknown): import('./shared/types/workflowTextGeneration').WorkflowTextAudioProcessing | undefined => {
  if (!isRecord(value) || !hasExactKeys(value, ['mode'], ['transcriptionModelConfigId']) ||
    (value.mode !== 'native' && value.mode !== 'transcription-required') ||
    value.transcriptionModelConfigId !== undefined && (value.mode !== 'transcription-required' || !isNonBlankString(value.transcriptionModelConfigId, 256) || /[\x00-\x1f]/u.test(value.transcriptionModelConfigId))) return undefined
  return { mode: value.mode, ...(typeof value.transcriptionModelConfigId === 'string' ? { transcriptionModelConfigId: value.transcriptionModelConfigId } : {}) }
}

export const sanitizeTextVideoProcessing = (
  value: unknown,
  durationSeconds?: number,
): WorkflowTextVideoProcessing | undefined => {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ['mode', 'startSeconds', 'endSeconds', 'maxFrames']) ||
    (value.mode !== 'frame-analysis' && value.mode !== 'native') ||
    typeof value.startSeconds !== 'number' ||
    !Number.isFinite(value.startSeconds) ||
    value.startSeconds < 0 ||
    typeof value.endSeconds !== 'number' ||
    !Number.isFinite(value.endSeconds) ||
    value.endSeconds <= value.startSeconds ||
    value.endSeconds > (durationSeconds ?? textGenerationInputLimits.maxMediaDurationSeconds) ||
    !isSafeIntegerAtLeast(value.maxFrames, 1) ||
    (value.maxFrames as number) > textGenerationInputLimits.maxVideoFrames
  ) return undefined
  return { mode: value.mode, startSeconds: value.startSeconds, endSeconds: value.endSeconds, maxFrames: value.maxFrames as number }
}

export const sanitizeTextAttachments = (value: unknown): readonly WorkflowTextGenerationAttachment[] | undefined => {
  if (!Array.isArray(value) || value.length > textGenerationInputLimits.maxAttachments) return undefined
  const attachments: WorkflowTextGenerationAttachment[] = []
  let markdownAttachments = 0
  let markdownCharacters = 0
  for (const candidate of value) {
    if (!isRecord(candidate) || typeof candidate.kind !== 'string') return undefined
    if (
      typeof candidate.inputId !== 'string' ||
      !INPUT_HASH.test(candidate.inputId) ||
      candidate.contentHash !== candidate.inputId ||
      candidate.contentIdentity !== `sha256:${candidate.inputId}`
    ) {
      return undefined
    }
    if (candidate.kind === 'image') {
      if (
        !hasExactKeys(
          candidate,
          ['kind', 'inputId', 'contentHash', 'contentIdentity', 'mimeType', 'width', 'height', 'sizeBytes'],
          ['name'],
        ) ||
        (hasOwn(candidate, 'name') && !isNonBlankString(candidate.name, 500)) ||
        !['image/png', 'image/jpeg', 'image/webp'].includes(candidate.mimeType as string) ||
        !isSafeIntegerAtLeast(candidate.width, 1) ||
        !isSafeIntegerAtLeast(candidate.height, 1) ||
        !isSafeIntegerAtLeast(candidate.sizeBytes, 1) ||
        (candidate.sizeBytes as number) > 25 * 1024 * 1024
      ) {
        return undefined
      }
      attachments.push(candidate as WorkflowTextGenerationAttachment)
      continue
    }
    if (candidate.kind === 'video' || candidate.kind === 'audio') {
      const video = candidate.kind === 'video'
      if (
        !hasExactKeys(candidate,
          ['kind', 'inputId', 'contentHash', 'contentIdentity', 'name', 'mimeType', 'sizeBytes', 'processing',
            ...(video ? ['durationSeconds'] : [])],
          video ? ['width', 'height'] : ['durationSeconds']) ||
        !isNonBlankString(candidate.name, 500) ||
        !isNonBlankString(candidate.mimeType, 128) ||
        (video ? !['video/mp4', 'video/webm', 'video/quicktime'].includes(candidate.mimeType) : !/^audio\/[a-z0-9.+-]+$/iu.test(candidate.mimeType)) ||
        !isSafeIntegerAtLeast(candidate.sizeBytes, 1) ||
        (candidate.sizeBytes as number) > (video ? textGenerationInputLimits.maxVideoBytes : textGenerationInputLimits.maxAudioBytes) ||
        (hasOwn(candidate, 'durationSeconds') &&
          (typeof candidate.durationSeconds !== 'number' || !Number.isFinite(candidate.durationSeconds) ||
            candidate.durationSeconds <= 0 || candidate.durationSeconds > textGenerationInputLimits.maxMediaDurationSeconds)) ||
        (hasOwn(candidate, 'width') && !isSafeIntegerAtLeast(candidate.width, 1)) ||
        (hasOwn(candidate, 'height') && !isSafeIntegerAtLeast(candidate.height, 1)) ||
        (video
          ? !sanitizeTextVideoProcessing(candidate.processing, candidate.durationSeconds as number)
          : !sanitizeTextAudioProcessing(candidate.processing))
      ) return undefined
      attachments.push(candidate as WorkflowTextGenerationAttachment)
      continue
    }
    if (candidate.kind === 'document') {
      if (!hasExactKeys(candidate, ['kind', 'inputId', 'contentHash', 'contentIdentity', 'name', 'format', 'mimeType', 'sizeBytes', 'characterCount', 'processing'], ['pageCount']) ||
        !isNonBlankString(candidate.name, 500) || !isNonBlankString(candidate.mimeType, 128) ||
        !['txt', 'md', 'markdown', 'doc', 'docx', 'pdf', 'xlsx', 'csv', 'tsv'].includes(candidate.format as string) ||
        !isSafeIntegerAtLeast(candidate.sizeBytes, 1) || (candidate.sizeBytes as number) > textGenerationInputLimits.maxDocumentBytes ||
        !isSafeIntegerAtLeast(candidate.characterCount, 0) || (candidate.characterCount as number) > textGenerationInputLimits.maxDocumentCharacters ||
        (candidate.format === 'pdf' ? candidate.processing !== 'pdf-pages' || !isSafeIntegerAtLeast(candidate.pageCount, 1) || (candidate.pageCount as number) > textGenerationInputLimits.maxPdfPages :
          candidate.processing !== 'text-extraction' || candidate.characterCount === 0 || hasOwn(candidate, 'pageCount'))) return undefined
      markdownAttachments += 1
      markdownCharacters += candidate.characterCount as number
      if (markdownAttachments > textGenerationInputLimits.maxMarkdownAttachments || markdownCharacters > textGenerationInputLimits.maxTotalInputCharacters) return undefined
      attachments.push(candidate as WorkflowTextGenerationAttachment)
      continue
    }
    if (
      candidate.kind !== 'markdown' ||
      !hasExactKeys(candidate, [
        'kind',
        'inputId',
        'contentHash',
        'contentIdentity',
        'name',
        'sizeBytes',
        'characterCount',
      ]) ||
      !isNonBlankString(candidate.name, 500) ||
      !isSafeIntegerAtLeast(candidate.sizeBytes, 1) ||
      (candidate.sizeBytes as number) > textGenerationInputLimits.maxMarkdownBytes ||
      !isSafeIntegerAtLeast(candidate.characterCount, 1) ||
      (candidate.characterCount as number) > textGenerationInputLimits.maxMarkdownCharacters
    ) {
      return undefined
    }
    markdownAttachments += 1
    markdownCharacters += candidate.characterCount as number
    if (
      markdownAttachments > textGenerationInputLimits.maxMarkdownAttachments ||
      markdownCharacters > textGenerationInputLimits.maxTotalInputCharacters
    ) {
      return undefined
    }
    attachments.push(candidate as WorkflowTextGenerationAttachment)
  }
  return Object.freeze(attachments)
}

export const sanitizeWorkflowTextGenerationNode = (
  value: Readonly<{
    id: string
    position: { x: number; y: number }
    groupId?: string
    data: Record<string, unknown>
  }>,
): WorkflowTextGenerationNode | undefined => {
  const { data } = value
  if (
    !hasExactKeys(
      data,
      ['label', 'prompt', 'temperature', 'maxTokens'],
      [
        'providerId',
        'model',
        'attachments',
        'documentText',
        'documentGuard',
        'generationPrompt',
        'includeDocumentContext',
        'remoteConversationReceipt',
        'output',
        'labelMode',
        'modelConfigId',
        'videoContextProcessing',
        'audioContextProcessing',
      ],
    ) ||
    !isNonBlankString(data.label, 500) ||
    (hasOwn(data, 'labelMode') && !isWorkflowGenerationNodeLabelMode(data.labelMode)) ||
    typeof data.prompt !== 'string' ||
    data.prompt.length > workflowLimits.maxPromptLength ||
    (hasOwn(data, 'providerId') && (typeof data.providerId !== 'string' || data.providerId.length > 256)) ||
    (hasOwn(data, 'model') && (typeof data.model !== 'string' || data.model.length > 500)) ||
    (hasOwn(data, 'modelConfigId') &&
      (typeof data.modelConfigId !== 'string' ||
        data.modelConfigId.length > 256 ||
        data.modelConfigId !== data.modelConfigId.trim() ||
        (data.modelConfigId !== '' && !isNonBlankString(data.modelConfigId, 256)) ||
        (data.modelConfigId === '' &&
          ((hasOwn(data, 'providerId') && data.providerId !== '') || (hasOwn(data, 'model') && data.model !== ''))))) ||
    typeof data.temperature !== 'number' ||
    !Number.isFinite(data.temperature) ||
    data.temperature < 0 ||
    data.temperature > 2 ||
    !isSafeIntegerAtLeast(data.maxTokens, 1) ||
    data.maxTokens > 32768 ||
    (hasOwn(data, 'documentText') && (typeof data.documentText !== 'string' || data.documentText.length > 200000)) ||
    (hasOwn(data, 'documentGuard') && (!isRecord(data.documentGuard) ||
      !hasExactKeys(data.documentGuard, ['instanceId', 'bodyRevision'], ['appliedGeneration']) ||
      typeof data.documentGuard.instanceId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/u.test(data.documentGuard.instanceId) ||
      !isSafeIntegerAtLeast(data.documentGuard.bodyRevision, 0) ||
      (hasOwn(data.documentGuard, 'appliedGeneration') && (!isRecord(data.documentGuard.appliedGeneration) ||
        !hasExactKeys(data.documentGuard.appliedGeneration, ['runId', 'artifactId']) ||
        typeof data.documentGuard.appliedGeneration.runId !== 'string' || !/^[A-Za-z0-9_.:-]{1,256}$/u.test(data.documentGuard.appliedGeneration.runId) ||
        typeof data.documentGuard.appliedGeneration.artifactId !== 'string' || !/^[A-Za-z0-9_.:-]{1,256}$/u.test(data.documentGuard.appliedGeneration.artifactId))))) ||
    (hasOwn(data, 'generationPrompt') &&
      (typeof data.generationPrompt !== 'string' || data.generationPrompt.length > workflowLimits.maxPromptLength)) ||
    (hasOwn(data, 'includeDocumentContext') && typeof data.includeDocumentContext !== 'boolean') ||
    (hasOwn(data, 'remoteConversationReceipt') && (typeof data.remoteConversationReceipt !== 'string' || data.remoteConversationReceipt !== '' && !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/iu.test(data.remoteConversationReceipt))) ||
    (hasOwn(data, 'audioContextProcessing') && !sanitizeTextAudioProcessing(data.audioContextProcessing)) ||
    (hasOwn(data, 'videoContextProcessing') && !sanitizeTextVideoProcessing(data.videoContextProcessing)) ||
    (hasOwn(data, 'attachments') && !sanitizeTextAttachments(data.attachments)) ||
    (hasOwn(data, 'output') && (typeof data.output !== 'string' || data.output.length > 200000))
  ) {
    return undefined
  }
  const normalizedLabel = normalizeWorkflowGenerationNodeLabel({
    nodeType: 'text_generation',
    nodeId: value.id,
    label: data.label,
    ...(hasOwn(data, 'labelMode') ? { labelMode: data.labelMode } : {}),
  })
  if (!normalizedLabel) return undefined
  return {
    id: value.id,
    type: 'text_generation',
    position: value.position,
    ...(value.groupId ? { groupId: value.groupId } : {}),
    data: {
      ...normalizedLabel,
      prompt: data.prompt,
      ...(data.remoteConversationReceipt ? { remoteConversationReceipt:data.remoteConversationReceipt as string } : {}),
      ...(hasOwn(data, 'documentText') ? { documentText: data.documentText as string } : {}),
      ...(hasOwn(data, 'documentGuard') ? { documentGuard: Object.freeze({
        instanceId: (data.documentGuard as { instanceId: string }).instanceId,
        bodyRevision: (data.documentGuard as { bodyRevision: number }).bodyRevision,
        ...((data.documentGuard as { appliedGeneration?: { runId: string; artifactId: string } }).appliedGeneration ? {
          appliedGeneration: Object.freeze({ ...(data.documentGuard as { appliedGeneration: { runId: string; artifactId: string } }).appliedGeneration }),
        } : {}),
      }) } : {}),
      ...(hasOwn(data, 'generationPrompt') ? { generationPrompt: data.generationPrompt as string } : {}),
      ...(hasOwn(data, 'includeDocumentContext')
        ? { includeDocumentContext: data.includeDocumentContext as boolean }
        : {}),
      ...(hasOwn(data, 'attachments')
        ? { attachments: sanitizeTextAttachments(data.attachments) as readonly WorkflowTextGenerationAttachment[] }
        : {}),
      ...(hasOwn(data, 'videoContextProcessing') ? { videoContextProcessing: sanitizeTextVideoProcessing(data.videoContextProcessing)! } : {}),
      ...(hasOwn(data, 'audioContextProcessing') ? { audioContextProcessing: sanitizeTextAudioProcessing(data.audioContextProcessing)! } : {}),
      providerId: hasOwn(data, 'providerId') ? (data.providerId as string) : '',
      model: hasOwn(data, 'model') ? (data.model as string) : '',
      ...(hasOwn(data, 'modelConfigId') ? { modelConfigId: data.modelConfigId as string } : {}),
      temperature: data.temperature,
      maxTokens: data.maxTokens,
      ...(hasOwn(data, 'output') ? { output: data.output as string } : {}),
    },
  }
}
